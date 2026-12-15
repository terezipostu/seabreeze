// Fields with a specialised dictionary bind their own handlers. For new
// forms and portals default to human text, even without React field props.
type Field = Pick<HTMLInputElement | HTMLTextAreaElement, "type" | "inputMode" | "autocomplete" | "name" | "id" | "dataset" | "getAttribute">;
export function defaultWritingKind(node: Field) {
  if (!["textarea", "text", "search"].includes(node.type) ||
      node.dataset.writing !== undefined || node.dataset.writingOff !== undefined ||
      /^(?:numeric|decimal|tel|email|url)$/i.test(node.inputMode) ||
      /password|username|one-time-code|cc-|tel|email|url|transaction-amount/i.test(node.autocomplete)) return;
  const keys = [node.name, node.id, node.dataset.testid].join(" ").replace(/([a-z])([A-Z])/g, "$1-$2");
  if (/(?:^|[\s_.-])(?:user-?name|login|pass(?:word|code)?|pin|token|otp|secret|code|key|id|serial|plate|card|phone|email|url|(?:doc(?:ument)?-?)?weight|qty|quantity|price|amount|number|doc(?:ument)?-?no|date|time|confirm|phrase|return-declaration)(?:$|[\s_.-])/i.test(keys)) return;
  return node.type === "search" || node.getAttribute("role") === "searchbox" ? "query" : "text";
}
