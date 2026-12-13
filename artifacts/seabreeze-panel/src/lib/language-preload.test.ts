import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { languagePreload } from "../../sw/language-preload";

test("the build hints only the selected dictionary and respects an installation subpath", () => {
  const plugin = languagePreload();
  plugin.configResolved({ base: "/panel/" });
  const bundle = {
    a: { type: "chunk", name: "lang-az", fileName: "assets/lang-az-aa.js" },
    b: { type: "chunk", name: "lang-ru", fileName: "assets/lang-ru-bb.js" },
  };
  const hint = plugin.transformIndexHtml.handler("", { bundle })[0];
  for (const stored of ["ru", "az", "other", null]) {
    const links: { rel: string; href: string }[] = [];
    runInNewContext(hint.children, {
      localStorage: { getItem(key: string) {
        if (stored === null) throw new Error("storage blocked");
        assert.equal(key, "sb.lang");
        return stored;
      } },
      document: { createElement: () => ({}), head: { append: link => links.push(link) } },
    });
    assert.equal(links.length, 1);
    assert.equal(links[0].rel, "modulepreload");
    assert.equal(links[0].href, stored === "ru" ? "/panel/assets/lang-ru-bb.js" : "/panel/assets/lang-az-aa.js");
  }
  assert.equal(plugin.transformIndexHtml.handler("", { bundle: {} }), undefined);
});

function entryLinks(path: string, department: string | null, options: {
  hidden?: boolean; offline?: boolean; saveData?: boolean; network?: string; picker?: boolean;
} = {}) {
  const plugin = languagePreload();
  plugin.configResolved({ base: "/panel/" });
  const chunk = (name: string, source = "", imports: string[] = []) => ({
    type: "chunk", name, fileName: name + ".js", modules: { [source]: {} }, imports,
  });
  const bundle = {
    "entry.js": { ...chunk("entry", "", ["react.js", "early-session.js"]), isEntry: true },
    "react.js": chunk("react"),
    "early-session.js": chunk("early-session"),
    "az.js": chunk("lang-az"), "ru.js": chunk("lang-ru"),
    "login.js": chunk("login"), "picker.js": chunk("language-picker"),
    "SignedIn.js": chunk("SignedIn", "", ["entry.js", "react.js"]),
    ...Object.fromEntries(["pages/home", "dasinma/app", "anbar/app", "neqliyyat/app"].map((source, i) => [
      "page" + i + ".js", {
        ...chunk("app", "C:\\panel\\src\\" + source.replace("/", "\\") + ".tsx", ["SignedIn.js", "react.js"]),
        fileName: "page" + i + ".js", dynamicImports: ["form.js"],
      },
    ])),
    "form.js": chunk("form"),
  };
  const hint = plugin.transformIndexHtml.handler("", { bundle }).find(tag => tag.children);
  const links: string[] = [];
  let onSession: (() => void) | undefined;
  let onHome: ((event: { detail: string }) => void) | undefined;
  runInNewContext(hint.children, {
    location: { pathname: "/panel/" + path },
    navigator: { onLine: !options.offline, connection: { saveData: options.saveData, effectiveType: options.network } },
    localStorage: { getItem: () => "ru" },
    sessionStorage: {
      getItem: (key: string) => key === "sb.department" ? department : options.picker ? "1" : null,
      removeItem: () => undefined,
    },
    document: {
      hidden: options.hidden,
      addEventListener(name: string, listener: () => void) {
        if (name === "sb:prepare-home") onHome = listener;
        else {
          assert.equal(name, "sb:entry-request");
          onSession = listener;
        }
      },
      createElement: () => ({}),
      head: { append: ({ href }: { href: string }) => links.push(href) },
    },
  });
  const initial = [...links];
  onSession?.();
  return { initial, links, prepare: (detail: string) => onHome?.({ detail }) };
}

test("route hints wait for session startup and only follow the exact home's static imports", () => {
  for (const [i, [department, path]] of [
    ["scale", ""], ["hauling", "dasinma/"], ["warehouse", "anbar"], ["transport", "neqliyyat"],
  ].entries()) {
    const { initial, links } = entryLinks(path, department);
    assert.deepEqual(initial, ["/panel/lang-ru.js"]);
    assert.deepEqual(links, [...initial, "/panel/page" + i + ".js", "/panel/SignedIn.js"]);
  }
  assert.deepEqual(entryLinks("", null).links, ["/panel/lang-ru.js", "/panel/login.js", "/panel/language-picker.js"]);
  assert.deepEqual(entryLinks("", null, { picker: true }).links, ["/panel/lang-ru.js", "/panel/SignedIn.js", "/panel/language-picker.js"]);
});

test("skip route hints for deep links, mismatched homes, hidden tabs and limited connections", () => {
  for (const [path, department] of [
    ["anbar/cargo", "warehouse"], ["anbar", "hauling"], ["", "unknown"], ["tv", null], ["bot-form/sample", null],
  ]) assert.deepEqual(entryLinks(path, department).links, ["/panel/lang-ru.js"]);
  for (const options of [{ hidden: true }, { offline: true }, { saveData: true }, { network: "slow-2g" }]) {
    assert.deepEqual(entryLinks("", null, options).links, ["/panel/lang-ru.js"]);
    assert.deepEqual(entryLinks("anbar", "warehouse", options).links, ["/panel/lang-ru.js"]);
  }
});


test("preparing another home reuses shared imports and cannot supply a URL", () => {
  const { links, prepare } = entryLinks("anbar", "warehouse");
  prepare("scale");
  prepare("warehouse");
  prepare("scale");
  prepare("/api/auth/me");
  assert.deepEqual(links, ["/panel/lang-ru.js", "/panel/page2.js", "/panel/SignedIn.js", "/panel/page0.js"]);
});
