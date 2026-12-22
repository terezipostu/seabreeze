import { pool, sessionsTable, type User } from "@workspace/db";
import { sql } from "drizzle-orm";
import { describeClient } from "./user-agent";
import { HttpError } from "./http-error";
import type { Request } from "express";

let ready: Promise<void> | undefined;
export function ensureAccess() {
  return (ready ??= pool
    .query(
      `create table if not exists sb_registration.access_devices (
    id serial primary key, user_id integer not null references public.users(id) on delete cascade,
    tag bytea not null, label text, seen timestamptz, blocked boolean not null default false,
    changed_by integer, changed_at timestamptz, unique(user_id,tag))`,
    )
    .then(() => {})
    .catch((e) => {
      ready = undefined;
      throw e;
    }));
}

// A digest identifies the browser only inside Postgres. The admin sees a
// separate integer. No cookie, session credential or raw header is returned.
const tag = "sha256(convert_to(coalesce(device_id, 'legacy:' || id), 'UTF8'))";
export const allowedBrowser = sql`not exists (select 1 from sb_registration.access_devices d
  where d.user_id=${sessionsTable.userId} and d.blocked
    and d.tag=sha256(convert_to(coalesce(${sessionsTable.deviceId}, 'legacy:' || ${sessionsTable.id}), 'UTF8')))`;

async function observe(req: Request, user: number, key: string) {
  const c = describeClient(req.headers);
  const label = [
    c.deviceKind,
    c.deviceModel,
    c.osName,
    c.browserName,
    c.browserVersion,
  ]
    .filter(Boolean)
    .join(" · ");
  await ensureAccess();
  const { rows } = await pool.query(
    `insert into sb_registration.access_devices(user_id,tag,label,seen)
    values($1,sha256(convert_to($2::text,'UTF8')),$3,now())
    on conflict(user_id,tag) do update set label=excluded.label,seen=excluded.seen returning blocked`,
    [user, key, label],
  );
  return rows[0].blocked as boolean;
}
export function deniedBrowser(req: Request, user: number, key: string) {
  return observe(req, user, key).catch(() => {
    throw new Error("Device status unavailable");
  });
}
const last = new Map<number, number>();
export function touchDevice(req: Request, user: number, key: string) {
  // Per-user throttle is for metadata only. Every request checks allowedBrowser.
  if ((last.get(user) ?? 0) > Date.now()) return;
  last.set(user, Date.now() + 30000);
  void observe(req, user, key).catch(() => last.delete(user));
}
export async function accessList(actor: User, session: string) {
  await ensureAccess();
  await pool.query(`insert into sb_registration.access_devices(user_id,tag)
    select distinct user_id,${tag} from public.sessions where expires_at>now()
    on conflict(user_id,tag) do nothing`);
  const { rows } = await pool.query(
    `with active as (
    select user_id, ${tag} tag, max(created_at) signed_in, bool_or(id=$1) current_browser
    from public.sessions where expires_at>now() group by 1,2)
    select d.id, u.full_name, u.username, d.label, d.seen, d.blocked, a.signed_in,
      (u.role not in ('admin','super_admin') or u.id=$3 or $2) can_manage, coalesce(a.current_browser,false) as current_browser
    from sb_registration.access_devices d join public.users u on u.id=d.user_id
    left join active a on a.user_id=d.user_id and a.tag=d.tag
    where (d.blocked or a.user_id is not null)
      and (u.role<>'super_admin' or $2) order by d.blocked, d.seen desc nulls last, d.id`,
    [session, actor.role === "super_admin", actor.id],
  );
  return rows;
}
export async function toggleAccess(
  actor: User,
  session: string,
  id: number,
  block: boolean,
) {
  await ensureAccess();
  const c = await pool.connect();
  try {
    await c.query("begin");
    const { rows } = await c.query(
      `select d.user_id,d.tag from sb_registration.access_devices d
      join public.users u on u.id=d.user_id
      where d.id=$1 and (u.role<>'super_admin' or $2)
      and (u.role not in ('admin','super_admin') or u.id=$3 or $2)
      and not exists(select 1 from public.sessions where id=$4 and user_id=d.user_id and ${tag}=d.tag)
      for update of d`,
      [id, actor.role === "super_admin", actor.id, session],
    );
    if (!rows[0])
      throw new HttpError(403, "Bu cihazın girişini dəyişmək olmaz");
    await c.query(
      `update sb_registration.access_devices set blocked=$2,changed_at=now(),changed_by=$3 where id=$1`,
      [id, block, actor.id],
    );
    if (block)
      await c.query(
        `delete from public.sessions where user_id=$1 and ${tag}=$2`,
        [rows[0].user_id, rows[0].tag],
      );
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
