import assert from "node:assert/strict";
import { test } from "node:test";
import { mobileLinks } from "./mobile-links";

const links = (...paths: string[]) => paths.map(href => ({ href }));

test("mobile scale shortcuts keep the profile's reports or on-site link", () => {
  const menu = links("/daily", "/records", "/on-site", "/", "/reports", "/devices");
  assert.deepEqual(mobileLinks("scale", menu), links("/", "/records", "/reports"));
  assert.deepEqual(mobileLinks("scale", menu.filter(n => n.href !== "/reports")), links("/", "/records", "/on-site"));
  assert.deepEqual(mobileLinks("scale", links("/records")), links("/records"));
});

test("shortcuts never invent links, substitute a parent report, or cross departments", () => {
  const menu = links("/dasinma/novbeler", "/dasinma/hesabatlar", "/anbar", "/neqliyyat/texnika", "/records");
  assert.deepEqual(mobileLinks("hauling", menu), links("/dasinma/novbeler"));
  assert.deepEqual(mobileLinks("warehouse", menu), links("/anbar"));
  assert.deepEqual(mobileLinks("transport", menu), links("/neqliyyat/texnika"));
  assert.deepEqual(mobileLinks("scale", []), []);
  assert.deepEqual(mobileLinks(null, menu), []);
});
