import { approvedTemplates, seedTemplates } from "./seed-templates";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { NodePgClient } from "drizzle-orm/node-postgres";
import { pool } from "@workspace/db";
import { aliasKey, installAliases } from "./catalog-aliases";
import { mergeCatalog } from "./catalog-merge";
import { repairGoods, type GoodsPlan } from "./goods-repair";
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
type Client = Extract<NodePgClient, { release: unknown }>;
type Aliases = ReturnType<typeof approvedBatch>;
const GOODS_PACKET_SHA =
  "bfe6bb414db1632dc9ec2707de85ed75fb29bfa8ebb7bcbd765ed80248ad004c";

// This service knows the approved digest, never the spreadsheet or the plan.
// Verify the exact base64 text before decompressing or opening a connection.
export function approvedGoods(packet: unknown): {
  plan: GoodsPlan;
  manual: number;
} {
  const invalid = (): never => {
    throw new HttpError(
      400,
      "Mal sətirləri təsdiqlənmiş paketlə uyğun gəlmir.",
    );
  };
  if (
    typeof packet !== "string" ||
    !packet ||
    packet.length > 2 * 1024 * 1024 ||
    digest(packet) !== GOODS_PACKET_SHA
  )
    return invalid();
  try {
    const compressed = Buffer.from(packet, "base64");
    if (compressed.toString("base64") !== packet) return invalid();
    const { items, manual } = JSON.parse(
      gunzipSync(compressed, { maxOutputLength: 6 * 1024 * 1024 }).toString(
        "utf8",
      ),
    );
    if (!Number.isSafeInteger(manual) || manual < 0 || !Array.isArray(items))
      return invalid();
    const plan: GoodsPlan = items.map((item: unknown) => {
      if (
        !Array.isArray(item) ||
        item.length !== 3 ||
        !Array.isArray(item[1]) ||
        typeof item[2] !== "string"
      )
        return invalid();
      const lines = item[1].map((line: unknown) => {
        if (!Array.isArray(line) || line.length !== 3) return invalid();
        return { name: line[0], quantity: line[1], unitText: line[2] };
      });
      return {
        rowNo: item[0],
        lines,
        ...(item[2] ? { totalNote: item[2] } : {}),
      };
    });
    return { plan, manual };
  } catch {
    return invalid();
  }
}

// All jobs share the identity checks, import lock and transaction. Refresh the
// in-memory aliases only after *all* work on this connection has committed.
async function transaction<T>(
  scope: "stage" | "live",
  actor: Actor | null,
  apply: boolean,
  work: (c: Client, by: Actor) => Promise<{ result: T; refresh?: Aliases }>,
) {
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
    const { result, refresh } = await work(c, by);
    await c.query(apply ? "commit" : "rollback");
    done = true;
    if (apply && refresh) installAliases(refresh);
    return result;
  } finally {
    if (!done) await c.query("rollback").catch(() => {});
    c.release(!done);
  }
}

async function namesAndWarehouse(
  c: Client,
  by: Actor,
  aliases: Aliases,
  apply: boolean,
  stage: boolean,
  preview?: string,
  keepTemplates = false,
) {
  const catalog = await mergeCatalog(c, by, aliases, !apply, keepTemplates);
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
  const result = { applied: apply, catalog, warehouse, check };
  if (apply) {
    const after = await repairWarehouse(c, by, false);
    if (
      after.missing !== 0 ||
      after.dateFixable !== 0 ||
      after.linked !== warehouse.linked + warehouse.created ||
      after.eligible !== warehouse.eligible
    )
      throw new HttpError(409, "Anbar üzrə yekun yoxlama keçmədi.");
    const audit = await mergeCatalog(c, by, aliases, true, keepTemplates);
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
    return { result, refresh: final };
  }
  return { result };
}

export async function runCatalogJob(
  raw: unknown,
  scope: "stage" | "live",
  actor: Actor | null,
  apply: boolean,
  preview?: string,
) {
  const aliases = approvedBatch(raw);
  return transaction(scope, actor, apply, (c, by) =>
    namesAndWarehouse(c, by, aliases, apply, scope === "stage", preview),
  );
}

export async function runGoodsJob(
  packet: unknown,
  actor: Actor,
  apply: boolean,
  preview?: string,
) {
  if (apply && (typeof preview !== "string" || !/^[0-9a-f]{64}$/.test(preview)))
    throw new HttpError(400, "Əvvəlcə nəticəni yoxlayın.");
  const { plan, manual } = approvedGoods(packet);
  return transaction("stage", actor, apply, async (c) => {
    const result = await repairGoods(c, plan, apply, preview);
    if (apply && preview !== result.check)
      throw new HttpError(409, "Məlumatlar dəyişib. Yenidən yoxlayın.");
    return { result: { ...result, manual } };
  });
}

export async function runTemplateJob(
  packet: unknown, scope: "stage" | "live", actor: Actor | null,
  apply: boolean, preview?: string,
) {
  if (scope === "stage" && apply && (typeof preview !== "string" || !/^[0-9a-f]{64}$/.test(preview)))
    throw new HttpError(400, "Əvvəlcə nəticəni yoxlayın.");
  const rows = approvedTemplates(packet);
  return transaction(scope, actor, apply, async c => ({
    result: await seedTemplates(c, rows, apply, preview),
  }));
}

async function previouslyMerged(c: Client, aliases: Aliases) {
  const {
    rows: [state],
  } = await c.query(
    "select to_regclass('sb_registration.catalog_aliases') as available",
  );
  if (!state.available) return false;
  await c.query("lock table sb_registration.catalog_aliases in share mode");
  const { rows } = await c.query<{ source: string; target: string }>(
    "select source,target from sb_registration.catalog_aliases",
  );
  const saved = new Map(rows.map(({ source, target }) => [source, target]));
  let complete = true;
  for (const { source, target } of aliases) {
    const value = saved.get(aliasKey(source));
    if (value === undefined) complete = false;
    else if (value !== target)
      throw new HttpError(409, "Əvvəlki uyğunluqla ziddiyyət yarandı.");
  }
  return complete;
}

// Offline live installer only. A prior alias batch was committed atomically
// with its warehouse links. Reapplying it could disturb later user changes.
export async function runLiveMaintenance(
  raw: unknown,
  packet: unknown,
  apply: boolean,
  templatePacket: unknown,
) {
  const templates = approvedTemplates(templatePacket);
  const aliases = approvedBatch(raw);
  const { plan, manual } = approvedGoods(packet);
  return transaction("live", null, apply, async (c, by) => {
    const catalogAlready = await previouslyMerged(c, aliases);
    const batch = catalogAlready
      ? undefined
      : await namesAndWarehouse(c, by, aliases, apply, false, undefined, true);
    const warehouse =
      batch?.result.warehouse ?? (await repairWarehouse(c, by, false));
    const goods = await repairGoods(c, plan, apply);
    return {
      refresh: batch?.refresh,
      result: {
        templates: await seedTemplates(c, templates, apply),
        catalogAlready,
        records: batch?.result.catalog.records ?? 0,
        warehouse,
        goods: { ...goods, manual },
      },
    };
  });
}
