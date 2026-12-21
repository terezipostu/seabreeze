import { test } from "node:test";
import assert from "node:assert/strict";
import { advise, settledLabel, type WritingKind } from "./writing";
import { correctionEvent, suggestionAllowed, WritingSession } from "./writing/hybrid";
import { templateIndex } from "./registration-template-search";

const sample = [
  { kind: "make", original: "meqa t", replacement: "Mega T" },
  { kind: "material", original: "kepenk", replacement: "Kəpənək" },
  { kind: "material", original: "aktiv maddə", replacement: "Aktiv maddə" },
  { kind: "project", original: "Qəsəbə 4", replacement: "Qəsəbə 5" },
  { kind: "company", original: "Dəniz MMC", replacement: "Dəniz ASC" },
  { kind: "person", original: "test", replacement: "Test" },
  { id: 221, kind: "company", original: "Gemici", replacement: "Gəmiçi" },
];

function panel() {
  let up = true;
  const calls: { path: string; data: unknown }[] = [];
  const prefs = { enabled: true, external: true, entries: sample };
  const session = new WritingSession(async <T>(path: string, _signal: AbortSignal, data?: unknown) => {
    calls.push({ path, data });
    if (path.endsWith("/dictionary")) return prefs as T;
    if (path.endsWith("/events")) return { ok: true } as T;
    return { source: "external", suggestions: ["Cement 5", "Sement", "Sement", "Sement A", "Sement B", "Sement C"] } as T;
  }, () => up);
  return { session, calls, prefs, offline: () => { up = false; } };
}

test("approved terms stay local and category-specific after the connection goes down", async () => {
  const { session, offline, calls } = panel();
  await session.refresh();
  offline();
  assert.equal(session.lookup("make", "Meqa   T")?.value, "Mega T");
  assert.equal(session.lookup("company", "meqa t"), undefined);
  assert.equal(session.lookup("material", "KEPENK")?.value, "Kəpənək");
  assert.deepEqual(session.lookup("material", "kepnek", true), { value: "kepnek", suggestions: ["Kəpənək"] });
  const approved = session.lookup("company", "Gemici");
  assert.equal(approved?.entryId, 221);
  assert.deepEqual(correctionEvent("company", "Gemici", "Gəmiçi", "learned", "apply", approved?.entryId),
    { kind: "company", source: "learned", action: "apply", entryId: 221 });
  assert.equal(session.lookup("person", "test"), undefined);
  assert.equal(session.lookup("project", "Qəsəbə 4"), undefined);
  assert.equal(session.lookup("company", "Dəniz MMC"), undefined);
  assert.equal(session.suggest("material", "semnet"), undefined);
  session.track(correctionEvent("material", "kepenk", "Kəpənək", "learned", "apply"));
  await session.refresh();
  assert.equal(session.lookup("material", "Kepenk")?.value, "Kəpənək");
  assert.equal(calls.length, 1);
  session.close();
  assert.equal(session.lookup("material", "Kepenk"), undefined);
});

test("only structured label fields may request help and identities never enter usage reports", () => {
  for (const kind of ["company", "person", "query", "option", "text"] as const) {
    assert.equal(suggestionAllowed(kind, "Private"), false);
    for (const action of ["apply", "accept", "undo"] as const) {
      assert.deepEqual(correctionEvent(kind, "Original", "Corrected", "learned", action),
        { kind, action, source: "learned" });
    }
  }
  for (const text of ["10-AA-111", "12345", "a@b.az", "+994123456789", "۱۲۳", "12.40 AZN",
    "12:35", "password: secret", "token test", "api key", "пароль поле", "privateTokenHere", "Beton 5/10", "http://example.az", "x".repeat(180)]) {
    for (const kind of ["project", "make", "material"] as const) assert.equal(suggestionAllowed(kind, text), false);
  }
  assert.deepEqual(correctionEvent("material", "semeent", "Sement", "external", "accept"),
    { kind: "material", original: "semeent", replacement: "Sement", source: "external", action: "accept" });
});

test("in-flight suggestions are deduplicated, limited to three, and never change a number", async () => {
  const { session, prefs, calls } = panel();
  await session.refresh();
  const a = session.suggest("material", "smmnt");
  const b = session.suggest("material", "Smmnt");
  assert.equal(a, b);
  assert.deepEqual(await a, { source: "external", suggestions: ["Sement", "Sement A", "Sement B"] });
  assert.equal(session.suggest("material", "smmnt"), a);
  assert.equal(calls.length, 2);
  prefs.external = false;
  await session.refresh();
  assert.equal(session.suggest("material", "smment"), undefined);
  assert.equal(session.lookup("material", "kepenk")?.value, "Kəpənək");
  prefs.enabled = false;
  await session.refresh();
  assert.equal(session.lookup("material", "kepenk"), undefined);
  session.close();
});

test("late responses after logout are ignored, failed provider calls do not block editing", async () => {
  let complete!: (data: unknown) => void;
  const session = new WritingSession(async <T>(path: string) => {
    if (path.endsWith("/dictionary")) return { enabled: true, external: true, entries: sample } as T;
    return new Promise<T>(resolve => { complete = data => resolve(data as T); });
  }, () => true);
  await session.refresh();
  const stale = session.suggest("make", "libherr");
  assert.ok(stale);
  session.close();
  complete({ source: "external", suggestions: ["Liebherr"] });
  assert.equal(await stale, undefined);
  const failed = new WritingSession(async <T>(path: string) => {
    if (path.endsWith("/dictionary")) return { enabled: true, external: true, entries: sample } as T;
    throw new Error("Quota");
  }, () => true);
  await failed.refresh();
  assert.equal(await failed.suggest("make", "libherr"), undefined);
  assert.equal(failed.lookup("make", "meqa t")?.value, "Mega T");
  failed.close();
});

test("a failed request is retried after a short pause, completed replies stay deduplicated", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1700000000000 });
  let calls = 0;
  const session = new WritingSession(async <T>(path: string) => {
    if (path.endsWith("/dictionary")) return { enabled: true, external: true, entries: [] } as T;
    calls++;
    if (calls === 1) throw new Error("temporary outage");
    if (calls === 2) return { source: "local", suggestions: [] } as T;
    return { source: "external", suggestions: ["Rixos Hotel"] } as T;
  }, () => true);
  await session.refresh();
  const query = () => session.suggest("project", "Riksos Hotl");
  for (const expected of [1, 2]) {
    const first = query();
    assert.equal(await first, undefined);
    t.mock.timers.tick(59000);
    assert.equal(query(), first);
    assert.equal(calls, expected);
    t.mock.timers.tick(1000);
  }
  const success = query();
  assert.deepEqual(await success, { source: "external", suggestions: ["Rixos Hotel"] });
  t.mock.timers.tick(90000);
  assert.equal(query(), success);
  assert.equal(calls, 3);
  session.close();
});

test("batched counters never exceed 20 events per request", async () => {
  const { session, calls } = panel();
  await session.refresh();
  for (let i = 0; i < 42; i++) session.track(correctionEvent("text", "text", "Text", "local", "apply"));
  session.flush();
  assert.deepEqual(calls.slice(1).map(c => (c.data as { events: object[] }).events.length), [20, 20, 2]);
  session.close();
});

test("known exact labels, uncertain names and separate casinos", () => {
  assert.equal(settledLabel("make", "Kamaz"), true);
  assert.equal(settledLabel("material", "Xan", templateIndex(["Xan"], [], "products")), true);
  assert.equal(settledLabel("project", "skyline"), true);
  for (const [kind, raw, expected] of [
    ["project", "miami residens", "Miami Residence"], ["project", "caspian mayer", "Caspian Mayr"],
    ["project", "Sky Line", "Skyline"], ["project", "HALFMOON KAZINO", "Halfmoon Casino"],
    ["project", "kazino", "Royale Casino"], ["company", "baku still", "Baku Steel Company"],
    ["make", "mersedes bens", "Mercedes-Benz"], ["project", "merkezi anbar", "Mərkəzi anbar"],
    ["company", "merkezi anbar", "Mərkəzi anbar"],
  ] as const) assert.equal(advise(kind, raw).value, expected);
  for (const [kind, raw] of [
    ["company", "Baku Steep Company"], ["project", "Palm Reach"], ["project", "Park Residence"],
  ] as [WritingKind, string][]) {
    const decision = advise(kind, raw);
    assert.equal(decision.value, raw);
    assert.ok(decision.suggestions.length > 0 && decision.suggestions.length <= 3);
  }
});

test("approved aliases and their replacement forms stay stable while official project numbers remain protected", async () => {
  const entries = [
    { id: 51, kind: "company", original: "baku still", replacement: "Baku Polad" },
    { id: 52, kind: "material", original: "semeent", replacement: "Sement Pro" },
    { id: 53, kind: "project", original: "Palm Reach", replacement: "Palm Arch" },
    { id: 54, kind: "project", original: "Sky Line", replacement: "Other" },
    { id: 55, kind: "project", original: "Halfmoon Casino", replacement: "Royale Casino" },
    { id: 56, kind: "project", original: "Caspian Mayer", replacement: "CaspiMayr" },
  ];
  const session = new WritingSession(async <T>() => ({ enabled: true, external: false, entries }) as T, () => true);
  await session.refresh();
  assert.equal(session.lookup("company", "Baku   Still")?.value, "Baku Polad");
  assert.equal(session.lookup("material", "semeent")?.value, "Sement Pro");
  assert.equal(session.lookup("project", "palm reach")?.value, "Palm Arch");
  assert.equal(session.lookup("company", "baku polad")?.value, "Baku Polad");
  assert.equal(session.lookup("material", "Sement Pro")?.value, "Sement Pro");
  for (const raw of ["Sky Line", "Halfmoon Casino", "caspian mayer"]) assert.equal(session.lookup("project", raw), undefined);
  entries.splice(0, 1);
  await session.refresh();
  assert.equal(session.lookup("company", "baku still"), undefined);
  assert.equal(session.lookup("company", "baku polad"), undefined);
  session.close();
});
