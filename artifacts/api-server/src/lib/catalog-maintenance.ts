import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { aliasKey, installAliases } from "./catalog-aliases";
import { mergeCatalog } from "./catalog-merge";
import { repairWarehouse } from "./warehouse-repair";
import { HttpError } from "./http-error";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
// Only the approved batch can be used. Its private labels are supplied
// by the signed-in staging administrator or the offline live installer.
export function approvedBatch(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 2048)
    throw new HttpError(400, "Ad siyahısı gözlənilir.");
  const text = raw.trim().replace(/\r\n?/g, "\n").normalize("NFC");
  if (
    digest(text) !==
    "a14bd37befbfd046a515e9873b52640a2e4bddc426e8bf99e549399849b3b97e"
  )
    throw new HttpError(400, "Siyahı təsdiqlənmiş paketlə uyğun gəlmir.");
  return text.split("\n").flatMap((line) => {
    const values = line.split("|");
    return values.map((source) => ({ source, target: values[0]! }));
  });
}

type Actor = { id: number; role: "super_admin"; fullName: string };
export async function runCatalogJob(
  raw: unknown,
  scope: "stage" | "live",
  actor: Actor | null,
  apply: boolean,
  preview?: string,
) {
  const aliases = approvedBatch(raw);
  const c = await pool.connect();
  let done = false;
  try {
    await c.query("begin");
    await c.query(
      "set local statement_timeout='85s'; set local lock_timeout='4s'; set local idle_in_transaction_session_timeout='60s'",
    );
    const {
      rows: [env],
    } = await c.query(`select current_database() as db, current_user as owner,
      session_user=current_user and inet_server_addr() is null and current_setting('server_version_num')::int/10000=17
        and not pg_is_in_recovery() as local, current_setting('port') as port,
      exists(select from pg_namespace where nspname='sb_registration' and nspowner=current_user::regrole) as owned`);
    const stage = scope === "stage";
    if (
      !env.local ||
      !env.owned ||
      env.db !== (stage ? "seabreeze_stage" : "seabreeze_live") ||
      env.owner !== (stage ? "sbstage" : "sbconstruction") ||
      env.port !== (stage ? "55458" : "5432") ||
      (stage ? !actor || actor.role !== "super_admin" : actor !== null)
    ) {
      throw new HttpError(403, "Baza və ya hesab uyğun gəlmir.");
    }
    if (
      !(await c.query("select pg_try_advisory_xact_lock(760056) as ok")).rows[0]
        .ok
    )
      throw new HttpError(409, "Eyni iş hazırda davam edir.");
    await c.query("lock table public.import_sessions in share mode");
    if (
      (
        await c.query(
          "select 1 from public.import_sessions where status='running' limit 1",
        )
      ).rowCount
    )
      throw new HttpError(409, "Əvvəlcə idxalın bitməsini gözləyin.");
    const by = actor ?? {
      role: "super_admin" as const,
      id: 0,
      fullName: "Sistem",
    };
    const catalog = await mergeCatalog(c, by, aliases, !apply);
    await c.query(
      "lock table public.warehouse_cargo,public.warehouse_cargo_records,public.warehouse_cargo_history in share row exclusive mode",
    );
    const warehouse = await repairWarehouse(c, by, apply);
    const check = digest(
      JSON.stringify({
        catalog,
        warehouse: { ...warehouse, created: 0, datesFixed: 0 },
      }),
    );
    if (stage && apply && check !== preview)
      throw new HttpError(409, "Məlumatlar dəyişib. Yenidən yoxlayın.");
    if (apply) {
      const after = await repairWarehouse(c, by, false);
      if (
        after.missing !== 0 ||
        after.dateFixable !== 0 ||
        after.linked !== warehouse.linked + warehouse.created ||
        after.eligible !== warehouse.eligible
      )
        throw new HttpError(409, "Anbar üzrə yekun yoxlama keçmədi.");
      const audit = await mergeCatalog(c, by, aliases, true);
      if (
        audit.records ||
        audit.companies ||
        audit.projects ||
        audit.vehicles ||
        audit.templates
      )
        throw new HttpError(409, "Adlar üzrə yekun yoxlama keçmədi.");
      await c.query(`create table if not exists sb_registration.catalog_aliases(
        source text primary key, target text not null, added_at timestamptz not null default now())`);
      await c.query(
        `insert into sb_registration.catalog_aliases(source,target)
        select source,target from jsonb_to_recordset($1::jsonb) as t(source text,target text) on conflict do nothing`,
        [
          JSON.stringify(
            aliases.map((a) => ({ ...a, source: aliasKey(a.source) })),
          ),
        ],
      );
      const final = (
        await c.query<{ source: string; target: string }>(
          "select source,target from sb_registration.catalog_aliases",
        )
      ).rows;
      if (
        aliases.some(
          (a) =>
            !final.some(
              (v) => v.source === aliasKey(a.source) && v.target === a.target,
            ),
        )
      )
        throw new HttpError(409, "Əvvəlki uyğunluqla ziddiyyət yarandı.");
      await c.query("commit");
      done = true;
      installAliases(final);
    } else {
      await c.query("rollback");
      done = true;
    }
    return { applied: apply, catalog, warehouse, check };
  } finally {
    if (!done) await c.query("rollback").catch(() => {});
    c.release(!done);
  }
}
