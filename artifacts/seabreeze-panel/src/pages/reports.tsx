import { ListRefresh } from "@/components/sb/list-refresh";
import "@/components/sb/scale-phone.css";
import { Link, useLocation } from "wouter";
import { SearchField } from "@/components/sb/search-field";
import { FileSpreadsheet, X } from "lucide-react";
import { PhoneFilters } from "@/dasinma/phone";
import {
  Direction, OperationType, getGetScaleReportQueryKey, useGetScaleReport,
  type GetScaleReportParams, type ScaleReport, type ScaleReportColumn, type ScaleReportRow,
} from "@workspace/api-client-react";
import { isLive } from "@/lib/live-updates";
import { useAuth } from "@/lib/auth";
import { isLeadershipRole } from "@/lib/leadership";
import { useLabels } from "@/lib/meta";
import { apiBase, fmtDT, fmtKg, fmtNum } from "@/lib/format";
import { isYmd, positiveInt, useDebouncedText, useUrlState } from "@/lib/url-state";
import { t, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, ErrorState, Page, Pager, SkeletonRows, Tabs, btnClass } from "@/components/sb/ui";
import { CatalogPicker, type Picked } from "@/components/sb/catalog-picker";
import { PERIODS, PeriodPicker, Select, buildQuery, fmtD, periodRange, type PeriodControl } from "@/dasinma/shared";

const PAGE_SIZE = 50;

const KINDS = ["period", "company", "project", "material", "operator", "duplicate_invoices", "discrepancies"] as const;
type Kind = (typeof KINDS)[number];
const GROUPS = ["day", "week", "month"] as const;
const ISSUES = ["open_entry", "net_mismatch", "missing_field"] as const;
const DIRECTIONS = Object.values(Direction);
const TYPES = Object.values(OperationType);

function oneOf<T extends string>(list: readonly T[], value: string): T | undefined {
  return (list as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** Names of the chosen catalog rows travel with the address only to be shown; the server gets the ids. */
const LABEL_OF = { companyId: "companyLabel", projectId: "projectLabel", productId: "productLabel" } as const;

const NUMERIC = new Set(["int", "kg", "qty"]);
/** Text longer than this would stretch a row far off a narrow screen, so it is wrapped. */
const LONG_TEXT = 48;

function cellText(column: ScaleReportColumn, value: unknown): string {
  if (value === null || value === undefined || value === "") return column.type === "text" ? "—" : "";
  switch (column.type) {
    case "int": return fmtNum(Number(value));
    // Weights and quantities are shown exactly as stored — never rounded to tons.
    case "kg":
    case "qty": return fmtKg(Number(value));
    case "date": return fmtD(String(value));
    case "datetime": return fmtDT(String(value));
    default: return String(value);
  }
}

/**
 * The records list opened with exactly the records a row counts. The names of
 * the catalog rows the report was narrowed by go along (the list shows them),
 * and so does the name of the person an operator's row stands for.
 */
function recordsHref(filter: Record<string, string>, labels: Record<string, string>, creator?: string): string {
  const sp = new URLSearchParams(filter);
  for (const [key, label] of Object.entries(labels)) if (label && sp.has(key.replace(/Label$/, "Id"))) sp.set(key, label);
  if (creator && sp.has("createdById")) sp.set("creatorLabel", creator);
  return `/records?${sp.toString()}`;
}

function ReportTable({ report, labels }: { report: ScaleReport; labels: Record<string, string> }) {
  const [, go] = useLocation();
  const { columns, rows, totals } = report;
  const hasTotals = Object.keys(totals).length > 0;

  const hrefOf = (row: ScaleReportRow): string | null => {
    if (row.recordId) return `/records/${row.recordId}`;
    return row.filter ? recordsHref(row.filter, labels, typeof row.cells.name === "string" ? row.cells.name : undefined) : null;
  };

  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="sb-table sb-figure-rows w-full" data-testid="table-report">
        <thead>
          <tr>
            {columns.map((c) => (
              <th scope="col" key={c.key} className={cn("px-3 py-2.5", NUMERIC.has(c.type) && "!text-right")}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!rows.length && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-center !text-[13px] text-[#788da7]" data-testid="text-report-empty">{t("rep.noRows")}</td>
            </tr>
          )}
          {rows.map((row, i) => {
            const href = hrefOf(row);
            return (
              <tr
                key={i}
                tabIndex={href ? 0 : undefined}
                className={cn(href && "sb-click")}
                onClick={href ? () => go(href) : undefined}
                onKeyDown={href ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) go(href); } : undefined}
                data-testid={`row-report-${i}`}
              >
                {columns.map((c, ci) => {
                  const value = row.cells[c.key];
                  const text = cellText(c, value);
                  // Cancelled records are outside the row's figures, so their number opens its own list.
                  const cancelled = c.key === "cancelled" && Number(value) > 0 && row.cancelledFilter ? recordsHref(row.cancelledFilter, labels, typeof row.cells.name === "string" ? row.cells.name : undefined) : null;
                  return (
                    <td
                      key={c.key}
                      data-caption={c.label}
                      data-field={c.key}
                      className={cn(
                        "px-3 py-2",
                        NUMERIC.has(c.type) && "text-right tabular-nums",
                        ci === 0 && "font-semibold",
                        // A long explanation wraps inside a column of a readable width; a short value stays on its line.
                        c.type === "text" && ci > 0 && text.length > LONG_TEXT && "min-w-[260px] max-w-[340px] !whitespace-normal",
                        c.type === "text" && ci === 0 && "max-w-[320px] truncate",
                      )}
                      title={c.type === "text" && ci === 0 ? text : undefined}
                    >
                      {cancelled ? (
                        <Link href={cancelled} onClick={(e) => e.stopPropagation()} className="text-[#b65a54] underline decoration-[#e6b9b5] underline-offset-2" data-testid={`link-report-cancelled-${i}`}>{text}</Link>
                      ) : text}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {hasTotals && (
            <tr className="sb-figure-total !border-t-2 !border-[#cfdbe9] bg-[#f4f7fb] font-bold" data-testid="row-report-total">
              {columns.map((c, ci) => (
                <td key={c.key} data-caption={ci > 0 ? c.label : undefined} data-field={c.key} className={cn("px-3 py-2.5", NUMERIC.has(c.type) && "text-right tabular-nums")}>
                  {ci === 0 ? t("hl.rp.total") : c.key in totals ? cellText(c, totals[c.key]) : ""}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export default function Reports() {
  const { can, visibleTypes, session } = useAuth();
  const leadership = isLeadershipRole(session.user.role);
  const L = useLabels();
  const url = useUrlState();
  const types = visibleTypes ? TYPES.filter((o) => visibleTypes.includes(o)) : TYPES;

  const kind: Kind = oneOf(KINDS, url.get("kind")) ?? "period";
  const groupBy = oneOf(GROUPS, url.get("g")) ?? "day";
  const issue = oneOf(ISSUES, url.get("issue"));
  const operationType = oneOf(types, url.get("operationType"));
  const direction = oneOf(DIRECTIONS, url.get("direction"));
  const plate = url.get("plate");
  const page = positiveInt(url.get("page")) ?? 1;

  // ---- period, kept in the address like every other choice of this screen
  const key = oneOf(PERIODS, url.get("p")) ?? "month";
  const [from, to] = [url.get("from"), url.get("to")];
  const custom = isYmd(from) && isYmd(to) && from <= to ? { from, to } : periodRange("month");
  const range = key === "custom" ? custom : periodRange(key);
  const period: PeriodControl = {
    key,
    range,
    custom,
    // «Tarix aralığı» starts from the dates that are on the screen at that moment.
    setKey: (k) => url.set({ p: k === "month" ? null : k, from: k === "custom" ? range.from : null, to: k === "custom" ? range.to : null, page: null }),
    setCustom: (c) => url.set({ p: "custom", from: c.from, to: c.to, page: null }),
  };

  const picked = (id: keyof typeof LABEL_OF): Picked | null => {
    const n = positiveInt(url.get(id));
    return n ? { id: n, label: url.get(LABEL_OF[id]) || t("pick.unnamed") } : null;
  };
  const pick = (id: keyof typeof LABEL_OF) => (value: Picked | null) => url.set({ [id]: value?.id ?? null, [LABEL_OF[id]]: value?.label ?? null, page: null });
  const [company, project, product] = [picked("companyId"), picked("projectId"), picked("productId")];
  const labels: Record<string, string> = { companyLabel: company?.label ?? "", projectLabel: project?.label ?? "", productLabel: product?.label ?? "" };

  const [plateText, setPlateText, commitPlate] = useDebouncedText(plate, (text) => url.set({ plate: text || null, page: null }));

  // The duplicate-invoice report is about invoices only, so a record type cannot narrow it.
  const typed = kind !== "duplicate_invoices";
  const filters = {
    kind,
    dateFrom: range.from,
    dateTo: range.to,
    ...(kind === "period" ? { groupBy } : {}),
    ...(kind === "discrepancies" && issue ? { issue } : {}),
    ...(typed && operationType ? { operationType } : {}),
    ...(direction ? { direction } : {}),
    ...(company ? { companyId: company.id } : {}),
    ...(project ? { projectId: project.id } : {}),
    ...(product ? { productId: product.id } : {}),
    ...(plate ? { plate } : {}),
  } satisfies GetScaleReportParams;
  const params: GetScaleReportParams = { ...filters, page, pageSize: PAGE_SIZE };

  const q = useGetScaleReport(params, {
    request: { priority: "low" },
    query: {
      queryKey: getGetScaleReportQueryKey(params),
      // Live scale events normally refresh this table. Reconcile if
      // streaming is unavailable without polling a connected report.
      refetchInterval: () => isLive() ? false : 60_000,
      // The table stays while its next page or period loads; another report never borrows it.
      placeholderData: (prev) => (prev?.kind === kind ? prev : undefined),
    },
  });
  const r = q.data;
  const activeCount = [typed && operationType, direction, company, project, product, plate].filter(Boolean).length;
  const clear = () => url.set({ operationType: null, direction: null, companyId: null, companyLabel: null, projectId: null, projectLabel: null, productId: null, productLabel: null, plate: null, page: null });

  const canExport = can("records.export.full");
  const empty = !r || r.total === 0;

  return (
    <Page
      title={t("rep.title")}
      sub={t("rep.sub")}
      actions={
        canExport && (
          <a
            href={empty ? undefined : `${apiBase}/reports/scale/export${buildQuery(filters)}`}
            target="_blank"
            rel="noreferrer"
            aria-disabled={empty}
            className={btnClass("default", empty ? "pointer-events-none opacity-50" : "")}
            data-testid="link-report-export"
          >
            <FileSpreadsheet size={13} />{t("list.export")}
          </a>
        )
      }
    >
      <Tabs
        value={kind}
        onChange={(k) => url.set({ kind: k === "period" ? null : k, issue: null, page: null })}
        items={KINDS.map((k) => ({ key: k, label: t(`rep.kind.${k}` as TKey) }))}
      />

      <section className="sb-card mb-3 space-y-2.5 p-3" data-testid="report-filters">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <PeriodPicker period={period} />
          {kind === "period" && (
            <div className="sb-report-group flex flex-wrap items-center gap-2">
              <span className="text-[12px] text-[#60758e]">{t("rep.groupBy")}</span>
              <div className="flex gap-1 rounded-md border border-[#d7e1ed] bg-[#fcfdff] p-1" role="tablist" aria-label={t("rep.groupBy")}>
                {GROUPS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    role="tab"
                    aria-selected={groupBy === g}
                    onClick={() => url.set({ g: g === "day" ? null : g, page: null })}
                    className={cn("h-7 rounded px-2.5 text-[12px] font-semibold transition-colors", groupBy === g ? "bg-[#1e6fd9] text-white" : "text-[#4a607a] hover:bg-[#eaf2fc]")}
                    data-testid={`button-group-${g}`}
                  >
                    {t(`rep.g.${g}` as TKey)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <PhoneFilters count={activeCount}>
          <div className="sb-trip-filters flex flex-wrap items-center gap-2">
            {typed && (
              <Select popover={leadership} value={operationType ?? ""} onChange={(v) => url.set({ operationType: v || null, page: null })} testId="select-report-type" ariaLabel={t("rec.type")} className="!h-8">
                <option value="">{t("rec.type")}</option>
                {types.map((o) => <option key={o} value={o}>{L.op(o)}</option>)}
              </Select>
            )}
            <Select popover={leadership} value={direction ?? ""} onChange={(v) => url.set({ direction: v || null, page: null })} testId="select-report-direction" ariaLabel={t("rec.direction")} className="!h-8">
              <option value="">{t("rec.direction")}</option>
              {DIRECTIONS.map((o) => <option key={o} value={o}>{L.dir(o)}</option>)}
            </Select>
            <CatalogPicker kind="company" value={company} onChange={pick("companyId")} placeholder={t("pick.company")} testId="pick-company" className="w-full sm:w-[210px]" />
            <CatalogPicker kind="project" value={project} onChange={pick("projectId")} placeholder={t("pick.project")} testId="pick-project" className="w-full sm:w-[210px]" />
            <CatalogPicker kind="product" value={product} onChange={pick("productId")} placeholder={t("pick.product")} testId="pick-product" className="w-full sm:w-[210px]" />
            <SearchField compact className="w-full sm:w-[150px]" value={plateText} onChange={text => setPlateText(text.toUpperCase())} onCommit={text => commitPlate(text.toUpperCase())} placeholder={t("list.plateFilter")} data-writing-off="" testId="input-report-plate" />
            {activeCount > 0 && <Btn onClick={clear} variant="ghost" testId="button-report-clear"><X size={13} />{t("common.clear")}</Btn>}
          </div>
        </PhoneFilters>
      </section>

      {kind === "discrepancies" && r && r.issues.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label={t("rep.kind.discrepancies")} data-testid="tabs-issue">
          {[{ key: "", label: t("common.all"), count: r.issues.reduce((n, i) => n + i.count, 0) }, ...r.issues].map((i) => {
            const on = (issue ?? "") === i.key;
            return (
              <button
                key={i.key || "all"}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => url.set({ issue: i.key || null, page: null })}
                className={cn("flex h-8 items-center gap-2 rounded-md border px-3 text-[12.5px] font-semibold transition-colors max-lg:h-auto max-lg:min-h-11 max-lg:max-w-full max-lg:py-1", on ? "border-[#1e6fd9] bg-[#1e6fd9] text-white" : "border-[#d7e1ed] bg-[#fcfdff] text-[#30465f] hover:bg-[#eaf2fc]")}
                data-testid={`tab-issue-${i.key || "all"}`}
              >
                {i.label}
                <span className={cn("rounded px-1.5 py-0.5 text-[11.5px] tabular-nums", on ? "bg-white/20" : "bg-[#e9f0f8] text-[#4a607a]")}>{fmtNum(i.count)}</span>
              </button>
            );
          })}
        </div>
      )}

      <ListRefresh pending={q.isPlaceholderData} />
      <section className="sb-card overflow-hidden" data-testid="report" aria-busy={q.isFetching}>
        {q.isLoading ? (
          <SkeletonRows rows={10} />
        ) : q.isError || !r ? (
          <ErrorState onRetry={() => q.refetch()} />
        ) : (
          <>
            <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-3">
              <h2 className="sb-section" data-testid="text-report-title">{r.title}</h2>
              <span className="text-[12px] text-[#73849a]" data-testid="text-report-period">{fmtD(r.dateFrom)} — {fmtD(r.dateTo)}</span>
            </header>
            <ReportTable report={r} labels={labels} />
            {r.unitTotals.length > 0 && (
              <p className="border-t border-[#e7edf4] px-4 py-2.5 text-[12.5px] text-[#30465f]" data-testid="text-report-units">
                <span className="text-[#60758e]">{t("rep.unitTotals")}</span>{" "}
                {r.unitTotals.map((u, i) => (
                  <span key={u.unit}>{i > 0 && " · "}<b className="tabular-nums">{fmtKg(u.quantity)}</b> {u.unit}</span>
                ))}
              </p>
            )}
            {r.total > 0 && (
              <Pager page={r.page} pageSize={r.pageSize} total={r.total} shown={r.rows.length} summary={t("rep.pageOf", { shown: r.rows.length, total: fmtNum(r.total) })} onPage={(p) => url.set({ page: p > 1 ? p : null })} />
            )}
          </>
        )}
      </section>

      {r && r.notes.length > 0 && (
        <section className="mt-3 px-1" data-testid="report-notes">
          <h2 className="mb-1.5 text-[11.5px] font-bold uppercase tracking-[1.1px] text-[#7a8da4]">{t("rep.notes")}</h2>
          <ul className="space-y-1 text-[12px] leading-[1.5] text-[#60758e]">
            {r.notes.map((note, i) => <li key={i}>{note}</li>)}
          </ul>
        </section>
      )}
    </Page>
  );
}
