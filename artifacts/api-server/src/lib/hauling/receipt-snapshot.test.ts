import { test } from "node:test";
import assert from "node:assert/strict";
import { createSourceFixture } from "../../test/hauling-fixture";
import { ContractError } from "./mapping";
import { decodeSnapshot } from "./receipt-snapshot-data";
import { prepareSnapshot } from "./receipt-snapshot";

const bytes = (s: string) => new TextEncoder().encode(s).buffer;

test("receipt proofs use final IDs, preserve timestamps and reject incomplete snapshots", async () => {
  const one = createSourceFixture().receipts[0]!;
  const input = bytes(JSON.stringify([one, { ...one, note: "new" }]));
  const snapshot = decodeSnapshot(input);
  assert.equal(snapshot.rows.length, 1);
  assert.equal(snapshot.rows[0]?.note, "new");
  assert.ok(snapshot.rows[0]?.unloadedAt instanceof Date);
  assert.ok(snapshot.ids && snapshot.signatures?.[0]);
  const same = decodeSnapshot(input, { ids: snapshot.ids, signatures: new Set([snapshot.signatures[0]]) });
  assert.equal(same.count, 1);
  assert.equal(same.sparse, true);
  assert.equal(same.rows.length, 0);
  assert.equal(decodeSnapshot(bytes(JSON.stringify([one, {}]))).signatures, undefined);
  await assert.rejects(prepareSnapshot(bytes("{")), SyntaxError);
  await assert.rejects(prepareSnapshot(bytes("{}")), ContractError);
  const large = bytes(JSON.stringify([{ ...one, note: "x".repeat(530_000) }]));
  assert.deepEqual(await prepareSnapshot(large, undefined, new URL("./missing.mjs", import.meta.url)), decodeSnapshot(large));
});
