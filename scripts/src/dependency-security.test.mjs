import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  LoginBody,
  ListRecordsQueryParams,
  ValidateImportBody,
} from "../../lib/api-zod/src/generated/api.ts";

// Resolve from the consuming packages to exercise the actual dependency graph.
const apiRequire = createRequire(new URL("../../artifacts/api-server/package.json", import.meta.url));
const panelRequire = createRequire(new URL("../../artifacts/seabreeze-panel/package.json", import.meta.url));
const excelRequire = createRequire(apiRequire.resolve("exceljs"));

test("Zod 4 generated validators preserve input validation and query defaults", () => {
  assert.equal(LoginBody.safeParse({ username: "operator", password: "example" }).success, true);
  assert.equal(LoginBody.safeParse({ username: "operator" }).success, false);
  assert.equal(ListRecordsQueryParams.parse({}).page, 1);
  assert.equal(ListRecordsQueryParams.parse({ page: "2" }).page, 2);
  assert.equal(ListRecordsQueryParams.safeParse({ page: "invalid" }).success, false);
  assert.equal(ValidateImportBody.safeParse({
    mapping: { "Plate": "plateNumber" },
  }).success, true);
  assert.equal(ValidateImportBody.safeParse({
    mapping: { "Plate": 123 },
  }).success, false);
});

test("form resolver handles both valid and invalid Zod 4 values", async () => {
  const { z } = panelRequire("zod");
  const { zodResolver } = panelRequire("@hookform/resolvers/zod");
  const resolver = zodResolver(z.object({ username: z.string().min(1) }));
  const options = { fields: {}, shouldUseNativeValidation: false };
  assert.deepEqual((await resolver({ username: "operator" }, {}, options)).errors, {});
  assert.ok((await resolver({ username: "" }, {}, options)).errors.username);
});

test("ExcelJS can write/read XLSX and create UUID-backed conditional formatting", async () => {
  const ExcelJS = apiRequire("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Records");
  sheet.addRow(["Plate", "Weight"]);
  sheet.addRow(["10-AA-123", 24500]);
  sheet.addConditionalFormatting({
    ref: "B2",
    rules: [{ type: "dataBar", minLength: 0, maxLength: 100,
      cfvo: [{ type: "min" }, { type: "max" }], color: { argb: "FF00FF00" } }],
  });
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(restored.getWorksheet("Records").getCell("A2").value, "10-AA-123");
  assert.equal(restored.getWorksheet("Records").getCell("B2").value, 24500);
  const { v4, v5 } = excelRequire("uuid");
  assert.match(v4(), /^[0-9a-f-]{36}$/);
  assert.throws(() => v5("test", v5.DNS, new Uint8Array(8)), RangeError);
});

test("legacy glob and archive consumers work with patched minimatch", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "dependency-security-"));
  try {
    await mkdir(path.join(dir, "nested"));
    await writeFile(path.join(dir, "nested", "record.txt"), "record");
    await writeFile(path.join(dir, "ignored.csv"), "ignored");
    const archiverRequire = createRequire(excelRequire.resolve("archiver"));
    const utilsRequire = createRequire(archiverRequire.resolve("archiver-utils"));
    const glob = utilsRequire("glob");
    assert.deepEqual(glob.sync("**/*.txt", { cwd: dir }), ["nested/record.txt"]);
    const readdirGlob = archiverRequire("readdir-glob");
    const matches = [];
    await new Promise((resolve, reject) => {
      readdirGlob(dir, { pattern: "**/*.txt", nodir: true })
        .on("match", (match) => matches.push(match.relative))
        .on("end", resolve).on("error", reject);
    });
    assert.deepEqual(matches, ["nested/record.txt"]);
    const archive = excelRequire("archiver")("zip");
    const chunks = [];
    archive.on("data", (chunk) => chunks.push(chunk));
    const complete = new Promise((resolve, reject) => {
      archive.on("end", resolve).on("error", reject);
    });
    archive.glob("**/*.txt", { cwd: dir });
    await archive.finalize();
    await complete;
    const zip = await excelRequire("unzipper").Open.buffer(Buffer.concat(chunks));
    assert.deepEqual(zip.files.map((file) => file.path), ["nested/record.txt"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
