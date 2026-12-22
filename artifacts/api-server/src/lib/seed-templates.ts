import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { NodePgClient } from "drizzle-orm/node-postgres";
import { registrationTemplateRows, type TemplateRow } from "./registration-templates";
import { HttpError } from "./http-error";

type Client = Extract<NodePgClient, { release: unknown }>;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const batch = "6f13b947f06a96398729832c4c1ddf9ddd88ba029cf9cc2079bad68adf3598bc";
const counts = { products: 771, makes: 76, projects: 378, companies: 407 };
const expected = { products: counts.products, makes: counts.makes, projects: counts.projects, senders: counts.companies, receivers: counts.companies };
const kinds = Object.keys(expected);

export function approvedTemplates(packet: unknown) {
  if (typeof packet !== "string" || packet.length > 32000 || digest(packet) !== batch)
    throw new HttpError(400, "Seçim siyahıları təsdiqlənmiş faylla uyğun gəlmir.");
  const { products, makes, projects, companies } = JSON.parse(
    gunzipSync(Buffer.from(packet, "base64"), { maxOutputLength: 80000 }).toString("utf8"),
  );
  const rows = registrationTemplateRows({ products, makes, projects, senders: companies, receivers: companies });
  for (const [kind, size] of Object.entries(expected)) {
    const n = rows.filter(r => r.kind === kind).length;
    if (n !== size)
      throw new HttpError(409, "Şablonların sayı fayla uyğun gəlmir.");
  }
  return rows;
}

// The seed is a one-time replacement. Future registrations append names and
// must survive repeat installs, including after an application rollback.
export async function seedTemplates(c: Client, rows: TemplateRow[], apply: boolean, preview?: string) {
  if (apply) await c.query("lock table public.registration_templates in share row exclusive mode");
  const read = async () => (await c.query<TemplateRow & { id: number }>(
    'select id, kind, match_key as "matchKey", value from public.registration_templates where kind=any($1::text[]) order by id',
    [kinds],
  )).rows;
  const hasLog = (await c.query("select to_regclass('sb_registration.template_seed_history') as log")).rows[0].log;
  const templateAlready = !!hasLog && !!(await c.query(
    "select 1 from sb_registration.template_seed_history where batch=$1", [batch],
  )).rowCount;
  const old = await read();
  const check = digest(JSON.stringify([batch, templateAlready, old]));
  if (apply && preview !== undefined && preview !== check)
    throw new HttpError(409, "Seçim siyahıları dəyişib. Yenidən yoxlayın.");

  const applied = apply && !templateAlready;
  if (applied) {
    await c.query(`create table if not exists sb_registration.template_seed_history (
      batch text primary key, applied_at timestamptz not null default now(), previous_rows jsonb not null)`);
    await c.query("insert into sb_registration.template_seed_history(batch,previous_rows) values ($1,$2::jsonb)",
      [batch, JSON.stringify(old)]);
    await c.query("delete from public.registration_templates where kind=any($1::text[])", [kinds]);
    await c.query(`insert into public.registration_templates (kind,match_key,value)
      select kind,"matchKey",value from jsonb_to_recordset($1::jsonb)
      as t(kind text,"matchKey" text,value text,ord int) order by ord`,
      [JSON.stringify(rows.map((r, ord) => ({ ...r, ord })))]);
  }
  const current = applied ? await read() : old;
  const verified = templateAlready || applied;
  if (verified) {
    const key = (r: TemplateRow) => r.kind + "\0" + r.matchKey;
    const found = new Map(current.map(r => [key(r), r.value]));
    if ((applied && current.length !== rows.length) || rows.some(r => found.get(key(r)) !== r.value))
      throw new HttpError(409, "Saxlanmış siyahılar təsdiqlənmiş adlara uyğun gəlmir. Yoxlama tələb olunur.");
  }
  return { ...counts, templateAlready, applied, verified, check, previous: old.length, current: current.length };
}
