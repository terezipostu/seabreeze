/**
 * Start-up steps (`seedIfEmpty`) against a dedicated test database
 * (`<db>_seed_test`): what an empty install gets, and what a database that was
 * already in use before the indicator connection (v2.6) is given exactly once.
 *
 * "Before v2.6" rows are inserted directly, the way they looked then:
 *
 *   accounts   op_1c / «Operator (1C)»           the seeded weighbridge operator
 *              op_gunel / «Günel (1C növbəsi)»   an operator account Admin named themselves
 *   records    L1  scale    live     no receipt №, weights 24500 / 9500 / 15000 typed at the time
 *              L2  invoice  live     no receipt №
 *              L3  scale    archive  (import session row) no receipt №
 *              L4  scale    live     already has a receipt № of the new kind, «26-000004»
 *
 * Expected after the next start: the seeded operator becomes op_terezi /
 * «Operator (Tərəzi)» with the same password; op_gunel is untouched; L1 gets
 * its own record number as receipt № (what its printed receipt carried);
 * L2, L3 and L4 stay as they are; no row's «updated» time moves; a further
 * start changes nothing.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "seed" });
process.env["LOG_LEVEL"] ??= "silent";

const { db, pool, usersTable, recordsTable, importSessionsTable, scaleReadingsTable } = await import("@workspace/db");
const { asc, count, eq } = await import("drizzle-orm");
const { seedIfEmpty } = await import("./seed");
const { getSettings } = await import("./settings");

after(async () => {
  await pool.end();
});

const accounts = async () =>
  (await db.select().from(usersTable).orderBy(asc(usersTable.id))).map((u) => [u.username, u.fullName, u.role]);

describe("İlk işəsalma və v2.6-ya keçid (seed.ts)", () => {
  test("an empty database gets the six accounts; the weighbridge operator under its current login and name", async () => {
    await seedIfEmpty();
    assert.deepEqual(await accounts(), [
      ["superadmin", "Super Admin", "super_admin"],
      ["admin", "Sistem Admini", "admin"],
      ["op_terezi", "Operator (Tərəzi)", "op_1c"],
      ["op_excel", "Operator (Excel)", "op_excel"],
      ["rehber", "Rəhbər", "manager"],
      ["top_manager", "Üst Rəhbər", "top_manager"],
    ]);
    const settings = await getSettings();
    assert.equal(settings.receiptCounter, 0);
    assert.equal(settings.scaleConfirmedAt, null, "a new install weighs nothing until the connection is confirmed");
  });

  test("a second start on a seeded database creates nothing", async () => {
    await seedIfEmpty();
    assert.equal((await accounts()).length, 6);
  });

  test("a database from before v2.6 is brought over once: login, seeded name, receipt numbers", async () => {
    // --- put the database back the way an older install looks
    const [operator] = await db
      .update(usersTable)
      .set({ username: "op_1c", fullName: "Operator (1C)" })
      .where(eq(usersTable.username, "op_terezi"))
      .returning();
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.username, "admin"));
    await db.insert(usersTable).values({ username: "op_gunel", fullName: "Günel (1C növbəsi)", role: "op_1c", passwordHash: "test-only" });
    const [session] = await db.insert(importSessionsTable).values({ fileName: "arxiv.xlsx", uploadedById: admin!.id }).returning();
    const entryAt = new Date("2026-10-05T06:00:00Z");
    const [l1, l2, l3, l4] = await db
      .insert(recordsTable)
      .values([
        { operationType: "scale", plateNumber: "10AA001", entryAt, grossKg: 24500, tareKg: 9500, netKg: 15000, weightSource: "scale" },
        { operationType: "invoice", plateNumber: "20BB010", entryAt, documentNo: "QM-1", weightSource: "document" },
        { operationType: "scale", status: "archive_import", plateNumber: "10AA002", entryAt, grossKg: 27000, tareKg: 11000, netKg: 16000, weightSource: "onec", importSessionId: session!.id, importRowNo: 3 },
        { operationType: "scale", plateNumber: "10AA003", entryAt, grossKg: 30000, tareKg: 12000, netKg: 18000, weightSource: "scale", receiptNo: "26-000004" },
      ])
      .returning();

    // --- the next start
    await seedIfEmpty();

    assert.deepEqual(await accounts(), [
      ["superadmin", "Super Admin", "super_admin"],
      ["admin", "Sistem Admini", "admin"],
      ["op_terezi", "Operator (Tərəzi)", "op_1c"],
      ["op_excel", "Operator (Excel)", "op_excel"],
      ["rehber", "Rəhbər", "manager"],
      ["top_manager", "Üst Rəhbər", "top_manager"],
      // a name Admin chose is not the seeded name: left exactly as written
      ["op_gunel", "Günel (1C növbəsi)", "op_1c"],
    ]);
    const [renamed] = await db.select().from(usersTable).where(eq(usersTable.id, operator!.id));
    assert.equal(renamed!.passwordHash, operator!.passwordHash, "the password is untouched");

    const after = async (id: number) => (await db.select().from(recordsTable).where(eq(recordsTable.id, id)))[0]!;
    const a1 = await after(l1!.id);
    assert.equal(a1.receiptNo, String(l1!.id), "an earlier weighbridge record keeps the number its receipt was printed with");
    assert.deepEqual([a1.grossKg, a1.tareKg, a1.netKg, a1.version], [24500, 9500, 15000, 1], "its weights are not touched");
    assert.deepEqual([a1.grossReadingId, a1.tareReadingId], [null, null], "no reading is made up for it");
    assert.equal(a1.updatedAt.getTime(), l1!.updatedAt.getTime(), "the «updated» time does not move");
    assert.equal((await after(l2!.id)).receiptNo, null, "document records have no receipt");
    assert.equal((await after(l3!.id)).receiptNo, null, "archive rows never had a receipt");
    assert.equal((await after(l4!.id)).receiptNo, "26-000004", "a number that is already there is kept");
    const [readings] = await db.select({ n: count() }).from(scaleReadingsTable);
    assert.equal(Number(readings!.n), 0);
    assert.equal((await getSettings()).receiptCounter, 0, "the receipt sequence is not used for earlier records");

    // --- and the start after that changes nothing
    const snapshot = async () => (await db.select().from(recordsTable).orderBy(asc(recordsTable.id))).map((r) => [r.id, r.receiptNo, r.updatedAt.getTime()]);
    const before = await snapshot();
    await seedIfEmpty();
    assert.deepEqual(await snapshot(), before);
    assert.equal((await accounts()).length, 7);
  });
});
