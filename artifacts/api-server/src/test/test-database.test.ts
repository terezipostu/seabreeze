import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { assertSafeTestDatabase, resolveTestDatabaseUrl, sameDatabase } from "@workspace/db/testing";

const APP = "postgresql://app:secret@db.internal:5432/seabreeze?sslmode=require";

describe("test database guard (the preview database must never be dropped)", () => {
  test("without TEST_DATABASE_URL the test database is <db>_test on the same server", () => {
    const { url, appDatabase } = resolveTestDatabaseUrl({ DATABASE_URL: APP });
    assert.equal(url.pathname, "/seabreeze_test");
    assert.equal(url.host, "db.internal:5432");
    assert.equal(appDatabase?.pathname, "/seabreeze");
    assert.doesNotThrow(() => assertSafeTestDatabase(url, appDatabase));
  });

  test("an explicit TEST_DATABASE_URL must end in _test", () => {
    const { url, appDatabase } = resolveTestDatabaseUrl({ DATABASE_URL: APP, TEST_DATABASE_URL: "postgresql://x:y@other:5432/seabreeze" });
    assert.throws(() => assertSafeTestDatabase(url, appDatabase), /_test/);
  });

  test("an explicit TEST_DATABASE_URL may not point at the application's database, whatever the credentials or options", () => {
    for (const same of [
      "postgresql://app:secret@db.internal:5432/seabreeze_test",
      "postgresql://other:pw@DB.INTERNAL/seabreeze_test?sslmode=disable",
      "postgres://db.internal:5432/seabreeze_test",
    ]) {
      const app = `postgresql://app:secret@db.internal/seabreeze_test`;
      const { url, appDatabase } = resolveTestDatabaseUrl({ DATABASE_URL: app, TEST_DATABASE_URL: same });
      assert.ok(sameDatabase(url, appDatabase!), same);
      assert.throws(() => assertSafeTestDatabase(url, appDatabase), /eyni ola bilməz/, same);
    }
  });

  test("a different database name or server is accepted", () => {
    for (const other of [
      "postgresql://app:secret@db.internal:5432/seabreeze_ci_test",
      "postgresql://app:secret@db.internal:5433/seabreeze_test",
      "postgresql://app:secret@ci-db:5432/seabreeze_test",
    ]) {
      const { url, appDatabase } = resolveTestDatabaseUrl({ DATABASE_URL: `postgresql://app:secret@db.internal/seabreeze_test`, TEST_DATABASE_URL: other });
      assert.doesNotThrow(() => assertSafeTestDatabase(url, appDatabase), other);
    }
  });

  test("with neither variable set there is nothing to run against", () => {
    assert.throws(() => resolveTestDatabaseUrl({}), /DATABASE_URL/);
  });

  test("a label gives every test file its own database, still ending in _test", () => {
    const derived = resolveTestDatabaseUrl({ DATABASE_URL: APP }, { label: "records" });
    assert.equal(derived.url.pathname, "/seabreeze_records_test");
    assert.doesNotThrow(() => assertSafeTestDatabase(derived.url, derived.appDatabase));

    const explicit = resolveTestDatabaseUrl({ DATABASE_URL: APP, TEST_DATABASE_URL: "postgresql://x:y@ci-db:5432/ci_test" }, { label: "records" });
    assert.equal(explicit.url.pathname, "/ci_records_test");
    assert.equal(explicit.url.host, "ci-db:5432");

    // An explicit target without the suffix is not silently repaired into a safe-looking name.
    const unsafe = resolveTestDatabaseUrl({ DATABASE_URL: APP, TEST_DATABASE_URL: "postgresql://x:y@ci-db:5432/ci" }, { label: "records" });
    assert.equal(unsafe.url.pathname, "/ci_records");
    assert.throws(() => assertSafeTestDatabase(unsafe.url, unsafe.appDatabase), /_test/);

    assert.throws(() => resolveTestDatabaseUrl({ DATABASE_URL: APP }, { label: "records;drop" }), /etiketi/);
  });
});
