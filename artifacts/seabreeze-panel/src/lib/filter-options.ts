import { Children, isValidElement, type ReactNode } from "react";

export type FilterOption = { value: string; label: ReactNode; text: string; disabled: boolean };
type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean };

/** Snapshot just this dropdown's labels and selections. Use forEach so React
 * need not clone and re-key every option before we read its props. */
export function filterOptions(children: ReactNode, value: readonly string[]) {
  const checked = new Set<string>(value.length ? value : [""]);
  const options: FilterOption[] = [];
  const found = new Set<string>();
  const labels: string[] = [];
  let selected = -1;
  let longest = "";
  function add(option: FilterOption) {
    if (checked.has(option.value)) {
      found.add(option.value);
      if (selected < 0) selected = options.length;
      labels.push(option.text);
    }
    if (option.text.length > longest.length) longest = option.text;
    options.push(option);
  }
  Children.forEach(children, child => {
    if (!isValidElement<OptionProps>(child) || child.type !== "option") return;
    const { children: label, value: key, disabled } = child.props;
    const text = typeof label === "string" ? label : Children.toArray(label).map(String).join("");
    add({ value: String(key ?? text), label, text, disabled: !!disabled });
  });
  // Retain selections that disappeared from a refreshed list.
  for (const name of value) {
    if (!found.has(name)) add({ value: name, label: name, text: name, disabled: false });
  }
  const current = options[selected];
  if (current && current.text.length === longest.length) longest = current.text;
  return { options, checked, selected, current, summary: labels.join(", "), longest };
}
