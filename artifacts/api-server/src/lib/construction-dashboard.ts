import { sql } from "drizzle-orm";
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
const projectKey = sql`lower(translate(btrim(regexp_replace(coalesce(nullif(btrim(${p.name}), ''), ${r.projectName}),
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
    left join ${p} on ${p.id} = ${r.projectId}
    join jsonb_each_text(${labels}::jsonb) as scope on ${projectKey} = scope.key
    where ${notCancelled} and (${placed} or ${exited} or ${onSiteCondition})`;
  const groups = rawRows<ConstructionGroup>(sql`
    with allocated as (${materialShares(tickets)}), goods as (
      select ticket, project, operation, entered, exited, onsite, documented, in_period,
        coalesce(name, '') as material,
        case when in_period then scale_kg end as scale_kg,
        case when in_period then document_kg end as document_kg,
        sum(part_scale) filter (where in_period) as scale_share,
        sum(part_document) filter (where in_period) as doc_share
      from allocated
      group by ticket, project, operation, entered, exited, onsite, documented, in_period, scale_kg, document_kg, coalesce(name, '')
    ), loads as (
      select *, array_agg(material) over (partition by ticket order by material
        rows between unbounded preceding and unbounded following) as labels
      from goods
    ), per_unit as (
      -- One loads row per ticket and material. Aggregate the original lines
      -- separately so mixed units never multiply entries or ticket weights.
      select l.project, l.operation, l.labels, l.material, a.unit_key, sum(a.quantity::numeric) as amount
      from allocated a
      join loads l on l.ticket = a.ticket and l.material = coalesce(a.name, '')
      where a.in_period and a.quantity >= 0 and a.quantity < 'Infinity'::float8
      group by l.project, l.operation, l.labels, l.material, a.unit_key
    ), amounts as (
      select project, operation, labels, material, json_object_agg(unit_key, amount order by unit_key) as quantities
      from per_unit group by project, operation, labels, material
    ), parts as (
      select project, operation, labels, material,
        count(*) filter (where in_period) as records,
        count(*) filter (where entered) as entries, count(*) filter (where exited) as exits,
        count(*) filter (where onsite) as onsite, count(*) filter (where documented) as documents,
        coalesce(sum(scale_kg), 0) as whole_scale, coalesce(sum(document_kg), 0) as whole_document,
        coalesce(sum(scale_share), 0) as part_scale,
        coalesce(sum(doc_share), 0) as part_document
      from loads group by project, operation, labels, material
    )
    select project, operation, max(records)::int as records, max(entries)::int as entries, max(exits)::int as exits,
      max(onsite)::int as "onSite", max(documents)::int as documents, max(whole_scale)::float as "scaleKg", max(whole_document)::float as "documentKg",
      json_agg(json_build_object('name', material, 'scaleKg', part_scale, 'documentKg', part_document,
        'quantities', coalesce(quantities, '{}'::json))
        order by material) as materials
    from parts left join amounts using (project, operation, labels, material)
    group by project, operation, labels order by project, operation, labels
  `);
  return combine([groups], rows => ({ rows }));
}
