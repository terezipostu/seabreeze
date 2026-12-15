import { sql, type SQL } from "drizzle-orm";
import { recordsTable as r } from "@workspace/db";

// Use decimals for arithmetic and keep missing values distinct from zero.
// Quantity means mass only when its stored unit explicitly identifies it.
const validKg = (value: SQL) => sql`case when ${value} >= 0 and ${value} < 'Infinity'::float8 then ${value}::numeric end`;
export const lineMassKg = sql`coalesce(${validKg(sql`mass.document_weight_kg`)},
  case mass.unit when 'kg' then ${validKg(sql`mass.quantity`)}
                 when 'ton' then ${validKg(sql`mass.quantity`)} * 1000 end)`;

export const isScaleWeight = sql`(${r.operationType} = 'scale' or ${r.weightSource} in ('scale','onec'))`;
export const isDocument = sql`(${r.origin} = 'panel' and not ${isScaleWeight}
  and ${r.operationType} not in ('machinery','unassigned'))`;

// A receipt has a single source. Never turn goods on a pending weighing
// into a measured Netto. Preserve the archival source exactly as imported.
export const measuredKg = sql<number | null>`case
  when ${r.origin} = 'panel' and ${r.operationType} = 'scale'
    and ${r.grossKg} is not null and ${r.tareKg} is not null
    then case when ${r.grossKg} >= ${r.tareKg} and ${r.tareKg} >= 0 and ${r.grossKg} < 'Infinity'::float8
      then round(${r.grossKg}::numeric - ${r.tareKg}::numeric, 3) end
  when ${r.origin} = 'historical_excel' or ${isScaleWeight} then ${validKg(sql`${r.netKg}`)} end`;

// The stored header is authoritative, including an explicit 0. An operator's
// quantity-only invoice is evaluated at read time, so edits need no backfill.
// Qualify the outer ID even in single-table Drizzle aggregate projections.
export const documentKg = sql<number | null>`case
  when ${r.origin} = 'historical_excel' then ${r.documentWeightKg}::numeric
  when ${isDocument} then coalesce(${validKg(sql`${r.documentWeightKg}`)},
    (select sum(${lineMassKg}) from record_lines mass where mass.record_id = "records"."id")) end`;
export const ticketKg = sql`coalesce(${measuredKg}, ${documentKg}, 0)`;

// A common selection for all material projections. Keep the entire ticket
// until shares have been allocated; only then filter the requested product.
export const sources = sql`
  ${r.id} as ticket, ${r.origin} = 'historical_excel' as archived,
  case when ${r.origin} = 'panel' then ${measuredKg} end as scale_kg,
  case when ${r.origin} = 'panel' then ${documentKg} end as document_kg,
  case when ${r.origin} = 'historical_excel' then coalesce(${r.netKg}, ${r.documentWeightKg})::numeric end as historical_kg,
  ${r.netKg} is null as no_net`;

// Attribute a receipt once if all lines represent the same material. Across
// materials require actual mass on each line and a reconciled total. No
// volumetric conversions and no arbitrary division among unrelated products.
export function materialShares(tickets: SQL) {
  const share = (kg: SQL, splittable: SQL) => sql`case
    when ${kg} is null then null
    when ${splittable} and measured = lines and abs(lines_kg - ${kg}) <= 0.5 and lines_kg > 0
      and ${kg} > 0 and largest_kg >= lines_kg - ${kg}
      then line_kg + case when largest = 1 then ${kg} - lines_kg else 0 end
    when first_material = last_material and line_number = 1 then ${kg}
  end`;
  return sql`with tickets as (${tickets}), detail as (
    select tickets.*, mass.id as line_id, mass.product_id, mass.quantity,
      coalesce(mass.unit::text, 'text:' || nullif(mass.unit_text, ''), 'none') as unit_key,
      case when archived then mass.product_name else
        coalesce(nullif(btrim(prod.name), ''), nullif(btrim(mass.product_name), '')) end as name,
      case when archived then mass.document_weight_kg::numeric else ${lineMassKg} end as line_kg
    from tickets left join record_lines mass on mass.record_id = ticket
    left join products prod on prod.id = mass.product_id
  ), parts as (
    select detail.*, max(line_kg) over w as largest_kg, count(*) over w as lines, count(line_kg) over w as measured, sum(line_kg) over w as lines_kg,
      min(coalesce(name, '')) over w as first_material, max(coalesce(name, '')) over w as last_material,
      row_number() over (partition by ticket order by line_id) as line_number,
      row_number() over (partition by ticket, product_id order by line_id) as product_number,
      row_number() over (partition by ticket order by line_kg desc nulls last, line_id) as largest
    from detail window w as (partition by ticket)
  )
  select parts.*, ${share(sql`scale_kg`, sql`true`)} as part_scale,
    ${share(sql`document_kg`, sql`true`)} as part_document,
    ${share(sql`historical_kg`, sql`no_net`)} as part_historical
  from parts`;
}
