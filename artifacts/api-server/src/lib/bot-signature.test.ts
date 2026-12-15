import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { botSignatureFailure } from "./bot-signature";

const key = randomBytes(16).toString("hex");
const raw = Buffer.from(' { "text" : "Tərəzi 🚚" }\n');
const header = "sha256=" + createHmac("sha256", key).update(raw).digest("hex");

test("only the original bytes and key pass verification", () => {
  assert.equal(botSignatureFailure(raw, header, key), null);
  assert.equal(botSignatureFailure(raw, header, key + "x"), "signature_mismatch");
  assert.equal(botSignatureFailure(Buffer.from(raw.toString().trim()), header, key), "signature_mismatch");
});

test("a parsed or absent body and missing or malformed headers have separate, fixed reasons", () => {
  assert.equal(botSignatureFailure(undefined, header, key), "raw_body_missing");
  assert.equal(botSignatureFailure(JSON.parse(raw.toString()), header, key), "raw_body_missing");
  assert.equal(botSignatureFailure(raw, undefined, key), "signature_missing");
  assert.equal(botSignatureFailure(raw, "", key), "signature_missing");
  for (const invalid of [header.slice(1), header.slice(0, -1), header + "a", header + ", " + header, "sha256=" + "z".repeat(64)]) {
    assert.equal(botSignatureFailure(raw, invalid, key), "signature_format");
  }
});
