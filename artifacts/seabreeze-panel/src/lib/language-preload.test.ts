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
