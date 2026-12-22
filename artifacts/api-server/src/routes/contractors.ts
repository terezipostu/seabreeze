import { Router, type IRouter, type Request, type Response } from "express";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { pool } from "@workspace/db";
import { clearLoginFailures, loginLocked, noteLoginFailure } from "../lib/auth";
import { clientAddress } from "../lib/client-ip";
import { logFromRequest } from "../lib/activity";
import { HttpError } from "../lib/http-error";
import { addDays, bakuDateString, isRealDate } from "../lib/time";
import {
  arrival,
  companyPassword,
  companyUser,
  integer,
  pageNumber,
  portalIdentity,
  portalLife,
  requireText,
} from "../lib/contractor-policy";

const router: IRouter = Router();
const path = "/api/contractors";
const cookie = "sb_contract";
const cookieSettings = {
  path,
  sameSite: "strict" as const,
  secure: process.env.NODE_ENV === "production",
  httpOnly: true,
};
const accounts = "sb_registration.contractor_accounts";
const bookings = "sb_registration.load_reservations";
const schema = `
  CREATE TABLE IF NOT EXISTS ${accounts} (
    id serial PRIMARY KEY,
    company_id int REFERENCES public.companies(id) ON DELETE SET NULL,
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    enabled boolean NOT NULL DEFAULT TRUE,
    generation int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
  );
  CREATE TABLE IF NOT EXISTS ${bookings} (
    id serial PRIMARY KEY,
    account_id int NOT NULL REFERENCES ${accounts}(id),
    company_id int REFERENCES public.companies(id) ON DELETE SET NULL,
    day date NOT NULL,
    eta time(0) NOT NULL,
    plate text NOT NULL,
    material text NOT NULL,
    status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','arrived','cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    changed_at timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS load_reservations_slot ON ${bookings}(company_id,day,plate,eta)
    WHERE status <> 'cancelled';
  CREATE INDEX IF NOT EXISTS load_reservations_day ON ${bookings}(day,eta,id);
`;
type DB = Pick<typeof pool, "query">;
async function transaction<T>(work: (db: DB) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
let ready: Promise<void> | undefined;
function init() {
  return (ready ??= transaction(async (db) => {
    await db.query("SET LOCAL lock_timeout = '2s'");
    await db.query("SELECT pg_advisory_xact_lock(18710,9151)");
    await db.query(schema);
  }).catch((err) => {
    ready = undefined;
    throw err;
  }));
}
const forbidden = () => new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
const expired = () => new HttpError(401, "Yenidən daxil olun");
function staff(req: Request, adminOnly = false) {
  if (!req.user) throw expired();
  const { role } = req.user;
  if (
    role !== "admin" &&
    role !== "super_admin" &&
    (adminOnly || !["op_excel", "op_1c"].includes(role))
  )
    throw forbidden();
}
type Company = {
  account: number;
  company: number;
  name: string;
  username: string;
};
/** The signed contractor cookie never grants a panel role; panel logins cannot select a tenant.
 * Keep the access check and the data request together, also during password changes. */
async function scoped<T>(
  req: Request,
  work: (db: DB, own: Company) => Promise<T>,
  requireSameAccount = true,
) {
  const id = portalIdentity(req.signedCookies?.[cookie]);
  if (
    !id ||
    (requireSameAccount && req.get("X-Portal-Account") !== String(id.account))
  )
    throw expired();
  await init();
  return transaction(async (db) => {
    const {
      rows: [own],
    } = await db.query<Company>(
      `
      SELECT a.id AS account, c.id AS company, c.name, a.username
      FROM ${accounts} a JOIN public.companies c ON c.id=a.company_id
      WHERE a.id=$1 AND a.company_id=$2 AND a.generation=$3 AND a.enabled AND c.is_active
      FOR SHARE OF a,c`,
      [id.account, id.company, id.generation],
    );
    if (!own) throw expired();
    return work(db, own);
  });
}
function endpoint(handler: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      const body = await handler(req, res);
      res.json(body);
    } catch (err) {
      // SQL errors may contain private data. Return fixed, data-free errors only.
      if (err instanceof HttpError)
        res.status(err.status).json({ error: err.message });
      else if ((err as { code?: string })?.code === "23505")
        res.status(409).json({ error: "Belə qeyd artıq var" });
      else res.status(503).json({ error: "Məlumatı emal etmək mümkün olmadı" });
    }
  };
}
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const origin = req.get("Origin");
  const allowed = process.env.PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (
    (origin && allowed && origin !== allowed) ||
    (req.get("Sec-Fetch-Site") &&
      req.get("Sec-Fetch-Site") !== "same-origin") ||
    (req.method !== "GET" &&
      (!req.is("application/json") || req.get("X-Portal-Request") !== "1"))
  ) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  next();
});

// No contractor credential or cookie is stored in the panel's user/session tables.
let dummy: Promise<string> | undefined;
router.post(
  "/login",
  endpoint(async (req, res) => {
    const username = companyUser(req.body?.username);
    const secret = companyPassword(req.body?.password);
    const ip = clientAddress(req.headers, req.socket.remoteAddress).ip;
    const key = "contractor:" + username;
    if (loginLocked(key, ip))
      throw new HttpError(
        429,
        "Çox sayda uğursuz cəhd. 5 dəqiqə sonra yenidən yoxlayın.",
      );
    await init();
    const {
      rows: [actor],
    } = await pool.query(
      `SELECT id,company_id,password_hash,generation FROM ${accounts}
    WHERE username=$1 AND enabled AND company_id IS NOT NULL`,
      [username],
    );
    const hash: string =
      actor?.password_hash ??
      (await (dummy ??= bcrypt.hash(randomBytes(24).toString("hex"), 12)));
    const match = await bcrypt.compare(secret, hash);
    const accepted =
      match && actor
        ? (
            await pool.query(
              `UPDATE ${accounts} AS a SET last_login_at=now()
    FROM public.companies c WHERE c.id=a.company_id AND c.is_active AND a.enabled
    AND a.id=$1 AND a.generation=$2 AND a.company_id=$3 AND a.password_hash=$4 RETURNING a.id`,
              [actor.id, actor.generation, actor.company_id, hash],
            )
          ).rowCount
        : 0;
    if (!accepted) {
      noteLoginFailure(key, ip);
      throw new HttpError(401, "İstifadəçi adı və ya şifrə yanlışdır");
    }
    clearLoginFailures(key, ip);
    const signed = [
      "company1",
      actor.id,
      actor.company_id,
      actor.generation,
      Date.now() + portalLife,
    ].join(":");
    res.cookie(cookie, signed, {
      ...cookieSettings,
      signed: true,
      maxAge: portalLife,
    });
    return { ok: true };
  }),
);
router.get(
  "/me",
  endpoint((req) =>
    scoped(
      req,
      async (_, own) => ({
        ...own,
        tomorrow: addDays(bakuDateString(new Date()), 1),
      }),
      false,
    ),
  ),
);
router.post(
  "/logout",
  endpoint(async (req, res) => {
    await scoped(req, async (db, own) => {
      await db.query(
        `UPDATE ${accounts} SET generation=generation+1 WHERE id=$1`,
        [own.account],
      );
    });
    res.clearCookie(cookie, cookieSettings);
    return { ok: true };
  }),
);

/** For a ticket linked to both companies only document and material facts are shown.
 * No phone numbers, internal notes, employee information or private PDF routes. */
router.get(
  "/records",
  endpoint((req) =>
    scoped(req, async (db, own) => {
      const page = pageNumber(req.query.page);
      const term = req.query.q ? requireText(req.query.q, 64).trim() : "";
      const direction = req.query.direction ?? "",
        side = req.query.side ?? "";
      if (
        typeof direction !== "string" ||
        !["", "in", "out", "internal"].includes(direction) ||
        typeof side !== "string" ||
        !["", "sent", "received"].includes(side)
      )
        throw new HttpError(400, "Yanlış sorğu");
      const { rows } = await db.query(
        `
    WITH tickets AS MATERIALIZED (
      SELECT r.id, coalesce(r.entry_at,r.exit_at,r.operation_date,r.created_at) AS at,
        r.entry_at AS "entryAt",r.exit_at AS "exitAt",r.direction, r.operation_type AS kind, r.plate_number AS plate,
        r.document_no AS doc,coalesce(r.receipt_no,r.original_receipt_no) AS receipt,
        r.project_name AS project,r.gross_kg AS gross,r.tare_kg AS tare,r.net_kg AS net,
        r.document_weight_kg AS "documentWeight",r.status,
        r.sender_company_id=$1 AS sender,r.receiver_company_id=$1 AS receiver
      FROM public.records r
      WHERE (r.sender_company_id=$1 OR r.receiver_company_id=$1)
        AND ($5::text='' OR ($5='sent' AND r.sender_company_id=$1) OR ($5='received' AND r.receiver_company_id=$1))
        AND r.status IN ('active','archive_import')
        AND ($2::text='' OR r.direction::text=$2)
        AND ($3::text='' OR position(lower($3) in lower(r.plate_number))>0
          OR position(lower($3) in lower(r.document_no))>0
          OR position(lower($3) in lower(coalesce(r.receipt_no,r.original_receipt_no)))>0)
      ORDER BY at DESC,r.id DESC LIMIT 26 OFFSET $4
    )
    SELECT t.*,coalesce((SELECT json_agg(json_build_object('name',l.product_name,'qty',l.quantity,
       'unit',coalesce(l.unit_text,l.unit::text),'kg',l.document_weight_kg) ORDER BY l.sort_order,l.id)
       FROM public.record_lines l WHERE l.record_id=t.id),'[]') AS lines
    FROM tickets t ORDER BY t.at DESC,t.id DESC
  `,
        [own.company, direction, term, (page - 1) * 25, side],
      );
      return { rows: rows.slice(0, 25), more: rows.length > 25 };
    }),
  ),
);

const fields = `b.id, to_char(b.day,'YYYY-MM-DD') AS day, to_char(b.eta,'HH24:MI') AS time,
  b.plate,b.material,b.status`;
router.get(
  "/bookings",
  endpoint((req) =>
    scoped(req, async (db, own) => {
      const page = pageNumber(req.query.page);
      const { rows } = await db.query(
        `SELECT ${fields} FROM ${bookings} b WHERE b.company_id=$1
    ORDER BY b.day DESC,b.eta DESC,b.id DESC LIMIT 26 OFFSET $2`,
        [own.company, (page - 1) * 25],
      );
      return { rows: rows.slice(0, 25), more: rows.length > 25 };
    }),
  ),
);
router.post(
  "/bookings",
  endpoint((req) =>
    scoped(req, async (db, own) => {
      const a = arrival(req.body);
      const {
        rows: [b],
      } = await db.query(
        `INSERT INTO ${bookings}(account_id,company_id,day,eta,plate,material)
    SELECT $1,$2,$3::date,$4::time,$5,$6 WHERE $3::date > (now() AT TIME ZONE 'Asia/Baku')::date
    RETURNING id`,
        [own.account, own.company, a.day, a.time, a.plate, a.material],
      );
      if (!b) throw new HttpError(409, "Tarixi yeniləyin");
      return { id: b.id };
    }),
  ),
);
router.post(
  "/cancel",
  endpoint((req) =>
    scoped(req, async (db, own) => {
      const id = integer(req.body?.id);
      const changed = await db.query(
        `UPDATE ${bookings} SET status='cancelled', changed_at=now()
    WHERE id=$1 AND company_id=$2 AND status='planned' AND (day+eta)>now() AT TIME ZONE 'Asia/Baku'`,
        [id, own.company],
      );
      if (!changed.rowCount)
        throw new HttpError(409, "Rezervasiyanı yeniləyin");
      return { ok: true };
    }),
  ),
);

router.get(
  "/staff/bookings",
  endpoint(async (req) => {
    staff(req);
    const day = requireText(req.query.day, 10);
    if (!isRealDate(day)) throw new HttpError(400, "Tarix düzgün deyil");
    await init();
    const { rows } = await pool.query(
      `SELECT ${fields}, c.name AS company FROM ${bookings} b
    JOIN public.companies c ON c.id=b.company_id WHERE b.day=$1::date ORDER BY b.eta,b.id`,
      [day],
    );
    return { rows };
  }),
);
router.post(
  "/staff/status",
  endpoint(async (req) => {
    staff(req);
    const id = integer(req.body?.id),
      status = req.body?.status;
    if (status !== "arrived" && status !== "cancelled")
      throw new HttpError(400, "Yanlış sorğu");
    await init();
    const changed = await pool.query(
      `UPDATE ${bookings} SET status=$2, changed_at=now()
    WHERE id=$1 AND status='planned' AND ($2='cancelled' OR day<=(now() AT TIME ZONE 'Asia/Baku')::date)`,
      [id, status],
    );
    if (!changed.rowCount) throw new HttpError(409, "Rezervasiyanı yeniləyin");
    await logFromRequest(req, {
      action: "reservation.update",
      entityType: "load_reservation",
      entityId: id,
      summary:
        status === "arrived" ? "Avtomobil gəldi" : "Rezervasiya ləğv edildi",
    });
    return { ok: true };
  }),
);
router.get(
  "/staff/companies",
  endpoint(async (req) => {
    staff(req, true);
    const term = req.query.q ? requireText(req.query.q, 140).trim() : "";
    const { rows } = await pool.query(
      `SELECT id,name FROM public.companies
    WHERE is_active AND position(lower($1::text) in lower(name))>0 ORDER BY name LIMIT 40`,
      [term],
    );
    return { rows };
  }),
);
router.get(
  "/staff/accounts",
  endpoint(async (req) => {
    staff(req, true);
    await init();
    const { rows } =
      await pool.query(`SELECT a.id, a.username, a.company_id AS "companyId",a.enabled,
    c.name AS company, coalesce(c.is_active,false) AS active, a.last_login_at AS "lastLogin"
    FROM ${accounts} a LEFT JOIN public.companies c ON c.id=a.company_id ORDER BY company,a.username`);
    return { rows };
  }),
);
router.post(
  "/staff/accounts",
  endpoint(async (req) => {
    staff(req, true);
    const company = integer(req.body?.companyId),
      name = companyUser(req.body?.username);
    const hash = await bcrypt.hash(companyPassword(req.body?.password), 12);
    await init();
    const {
      rows: [account],
    } = await pool.query(
      `INSERT INTO ${accounts}(company_id,username,password_hash)
    SELECT c.id,$2,$3 FROM public.companies c WHERE c.id=$1 AND c.is_active RETURNING id`,
      [company, name, hash],
    );
    if (!account) throw new HttpError(400, "Şirkət tapılmadı");
    await logFromRequest(req, {
      action: "contractor.create",
      entityType: "contractor",
      entityId: account.id,
      summary: "Podratçı kabineti yaradıldı",
      details: { companyId: company },
    });
    return { ok: true };
  }),
);
router.post(
  "/staff/access",
  endpoint(async (req) => {
    staff(req, true);
    const id = integer(req.body?.id);
    const password = req.body?.password;
    const enabled = req.body?.enabled;
    if (!(
      (typeof enabled === "boolean" && password === undefined) ||
      (enabled === undefined && typeof password === "string")
    ))
      throw new HttpError(400, "Yanlış sorğu");
    await init();
    const hash =
      password === undefined
        ? null
        : await bcrypt.hash(companyPassword(password), 12);
    const result = await pool.query(
      `UPDATE ${accounts} SET enabled=coalesce($2,enabled),
    password_hash=coalesce($3,password_hash), generation=generation+1
    WHERE id=$1 AND ($2 IS NOT TRUE OR EXISTS(SELECT FROM public.companies WHERE id=company_id AND is_active))`,
      [id, enabled ?? null, hash],
    );
    if (!result.rowCount) throw new HttpError(409, "Şirkət hesabını yoxlayın");
    await logFromRequest(req, {
      action: "contractor.update",
      entityType: "contractor",
      entityId: id,
      summary: hash
        ? "Podratçı şifrəsi yeniləndi"
        : enabled
          ? "Podratçı girişi açıldı"
          : "Podratçı girişi dayandırıldı",
    });
    return { ok: true };
  }),
);
export default router;
