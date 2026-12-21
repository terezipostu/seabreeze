import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, classifyRow } from "./parse";
import { POST_REGISTER_COUNT, registerSettings, registerType, verifiedPreview } from "./post-register";

const headers = Array.from({ length: 20 }, (_, i) => "col" + i);
headers[2] = "Tarix";
headers[15] = "Netto (kq)";
test("a verified retry accounts for committed rows exactly once without hiding errors", () => {
  const remaining = POST_REGISTER_COUNT - 500;
  const preview = {
    rows: remaining, records: remaining, errors: 0, review: 0, duplicates: 0, totals: 0, notes: 0,
    periodTotals: 0, byType: {}, reasons: [], warnings: [],
  };
  assert.equal(verifiedPreview(preview, 500), true);
  assert.equal(verifiedPreview(preview, 0), false);
  assert.equal(verifiedPreview(preview, 501), false);
  assert.equal(verifiedPreview({ ...preview, errors: 1 }, 500), false);
  assert.equal(verifiedPreview({ ...preview, records: remaining - 1 }, 500), false);
  assert.equal(verifiedPreview(null, 500), false);
});
test("post archive refuses partial uploads and keeps receipts distinct from scale readings", () => {
  assert.throws(() => registerSettings(headers, POST_REGISTER_COUNT - 1, 3, []));
  assert.throws(() => registerSettings(headers, POST_REGISTER_COUNT, 2, []));
  assert.equal(registerType("Tərəzi çəki"), "scale");
  assert.equal(registerType(" Tərəzi qəbzi "), "scale_receipt");
  assert.equal(registerType(""), "unassigned");
});
test("test-only verified mapping preserves original fields and never invents a missing or negative net", () => {
  const previous = process.env.PUBLIC_APP_URL;
  try {
    process.env.PUBLIC_APP_URL = "https://test.sbconstruction.az";
    const settings = registerSettings(headers, POST_REGISTER_COUNT, 3, []);
    const plan = buildPlan({ ...settings, headers, kind: "detail", defaultType: null, totalUnit: null });
    const cells = [
      "1",
      "Tərəzi qəbzi",
      "19.12.2026",
      "09:11",
      "09:40",
      "Test",
      "00XX000",
      "Demo",
      "A",
      "B",
      "Sky Line",
      "Z",
      "Test",
      "200",
      "700",
      "500",
      "kq",
      "500",
      "Operator",
      "Sınaq",
    ];
    const v = classifyRow(plan, cells);
    assert.equal(v.op?.documentWeightKg, 500);
    assert.equal(v.op?.project, "Sky Line");
    assert.equal(v.op?.entryAt?.toISOString(), "2026-12-19T05:11:00.000Z");
    assert.match(v.op?.note ?? "", /Operator/);
    cells[1] = "";
    cells[15] = "-500";
    const noType = classifyRow(plan, cells);
    assert.equal(noType.op?.operationType, "unassigned");
    assert.equal(noType.op.netKg, null);
    assert.ok(noType.warnings.some((w) => w.code === "source_number"));
    cells[1] = "Tərəzi çəki";
    cells[15] = "";
    assert.equal(classifyRow(plan, cells).op?.netKg, null);
    process.env.PUBLIC_APP_URL = "http://localhost:5173";
    assert.equal(classifyRow(plan, cells).outcome, "error");
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = previous;
  }
});
