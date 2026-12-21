import { test } from "node:test";
import assert from "node:assert/strict";
import { syncPass, type SyncDeps } from "./sync";
import { memoryStorage } from "./storage";
import { checkSlot, claimDraft, DraftChanged, listDrafts, newSlot, removeDraft, writeDraft } from "./scale-drafts";
import { addRecordOp, dropRefused, listOps, numbersLeft, prune, recordResult, storeRange } from "./queue";

const user = { id: 7, fullName: "Test" };
const data = { user, record: { operationType: "scale" as const, plateNumber: "99ZZ123", lines: [] }, at: new Date(), makeKey: () => "unused" };

test("draft belongs to the operator and never enters a report or a sending queue", async () => {
  const db = memoryStorage();
  const slot = newSlot(user.id);
  await writeDraft(db, slot, { value: "initial" });
  await writeDraft(db, slot, { value: "last edit" });
  assert.deepEqual((await listDrafts(db, user.id)).map(row => row.data), [{ value: "last edit" }]);
  assert.deepEqual(await listDrafts(db, 999), []);
  assert.deepEqual(await listOps(db), []);
  await db.tx(tx => removeDraft(tx, user.id, slot.id, slot.owner));
  assert.deepEqual(await listDrafts(db, user.id), []);
});

test("an old tab cannot restore, erase or send another tab's version", async () => {
  const db = memoryStorage();
  const slot = newSlot(user.id);
  await writeDraft(db, slot, { text: "working" });
  const [stale] = await listDrafts(db, user.id);
  await writeDraft(db, slot, { text: "done" });
  assert.equal(await claimDraft(db, stale!, null), false);
  const [current] = await listDrafts(db, user.id);
  const claims = await Promise.all(["a", "b"].map(owner => claimDraft(db, current!, owner)));
  assert.deepEqual(claims, [true, false]);
  assert.equal(await writeDraft(db, slot, { text: "old" }), false);
  await db.tx(tx => removeDraft(tx, user.id, slot.id, slot.owner));
  await assert.rejects(db.tx(tx => checkSlot(tx, user.id, slot)), DraftChanged);
  await assert.rejects(db.tx(tx => checkSlot(tx, 999, slot)), DraftChanged);
  assert.equal((await listDrafts(db, user.id))[0]!.owner, "a");
});

test("the submitted draft and the next truck cannot overwrite each other", async () => {
  const db = memoryStorage();
  const first = newSlot(user.id), next = newSlot(user.id);
  await writeDraft(db, first, "truck 1");
  assert.equal(await addRecordOp(db, { ...data, draft: first }), null);
  assert.equal((await listDrafts(db, user.id))[0]!.data, "truck 1");
  await storeRange(db, { from: 501, to: 502 });
  const queued = await addRecordOp(db, { ...data, draft: first });
  assert.equal(queued?.clientKey, first.id);
  await writeDraft(db, next, "truck 2");
  assert.deepEqual((await listDrafts(db, user.id)).map(item => item.data), ["truck 2"]);
  await assert.rejects(addRecordOp(db, { ...data, draft: first }), DraftChanged);
  assert.equal(await numbersLeft(db), 1);
  await dropRefused(db, first.id);
  assert.deepEqual((await listDrafts(db, user.id)).map(item => item.data), ["truck 2", "truck 1"]);
  await addRecordOp(db, { ...data, draft: first });
  const now = new Date();
  await recordResult(db, first.id, { state: "applied", clientKey: first.id, duplicate: false, recordId: 5, receiptNo: "", reason: null, note: null }, now);
  await prune(db, new Date(+now + 48 * 3600_000));
  assert.deepEqual((await listDrafts(db, user.id)).map(item => item.data), ["truck 2"]);
});

test("queued save confirms only when applied, exactly once, even after a dropped response", async () => {
  const db = memoryStorage();
  const slot = newSlot(user.id);
  await storeRange(db, { from: 501, to: 510 });
  await writeDraft(db, slot, "truck");
  await addRecordOp(db, { ...data, draft: slot });
  const numbers: number[] = [];
  const deps: SyncDeps & { userId: number } = {
    deviceKey: "browser", userId: user.id, now: () => new Date(),
    send: async () => ({ kind: "network" }),
    appliedEntry: (_, id) => numbers.push(id),
  };
  await syncPass(db, deps);
  assert.deepEqual(numbers, []);
  deps.send = async ({ clientKey }) => ({ kind: "result", result: {
    state: "applied", clientKey, recordId: 71, duplicate: true, reason: null, note: null, receiptNo: null,
  } });
  await syncPass(db, deps);
  await syncPass(db, deps);
  assert.deepEqual(numbers, [71]);
  assert.deepEqual(await listDrafts(db, user.id), []);
});
