import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { prepareTestDatabase } from "@workspace/db/testing";

test("scale billing API on an isolated PostgreSQL database", async t => {
  process.env.DATABASE_URL = await prepareTestDatabase({ label: "fee_api" });
  const { pool, ROLES } = await import("@workspace/db");
  t.after(() => pool.end());
  const { ensureRecordProjects } = await import("../lib/record-projects");
  const { ensureScaleBilling } = await import("../lib/scale-billing");
  const { default: router } = await import("./scale-billing");
  assert.match((await pool.query("select current_database() as db")).rows[0].db, /_fee_api_test$/);
  await pool.query("DROP SCHEMA IF EXISTS sb_registration CASCADE; CREATE SCHEMA sb_registration");
  await ensureRecordProjects();
  await ensureScaleBilling();
  await pool.query(`
    INSERT INTO users (username,password_hash,full_name,role) VALUES
      ('fee-admin','unused','Admin','admin'), ('fee-super','unused','Baş admin','super_admin'),
      ('fee-scale','unused','Operator','op_1c');
    INSERT INTO companies (name) VALUES ('Şirkət A'), ('Şirkət B'), ('Şirkət C');
    INSERT INTO projects (name) VALUES ('Layihə A'), ('Layihə B');
  `);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    // Simulate the account already attached by the application's auth middleware.
    const role = req.get("x-test-role");
    if (role) req.user = {
      role, id: role === "super_admin" ? 2 : 1, fullName: role === "super_admin" ? "Baş admin" : "Admin",
    } as Express.Request["user"];
    next();
  });
  app.use("/api/scale-billing", router);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/scale-billing";
  async function api(path = "", body?: unknown, expected = 200, role = "admin", origin = "https://test.sbconstruction.az") {
    const method = body === undefined ? "GET" : "POST";
    const response = await fetch(base + path, {
      method, headers: { "x-test-role": role, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json() as Record<string, any>;
    assert.equal(response.status, expected, method + " " + path + " " + JSON.stringify(data));
    if (expected !== 200) assert.equal(typeof data.error, "string");
    else if (method === "GET") assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    else assert.equal(data.ok, true);
    return data;
  }

  const rule = { companyId: 1, projectId: 1, side: "sender", rate: 500 };
  const opening = {
    companyId: 1, projectId: 1, kind: "opening", amount: 10_001, day: "2024-02-29",
    note: "Əvvəlki borc", requestId: randomUUID(),
  };

  await t.test("only administrators see or change billing", async () => {
    await api("", undefined, 401, "");
    for (const role of ROLES) {
      if (role === "admin" || role === "super_admin") continue;
      await api("", undefined, 403, role);
      await api("/entries", undefined, 403, role);
      await api("/rules", rule, 403, role);
      await api("/entries", opening, 403, role);
    }
    await api("/rules", rule, 403, "admin", "https://example.org");
    const initial = await api("", undefined, 200, "super_admin");
    assert.deepEqual(initial, { rules: [], balances: [], historyPairs: [] });
  });

  await t.test("rejects invalid IDs, money, calendar dates and fabricated service charges", async () => {
    for (const rate of [-2, 0, 1.05, "100", 1_000_000_000]) {
      await api("/rules", { ...rule, rate }, 400);
      await api("/entries", { ...opening, amount: rate }, 400);
    }
    for (const patch of [{ side: "any" }, { basis: "flat" }, { projectId: null }, { companyId: 0 }])
      await api("/rules", { ...rule, ...patch }, 400);
    for (const patch of [
      { day: "2025-02-29" }, { day: "2999-01-01" }, { day: "2024-2-1" },
      { note: "a".repeat(301) }, { requestId: "invalid" }, { kind: "charge" }, { companyId: -1 },
    ]) await api("/entries", { ...opening, ...patch }, 400);
    await api("/rules", { ...rule, projectId: 999 }, 400);
    await api("/entries", { ...opening, companyId: 999 }, 400);
    assert.equal((await api("/entries")).total, 0);
    assert.equal((await api()).rules.length, 0);
  });

  await t.test("each company and project pair has at most one active tariff and retains its history", async () => {
    await api("/rules", rule);
    await api("/rules", rule, 409);
    const [first] = (await api()).rules;
    assert.deepEqual([first.companyName, first.projectName, first.rate, first.endsAt], ["Şirkət A", "Layihə A", 500, null]);
    await api("/rules", { ...rule, companyId: 2, side: "receiver", rate: 625 });
    await api("/rules", { ...rule, projectId: 2, rate: 700 });
    await api("/rules", { ...rule, side: "receiver", rate: 650 }, 409);
    const edit = { rate: 75 };
    await api("/rules/" + first.id, edit);
    await api("/rules/" + first.id, edit, 409);
    const { rules } = await api();
    assert.equal(rules.length, 4);
    const previous = rules.find((r: typeof first) => r.id === first.id);
    assert.ok(previous.endsAt);
    assert.equal(previous.rate, 500);
    const newest = rules.find((r: typeof first) => r.rate === 75);
    assert.deepEqual([newest.side, newest.projectId, newest.companyId, newest.rate, newest.endsAt],
      ["sender", 1, 1, 75, null]);
    await api("/rules/" + newest.id + "/close", {});
    await api("/rules/" + newest.id + "/close", {}, 409);
    assert.equal((await api()).rules.filter((r: typeof first) => !r.endsAt).length, 2);
    await api("/rules", rule);
    assert.equal((await api("/entries")).total, 0);
  });

  await t.test("manual balances are exact, replay-safe and reversible with a reason", async () => {
    await Promise.all([api("/entries", opening), api("/entries", opening)]);
    await api("/entries", { ...opening, amount: 333 }, 409);
    const payment = { ...opening, requestId: randomUUID(), kind: "payment", amount: 3_333, note: "Qismən ödəniş" };
    await api("/entries", payment, 200, "super_admin");
    await api("/entries", payment, 200, "super_admin");
    const account = async () => (await api()).balances.find(
      (b: typeof opening) => b.companyId === opening.companyId && b.projectId === opening.projectId);
    const b = await account();
    assert.deepEqual([b.opening, b.paid, b.balance, b.charged, b.count], [10_001, 3_333, 6_668, 0, 0]);
    const { items, total } = await api("/entries");
    assert.equal(total, 2);
    assert.deepEqual([items[0].actorName, items[0].note, items[0].day, items[1].kind],
      ["Baş admin", payment.note, payment.day, "opening"]);

    const extra = { ...payment, requestId: randomUUID(), amount: 6_670 };
    await api("/entries", extra);
    assert.equal((await account()).balance, -2);
    const id = (await api("/entries")).items[0].id;
    const path = "/entries/" + id + "/void";
    const reason = "Məbləğ səhv olub";
    await api(path, { reason: "  " }, 400);
    await api(path, { reason }, 200, "super_admin");
    await api(path, { reason }, 409);
    await api("/entries", extra);
    const history = await api("/entries");
    assert.equal(history.total, 3);
    const cancelled = history.items.find((e: { id: number }) => e.id === id);
    assert.deepEqual([cancelled.voided, cancelled.reason], [true, reason]);
    assert.equal((await account()).balance, 6_668);
  });

  await t.test("filters and pagination isolate projects and companies even without any tariff", async () => {
    const pair = { ...opening, companyId: 2, projectId: 2, amount: 1 };
    for (let i = 0; i < 31; i++) await api("/entries", { ...pair, requestId: randomUUID() });
    const page = "/entries?companyId=2&projectId=2&page=";
    const a = await api(page + 1);
    const b = await api(page + 2);
    assert.deepEqual([a.pageSize, a.total, a.items.length, b.total, b.items.length], [30, 31, 30, 31, 1]);
    const ids = [...a.items, ...b.items].map(row => {
      assert.equal(row.companyId, 2);
      assert.equal(row.projectId, 2);
      return row.id;
    });
    assert.equal(new Set(ids).size, 31);
    assert.equal((await api("/entries?companyId=1&projectId=2")).total, 0);
    assert.equal((await api("/entries?companyId=1")).total, 3);
    assert.equal((await api("/entries?projectId=2")).total, 31);
    const account = (await api()).balances.find((row: typeof pair) => row.companyId === 2 && row.projectId === 2);
    assert.equal(account.balance, 31);
  });

  await t.test("fully voided pairs remain in the history without affecting balances", async () => {
    await api("/entries", { ...opening, companyId: 3, requestId: randomUUID() });
    const path = "/entries?companyId=3&projectId=1";
    const [entry] = (await api(path)).items;
    await api("/entries/" + entry.id + "/void", { reason: "Şirkət səhv seçilib" });
    const { balances, historyPairs } = await api();
    assert.equal(balances.some((b: { companyId: number }) => b.companyId === 3), false);
    assert.deepEqual(historyPairs, [{ companyId: 3, projectId: 1, companyName: "Şirkət C", projectName: "Layihə A" }]);
    assert.equal((await api(path)).items[0].voided, true);
  });

  await t.test("one completed weighing bills two projects at 5 and 7 AZN only once each", async () => {
    await pool.query(`
      INSERT INTO records (operation_type,plate_number,receipt_no,sender_company_id,receiver_company_id,
                           project_id,created_by_id,entry_at,weight_source)
        VALUES ('scale','00-AA-000','TEST-1',1,1,1,3,now(),'scale');
      INSERT INTO sb_registration.record_projects (record_id, position, project_id) VALUES (1,1,2);
      INSERT INTO scale_readings (record_id,kind,kg,read_at,operator_id,operator_name,raw_hex,client_key)
        VALUES (1,'gross',20000,now(),3,'Operator','','test-gross'),(1,'tare',8000,now(),3,'Operator','','test-tare');
      UPDATE records SET exit_at=now(),gross_kg=20000,tare_kg=8000,net_kg=12000,
                         gross_reading_id=1,tare_reading_id=2,version=2 WHERE id=1;
    `);
    const snapshot = await api();
    type Balance = { companyId: number; projectId: number; charged: number; count: number; balance: number };
    const billed: Balance[] = snapshot.balances.filter((row: Balance) => row.charged);
    assert.deepEqual(
      billed.map(b => [b.companyId, b.projectId, b.charged, b.count, b.balance]),
      [[1, 1, 500, 1, 7_168], [1, 2, 700, 1, 700]],
    );
    const charges = (await api("/entries?companyId=1")).items.filter((e: { kind: string }) => e.kind === "charge");
    assert.equal(charges.length, 2);
    assert.equal(charges[0].amount + charges[1].amount, 1_200);
    for (const charge of charges) {
      assert.deepEqual([charge.recordId, charge.receiptNo, charge.plateNumber], [1, "TEST-1", "00-AA-000"]);
      await api("/entries/" + charge.id + "/void", { reason: "Əl ilə ləğv" }, 409);
    }
  });

  await t.test("a different receiver may also owe for its selected project", async () => {
    await pool.query(`
      INSERT INTO records (operation_type,plate_number,receipt_no,sender_company_id,receiver_company_id,
                           project_id,created_by_id,entry_at,weight_source)
        VALUES ('scale','00-AA-001','TEST-2',1,2,1,3,now(),'scale');
      INSERT INTO scale_readings (record_id,kind,kg,read_at,operator_id,operator_name,raw_hex,client_key)
        VALUES (2,'gross',18000,now(),3,'Operator','','test-gross-2'),(2,'tare',9000,now(),3,'Operator','','test-tare-2');
      UPDATE records SET exit_at=now(),gross_kg=18000,tare_kg=9000,net_kg=9000,
                         gross_reading_id=3,tare_reading_id=4,version=2 WHERE id=2;
    `);
    const { items } = await api("/entries?projectId=1");
    const charges = items.filter((e: { recordId: number | null }) => e.recordId === 2);
    assert.equal(charges.length, 2);
    const amountByCompany = new Map(charges.map((c: { companyId: number; amount: number }) => [c.companyId, c.amount]));
    assert.equal(amountByCompany.get(1), 500);
    assert.equal(amountByCompany.get(2), 625);
  });
});
