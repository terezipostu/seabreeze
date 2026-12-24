import {
  Router,
  type ErrorRequestHandler,
  type IRouter,
  type Response,
} from "express";
import { pool } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import { HttpError } from "../lib/http-error";
import { changed } from "../lib/live-updates";
import { recordAdmin } from "../lib/record-admin";
import { bakuDateString, isRealDate } from "../lib/time";
import { ORIGIN } from "../lib/writing-policy";

const router: IRouter = Router();
const PAGE = 30;
const rules = "sb_registration.billing_rules";
const entries = "sb_registration.billing_entries";

function check(
  condition: unknown,
  msg = "Göndərilən məlumatı yoxlayın",
): asserts condition {
  if (!condition) throw new HttpError(400, msg);
}
function conflict(msg = "Məlumat artıq dəyişib. Siyahını yeniləyin."): never {
  throw new HttpError(409, msg);
}
function fields(input: unknown, names: string[]) {
  check(
    input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      Object.keys(input).every((k) => names.includes(k)),
  );
  return input as Record<string, unknown>;
}
function id(value: unknown): number {
  check(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0 &&
      value <= 2147483647,
    "Seçimi yoxlayın",
  );
  return value;
}
function param(value: unknown): number {
  check(typeof value === "string" && /^[1-9]\d{0,9}$/.test(value));
  return id(Number(value));
}
function amount(value: unknown) {
  check(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0 &&
      value <= 999_999_999,
    "Məbləğ 0,01 və 9 999 999,99 AZN arasında olmalıdır",
  );
  return value;
}
function memo(value: unknown, required = false) {
  check(
    typeof value === "string" &&
      value.trim().length <= 300 &&
      !/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    "Qeyd ən çoxu 300 simvol ola bilər",
  );
  const clean = value.trim();
  if (required) check(clean.length >= 3, "Ləğv səbəbini yazın");
  return clean;
}
function done(res: Response) {
  changed("billing");
  res.json({ ok: true });
}
router.use(requireAuth, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!recordAdmin(req.user!)) throw new HttpError(403, "Səlahiyyət yoxdur");
  if (
    req.method === "POST" &&
    (req.get("origin") !== ORIGIN || !req.is("application/json"))
  )
    throw new HttpError(403, "Sorğu qəbul edilmədi");
  next();
});

// One statement keeps tariff history and outstanding sums on the same snapshot.
// Never derive the financial balance from the currently paginated detail view.
const snapshot = `
  with tariffs as (
    select b.id,b.company_id as "companyId",c.name as "companyName",b.project_id as "projectId",
      p.name as "projectName", b.side, b.rate,b.starts_at as "startsAt",b.ends_at as "endsAt"
    from ${rules} b join public.companies c on c.id=b.company_id
    join public.projects p on p.id=b.project_id
  ), totals as (
    select company_id,project_id,
      coalesce(sum(amount) filter (where kind='opening'),0) as opening,
      coalesce(sum(amount) filter (where kind='charge'),0) as charged,
      coalesce(sum(amount) filter (where kind='payment'),0) as paid,
      count(*) filter (where kind='charge') as count
    from ${entries} where voided_at is null group by company_id,project_id
  ), balances as (
    select company_id as "companyId",c.name as "companyName",project_id as "projectId",p.name as "projectName",
      t.opening,t.charged,t.paid,t.count,t.opening+t.charged-t.paid as balance
    from totals t join public.companies c on c.id=t.company_id join public.projects p on p.id=t.project_id
  ), old_pairs as (
    select distinct e.company_id as "companyId",c.name as "companyName",e.project_id as "projectId",p.name as "projectName"
    from ${entries} e join public.companies c on c.id=e.company_id join public.projects p on p.id=e.project_id
    where e.voided_at is not null and not exists (
      select from totals t where t.company_id=e.company_id and t.project_id=e.project_id
    )
  )
  select coalesce((select json_agg(t order by t.id desc) from tariffs t),'[]') as rules,
    coalesce((select json_agg(b order by b.balance desc,b."companyName",b."projectName") from balances b),'[]') as balances,
    coalesce((select json_agg(h) from old_pairs h),'[]') as "historyPairs"`;

router.get("/", async (_req, res) => {
  res.json((await pool.query(snapshot)).rows[0]);
});

router.get("/entries", async (req, res) => {
  const query = fields(req.query, ["companyId", "projectId", "page"]);
  const page = param(query.page ?? "1");
  const args = [
    query.companyId === undefined ? null : param(query.companyId),
    query.projectId === undefined ? null : param(query.projectId),
    PAGE,
    (page - 1) * PAGE,
  ];
  const filter =
    "($1::int is null or company_id=$1) and ($2::int is null or project_id=$2)";
  const result = await pool.query(
    `
    with subset as (
      select * from ${entries} where ${filter} order by day desc,id desc limit $3 offset $4
    ), items as (
      select e.id,e.kind,e.company_id as "companyId",c.name as "companyName",e.project_id as "projectId",
        p.name as "projectName",e.amount,e.day,e.note,e.record_id as "recordId",e.receipt_no as "receiptNo",
        e.plate_number as "plateNumber",coalesce(u.full_name,'Sistem') as "actorName",
        e.voided_at is not null as voided,e.void_reason as reason
      from subset e join public.companies c on c.id=e.company_id join public.projects p on p.id=e.project_id
      left join public.users u on u.id=e.actor_id
    )
    select (select count(*)::int from ${entries} where ${filter}) as total,
      coalesce(json_agg(i order by day desc,id desc),'[]') as items from items i`,
    args,
  );
  res.json({ ...result.rows[0], pageSize: PAGE });
});

router.post("/rules", async (req, res) => {
  const body = fields(req.body, ["companyId", "projectId", "side", "rate"]);
  check(
    body.side === "sender" || body.side === "receiver",
    "Ödəyən tərəfi seçin",
  );
  const result = await pool.query(
    `
    insert into ${rules}(company_id,project_id,side,rate,created_by)
      select c.id,p.id,$3,$4,$5 from public.companies c cross join public.projects p
      where c.id=$1 and p.id=$2 and c.is_active and p.is_active`,
    [
      id(body.companyId),
      id(body.projectId),
      body.side,
      amount(body.rate),
      req.user!.id,
    ],
  );
  check(result.rowCount, "Siyahıdan aktiv şirkət və layihə seçin");
  done(res);
});

// Prices are versioned. A guarded UPDATE is the concurrency check and the two
// intervals touch at exactly one timestamp, without repricing older weighings.
router.post("/rules/:id", async (req, res) => {
  const body = fields(req.body, ["rate"]);
  const result = await pool.query(
    `
    with prior as (
      update ${rules} set ends_at=now(),closed_by=$2
      where id=$1 and ends_at is null and rate<>$3
      returning company_id,project_id,side,ends_at
    )
    insert into ${rules}(company_id,project_id,side,rate,created_by,starts_at)
      select company_id,project_id,side,$3,$2,ends_at from prior`,
    [param(req.params.id), req.user!.id, amount(body.rate)],
  );
  if (!result.rowCount)
    conflict("Tarif eynidir və ya qayda dəyişib. Siyahını yeniləyin.");
  done(res);
});

router.post("/rules/:id/close", async (req, res) => {
  fields(req.body, []);
  const result = await pool.query(
    `update ${rules} set ends_at=now(),closed_by=$2
    where id=$1 and ends_at is null`,
    [param(req.params.id), req.user!.id],
  );
  if (!result.rowCount) conflict();
  done(res);
});

// A lost HTTP reply is safe to retry with the same operation UUID. A second
// request may wait on a concurrent INSERT, so re-read in a fresh snapshot.
router.post("/entries", async (req, res) => {
  const body = fields(req.body, [
    "kind",
    "companyId",
    "projectId",
    "amount",
    "day",
    "note",
    "requestId",
  ]);
  check(
    body.kind === "opening" || body.kind === "payment",
    "Əməliyyat növünü seçin",
  );
  check(
    typeof body.day === "string" &&
      isRealDate(body.day) &&
      body.day >= "0001-01-01" &&
      body.day <= bakuDateString(new Date()),
    "Gələcək tarix seçməyin. Tarixi yoxlayın.",
  );
  check(
    typeof body.requestId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        body.requestId,
      ),
    "Əməliyyat nömrəsi düzgün deyil",
  );
  const args = [
    id(body.companyId),
    id(body.projectId),
    body.kind,
    amount(body.amount),
    body.day,
    memo(body.note === undefined ? "" : body.note),
    req.user!.id,
    body.requestId,
  ];
  // Existing balances can still be settled after a catalogue row is archived.
  const result = await pool.query(
    `
    insert into ${entries}(company_id,project_id,kind,amount,day,note,actor_id,request_id)
      select c.id,p.id,$3,$4,$5,$6,$7,$8 from public.companies c cross join public.projects p
      where c.id=$1 and p.id=$2 and ((c.is_active and p.is_active) or
        ($3='payment' and exists(select from ${entries} where company_id=$1 and project_id=$2)))
      on conflict(request_id) do nothing`,
    args,
  );
  if (!result.rowCount) {
    const prior = await pool.query(
      `
      select (company_id,project_id,kind,amount,day,note,actor_id)=($1,$2,$3,$4,$5,$6,$7) as same
        from ${entries} where request_id=$8`,
      args,
    );
    check(prior.rowCount, "Şirkət və layihəni yoxlayın");
    if (!prior.rows[0].same)
      conflict("Bu əməliyyat nömrəsi ilə başqa məlumat saxlanılıb.");
    res.json({ ok: true });
    return;
  }
  done(res);
});

router.post("/entries/:id/void", async (req, res) => {
  const body = fields(req.body, ["reason"]);
  const result = await pool.query(
    `update ${entries} set voided_at=now(),voided_by=$2,void_reason=$3
    where id=$1 and kind in ('opening','payment') and voided_at is null`,
    [param(req.params.id), req.user!.id, memo(body.reason, true)],
  );
  if (!result.rowCount)
    conflict(
      "Yalnız qüvvədə olan əl ilə daxil edilmiş borcu və ya ödənişi ləğv etmək olar.",
    );
  done(res);
});

const handle: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError)
    res.status(err.status).json({ error: err.message });
  else if (err?.code === "23505" && err?.constraint === "billing_rules_live")
    res
      .status(409)
      .json({
        error: "Bu şirkət və layihə üçün aktiv tarif var. Ödəyən tərəfi dəyişmək üçün əvvəlki tarifi dayandırın.",
      });
  else {
    req.log?.error(
      { event: "billing.request.failed", sqlState: err?.code },
      "Billing request failed",
    );
    res
      .status(503)
      .json({
        error: "Əməliyyatı təsdiqləmək mümkün olmadı. Siyahını yeniləyin.",
      });
  }
};
router.use(handle);
export default router;
