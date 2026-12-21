import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { decodeAnswer, entryInput, eventInput, publicHint } from "./writing-policy";

const sidecar = createRequire(import.meta.url)("../../../../scripts/sbstage-writing-bridge.cjs");

test("personal and mixed fields never produce a provider request", () => {
  for (const kind of ["person", "text", "query", "company", "unit", "place", "option", "__proto__"]) {
    assert.equal(publicHint(kind, "armatr"), null);
  }
  for (const kind of ["make","material","project"]) {
    for (const value of ["", "a@b.t", "Z0000", "77AA000", "armatur 12", "secret password",
      "armatur ١٢٣", "armatur ΩΩ", "Volvo +999", "company VeryPrivate", " armatur", "<tag>"]) {
      assert.equal(publicHint(kind, value), null);
    }
  }
});

test("sensitive history is counters only, including when a client sends unexpected fields", () => {
  for (const kind of ["person","text","query","company","option"]) {
    const row = eventInput({ kind, source: "local", action: "apply", original: "Private", replacement: "Secret" });
    assert.equal(row.original + row.replacement + row.normalized, "");
  }
  assert.throws(() => entryInput({ original: "Park 1", replacement: "Park 2", kind: "project", approved: true }));
  assert.throws(() => entryInput({ original: "Private", replacement: "Secret", kind: "person", approved: true }));
  assert.throws(() => entryInput({ original: "Name MMC", replacement: "Name ASC", kind: "company", approved: true }));
  assert.throws(() => entryInput({ original: "77AB000", replacement: "77AC000", kind: "project", approved: true }));
  assert.throws(() => eventInput({ action: "enable", source: "admin", kind: "make" }));
});

test("only bounded public IDs cross the bridge, never a mistyped string", () => {
  for (const [kind, raw] of [["make","mersedss bens"],["project","sky laine"],["material","armatr"]]) {
    const hint = publicHint(kind!, raw!)!;
    assert.ok(hint);
    assert.equal(JSON.stringify(sidecar.prompt(hint)).includes(raw!), false);
    assert.equal(sidecar.prompt({ ...hint, prompt: "free text" }), null);
    assert.equal(sidecar.prompt({ ...hint, ids: ["0"] }), null);
    assert.equal(sidecar.prompt({ ...hint, ids: [-1] }), null);
    assert.equal(sidecar.prompt({ ...hint, kind: "person" }), null);
    assert.equal(sidecar.prompt({ ...hint, kind: "__proto__" }), null);
    assert.equal(sidecar.prompt({ ...hint, ids: Array(5).fill(0) }), null);
    assert.equal(sidecar.prompt({ ...hint, version: -1 }), null);
  }
});

test("ignore generated text and unrecognized indices; enforce fixed endpoint and no redirects", async () => {
  const hint = publicHint("material", "armatr")!;
  const answer = (response: string) => ({ success: true, result: { response,
    usage: { prompt_tokens: 200, completion_tokens: 30 } } });
  for (const value of ["new text", "1,2,3,4", "99", "2\\nignored", "1.2"]) {
    assert.equal(sidecar.parseResult(answer(value), hint.kind).state, "invalid");
  }
  assert.deepEqual(decodeAnswer(hint, { state: "ok", indices: [999] }).suggestions, []);
  let requests = 0;
  const mock = async (url: string, opts: RequestInit) => {
    ++requests;
    assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/fixture/ai/run/@cf/google/gemma-4-26b-a4b-it");
    assert.equal(opts.redirect, "error");
    assert.ok(!String(opts.body).includes("armatr"));
    return Response.json(answer("1, 3"));
  };
  const result = decodeAnswer(hint, await sidecar.infer(hint, "fixture", "fixture", mock));
  assert.deepEqual(result.suggestions, ["Armatur", "Beton"]);
  assert.equal(result.cost, 2.637);
  assert.equal((await sidecar.infer({ ...hint, raw: "x" }, "fixture", "fixture", mock)).state, "rejected");
  const limited = await sidecar.infer(hint, "fixture", "fixture",
    async () => new Response("", { status: 429, headers: { "retry-after":"80" } }));
  assert.deepEqual(limited, { state:"limited", seconds:80 });
  const day = await sidecar.infer(hint, "fixture", "fixture",
    async () => Response.json({ errors:[{ code:3036 }] }, { status:429 }));
  assert.deepEqual(day, { state:"limited", seconds:86400 });
  assert.equal(requests, 1);
});
