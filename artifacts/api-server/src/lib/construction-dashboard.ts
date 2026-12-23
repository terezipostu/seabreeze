import { sql, type SQL } from "drizzle-orm";
import { projectsTable as p, recordsTable as r } from "@workspace/db";
import { constructionNumbers, type ConstructionGroup } from "@workspace/scale";
import { combine, rawRows, runDashboard } from "./summary-query";
import { exitedBetween, notCancelled, placedBetween } from "./record-measures";
import { isDocument, materialShares, sources } from "./record-weights";
import { onSiteCondition } from "./records";
import { bakuDayEnd, bakuDayStart } from "./time";

export function constructionRole({ role }: { role: string }) {
  return role === "manager" || role === "top_manager";
}

// One hash-join key per spelling keeps old tickets and linked aliases in
// the same group without rewriting the audit history or duplicating weights.
const labels = JSON.stringify(Object.fromEntries(constructionNumbers));
// Non-breaking spaces pasted from Excel may not be POSIX whitespace in
// PostgreSQL's locale. Fold those as well as ordinary spaces and tabs.
const projectKey = (name: SQL) => sql`lower(translate(btrim(regexp_replace(${name},
  '[[:space:]\u00a0\u202f]+', ' ', 'g')), 'İIıƏəÇçĞğÖöŞşÜü–—', 'iiieeccggoossuu--') collate "C")`;

export function constructionSummary(role: string, dateFrom: string, dateTo: string) {
  return { key: ["construction", role, dateFrom, dateTo], run: () => runDashboard(constructionQuery(dateFrom, dateTo)) };
}

export function constructionQuery(dateFrom: string, dateTo: string) {
  const start = bakuDayStart(dateFrom);
  const end = bakuDayEnd(dateTo);
  const placed = placedBetween(start, end);
  const exited = exitedBetween(start, end);
  // Read one scoped snapshot. Entries/weights use the effective day, exits
  // their own day and the yard count is live, as on the regular scale home.
  const tickets = sql`
    select ${sources}, scope.value::int as project, ${r.operationType} as operation,
      (${placed} and ${r.entryAt} is not null) as entered,
      (${exited}) as exited, (${onSiteCondition}) as onsite,
      (${placed} and ${isDocument}) as documented, (${placed}) as in_period
    from ${r}
    left join project_keys on project_keys.id = ${r.projectId}
    join jsonb_each_text(${labels}::jsonb) as scope on
      coalesce(project_keys.normalized, ${projectKey(sql`${r.projectName}`)}) = scope.key
    where ${notCancelled} and (${placed} or ${exited} or ${onSiteCondition})`;

  // Normalize the catalogue once. An unlinked record (or a blank catalogue
  // label) still uses its original project spelling. Only panel tickets can
  // contribute weighed and documented kg to the leadership dashboard.
  const panel = sql`select * from scoped where not archived`;
  const groups = rawRows<ConstructionGroup>(sql`
    with project_keys as materialized (
      select ${p.id}, ${projectKey(sql`nullif(btrim(${p.name}), '')`)} as normalized from ${p}
    ), scoped as materialized (${tickets}), lines as (
      select ticket, project, operation, entered, exited, onsite, documented, in_period,
        coalesce(mass.product_name,'') as material,
        coalesce(mass.unit::text, 'text:' || nullif(mass.unit_text, ''), 'none') as unit_key,
        mass.quantity, null::numeric as scale_kg, null::numeric as document_kg,
        null::numeric as part_scale, null::numeric as part_document
      from scoped left join record_lines mass on mass.record_id = ticket where archived
      union all
      select ticket, project, operation, entered, exited, onsite, documented, in_period,
        coalesce(name,''), unit_key, quantity, scale_kg, document_kg, part_scale, part_document
      from (${materialShares(panel)}) panel_lines
    ), ranked as (
      select *, row_number() over (partition by ticket, material) = 1 as first_line
      from lines
    ), loads as (
      select *, array_agg(material) filter (where first_line) over (partition by ticket order by material
        rows between unbounded preceding and unbounded following) as labels
      from ranked
    ), per_unit as materialized (
      -- Count a ticket once per distinct material. Keep every line for quantity
      -- and mass allocation even when the same material occurs in several units.
      select project, operation, labels, material, unit_key,
        count(*) filter (where first_line and in_period) as records,
        count(*) filter (where first_line and entered) as entries,
        count(*) filter (where first_line and exited) as exits,
        count(*) filter (where first_line and onsite) as onsite,
        count(*) filter (where first_line and documented) as documents,
        sum(scale_kg) filter (where first_line and in_period) as whole_scale,
        sum(document_kg) filter (where first_line and in_period) as whole_document,
        sum(part_scale) filter (where in_period) as part_scale,
        sum(part_document) filter (where in_period) as part_document,
        sum(quantity::numeric) filter (where in_period and quantity >= 0 and quantity < 'Infinity'::float8) as amount
      from loads group by project, operation, labels, material, unit_key
    ), parts as (
      select project, operation, labels, material, sum(records) as records, sum(entries) as entries,
        sum(exits) as exits, sum(onsite) as onsite, sum(documents) as documents,
        coalesce(sum(whole_scale),0) as whole_scale, coalesce(sum(whole_document),0) as whole_document,
        coalesce(sum(part_scale),0) as part_scale, coalesce(sum(part_document),0) as part_document,
        json_object_agg(unit_key, amount order by unit_key) filter (where amount is not null) as quantities
      from per_unit group by project, operation, labels, material
    )
    select project, operation, max(records)::int as records, max(entries)::int as entries, max(exits)::int as exits,
      max(onsite)::int as "onSite", max(documents)::int as documents, max(whole_scale)::float as "scaleKg", max(whole_document)::float as "documentKg",
      json_agg(json_build_object('name', material, 'scaleKg', part_scale, 'documentKg', part_document,
        'quantities', coalesce(quantities, '{}'::json))
        order by material) as materials
    from parts
    group by project, operation, labels order by project, operation, labels
  `);
  return combine([groups], rows => ({ rows }));
}
