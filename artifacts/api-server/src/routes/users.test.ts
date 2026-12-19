/**
 * User profiles (v2.6 §2–3) — the field rules and who may read or change what,
 * checked through the real HTTP routes against a dedicated test database
 * (`<db>_profiles_test`).
 *
 * Fixture accounts (inserted directly, the way accounts created before v2.6
 * look: a display name only, no first / last name, no job title, no number):
 *
 *   key    | username   | role        | fullName
 *   -------+------------+-------------+----------------
 *   admin  | t_admin    | admin       | Sistem Admini
 *   op     | t_operator | op_1c       | Operator Bir
 *   boss   | t_manager  | manager     | Rəhbər Şəxs
 *   root   | t_root     | super_admin | Texniki Sahib
 *
 * Everything else is created through the API by `admin` and the expected
 * values below are worked out by hand from the rules in `lib/profiles.ts`.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { request, type Server } from "node:http";
import bcrypt from "bcryptjs";
import { prepareTestDatabase } from "@workspace/db/testing";
import type { Role, User } from "@workspace/db";

process.env["DATABASE_URL"] = await prepareTestDatabase({ label: "profiles" });
process.env["LOG_LEVEL"] ??= "silent";
process.env["SESSION_SECRET"] ??= randomBytes(24).toString("hex");

const { db, pool, usersTable, userPhotosTable, activityLogTable } = await import("@workspace/db");
const { eq, and, desc } = await import("drizzle-orm");
const { default: app } = await import("../app");
const profiles = await import("../lib/profiles");
const { ROLE_PERMISSIONS } = await import("../lib/permissions");

type Key = "admin" | "op" | "boss" | "root";
const FIXTURE: { key: Key; username: string; role: Role; fullName: string }[] = [
  { key: "admin", username: "t_admin", role: "admin", fullName: "Sistem Admini" },
  { key: "op", username: "t_operator", role: "op_1c", fullName: "Operator Bir" },
  { key: "boss", username: "t_manager", role: "manager", fullName: "Rəhbər Şəxs" },
  { key: "root", username: "t_root", role: "super_admin", fullName: "Texniki Sahib" },
];

/** One throw-away password for every fixture account, generated per run. */
const PASSWORD = randomBytes(12).toString("hex");

const users = {} as Record<Key, User>;
const cookie = {} as Record<Key, string>;
let server: Server;
let base = "";

/** A complete 1×1 PNG (67 bytes) and the same bytes as the upload body. */
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;

type Reply = { status: number; headers: Headers; json: any; bytes: Buffer };

async function call(
  method: string,
  path: string,
  options: { as?: Key; body?: unknown } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (options.as) headers["cookie"] = cookie[options.as];
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  if ((res.headers.get("content-type") ?? "").includes("application/json")) json = JSON.parse(bytes.toString("utf8"));
  return { status: res.status, headers: res.headers, json, bytes };
}

/**
 * A conditional GET the way a browser cache revalidates. `fetch` cannot play
 * this part: once a caller sets `If-None-Match` itself, it adds
 * `Cache-Control: no-cache`, which correctly forces a full response.
 */
function revalidate(path: string, etag: string, as?: Key): Promise<{ status: number; length: number }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { "if-none-match": etag };
    if (as) headers["cookie"] = cookie[as];
    const req = request(`${base}${path}`, { method: "GET", headers }, (res) => {
      let length = 0;
      res.on("data", (chunk: Buffer) => (length += chunk.length));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, length }));
    });
    req.on("error", reject);
    req.end();
  });
}

async function login(key: Key): Promise<void> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: users[key].username, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `login ${key}`);
  const sid = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("sb_session="));
  assert.ok(sid, "session cookie");
  cookie[key] = sid;
}

before(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const rows = await db
    .insert(usersTable)
    .values(FIXTURE.map((u) => ({ username: u.username, fullName: u.fullName, role: u.role, passwordHash })))
    .returning();
  FIXTURE.forEach((u, i) => {
    users[u.key] = rows[i]!;
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const u of FIXTURE) await login(u.key);
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

describe("contact number", () => {
  test("common spellings are stored in one international form", () => {
    const accepted: [string, string][] = [
      ["+994501234567", "+994501234567"],
      ["+994 50 123 45 67", "+994501234567"],
      ["+994 (50) 123-45-67", "+994501234567"],
      ["+994 (050) 123-45-67", "+994501234567"], // trunk zero after the country code
      ["050 123 45 67", "+994501234567"], // national form
      ["0501234567", "+994501234567"],
      ["994501234567", "+994501234567"], // country code without the plus
      ["00994 50 123 45 67", "+994501234567"], // 00 instead of +
      ["+7 912 345-67-89", "+79123456789"],
      ["+1 (212) 555-0123", "+12125550123"],
      ["+44 20 7946 0958", "+442079460958"],
      ["  +90.532.123.45.67  ", "+905321234567"],
    ];
    for (const [input, expected] of accepted) assert.equal(profiles.normalizePhone(input), expected, input);
  });

  test("an empty value clears the number", () => {
    assert.equal(profiles.normalizePhone(""), null);
    assert.equal(profiles.normalizePhone("   "), null);
    assert.equal(profiles.normalizePhone(null), null);
    assert.equal(profiles.normalizePhone(undefined), null);
  });

  test("anything that is not a full international number is refused", () => {
    const rejected = [
      "5012345", // no country code, not the national form
      "501234567", // nine digits without the leading 0
      "+99450123456", // +994 with eight national digits
      "+9945012345678", // +994 with ten national digits
      "+0501234567", // country code cannot start with 0
      "+1234567", // seven digits
      "+1234567890123456", // sixteen digits
      "050-123-45-6x",
      "zəng et",
      "+",
      "+ ()",
      "50+1234567",
    ];
    for (const input of rejected) {
      assert.throws(() => profiles.normalizePhone(input), (err: any) => err.status === 400 && err.extra.field === "phone", input);
    }
  });
});

describe("name, job title and number rules", () => {
  const legacy = { fullName: "Sistem Admini", firstName: null, lastName: null, position: null, phone: null };

  test("an older account keeps its display name until both name parts are given", () => {
    assert.deepEqual(profiles.resolveProfileChanges(legacy, { position: "Departament rəhbəri" }), {
      set: { position: "Departament rəhbəri" },
      changed: ["vəzifə"],
    });
    assert.throws(() => profiles.resolveProfileChanges(legacy, { firstName: "Elçin" }), (err: any) => err.status === 400);
    assert.throws(() => profiles.resolveProfileChanges(legacy, { lastName: "Quliyev" }), (err: any) => err.status === 400);
    assert.throws(() => profiles.resolveProfileChanges(legacy, { firstName: "   ", lastName: "Quliyev" }), (err: any) => err.status === 400);
  });

  test("the display name becomes «ad soyad», with stray spaces removed", () => {
    assert.deepEqual(profiles.resolveProfileChanges(legacy, { firstName: "  Elçin ", lastName: " Quliyev   oğlu " }), {
      set: { firstName: "Elçin", lastName: "Quliyev oğlu", fullName: "Elçin Quliyev oğlu" },
      changed: ["ad və soyad"],
    });
  });

  test("a new account needs both name parts", () => {
    assert.throws(() => profiles.resolveProfileChanges(null, { firstName: "Elçin" }), (err: any) => err.status === 400);
    assert.deepEqual(profiles.resolveProfileChanges(null, { firstName: "Elçin", lastName: "Quliyev" }).set, {
      firstName: "Elçin",
      lastName: "Quliyev",
      fullName: "Elçin Quliyev",
    });
  });

  test("only real changes are reported; null or an empty text clears a value", () => {
    const current = { fullName: "Elçin Quliyev", firstName: "Elçin", lastName: "Quliyev", position: "Mühəndis", phone: "+994501234567" };
    assert.deepEqual(
      profiles.resolveProfileChanges(current, { firstName: "Elçin", lastName: "Quliyev", position: "Mühəndis", phone: "050 123 45 67" }),
      { set: {}, changed: [] },
    );
    assert.deepEqual(profiles.resolveProfileChanges(current, { lastName: "Quliyeva" }), {
      set: { firstName: "Elçin", lastName: "Quliyeva", fullName: "Elçin Quliyeva" },
      changed: ["ad və soyad"],
    });
    assert.deepEqual(profiles.resolveProfileChanges(current, { position: "", phone: null }), {
      set: { position: null, phone: null },
      changed: ["vəzifə", "əlaqə nömrəsi"],
    });
  });
});

describe("photo upload checks", () => {
  test("a small JPEG, PNG or WebP is accepted and typed by its bytes", () => {
    assert.deepEqual(profiles.decodePhotoDataUrl(PNG_DATA_URL), { mimeType: "image/png", data: PNG_BYTES });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    // declared as PNG, really a JPEG: the bytes decide
    assert.equal(profiles.decodePhotoDataUrl(`data:image/png;base64,${jpeg.toString("base64")}`).mimeType, "image/jpeg");
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x1a, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
    assert.equal(profiles.decodePhotoDataUrl(`data:image/webp;base64,${webp.toString("base64")}`).mimeType, "image/webp");
  });

  test("other content is refused", () => {
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>").toString("base64");
    const refused = [
      `data:image/svg+xml;base64,${svg}`, // type not allowed
      `data:image/png;base64,${svg}`, // allowed type declared, bytes are not an image
      `data:text/html;base64,${svg}`,
      PNG_BASE64, // not a data URL
      "data:image/png;base64,", // empty
      `data:image/png;base64,${PNG_BASE64}\n<script>`,
    ];
    for (const value of refused) {
      assert.throws(() => profiles.decodePhotoDataUrl(value), (err: any) => err.status === 400 && err.extra.field === "photo", value.slice(0, 40));
    }
  });

  test("the size limit is 256 KB of image bytes", () => {
    const head = Buffer.from([0xff, 0xd8, 0xff]);
    const atLimit = Buffer.concat([head, Buffer.alloc(profiles.PHOTO_MAX_BYTES - head.length)]);
    assert.equal(profiles.decodePhotoDataUrl(`data:image/jpeg;base64,${atLimit.toString("base64")}`).data.length, 262144);
    const over = Buffer.concat([atLimit, Buffer.alloc(1)]);
    assert.throws(() => profiles.decodePhotoDataUrl(`data:image/jpeg;base64,${over.toString("base64")}`), (err: any) => err.status === 400);
  });
});

describe("who may read and change profiles", () => {
  /** Created by admin in the first test; used by the following ones. */
  let ayselId = 0;

  test("Tərəzi roles read colleagues; the three field roles and the central staff have none", () => {
    for (const [role, list] of Object.entries(ROLE_PERMISSIONS)) {
      assert.equal(list.includes("profiles.view"), !["project_manager", "site_chief", "site_storekeeper", "chief_storekeeper", "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"].includes(role), role);
    }
  });

  test("profile password changes are closed and only administrators manage users", async () => {
    for (const [role, list] of Object.entries(ROLE_PERMISSIONS)) {
      assert.equal(list.includes("users.manage"), role === "admin" || role === "super_admin", role);
    }
    for (const { key } of FIXTURE) {
      const result = await call("POST", "/api/auth/password", { as: key, body: {} });
      assert.equal(result.status, 403, key);
    }
    for (const key of ["op", "boss"] as const) {
      const result = await call("PATCH", `/api/users/${users[key].id}`, { as: key, body: { password: randomBytes(12).toString("hex") } });
      assert.equal(result.status, 403, key);
    }
  });

  test("nothing is served without a session", async () => {
    const id = users.op.id;
    for (const [method, path] of [
      ["GET", "/api/users"],
      ["GET", `/api/users/${id}/profile`],
      ["GET", `/api/users/${id}/photo`],
      ["PUT", `/api/users/${id}/photo`],
      ["DELETE", `/api/users/${id}/photo`],
      ["PATCH", `/api/users/${id}`],
    ] as const) {
      const res = await call(method, path, method === "GET" || method === "DELETE" ? {} : { body: {} });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
  });

  test("Admin creates an account with a full profile", async () => {
    const res = await call("POST", "/api/users", {
      as: "admin",
      body: {
        username: "aysel.m",
        password: PASSWORD,
        firstName: " Aysel ",
        lastName: "Məmmədova",
        position: "Baş  mühasib",
        phone: "050 123 45 67",
        role: "op_excel",
      },
    });
    assert.equal(res.status, 201);
    ayselId = res.json.id;
    assert.deepEqual(
      { ...res.json, id: 0, createdAt: "", lastLoginAt: null },
      {
        id: 0,
        username: "aysel.m",
        botNumberId: null,
        botNumberName: null,
        language: "az",
        fullName: "Aysel Məmmədova",
        firstName: "Aysel",
        lastName: "Məmmədova",
        position: "Baş mühasib",
        phone: "+994501234567",
        photoVersion: null,
        role: "op_excel",
        isActive: true,
        // An account is bound to devices only when Admin turns the switch on.
        deviceApproval: false,
        deviceVerified: false,
        createdAt: "",
        lastLoginAt: null,
      },
    );
  });

  test("a wrong number or a missing name part creates nothing", async () => {
    const body = { username: "wrong.one", password: PASSWORD, firstName: "Səhv", lastName: "Nömrə", role: "op_excel" };
    const badPhone = await call("POST", "/api/users", { as: "admin", body: { ...body, phone: "12345" } });
    assert.equal(badPhone.status, 400);
    assert.equal(badPhone.json.field, "phone");
    assert.equal(badPhone.json.error, profiles.PHONE_ERROR);
    const noLastName = await call("POST", "/api/users", { as: "admin", body: { ...body, lastName: undefined } });
    assert.equal(noLastName.status, 400);
    const blankFirstName = await call("POST", "/api/users", { as: "admin", body: { ...body, firstName: "  " } });
    assert.equal(blankFirstName.status, 400);
    const rows = await db.select().from(usersTable).where(eq(usersTable.username, "wrong.one"));
    assert.equal(rows.length, 0);
  });

  test("an older account keeps its name when only the job title and number are filled", async () => {
    const res = await call("PATCH", `/api/users/${users.boss.id}`, {
      as: "admin",
      body: { position: "Layihə rəhbəri", phone: "+994 55 765 43 21" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.fullName, "Rəhbər Şəxs");
    assert.equal(res.json.firstName, null);
    assert.equal(res.json.lastName, null);
    assert.equal(res.json.position, "Layihə rəhbəri");
    assert.equal(res.json.phone, "+994557654321");

    const half = await call("PATCH", `/api/users/${users.boss.id}`, { as: "admin", body: { firstName: "Rəşad" } });
    assert.equal(half.status, 400);
    assert.equal(half.json.error, profiles.NAME_ERROR);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, users.boss.id));
    assert.equal(row!.fullName, "Rəhbər Şəxs");
  });

  test("the journal names what Admin changed, without the values", async () => {
    const [row] = await db
      .select()
      .from(activityLogTable)
      .where(and(eq(activityLogTable.action, "user.update"), eq(activityLogTable.entityId, users.boss.id)))
      .orderBy(desc(activityLogTable.id))
      .limit(1);
    assert.equal(row!.summary, "İstifadəçi dəyişdirildi: Rəhbər Şəxs — vəzifə, əlaqə nömrəsi");
    assert.deepEqual(row!.details, { changed: ["vəzifə", "əlaqə nömrəsi"] });
  });

  test("operators and managers cannot list accounts or change any profile", async () => {
    for (const as of ["op", "boss"] as const) {
      assert.equal((await call("GET", "/api/users", { as })).status, 403, `${as} list`);
      assert.equal((await call("PATCH", `/api/users/${ayselId}`, { as, body: { position: "Direktor" } })).status, 403, `${as} patch`);
      // not even their own
      assert.equal((await call("PATCH", `/api/users/${users[as].id}`, { as, body: { phone: "+994501112233" } })).status, 403, `${as} own patch`);
      assert.equal((await call("PUT", `/api/users/${users[as].id}/photo`, { as, body: { dataUrl: PNG_DATA_URL } })).status, 403, `${as} photo`);
      assert.equal((await call("DELETE", `/api/users/${ayselId}/photo`, { as })).status, 403, `${as} photo delete`);
    }
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, ayselId));
    assert.equal(row!.position, "Baş mühasib");
    assert.equal((await db.select().from(userPhotosTable)).length, 0);
  });

  test("any signed-in role reads a colleague's card — and only the card fields", async () => {
    const expected = {
      id: ayselId,
      fullName: "Aysel Məmmədova",
      firstName: "Aysel",
      lastName: "Məmmədova",
      position: "Baş mühasib",
      phone: "+994501234567",
      photoVersion: null,
      role: "op_excel",
      // The blue mark of the card; the card says nothing else about devices.
      deviceVerified: false,
    };
    for (const as of ["op", "boss", "admin", "root"] as const) {
      const res = await call("GET", `/api/users/${ayselId}/profile`, { as });
      assert.equal(res.status, 200, as);
      assert.deepEqual(res.json, expected, as); // no username, no isActive, no dates, no device list
    }
    const own = await call("GET", `/api/users/${users.op.id}/profile`, { as: "op" });
    assert.deepEqual(own.json, {
      id: users.op.id,
      fullName: "Operator Bir",
      firstName: null,
      lastName: null,
      position: null,
      phone: null,
      photoVersion: null,
      role: "op_1c",
      deviceVerified: false,
    });
    assert.equal((await call("GET", "/api/users/999999/profile", { as: "op" })).status, 404);
    assert.equal((await call("GET", "/api/users/abc/profile", { as: "op" })).status, 404);
  });

  test("a Super Admin account is not found by anyone else", async () => {
    const id = users.root.id;
    for (const as of ["op", "boss", "admin"] as const) {
      assert.equal((await call("GET", `/api/users/${id}/profile`, { as })).status, 404, `${as} profile`);
      assert.equal((await call("GET", `/api/users/${id}/photo`, { as })).status, 404, `${as} photo`);
    }
    assert.equal((await call("PATCH", `/api/users/${id}`, { as: "admin", body: { position: "x" } })).status, 404);
    assert.equal((await call("PUT", `/api/users/${id}/photo`, { as: "admin", body: { dataUrl: PNG_DATA_URL } })).status, 404);
    assert.equal((await call("DELETE", `/api/users/${id}/photo`, { as: "admin" })).status, 404);
    const listed = (await call("GET", "/api/users", { as: "admin" })).json.map((u: any) => u.username);
    assert.deepEqual(listed.sort(), ["aysel.m", "t_admin", "t_manager", "t_operator"]);

    const own = await call("GET", `/api/users/${id}/profile`, { as: "root" });
    assert.equal(own.status, 200);
    assert.equal(own.json.fullName, "Texniki Sahib");
    // Super Admin edits stay out of the journal (existing rule)
    const edit = await call("PATCH", `/api/users/${id}`, { as: "root", body: { firstName: "Texniki", lastName: "Sahib", position: "Sistem sahibi" } });
    assert.equal(edit.status, 200);
    const logged = await db.select().from(activityLogTable).where(and(eq(activityLogTable.action, "user.update"), eq(activityLogTable.entityId, id)));
    assert.equal(logged.length, 0);
  });

  test("the photo goes in through Admin only and comes out for signed-in users only", async () => {
    const refused = await call("PUT", `/api/users/${ayselId}/photo`, { as: "admin", body: { dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" } });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.error, profiles.PHOTO_TYPE_ERROR);
    assert.equal((await call("GET", `/api/users/${ayselId}/photo`, { as: "op" })).status, 404); // nothing stored yet

    const saved = await call("PUT", `/api/users/${ayselId}/photo`, { as: "admin", body: { dataUrl: PNG_DATA_URL } });
    assert.equal(saved.status, 200);
    const version = saved.json.photoVersion as string;
    assert.match(version, /^\d{13}$/);
    assert.equal((await call("GET", `/api/users/${ayselId}/profile`, { as: "boss" })).json.photoVersion, version);

    const photo = await call("GET", `/api/users/${ayselId}/photo?v=${version}`, { as: "op" });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get("content-type"), "image/png");
    assert.equal(photo.headers.get("cache-control"), "private, no-cache");
    assert.equal(photo.headers.get("x-content-type-options"), "nosniff");
    assert.equal(photo.headers.get("etag"), `"${ayselId}-${version}"`);
    assert.ok(photo.bytes.equals(PNG_BYTES));

    // the browser's revalidation: no bytes again, but still behind the session check
    const etag = `"${ayselId}-${version}"`;
    assert.deepEqual(await revalidate(`/api/users/${ayselId}/photo?v=${version}`, etag, "op"), { status: 304, length: 0 });
    assert.equal((await revalidate(`/api/users/${ayselId}/photo?v=${version}`, etag)).status, 401);
    assert.equal((await revalidate(`/api/users/${ayselId}/photo?v=${version}`, '"stale"', "op")).length, PNG_BYTES.length);

    const removed = await call("DELETE", `/api/users/${ayselId}/photo`, { as: "admin" });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.photoVersion, null);
    assert.equal((await call("GET", `/api/users/${ayselId}/photo`, { as: "op" })).status, 404);
    assert.equal((await db.select().from(userPhotosTable)).length, 0);
  });

  test("the signed-in user's own profile fields arrive with the session", async () => {
    const me = await call("GET", "/api/auth/me", { as: "boss" });
    assert.equal(me.status, 200);
    assert.deepEqual(
      { fullName: me.json.user.fullName, firstName: me.json.user.firstName, lastName: me.json.user.lastName, position: me.json.user.position, phone: me.json.user.phone, photoVersion: me.json.user.photoVersion, role: me.json.user.role },
      { fullName: "Rəhbər Şəxs", firstName: null, lastName: null, position: "Layihə rəhbəri", phone: "+994557654321", photoVersion: null, role: "manager" },
    );
    assert.ok(me.json.permissions.includes("profiles.view"));
  });

  test("a deactivated colleague's card stays readable; the name parts replace the old display name", async () => {
    const res = await call("PATCH", `/api/users/${users.op.id}`, { as: "admin", body: { firstName: "Orxan", lastName: "Əliyev", isActive: false } });
    assert.equal(res.status, 200);
    assert.equal(res.json.fullName, "Orxan Əliyev");
    assert.equal(res.json.isActive, false);
    const card = await call("GET", `/api/users/${users.op.id}/profile`, { as: "boss" });
    assert.equal(card.status, 200);
    assert.equal(card.json.fullName, "Orxan Əliyev");
    // the deactivated account itself is signed out
    assert.equal((await call("GET", `/api/users/${ayselId}/profile`, { as: "op" })).status, 401);
  });
});
