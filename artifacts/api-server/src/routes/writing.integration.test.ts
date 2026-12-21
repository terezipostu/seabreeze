import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { prepareTestDatabase } from "@workspace/db/testing";
import { ORIGIN, type Answer } from "../lib/writing-policy";

test("isolated writing store, authorization, usage limits and provider outage", async t => {
  process.env.DATABASE_URL = await prepareTestDatabase({ label:"writing" });
  const { pool } = await import("@workspace/db");
  const { WRITING_SCHEMA, adminSnapshot, suggest, setSettings, ensureWriting } = await import("../lib/writing-store");
  const { writingRoutes } = await import("./writing");
  t.after(() => pool.end());
  assert.throws(() => ensureWriting()); // outside verified staging bootstrap
  assert.match((await pool.query("select current_database() as db")).rows[0].db, /_writing_test$/);
  await pool.query("DROP SCHEMA IF EXISTS sb_writing CASCADE");
  await pool.query(WRITING_SCHEMA);
  await pool.query(WRITING_SCHEMA); // idempotent boot
  const app = express();
  app.use(express.json());
  let actingAs = "";
  app.use((req, _res, next) => {
    if (actingAs) req.user = { role: actingAs } as Express.Request["user"];
    next();
  });
  app.use("/writing", writingRoutes(async () => {}));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/writing/";
  async function api(expected: number, role: string, path: string, method = "GET", body?: unknown, origin = ORIGIN) {
    actingAs = role;
    const res = await fetch(base + path, {
      method, headers: { "content-type": "application/json", origin },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await res.json() as Record<string, any>;
    assert.equal(res.status, expected, method + " " + path + " " + JSON.stringify(result));
    return result;
  }

  await t.test("only pilot roles can access the store; admin rules stay private", async () => {
    await api(401, "", "dictionary");
    await api(403, "manager", "dictionary");
    for (const role of ["op_1c","op_excel"]) {
      await api(403, role, "admin");
      await api(403, role, "entries", "POST", {});
      await api(403, role, "entries/1", "DELETE");
      await api(403, role, "settings", "PATCH", { enabled:false });
    }
    await api(403, "admin", "settings", "PATCH", { enabled:false }, "https://example.org");
    await api(400, "admin", "settings", "PATCH", { dailyLimit:10001 });
    await api(400, "admin", "entries", "POST", { original:"a",replacement:"b",kind:"person",approved:true });
    const state = await api(200, "super_admin", "admin");
    assert.equal(state.used, 0);
    assert.equal(state.pausedUntil, null);
    assert.equal(state.reservationSize, 24);
    assert.equal(state.external, false);
    assert.equal(state.status, "local");
  });

  await t.test("confirmation requires separate approval; edits, usage and removal propagate", async () => {
    const e = { kind:"make", original:"Mersedez", replacement:"Mercedes-Benz", source:"external", action:"accept" };
    await api(200, "op_1c", "events", "POST", { events:[e, { ...e,action:"undo" }] });
    const { entries, pending, approved } = await api(200, "admin", "admin");
    assert.deepEqual([pending, approved], [1, 0]);
    assert.deepEqual((await api(200, "op_excel", "dictionary")).entries, []);
    const id = entries[0].id;
    await api(200, "admin", "entries/" + id, "PATCH", { approved:true });
    const learned = await api(200, "op_excel", "suggest", "POST", { kind:"make", original:"  mersedez " });
    assert.deepEqual(learned, { source:"learned", suggestions:["Mercedes-Benz"] });
    await api(200, "op_excel", "events", "POST", { events:[
      { ...e,action:"apply",source:"learned",entryId:id },
      { kind:"person",original:"secret",replacement:"private",action:"apply",source:"local" }
    ] });
    const state = await api(200, "admin", "admin");
    assert.equal(state.entries[0].uses, 2);
    assert.equal(JSON.stringify(state.history).includes("secret"), false);
    assert.deepEqual(state.today, { total:3,local:1,learned:1,external:1,undo:1,requests:0,
      outcomes:{ suggested:0,noMatch:0,unavailable:0,invalid:0,limited:0,unknown:0 } });
    await api(200, "admin", "entries/" + id, "PATCH", { original:"Merceds" });
    await api(409, "admin", "entries", "POST", { kind:"make", original:"merceds", replacement:"Mercedes-Benz", approved:true });
    assert.equal((await api(200, "op_excel", "dictionary")).entries[0].original, "Merceds");
    await api(200, "admin", "entries/" + id, "DELETE");
    assert.deepEqual((await api(200, "op_1c", "dictionary")).entries, []);
    await api(200, "admin", "settings", "PATCH", { enabled:false });
    await api(200, "op_1c", "events", "POST", { events:[e] });
    assert.equal((await adminSnapshot()).pending, 0);
    await api(200, "admin", "settings", "PATCH", { enabled:true, external:true });
  });

  await t.test("unconfigured bridge, cache, concurrent reservations, quota reset and transient failures", async () => {
    const noBridge = { present:async () => false, rank:async () => { throw Error("must not call"); } };
    assert.deepEqual((await suggest("material", "armatr", noBridge)).suggestions, []);
    let requests = 0;
    let reply: Answer = { state:"ok",suggestions:["Armatur"],cost:2,seconds:0 };
    const fake = { present:async () => true, rank:async () => { ++requests; return reply; } };
    await setSettings({ dailyLimit:25 });
    const calls = await Promise.all(Array.from({ length:5 }, () => suggest("material", "armatr", fake)));
    assert.ok(calls.some(row => row.source === "external"));
    assert.equal(requests, 1);
    assert.equal((await adminSnapshot()).used, 2);
    assert.deepEqual((await suggest("material", "qazbton", fake)).suggestions, []);
    await setSettings({ dailyLimit:100 });
    await suggest("material", "armatr", fake);
    assert.equal(requests, 1);
    reply = { state:"limited",suggestions:[],cost:null,seconds:120 };
    await suggest("material", "qazbton", fake);
    await suggest("material", "gipss", fake);
    assert.equal(requests, 2);
    const limited = await adminSnapshot();
    assert.equal(limited.used, 26);
    assert.ok(limited.pausedUntil && limited.pausedUntil <= limited.resetAt);
    await pool.query("UPDATE sb_writing.quota SET day=day-1");
    reply = { state:"ok",suggestions:["Gips"],cost:1,seconds:0 };
    assert.deepEqual((await suggest("material", "gipss", fake)).suggestions, ["Gips"]);
    const recovered = await adminSnapshot();
    assert.equal(recovered.used, 1);
    assert.equal(recovered.pausedUntil, null);
    const failure = { present:async () => true, rank:async () => { throw Error("timeout"); } };
    assert.deepEqual((await suggest("material","qazbton",failure)).suggestions, []);
    const snapshot = await adminSnapshot();
    assert.equal(snapshot.today.requests, 4);
    assert.deepEqual(snapshot.today.outcomes, { suggested:2,noMatch:0,unavailable:1,invalid:0,limited:1,unknown:0 });
    assert.deepEqual([snapshot.used,snapshot.estimated,snapshot.unconfirmed], [25,1,24]);
  });

  await t.test("a reply, an empty result and an invalid response are separate from applied corrections", async () => {
    // Simulate an older quota total and an old request without an outcome.
    await pool.query("UPDATE sb_writing.quota SET spent=27.173,estimated=0,retry_at=NULL");
    await pool.query("INSERT INTO sb_writing.history(action,kind,source) VALUES ('request','project','external')");
    await pool.query(WRITING_SCHEMA);
    const legacy = await adminSnapshot();
    assert.deepEqual([legacy.used,legacy.estimated,legacy.unconfirmed], [27.173,0,27.173]);
    assert.equal(legacy.today.outcomes.unknown, 1);
    let reply: Answer = { state:"ok",suggestions:["Miami Residence"],cost:3.173,seconds:0 };
    const fake = { present:async () => true, rank:async () => reply };
    await suggest("project","Mayami Rezdens",fake);
    reply = { state:"ok",suggestions:[],cost:null,seconds:0 };
    await suggest("project","Hotel Riksos",fake);
    await suggest("project","Hotel Riksos",fake); // negative cache is not a new request
    reply = { state:"invalid",suggestions:[],cost:2,seconds:1 };
    await suggest("project","Vilas Riksos",fake);
    await pool.query("UPDATE sb_writing.quota SET retry_at=now()-interval '1 minute'");
    const state = await api(200,"admin","admin");
    assert.deepEqual([state.used,state.estimated,state.unconfirmed,state.remaining], [56.346,5.173,51.173,43.654]);
    assert.equal(state.today.requests, legacy.today.requests + 3);
    assert.equal(state.today.external, legacy.today.external);
    assert.equal(state.pausedUntil, null);
    assert.deepEqual(state.today.outcomes, { suggested:3,noMatch:1,unavailable:1,invalid:1,limited:1,unknown:1 });
    assert.deepEqual(state.month.outcomes, state.today.outcomes);
    assert.equal(JSON.stringify(state).includes("Mayami Rezdens"), false);
  });

  await t.test("a late short outage preserves the longer in-flight limit and recovers automatically", async () => {
    await setSettings({ dailyLimit: 300 });
    const fake = { present: async () => true, rank: async (): Promise<Answer> => {
      // Another response reached the server while this call was pending.
      await pool.query("UPDATE sb_writing.quota SET reason='limited',retry_at=now()+interval '24 hours'");
      return { state:"unavailable", suggestions:[], cost:null, seconds:60 };
    } };
    await suggest("project","Skay Layn",fake);
    const paused = await adminSnapshot();
    assert.deepEqual(paused.pausedUntil, paused.resetAt);
    const reason = await pool.query("SELECT reason FROM sb_writing.quota ORDER BY day DESC LIMIT 1");
    assert.equal(reason.rows[0].reason, "limited");
    await pool.query("UPDATE sb_writing.quota SET retry_at=now()-interval '1 second'");
    const ready = { present: async () => true, rank: async (): Promise<Answer> =>
      ({ state:"ok",suggestions:["Skyline"],cost:1,seconds:0 }) };
    assert.deepEqual((await suggest("project","Skay Layn",ready)).suggestions, ["Skyline"]);
    assert.equal((await adminSnapshot()).pausedUntil, null);
  });
});
