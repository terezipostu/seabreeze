import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prepareTestDatabase } from "@workspace/db/testing";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "catalog_names" });
const { pool } = await import("@workspace/db");
const { CatalogCache, resolveCompany, resolveProject, resolveProduct, resolveDriver } = await import("./catalogs");
after(async () => { await pool.end(); });

test("identical Azerbaijani names resolve to a single row, including overlapping imports", async () => {
  const lookups = [
    (cache?: InstanceType<typeof CatalogCache>) => resolveCompany(null, "İnşaat MMC", null, cache),
    (cache?: InstanceType<typeof CatalogCache>) => resolveProject(null, "Şimal", null, cache),
    (cache?: InstanceType<typeof CatalogCache>) => resolveProduct(null, "Çınqıl", null, null, cache),
  ];
  for (const lookup of lookups) {
    const records = await Promise.all(Array.from({ length: 5 }, () => lookup()));
    assert.ok(records[0]?.id);
    for (const record of records) assert.deepEqual(record, records[0]);
    assert.deepEqual(await lookup(), records[0]);
  }
  const driver = await resolveDriver(null, "Əli İsmayılov", null, null);
  assert.ok(driver?.id);
  assert.deepEqual(await resolveDriver(null, "Əli İsmayılov", null, null), driver);
  const cache = new CatalogCache();
  await cache.load();
  for (const lookup of lookups) assert.deepEqual(await lookup(cache), await lookup());
  assert.deepEqual(await resolveDriver(null, "Əli İsmayılov", null, null, cache), driver);
});
