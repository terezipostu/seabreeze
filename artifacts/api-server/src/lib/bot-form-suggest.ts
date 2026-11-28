import { eq } from "drizzle-orm";
import { db, botDraftsTable, botFormAreasTable, botFormItemsTable, botFormUnitsTable } from "@workspace/db";
import { BOT_DRAFT_TTL_MS, parseBotFormToken } from "./bot-form-token";
import { BotFormError, GONE } from "./bot-form";
import { foldName } from "./form-lists";
import { signatoryNames } from "./signatories";
import { centralStaffOf, handoverNames } from "./central";

/**
 * What the electronic forms offer while the person types in «Malın götürüldüyü ərazi», «Ölçü vahidi» and «Malın adı».
 * The lists are the database tables `bot_form_areas`, `bot_form_items` and `bot_form_units` (nothing is invented here). A typed value
 * that is not in a list is still accepted as typed. `value` is what goes into the field, `label` what the list shows.
 */
export const SUGGEST_FIELDS = ["area", "unit", "item", "signer", "handover"] as const;
export type SuggestField = (typeof SUGGEST_FIELDS)[number];
export type Suggestion = { value: string; label: string };
const LIMIT = 40;

type Entry = Suggestion & { search: string[] };
async function load(field: SuggestField): Promise<Entry[]> {
  if (field === "area") return (await db.select({ name: botFormAreasTable.name }).from(botFormAreasTable)).map((r) => ({ value: r.name, label: r.name, search: [foldName(r.name)] }));
  if (field === "signer") return (await signatoryNames()).map((name) => ({ value: name, label: name, search: [foldName(name)] }));
  if (field === "item") return (await db.select({ name: botFormItemsTable.name }).from(botFormItemsTable)).map((r) => ({ value: r.name, label: r.name, search: [foldName(r.name)] }));
  // Units keep the order of the company's list; the short writing is what goes into the form and the PDF.
  const rows = await db.select().from(botFormUnitsTable).orderBy(botFormUnitsTable.position, botFormUnitsTable.id);
  return rows.map((r) => ({ value: r.short, label: foldName(r.name) === foldName(r.short) ? r.name : `${r.name} (${r.short})`, search: [foldName(r.name), foldName(r.short)] }));
}

/** The lists change rarely and are read on every keystroke: kept for a few seconds. */
const cache = new Map<SuggestField, { at: number; entries: Entry[] }>();
const KEEP_MS = 5_000;
export function forgetFormSuggestions() { cache.clear(); }
async function entries(field: SuggestField): Promise<Entry[]> {
  const known = cache.get(field);
  if (known && Date.now() - known.at < KEEP_MS) return known.entries;
  let list = await load(field);
  // Whatever the table holds, a writing is listed once.
  const seen = new Set<string>();
  list = list.filter((e) => { const key = e.search.join("|"); if (seen.has(key)) return false; seen.add(key); return true; });
  if (field !== "unit") list.sort((a, b) => a.label.localeCompare(b.label, "az"));
  cache.set(field, { at: Date.now(), entries: list });
  return list;
}

export async function suggestFormValues(token: string, field: string, query: string, now = new Date()): Promise<Suggestion[]> {
  const parsed = parseBotFormToken(token);
  if (!parsed || !(SUGGEST_FIELDS as readonly string[]).includes(field)) throw new BotFormError(404, GONE);
  const [draft] = await db.select({ startedAt: botDraftsTable.startedAt }).from(botDraftsTable).where(eq(botDraftsTable.numberId, parsed.numberId));
  if (!draft || draft.startedAt.getTime() !== parsed.startedAt || now.getTime() - draft.startedAt.getTime() >= BOT_DRAFT_TTL_MS) throw new BotFormError(404, GONE);
  const wanted = foldName(query.slice(0, 100));
  // The handing-over Anbardar list is the Baş anbardar's own: never cached, never offered to anyone else.
  let all: Entry[];
  if (field === "handover") {
    const staff = await centralStaffOf(db, parsed.numberId);
    if (!staff?.isChief) throw new BotFormError(404, GONE);
    all = (await handoverNames(db, parsed.numberId)).sort((a, b) => a.localeCompare(b, "az")).map((n) => ({ value: n, label: n, search: [foldName(n)] }));
  } else all = await entries(field as SuggestField);
  const shown = (list: Entry[]) => list.slice(0, LIMIT).map(({ value, label }) => ({ value, label }));
  if (!wanted) return shown(all);
  const hits = all.filter((e) => e.search.some((s) => s.includes(wanted)));
  // Names that begin with the typed letters come first.
  return shown([...hits.filter((e) => e.search.some((s) => s.startsWith(wanted))), ...hits.filter((e) => !e.search.some((s) => s.startsWith(wanted)))]);
}
