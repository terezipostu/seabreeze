import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getListHaulingReceiptsUrl, getGetHaulingReportUrl, getExportHaulingReportUrl,
  getListHaulingShiftsUrl, getListContractorReportRowsUrl, getExportContractorReportRowsUrl,
} from "@workspace/api-client-react";
import { buildQuery } from "./filter-query";
import { dashboardPointFiltersActive } from "./dashboard-points";

test("hauling UI, report links and exports preserve each exact selection", () => {
  const filters = { point: ["Ada", "A, B"], project: ["Qala & Qum", "Şəhər"], transportType: ["Qum", "Skala"] };
  const report = { kind: "history" as const, ...filters };
  const receipts = { ...filters, source: ["excel" as const, "live" as const] };
  const rows = { contractor: ["AB", "CD"], category: ["X", "Y"], project: filters.project };
  const shifts = { point: filters.point, status: ["closed" as const, "open" as const] };
  for (const [url, expected] of [
    [getListHaulingReceiptsUrl(receipts), buildQuery(receipts)],
    [getGetHaulingReportUrl(report), buildQuery(report)],
    [getExportHaulingReportUrl(report), buildQuery(report)],
    [getListContractorReportRowsUrl(rows), buildQuery(rows)],
    [getExportContractorReportRowsUrl(rows), buildQuery(rows)],
    [getListHaulingShiftsUrl(shifts), buildQuery(shifts)],
  ] as const) assert.equal(new URL(url, "https://example.test").search, expected);
  assert.deepEqual(new URLSearchParams(buildQuery(filters)).getAll("point"), filters.point);
  assert.deepEqual(new URLSearchParams(buildQuery({ filterSource: receipts.source })).getAll("filterSource"), receipts.source);
});

test("cleared selections leave no restriction on cards or export", () => {
  const empty = { point: [], project: [], transportType: [] };
  assert.equal(buildQuery({ ...empty, source: undefined, plate: "" }), "");
  assert.equal(dashboardPointFiltersActive("today", empty), false);
  assert.equal(dashboardPointFiltersActive("today", { ...empty, point: ["Ada", "Aypara"] }), true);
});
