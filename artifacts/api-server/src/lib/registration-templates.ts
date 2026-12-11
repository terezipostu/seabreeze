export const TEMPLATE_KINDS = ["products", "projects", "senders", "receivers", "makes", "plates"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export type TemplateLists = Record<TemplateKind, string[]>;
export type TemplateRow = { kind: TemplateKind; matchKey: string; value: string };
export const emptyTemplateLists = (): TemplateLists => ({ products: [], projects: [], senders: [], receivers: [], makes: [], plates: [] });

export function registrationTemplateRows(input: unknown): TemplateRow[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Şablon faylının formatı düzgün deyil");
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some(k => !TEMPLATE_KINDS.includes(k as TemplateKind))) throw new Error("Naməlum şablon növü");
  const result: TemplateRow[] = [];
  const seen = new Set<string>();
  for (const kind of TEMPLATE_KINDS) {
    const list = source[kind];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > 20000) throw new Error("Şablon siyahısı düzgün deyil və ya çox böyükdür");
    for (const raw of list) {
      if (typeof raw !== "string") throw new Error("Şablon adı mətn olmalıdır");
      const value = raw.trim();
      if (!value) continue;
      if (value.length > (kind === "plates" ? 30 : 150) || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error("Şablonda yararsız simvol və ya uzun ad var");
      // Do not let the record's plate normalizer silently remove non-plate
      // characters. Foreign alphanumeric plates remain supported.
      if (kind === "plates" && !/^[A-Z0-9ƏÖÜĞIİŞÇ][A-Z0-9ƏÖÜĞIİŞÇ ._-]*$/u.test(value.toUpperCase())) throw new Error("Maşın nömrəsində yararsız simvol var: " + value);
      const matchKey = kind === "plates"
        ? value.toUpperCase().replace(/[\s\-_.]/g, "").replace(/İ/g, "I")
        : value.replace(/\s+/g, " ").toLocaleLowerCase("az");
      if (kind === "plates" && matchKey.length < 2) throw new Error("Maşın nömrəsi çox qısadır");
      const key = kind + "\0" + matchKey;
      if (!seen.has(key)) { seen.add(key); result.push({ kind, matchKey, value }); }
    }
  }
  if (!result.length || result.length > 60000) throw new Error("Şablon siyahısı boşdur və ya çox böyükdür");
  return result;
}
