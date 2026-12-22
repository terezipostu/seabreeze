import { createHash } from "node:crypto";
import type { NodePgClient } from "drizzle-orm/node-postgres";
import type { Unit } from "@workspace/db";
import { FIELD_MAX } from "./field-limits";
import { HttpError } from "./http-error";
import { lower, parseUnit } from "./imports/parse";
import { POST_REGISTER_COUNT, POST_REGISTER_FLAG, POST_REGISTER_SHA } from "./imports/post-register";
import { UNIT_LABELS } from "./meta";
import { cleanName } from "./text";
import { parseNumberCell } from "./xlsx-cells";

type Client = Extract<NodePgClient, { release: unknown }>;
type Line = { name: string; quantity: number | null; unitText: string | null; unit: Unit | null };
export type GoodsPlan = {
  rowNo: number;
  totalNote?: string;
  lines: { name: string; quantity: number | null; unitText: string | null; unit?: Unit | null }[];
}[];
type Ticket = {
  row_no: number; row_id: number; record_id: number | null; version: number; status: string;
  note: string | null;
  original_name: string | null; original_quantity: string | null; original_unit: string | null; corrected: boolean;
};
type Stored = Ticket & Line & {
  line_id: number | null; product_id: number | null; sort_order: number; document_weight_kg: number | null;
};
type Target = { record_id: number; row_id: number; line_id: number; version: number; note: string | null; lines: Line[] };
type Product = { id: number; name: string; is_active: boolean };

function conflict(): never {
  throw new HttpError(409, "Arxiv və ya mal sətirləri yoxlamadan keçmədi. Dəyişiklik saxlanılmadı.");
}
function invalid(): never {
  throw new HttpError(400, "Mal sətirlərinin düzəliş siyahısı düzgün deyil.");
}

// The plan is supplied only by the server's verified archive job. Worksheet
// coordinates are absolute, not the order of visible or successfully linked tickets.
function validate(plan: GoodsPlan) {
  const selected = new Map<number, Line[]>();
  const notes = new Map<number, string>();
  if (!Array.isArray(plan) || !plan.length || plan.length > POST_REGISTER_COUNT) invalid();
  for (const row of plan) {
    if (!row || !Number.isSafeInteger(row.rowNo) || row.rowNo < 4 || row.rowNo > POST_REGISTER_COUNT + 3 ||
        selected.has(row.rowNo) || !Array.isArray(row.lines) || !row.lines.length) invalid();
    if (row.totalNote !== undefined) {
      if (typeof row.totalNote !== "string" || !row.totalNote.trim() || row.totalNote.includes("\0")) invalid();
      notes.set(row.rowNo, row.totalNote.trim());
    }
    selected.set(row.rowNo, row.lines.map(line => {
      if (!line || typeof line.name !== "string" ||
          (line.unitText !== null && typeof line.unitText !== "string") ||
          (line.quantity !== null && (!Number.isFinite(line.quantity) || line.quantity < 0))) invalid();
      const name = cleanName(line.name);
      const text = cleanName(line.unitText);
      if (!name || name.length > FIELD_MAX.name || (text && text.length > FIELD_MAX.name) ||
          /\p{Cc}/u.test(name + (text ?? ""))) invalid();
      const unit = line.unit ?? (text ? parseUnit(text) : null);
      if (unit !== null && !Object.hasOwn(UNIT_LABELS, unit)) invalid();
      return { name, quantity: line.quantity, unit, unitText: text ?? (unit ? UNIT_LABELS[unit] : null) };
    }));
  }
  return { selected, notes };
}

// A shared quantity belongs to the ticket, not to each of its products.
// Retain the old note byte for byte, including after a second application.
function appendNote(note: string | null, extra?: string) {
  if (!extra || !note) return extra ?? note;
  if (("\n" + note + "\n").includes("\n" + extra + "\n")) return note;
  return note + (note.endsWith("\n") ? "" : "\n") + extra;
}

const linked = `from public.import_rows i
  left join public.records r on i.outcome='record' and r.id=i.record_id and r.import_row_id=i.id
    and r.import_row_no=i.row_no and r.import_session_id=i.session_id and r.origin='historical_excel'`;
const scope = "where i.session_id=$1 and i.sheet_id=$2 and i.row_no>3";

async function archive(c: Client) {
  const { rows: [sheet] } = await c.query<{ id: number; sheet: number }>(`
    select s.id, sh.id as sheet
    from public.import_files f join public.import_sessions s on s.id=f.session_id
    join public.import_sheets sh on sh.session_id=s.id and sh.sheet_no=1
    where s.status='done' and s.department='scale'
      and f.sha256=$1 and octet_length(f.data)=f.size_bytes and encode(sha256(f.data),'hex')=f.sha256
      and sh.selected and sh.kind='detail' and sh.header_row_no=3 and sh.total_rows=$2
      and sh.type_mapping->>$3::text='v1' and jsonb_array_length(sh.headers)=20
      and sh.headers->>12='Malın adı' and sh.headers->>16='Ölçü vahidi' and sh.headers->>17='Miqdar'
      and sh.mapping->>'Malın adı'='productName' and sh.mapping->>'Ölçü vahidi'='unit'
      and sh.mapping->>'Miqdar'='quantity'`, [POST_REGISTER_SHA, POST_REGISTER_COUNT, POST_REGISTER_FLAG]);
  if (!sheet) conflict();
  // Scan every import row, including those with no goods and the review queue.
  // A review/duplicate link can point at another real ticket. Never patch that ticket.
  const { rows: [t] } = await c.query<{
    source: number; distinct_rows: number; last_row: number; linked: number; pending: number; duplicates: number;
  }>(`select count(*)::int as source, count(distinct i.row_no)::int as distinct_rows,
      max(i.row_no) as last_row, count(r.id)::int as linked,
      count(*) filter (where i.outcome='review')::int as pending,
      count(*) filter (where i.outcome='duplicate')::int as duplicates
    ` + linked + " " + scope, [sheet.id, sheet.sheet]);
  if (!t || t.source !== POST_REGISTER_COUNT || t.distinct_rows !== t.source ||
      t.last_row !== t.source + 3 || t.source !== t.linked + t.pending + t.duplicates) conflict();
  return { ...sheet, source: t.source, linked: t.linked, pending: t.pending, duplicates: t.duplicates };
}

async function readLines(c: Client, a: { id: number; sheet: number }, rows: number[]) {
  const result = await c.query<Stored>(`select i.row_no, i.id as row_id, r.id as record_id, r.version, r.status, r.note,
      i.cells->>12 as original_name, i.cells->>16 as original_unit, i.cells->>17 as original_quantity,
      coalesce(i.fixes ?| array['12','16','17'],false) as corrected,
      l.id as line_id, l.product_id, l.product_name as name, l.quantity, l.unit,
      l.unit_text as "unitText", l.document_weight_kg, l.sort_order
    ` + linked + ` left join public.record_lines l on l.record_id=r.id
    ` + scope + ` and i.row_no=any($3::int[]) order by i.row_no,l.sort_order,l.id`, [a.id, a.sheet, rows]);
  const groups = new Map<number, Stored[]>();
  for (const l of result.rows) {
    const list = groups.get(l.row_no);
    if (list) list.push(l);
    else groups.set(l.row_no, [l]);
  }
  if (groups.size !== rows.length) conflict();
  return groups;
}

function same(a: Stored, b: Line, pos: number) {
  return a.line_id !== null && a.sort_order === pos && a.document_weight_kg === null &&
    a.name === b.name && a.unit === b.unit && a.unitText === b.unitText && a.quantity === b.quantity;
}

// Mirror the verified importer's one-line output. An unrelated change such
// as a company rename is safe. A corrected cell or edited line is not.
function original(l: Stored) {
  const name = cleanName(l.original_name);
  if (!name || l.corrected) return false;
  const unitText = cleanName(l.original_unit);
  const n = parseNumberCell(cleanName(l.original_quantity) ?? "");
  const quantity = typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null;
  return same(l, { name, quantity, unitText, unit: unitText ? parseUnit(unitText) : null }, 0);
}

const key = (name: string) => lower(name.normalize("NFC"));
async function catalog(c: Client) {
  const products = (await c.query<Product>("select id,name,is_active from public.products order by id")).rows;
  const ids = new Map(products.map(p => [p.id, p]));
  const exact = new Map(products.map(p => [p.name, p]));
  const folded = new Map<string, Product | null>();
  for (const p of products) {
    const k = key(p.name);
    folded.set(k, folded.has(k) ? null : p);
  }
  // null = inactive or ambiguous, undefined = a genuinely new label.
  function match(name: string) {
    const p = exact.get(name) ?? folded.get(key(name));
    return p?.is_active === false ? null : p;
  }
  function compatible(l: Stored) {
    return l.product_id === null || (ids.has(l.product_id) && key(ids.get(l.product_id)!.name) === key(l.name));
  }
  return { match, compatible };
}

type Resolver = Awaited<ReturnType<typeof catalog>>;
async function write(c: Client, catalog: Resolver, targets: Target[], added: number, check: string) {
  const missing = new Map<string, { name: string; unit: Unit | null }>();
  for (const t of targets) for (const line of t.lines) {
    if (catalog.match(line.name) !== undefined) continue;
    const k = key(line.name);
    const entry = missing.get(k);
    if (!entry) missing.set(k, { name: line.name, unit: line.unit });
    else if (entry.unit !== line.unit) entry.unit = null;
  }
  // No edits to existing products. There is no import id in that catalog,
  // so a combined label alone cannot prove that it belongs to this file.
  const ids = new Map<string, number>();
  if (missing.size) {
    const created = await c.query<{ id: number; name: string }>(`
      insert into public.products(name,default_unit)
      select name,unit from jsonb_to_recordset($1::jsonb) as m(name text,unit public.unit)
      order by name returning id,name`, [JSON.stringify([...missing.values()])]);
    if (created.rowCount !== missing.size) conflict();
    for (const p of created.rows) ids.set(key(p.name), p.id);
  }
  const data = targets.map(t => ({
    ...t,
    lines: t.lines.map((l, sort_order) => ({
      sort_order, product_id: catalog.match(l.name)?.id ?? ids.get(key(l.name)) ?? conflict(),
      product_name: l.name, quantity: l.quantity, unit: l.unit, unit_text: l.unitText,
    })),
  }));
  await c.query(`create table if not exists sb_registration.goods_repair_history(
    applied_at timestamptz not null default now(), batch text not null, record_id int not null,
    import_row_id int not null, previous_version int not null, previous_line jsonb not null,
    replacement jsonb not null, previous_note text, replacement_note text, primary key (batch,record_id))`);
  // All CTEs see the same pre-write snapshot. The existing line keeps its
  // id. A ticket keeps its own weights and cargo link, never one per item.
  const { rows: [w] } = await c.query(`
    with edits as materialized (
      select * from jsonb_to_recordset($1::jsonb)
        as t(record_id int,row_id int,line_id int,version int,note text,lines jsonb)
    ), items as materialized (
      select t.record_id,t.line_id,x.* from edits t cross join lateral jsonb_to_recordset(t.lines)
        as x(sort_order int,product_id int,product_name text,quantity double precision,unit public.unit,unit_text text)
    ), saved as (
      insert into sb_registration.goods_repair_history(batch,record_id,import_row_id,previous_version,previous_line,
        replacement,previous_note,replacement_note)
      select $2,t.record_id,t.row_id,t.version,to_jsonb(l),t.lines,r.note,t.note
      from edits t join public.record_lines l on l.id=t.line_id and l.record_id=t.record_id
        join public.records r on r.id=t.record_id returning 1
    ), first_line as (
      update public.record_lines l set product_id=x.product_id,product_name=x.product_name,
        quantity=x.quantity,unit=x.unit,unit_text=x.unit_text
      from items x where x.sort_order=0 and l.id=x.line_id and l.record_id=x.record_id
        and l.sort_order=0 and l.document_weight_kg is null returning 1
    ), others as (
      insert into public.record_lines(record_id,product_id,product_name,quantity,unit,unit_text,sort_order)
      select record_id,product_id,product_name,quantity,unit,unit_text,sort_order
      from items where sort_order>0 order by record_id,sort_order returning 1
    ), bumped as (
      update public.records r set version=r.version+1,updated_at=now(),note=t.note
      from edits t where r.id=t.record_id and r.import_row_id=t.row_id and r.version=t.version
        and r.status='active' and r.origin='historical_excel' returning 1
    ) select (select count(*)::int from saved) as saved, (select count(*)::int from first_line) as changed,
      (select count(*)::int from others) as added, (select count(*)::int from bumped) as bumped`,
    [JSON.stringify(data), check]);
  if (w.saved !== targets.length || w.changed !== targets.length || w.bumped !== targets.length || w.added !== added) conflict();
  return data;
}

// Caller owns the transaction, permission checks and preview token. Preview
// performs SELECTs only; apply takes locks before reading a mutable value.
export async function repairGoods(c: Client, plan: GoodsPlan, apply: boolean, preview?: string) {
  const { selected, notes } = validate(plan);
  if (apply) {
    await c.query("lock table public.records,public.record_lines,public.products in share row exclusive mode");
    await c.query("lock table public.import_sessions,public.import_files,public.import_sheets,public.import_rows in share mode");
  }
  const a = await archive(c);
  const groups = await readLines(c, a, [...selected.keys()]);
  const index = await catalog(c);
  const targets: Target[] = [];
  const skippedRows: number[] = [];
  const hash = createHash("sha256").update(JSON.stringify(a));
  let already = 0, split = 0, added = 0, notesAdded = 0;
  for (const [no, current] of groups) {
    const t = current[0]!;
    const next = selected.get(no)!;
    const note = appendNote(t.note, notes.get(no));
    const products = next.map(l => index.match(l.name));
    hash.update(JSON.stringify([current, next, note, products.map(p => p === undefined ? "new" : p?.id)]));
    if (!t.record_id || !t.line_id || t.status !== "active" ||
        (note !== t.note && note && note.length > FIELD_MAX.note)) {
      skippedRows.push(no);
    } else if (note === t.note && current.length === next.length &&
        current.every((l, i) => same(l, next[i]!, i) && index.compatible(l))) {
      already++;
    } else if (current.length !== 1 || !original(t) || !index.compatible(t) || products.includes(null)) {
      skippedRows.push(no);
    } else {
      targets.push({ record_id: t.record_id, row_id: t.row_id, version: t.version, line_id: t.line_id, note, lines: next });
      if (next.length > 1) split++;
      if (note !== t.note) notesAdded++;
      added += next.length - 1;
    }
  }
  const result = {
    source: a.source, linked: a.linked, pending: a.pending, duplicates: a.duplicates,
    planned: selected.size, records: targets.length, split, added, notesAdded, already, skipped: skippedRows.length, skippedRows,
  };
  const check = hash.update(JSON.stringify(result)).digest("hex");
  // PostgreSQL sequence allocation is not rolled back. Reject a stale
  // confirmation before the first product or line id can be allocated.
  if (apply && preview !== undefined && check !== preview)
    throw new HttpError(409, "Məlumatlar dəyişib. Yenidən yoxlayın.");
  if (apply && targets.length) {
    const data = await write(c, index, targets, added, check);
    const after = await readLines(c, a, [...selected.keys()]);
    const byRecord = new Map(data.map(t => [t.record_id, t]));
    let verified = 0;
    for (const [no, lines] of after) {
      const first = lines[0]!;
      const t = first.record_id && byRecord.get(first.record_id);
      if (!t) continue;
      if (t.line_id !== first.line_id || t.version + 1 !== first.version || t.row_id !== first.row_id || t.note !== first.note ||
          lines.length !== t.lines.length || lines.some((l, i) =>
            !same(l, selected.get(no)![i]!, i) || l.product_id !== t.lines[i]!.product_id)) conflict();
      verified++;
    }
    if (verified !== targets.length) conflict();
  }
  return { ...result, check };
}
