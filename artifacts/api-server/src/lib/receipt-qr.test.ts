import { strict as assert } from "node:assert";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { parseReceiptCode, receiptStatus, receiptUrl } from "./receipt-qr";
import { qrRuns } from "./qr-matrix";

test("Receipts sign each copy and recognise changes, cancellations, trash, and ID reuse", () => {
  const oldKey = process.env.SESSION_SECRET;
  const oldOrigin = process.env.PUBLIC_APP_URL;
  try {
    process.env.SESSION_SECRET = randomBytes(32).toString("hex");
    process.env.PUBLIC_APP_URL = "https://example.invalid";
    const r = {
      id: 500, version: 1, createdAt: new Date(2026, 0, 1), status: "active",
      grossKg: 41000, tareKg: 12500, netKg: 28500, plateNumber: "00AZ001",
      driverName: "TEST PRIVATE", lines: [{ productName: "A" }],
    } as Parameters<typeof receiptUrl>[0];
    const first = receiptUrl(r, 1);
    const second = receiptUrl(r, 2);
    assert.notEqual(first, second);
    assert.ok(!first.includes(r.driverName!) && !first.includes(r.plateNumber!));
    for (const [i, url] of [first, second].entries()) {
      assert.ok(qrRuns(url).every(([x,y,w]) => x >= 4 && y >= 4 && x + w <= 45 && y < 45));
      const token = new URL(url).searchParams.get("t")!;
      const code = parseReceiptCode(token);
      assert.ok(code);
      assert.equal(code.id, r.id);
      assert.equal(code.copy, i + 1);
      assert.equal(receiptStatus(code, r), "verified");
      assert.equal(receiptStatus(code, { ...r, grossKg: 40999 }), "changed");
      assert.equal(receiptStatus(code, { ...r, version: 2 }), "changed");
      assert.equal(receiptStatus(code, { ...r, status: "cancelled" }), "cancelled");
      assert.equal(receiptStatus(code, { ...r, status: "cancelled", cancelReason: "[sb-bin]" }), "deleted");
      assert.equal(receiptStatus(code, { ...r, createdAt: new Date(2026, 0, 2) }), "unknown");
      assert.equal(parseReceiptCode(token.slice(0, -1)), null);
      assert.equal(parseReceiptCode((token[0] === "A" ? "B" : "A") + token.slice(1)), null);
    }
    process.env.PUBLIC_APP_URL = "https://another.invalid";
    assert.equal(parseReceiptCode(new URL(first).searchParams.get("t")), null);
  } finally {
    if (oldKey === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = oldKey;
    if (oldOrigin === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = oldOrigin;
  }
});
