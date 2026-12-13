/**
 * 26.11.2026: only four bot number kinds are left (Texniki Admin, Departament Müdiri, Operator, Müraciət). The numbers of every other kind
 * are moved by the start-up step: the old Tərəzi Operatoru to «Operator», all the rest to «Müraciət», reporting lines dropped.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prepareTestDatabase } from "@workspace/db/testing";
process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "botkindretire" });
process.env["NODE_ENV"] = "test";
process.env["LOG_LEVEL"] = "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, botNumbersTable, activityLogTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { retireBotKinds, RETIRED_BOT_KINDS } = await import("../lib/bot-kind-retire");
const { botCanCreate, botCanDecide } = await import("../lib/bot-messages");
const { OFFERED_KINDS } = await import("../lib/bot-registry");

after(async () => { await pool.end(); });

test("the offered kinds have the agreed bot rights", () => {
  assert.deepEqual([...OFFERED_KINDS].sort(), ["department_head", "operator", "request", "storekeeper", "tech_admin", "warehouse"]);
  for (const kind of ["warehouse", "storekeeper"] as const) assert.deepEqual([botCanCreate(kind), botCanDecide(kind)], [true, false]);
  assert.deepEqual([botCanCreate("request"), botCanDecide("request")], [true, false]);
  assert.deepEqual([botCanCreate("operator"), botCanDecide("operator")], [false, false]); // receipts only
  assert.deepEqual([botCanCreate("tech_admin"), botCanDecide("tech_admin")], [true, true]);
  assert.deepEqual([botCanCreate("department_head"), botCanDecide("department_head")], [false, true]);
});

test("numbers of a cancelled kind become «Müraciət», the old receipt ones «Operator»; the other four kinds stay; a second run changes nothing", async () => {
  const person = (i: number, kind: string, extra: object = {}) => ({ phone: `+99450001${String(i).padStart(4, "0")}`, firstName: "Ad", lastName: `N${i}`, position: "V", company: "Ş", kind: kind as any, isActive: true, ...extra });
  const [lead] = await db.insert(botNumbersTable).values(person(1, "project_lead")).returning();
  const rows = [...RETIRED_BOT_KINDS, "receipt", "tech_admin", "department_head", "request", "operator"].map((k, i) => person(10 + i, k, k === "field_chief" || k === "storekeeper" ? { supervisorId: lead!.id } : {}));
  const made = await db.insert(botNumbersTable).values(rows).returning();
  const result = await retireBotKinds();
  assert.deepEqual(result, { toRequest: RETIRED_BOT_KINDS.length + 1, toOperator: 1 });
  const after = new Map((await db.select().from(botNumbersTable)).map((n) => [n.id, n]));
  for (const row of made) {
    const was = row.kind, now = after.get(row.id)!;
    const expected = RETIRED_BOT_KINDS.includes(was) ? "request" : was === "receipt" ? "operator" : was;
    assert.equal(now.kind, expected, was);
    assert.equal(now.supervisorId, null, was);
  }
  assert.equal(after.get(lead!.id)!.kind, "request");
  assert.equal(await retireBotKinds(), null);
  const log = await db.select().from(activityLogTable).where(eq(activityLogTable.action, "bot.number.kinds"));
  assert.equal(log.length, 1);
});
