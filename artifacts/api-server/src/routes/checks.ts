import { canonicalLabel } from "../lib/catalog-aliases";
import { Router, type IRouter, type ErrorRequestHandler } from "express";
import { pool } from "@workspace/db";
import { requireAuth, requirePermission } from "../lib/auth";
import { recordAdmin } from "../lib/record-admin";
import { logFromRequest } from "../lib/activity";
import { normalizePlate } from "../lib/text";
import { HttpError } from "../lib/http-error";
import { blockedKinds, ensureRestrictions } from "../lib/restrictions";
import { restrictionKey } from "../lib/restriction-keys";

const router: IRouter = Router();
function invalid(): never { throw new HttpError(400, "Məlumatları yoxlayın"); }
function positive(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) invalid();
  return value;
}
function body(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string,unknown>;
}
function text(value: unknown, max = 200, min = 0) {
  const raw = value ?? "";
  if (typeof raw !== "string" || raw.length > max || raw.trim().length < min || raw.includes("\0")) invalid();
  return raw.trim();
}
function reading(value: unknown) {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) invalid();
  return value;
}
const canCheck = requirePermission("records.create.scale", "records.create.other", "records.exit", "records.edit");
router.use(requireAuth, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!["GET", "HEAD"].includes(req.method) && (!req.is("application/json") ||
    req.get("sec-fetch-site") === "cross-site")) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  next();
});

// Compute from all of this plate's history, including historical Excel rows.
// No data duplication or stale training table after a correction/cancellation.
// The median resists occasional extreme weights; an open trip never supplies
// its own baseline. No raw record, customer or driver names are returned.
router.post("/vehicle", requirePermission("records.create.scale", "records.exit", "records.edit"), async (req, res) => {
  const values = body(req.body);
  const plateNumber = normalizePlate(text(values.plateNumber, 100));
  if (!plateNumber) invalid();
  const exclude = values.exclude == null ? null : positive(values.exclude);
  const { rows: [stats] } = await pool.query(`
    with previous as (
      select tare_kg, gross_kg, net_kg
      from public.records
      where plate_number=$1 and id<>$2 and status<>'cancelled'
        and (tare_kg is null or gross_kg is null or gross_kg >= tare_kg)
    )
    select count(*) filter(where tare_kg>0 and tare_kg<'Infinity')::int as "nTare",
      percentile_cont(0.5) within group(order by tare_kg)
        filter(where tare_kg>0 and tare_kg<'Infinity') as tare,
      count(*) filter(where net_kg>0 and net_kg<'Infinity')::int as "nLoad",
      percentile_cont(array[0.25,0.5,0.75]) within group(order by net_kg)
        filter(where net_kg>0 and net_kg<'Infinity') as load,
      percentile_cont(array[0.05,0.10,0.15,0.20,0.25,0.30,0.35,0.40,0.45,0.50,
        0.55,0.60,0.65,0.70,0.75,0.80,0.85,0.90,0.95]) within group(order by net_kg)
        filter(where net_kg>0 and net_kg<'Infinity') as landmarks
    from previous`, [plateNumber, exclude ?? 0]);
  res.json(stats);
});

// A change of name triggers only this indexed lookup. A new reading does
// not clear a known restriction or re-transmit driver/company names.
router.post("/identity", canCheck, async (req, res) => {
  const values = body(req.body);
  const blocked = await blockedKinds({
    plateNumber: text(values.plateNumber, 100), driverName: text(values.driverName, 500),
    senderCompanyName: text(values.senderCompanyName, 500),
    receiverCompanyName: text(values.receiverCompanyName, 500),
  });
  res.json({ blocked });
});

router.post("/registration", canCheck, async (req, res) => {
  const values = body(req.body);
  const companies = values.companies ?? [];
  if (!Array.isArray(companies) || companies.length > 2) invalid();
  const input = {
    companies: companies.map(positive), projectId: values.projectId == null ? null : positive(values.projectId),
    at: text(values.at, 48), plateNumber: normalizePlate(text(values.plateNumber, 100)),
    kind: text(values.kind, 48, 1), direction: text(values.direction, 16, 1),
    documentNo: text(values.documentNo, 500), grossKg: reading(values.grossKg), tareKg: reading(values.tareKg),
  };
  if (input.at && !Number.isFinite(Date.parse(input.at))) invalid();
  if (!["in", "out", "internal"].includes(input.direction)) invalid();

  // Evidence must include a matching document or a short time gap. An
  // ordinary subsequent visit by the same truck never blocks a new trip.
  const [duplicate, mismatch] = await Promise.all([
    input.plateNumber && input.at ? pool.query(`
      select exists (select from public.records
        where plate_number=$1 and status<>'cancelled' and operation_type::text=$2
          and direction::text=$3 and (
            ($4::text<>'' and lower(btrim(document_no))=lower($4)) or
            abs(extract(epoch from coalesce(entry_at,exit_at) - $5::timestamptz)) <= 60 or
            (abs(extract(epoch from coalesce(entry_at,exit_at) - $5::timestamptz)) <= 900
              and ((gross_kg=$6 and gross_kg>0) or (tare_kg=$7 and tare_kg>0)))
          )) as found`, [input.plateNumber, input.kind, input.direction, input.documentNo,
            input.at, input.grossKg, input.tareKg]).then(r => r.rows[0]?.found === true) : false,
    input.companies.length && input.projectId ? pool.query(`
      with pairs as (
        select sender_company_id as company, project_id as project from public.records
          where sender_company_id=any($1::int[]) and project_id is not null and status<>'cancelled'
        union all
        select receiver_company_id, project_id from public.records
          where receiver_company_id=any($1::int[]) and project_id is not null and status<>'cancelled'
            and receiver_company_id is distinct from sender_company_id
      ), grouped as (select company, project, count(*) as n from pairs group by company,project)
      select exists(select from grouped group by company
        having sum(n)>=5 and max(n)>=0.9*sum(n) and not bool_or(project=$2)) as found
    `, [input.companies, input.projectId]).then(r => r.rows[0]?.found === true) : false,
  ]);
  res.json({ duplicate, mismatch });
});

router.use(async (req, _res, next) => {
  if (!recordAdmin(req.user!)) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  await ensureRestrictions();
  next();
});

// Only administrators can list names or see the reason for a decision.
router.get("/blacklist", async (_req, res) => {
  const { rows } = await pool.query(`
    select id, kind, label, reason, added_at as "addedAt" from sb_registration.entry_restrictions
    where released_at is null order by added_at desc, id desc`);
  res.json(rows);
});
router.post("/blacklist", async (req, res) => {
  const values = body(req.body);
  const kind = values.kind;
  if (kind !== "plate" && kind !== "company" && kind !== "driver") invalid();
  const original = text(values.label, kind === "plate" ? 100 : 200, 2);
  const label = kind === "company" ? canonicalLabel(original) : original;
  const reason = text(values.reason, 500, 3);
  const key = restrictionKey(kind, label);
  if (key.length < 2 || (kind === "plate" && !/^[\sA-Za-z0-9ƏÖÜĞIİŞÇəöüğışç._-]+$/u.test(label))) invalid();
  const { rows } = await pool.query(`
    insert into sb_registration.entry_restrictions(kind,label,search_key,reason,added_by)
      values($1,$2,$3,$4,$5) on conflict do nothing returning id`, [kind,label,key,reason,req.user!.id]);
  if (!rows.length) throw new HttpError(409, "Bu məlumat artıq qara siyahıdadır");
  await logFromRequest(req, { action:"restrictions.add", entityType:"restriction", entityId:rows[0].id,
    summary:"Qara siyahıya əlavə edildi", details:{kind} });
  res.status(201).json({ ok:true });
});
router.post("/blacklist/:id/release", async (req, res) => {
  const id = positive(Number(req.params.id));
  const { rowCount } = await pool.query(`
    update sb_registration.entry_restrictions set released_at=now(), released_by=$2
    where id=$1 and released_at is null`, [id, req.user!.id]);
  if (!rowCount) throw new HttpError(404, "Qeyd tapılmadı");
  await logFromRequest(req, { action:"restrictions.release",entityType:"restriction",entityId:id,
    summary:"Qara siyahıdan çıxarıldı" });
  res.json({ ok:true });
});

const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) res.status(err.status).json({ error:err.message });
  else res.status(503).json({ error:"Yoxlama müvəqqəti əlçatan deyil" });
};
router.use(errors);
export default router;
