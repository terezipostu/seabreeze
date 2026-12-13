import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toast, useToast, useToasts } from "./use-toast";

function Viewport() {
  const messages = useToasts();
  return messages.map(message => String(message.title) + (message.open ? " open" : " closed")).join(",");
}
const read = () => renderToStaticMarkup(createElement(Viewport));

test("only the viewport reads messages and old close callbacks cannot clear a new message", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const actions = useToast();
  assert.equal("toasts" in actions, false);
  assert.equal(read(), "");
  const first = actions.toast({ title: "first" });
  assert.equal(read(), "first open");
  first.dismiss();
  assert.equal(read(), "first closed");
  const second = toast({ title: "second" });
  first.dismiss();
  first.update({ id: first.id, title: "stale" });
  t.mock.timers.tick(1500);
  assert.equal(read(), "second open");
  second.update({ id: second.id, title: "latest" });
  assert.equal(read(), "latest open");
  actions.dismiss();
  assert.equal(read(), "latest closed");
  t.mock.timers.tick(1500);
  assert.equal(read(), "");
});
