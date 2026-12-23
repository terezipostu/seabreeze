import { db, type FieldChange, type User } from "@workspace/db";
import { scaleProjectName } from "@workspace/scale";
import { sql, type SQL } from "drizzle-orm";
import { aliasKey, catalogName } from "./catalog-aliases";
import { resolveProject } from "./catalogs";
import { FIELD_MAX } from "./field-limits";
import { HttpError } from "./http-error";
import { recordAdmin } from "./record-admin";

export type ExtraProject = { id: number; name: string };
type Primary = { projectId: number | null; projectName: string | null };

// One ticket and one set of goods, irrespective of the number of projects.
// The original project remains the sole allocation in grouped reports.
export async function ensureRecordProjects() {
  await db.execute(sql`create table if not exists sb_registration.record_projects (
    record_id integer not null references public.records(id) on delete cascade,
    position integer not null check (position between 1 and 50),
    project_id integer not null references public.projects(id),
    primary key (record_id, position), unique (record_id, project_id)
  )`);
  await db.execute(sql`create index if not exists record_projects_project_idx
    on sb_registration.record_projects(project_id, record_id)`);
}

const projectSource = sql`sb_registration.record_projects rp join public.projects p on p.id = rp.project_id`;
export const extraProjectRows = sql<ExtraProject[] | null>`(select
  json_agg(json_build_object('id', p.id, 'name', p.name) order by rp.position)
  from ${projectSource} where rp.record_id = records.id)`;

const duplicate = () => new HttpError(400, "Eyni layihəni bir neçə dəfə seçmək olmaz");
function validateNames(names: string[], primary: Primary) {
  if (names.length > 50) throw new HttpError(400, "Ən çox 50 əlavə layihə seçilə bilər");
  if (!names.length) return;
  if (!primary.projectName) throw new HttpError(400, "Əvvəlcə əsas layihəni seçin");
  const keys = new Set<string>();
  const folded = new Set<string>();
  for (const raw of [primary.projectName, ...names]) {
    const name = catalogName(raw);
    if (!name || name.length > FIELD_MAX.name || /[\u0000-\u001f\u007f-\u009f]/u.test(raw))
      throw new HttpError(400, "Layihə adını yoxlayın");
    const label = scaleProjectName(name);
    const key = aliasKey(label);
    // The imported catalogue also compares lower(name) in the database locale.
    const common = label.normalize("NFC").toLowerCase();
    if (keys.has(key) || folded.has(common)) throw duplicate();
    keys.add(key);
    folded.add(common);
  }
}

export async function resolveExtraProjects(names: string[], primary: Primary, actor: User) {
  validateNames(names, primary);
  const extras: ExtraProject[] = [];
  const ids = new Set([primary.projectId]);
  for (const raw of names) {
    const project = await resolveProject(null, raw, actor.id);
    if (!project) throw new HttpError(400, "Əlavə layihə tapılmadı");
    if (ids.has(project.id)) throw duplicate();
    ids.add(project.id);
    extras.push(project);
  }
  return extras;
}

// Part of the same statement as the record insert, or the locked update transaction.
export function insertProjects(id: number | SQL<number>, projects: ExtraProject[]) {
  return sql`insert into sb_registration.record_projects (record_id, position, project_id)
    select ${id}, x.pos::int, x.id::int from
    jsonb_array_elements_text(${JSON.stringify(projects.map(p => p.id))}::jsonb)
      with ordinality as x(id, pos) returning record_id`;
}

export function projectChange(before: ExtraProject[], after: ExtraProject[]): FieldChange {
  const label = (rows: ExtraProject[]) => rows.map(p => p.name).join(" · ") || null;
  return { field: "Əlavə layihələr", before: label(before), after: label(after) };
}

export async function prepareProjectEdit(id: number, names: string[] | undefined, primary: Primary, actor: User) {
  const { rows } = await db.execute<ExtraProject>(sql`select p.id, p.name
    from ${projectSource} where rp.record_id = ${id} order by rp.position`);
  // A legacy client omits this field. Never clear it on an unrelated edit.
  if (names === undefined || (names.length === rows.length && names.every((n, i) => n === rows[i]!.name))) {
    validateNames(rows.map(p => p.name), primary);
    if (rows.some(p => p.id === primary.projectId)) throw duplicate();
    return { extras: rows, change: null };
  }
  if (!recordAdmin(actor)) throw new HttpError(403, "Əlavə layihələri yalnız administrator dəyişə bilər");
  const extras = await resolveExtraProjects(names, primary, actor);
  const changed = rows.length !== extras.length || rows.some((p, i) => p.id !== extras[i]!.id);
  return { extras, change: changed ? projectChange(rows, extras) : null };
}

export async function saveProjectEdit(tx: Pick<typeof db, "execute">, id: number, edit: Awaited<ReturnType<typeof prepareProjectEdit>>) {
  if (!edit.change) return;
  await tx.execute(sql`delete from sb_registration.record_projects where record_id = ${id}`);
  if (edit.extras.length) await tx.execute(insertProjects(id, edit.extras));
}
