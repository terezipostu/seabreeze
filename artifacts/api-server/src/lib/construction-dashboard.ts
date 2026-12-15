import { sql } from "drizzle-orm";
import { projectsTable as p, recordLinesTable as l, recordsTable as r } from "@workspace/db";
import { constructionNumbers, type ConstructionGroup } from "@workspace/scale";
import { combine, rawRows, runDashboard } from "./summary-query";
import { exitedBetween, notCancelled, placedBetween, weighedInPanel, weightByDocument } from "./record-measures";
import { onSiteCondition } from "./records";
import { bakuDayEnd, bakuDayStart } from "./time";

export function constructionRole({ role }: { role: string }) {
  return role === "manager" || role === "top_manager";
}

// One hash-join key per spelling keeps old tickets and linked aliases in
// the same group without rewriting the audit history or duplicating weights.
const labels = JSON.stringify(Object.fromEntries(constructionNumbers));
const projectKey = sql`lower(translate(btrim(regexp_replace(coalesce(nullif(btrim(${p.name}), ''), ${r.projectName}),
  '[[:space:]]+', ' ', 'g')), 'İIıƏəÇçĞğÖöŞşÜü–—', 'iiieeccggoossuu--') collate "C")`;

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
  // Collapse duplicate lines first. Keep real document line weights only
  // when complete and reconciled, as in the material report.
  const groups = rawRows<ConstructionGroup>(sql`
    with tickets as (
      select ${r.id} as ticket, scope.value::int as project, ${r.operationType} as operation,
        (${placed} and ${r.entryAt} is not null) as entered,
        (${exited}) as exited, (${onSiteCondition}) as onsite,
        case when ${placed} and ${weighedInPanel} then ${r.netKg}::numeric end as scale_kg,
        case when ${placed} and ${weightByDocument} then ${r.documentWeightKg}::numeric end as document_kg
      from ${r}
      left join ${p} on ${p.id} = ${r.projectId}
      join jsonb_each_text(${labels}::jsonb) as scope on ${projectKey} = scope.key
      where ${notCancelled} and (${placed} or ${exited} or ${onSiteCondition})
    ), goods as (
      select ticket, project, operation, entered, exited, onsite, scale_kg, document_kg,
        coalesce(btrim(${l.productName}), '') as material,
        case when bool_and(${l.documentWeightKg} is not null)
          then sum(${l.documentWeightKg}::numeric) end as line_kg
      from tickets left join ${l} on ${l.recordId} = ticket
      group by ticket, project, operation, entered, exited, onsite, scale_kg, document_kg, material
    ), loads as (
      select *, array_agg(material) over w as labels,
        bool_and(line_kg is not null) over w and abs(sum(line_kg) over w - document_kg) <= 0.5 as reconciled
      from goods window w as (partition by ticket order by material rows between unbounded preceding and unbounded following)
    ), parts as (
      select project, operation, labels, material,
        count(*) filter (where entered) as entries, count(*) filter (where exited) as exits,
        count(*) filter (where onsite) as onsite,
        coalesce(sum(scale_kg), 0) as whole_scale, coalesce(sum(document_kg), 0) as whole_document,
        coalesce(sum(case when cardinality(labels) = 1 then scale_kg end), 0) as part_scale,
        coalesce(sum(case when cardinality(labels) = 1 then document_kg when reconciled then line_kg end), 0) as part_document
      from loads group by project, operation, labels, material
    )
    select project, operation, max(entries)::int as entries, max(exits)::int as exits,
      max(onsite)::int as "onSite", max(whole_scale)::float as "scaleKg", max(whole_document)::float as "documentKg",
      json_agg(json_build_object('name', material, 'scaleKg', part_scale, 'documentKg', part_document)
        order by material) as materials
    from parts group by project, operation, labels order by project, operation, labels
  `);
  return combine([groups], rows => ({ rows }));
}
