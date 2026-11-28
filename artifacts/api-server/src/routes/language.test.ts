/** Real HTTP boundary: language preference, errors, catalogue, export and journal. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { prepareTestDatabase } from "@workspace/db/testing";
import { ROUTE_FIELDS } from "../lib/i18n/response";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "language" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");
const { db, pool, usersTable, activityLogTable } = await import("@workspace/db");
const { eq } = await import("drizzle-orm");
const { default: app } = await import("../app");
const { default: router } = await import("./index");
let server: Server;
let base = "";
let cookie = "";
let userId = 0;
const password = randomBytes(18).toString("hex");

async function call(path: string, options: { method?: string; body?: unknown; language?: string; anonymous?: boolean; raw?: string } = {}) {
  const headers: Record<string, string> = {};
  if (!options.anonymous) headers.cookie = cookie;
  if (options.language !== undefined) headers["x-language"] = options.language;
  if (options.body !== undefined || options.raw !== undefined) headers["content-type"] = "application/json";
  return fetch(`${base}/api${path}`, {
    method: options.method ?? "GET", headers,
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
}

before(async () => {
  const [user] = await db.insert(usersTable).values({ username: "language_root", fullName: "Dil yoxlaması", role: "super_admin", passwordHash: await bcrypt.hash(password, 4) }).returning();
  userId = user!.id;
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await call("/auth/login", { method: "POST", body: { username: "language_root", password } });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test("header selects the language of authentication errors and malformed bodies", async () => {
  for (const [language, error] of [["ru", "Требуется вход"], ["az", "Giriş tələb olunur"], ["en", "Giriş tələb olunur"]]) {
    const res = await call("/auth/me", { anonymous: true, language });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error });
    assert.match(res.headers.get("vary") ?? "", /X-Language/i);
  }
  const bad = await call("/auth/login", { method: "POST", raw: "{", language: "ru", anonymous: true });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: "Неверный запрос" });
  const big = await call("/auth/login", { method: "POST", body: { value: "x".repeat(2_100_000) }, language: "ru", anonymous: true });
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: "Отправленные данные слишком велики" });
});

test("language is stored on the account, returned with the session, and overridden only by a valid header", async () => {
  const beforeRows = await db.select().from(activityLogTable);
  const set = await call("/auth/language", { method: "PUT", body: { language: "ru" } });
  assert.equal(set.status, 204);
  assert.equal((await db.select().from(usersTable).where(eq(usersTable.id, userId)))[0]!.language, "ru");
  const me = await (await call("/auth/me")).json() as { user: { language: string } };
  assert.equal(me.user.language, "ru");
  for (const [header, expected] of [[undefined, "ru"], ["az", "az"], ["en", "ru"], [" RU ", "ru"]] as const) {
    const meta = await (await call("/meta", { language: header })).json() as { language: string; operationTypes: { key: string; label: string }[]; exportColumns: string[] };
    assert.equal(meta.language, expected);
    assert.equal(meta.operationTypes.find((x) => x.key === "scale")!.label, expected === "ru" ? "Взвешивание" : "Tərəzi çəkisi");
    assert.ok(meta.exportColumns.some((x) => /[əƏıİöÖüÜşŞçÇğĞ]/.test(x)), "export columns remain AZ");
  }
  const invalid = await call("/auth/language", { method: "PUT", body: { language: "en" } });
  assert.equal(invalid.status, 400);
  assert.ok(!/[əƏıİöÖüÜşŞçÇğĞ]/.test((await invalid.json() as { error: string }).error));
  assert.deepEqual(await db.select().from(activityLogTable), beforeRows, "changing language is not an action on the business data");
});

test("reset lists are Russian, while an Excel requested in Russian and stored journal text remain Azerbaijani", async () => {
  const resetRes = await call("/system/initial-reset", { language: "ru" });
  assert.equal(resetRes.status, 200);
  const reset = await resetRes.json() as { removes: { label: string }[]; keeps: { label: string }[] };
  for (const item of [...reset.removes, ...reset.keeps]) {
    assert.match(item.label, /[А-Яа-яЁё]/, item.label);
    assert.ok(!/[əƏıİöÖüÜşŞçÇğĞ]/.test(item.label), item.label);
  }
  const file = await call("/reports/scale/export?kind=period&dateFrom=2026-11-01&dateTo=2026-11-21", { language: "ru" });
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-type") ?? "", /spreadsheetml/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()) as never);
  const words: string[] = [];
  workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => words.push(cell.text))));
  assert.ok(words.some((x) => /[əƏıİöÖüÜşŞçÇğĞ]/.test(x)));
  assert.ok(!words.some((x) => /[А-Яа-яЁё]/.test(x)), "no Russian wording in company document");
  await db.insert(activityLogTable).values({ action: "test.language", entityType: "system", summary: "Giriş tələb olunur", actorName: "Yoxlama" });
  const journal = await (await call("/activity?search=Giri%C5%9F", { language: "ru" })).json() as { items: { summary: string }[] };
  assert.ok(journal.items.some((x: { summary: string }) => x.summary === "Giriş tələb olunur"));
});

test("every translated route still exists in the Express router", () => {
  const routes = new Set<string>();
  const walk = (stack: any[]) => {
    for (const layer of stack) {
      if (layer.route) for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled) routes.add(`${method.toUpperCase()} ${layer.route.path}`);
      }
      if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk((router as any).stack);
  assert.deepEqual(Object.keys(ROUTE_FIELDS).filter((route) => !routes.has(route)), []);
});
