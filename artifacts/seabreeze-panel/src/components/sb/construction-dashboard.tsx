import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, PackageOpen, SlidersHorizontal } from "lucide-react";
import { PeriodRefresh } from "./period-refresh";
import type { ConstructionFigures, ConstructionGroup } from "@workspace/scale";
import { PeriodPicker, periodCaption, periodRange, type PeriodControl } from "@/dasinma/shared";
import { getLang, t } from "@/i18n";
import { useBreakpoint } from "@/hooks/use-breakpoint";
import { useDashboardEnabled } from "@/lib/auth";
import { constructionQuery } from "@/lib/department-queries";
import { NO_FILTERS, summarize, projects, toggleMaterial, weightOf, type Figures, type Project, type WeightKey, type Filters, type Material } from "@/lib/construction";
import { fmtKg, fmtTon, fmtNum, fmtQuantities } from "@/lib/format";
import { liveInterval } from "@/lib/live-updates";
import { OP_TYPES_SELECTABLE, useLabels } from "@/lib/meta";
import { useViewState } from "@/lib/view-memory";
import paper from "@/assets/paper.svg";
import scale from "@/assets/scale.svg";
import { ConstructionFilter, ProjectDialog, projectChoices, type ProjectView } from "./construction-filters";
import { CheckpointIcon, HaulingFleetIcon } from "./hauling-metric-icons";
import { AnimatedMetric } from "./panel-motion";
import { ErrorState, Page, SkeletonBlock } from "./ui";
import "./construction-dashboard.css";

const pageSize = 6;
const azOrder = new Intl.Collator("az");
const empty: ConstructionGroup[] = [];

function Overview({ total, badge }: { total: Figures; badge: string }) {
  const phone = !useBreakpoint("md");
  const documents = t("construction.docs", { n: fmtNum(total.documents) });
  const metrics = [
    { label: t("dash.entries"), value: fmtNum(total.entries), icon: <CheckpointIcon size={50} /> },
    { label: t("dash.exits"), value: fmtNum(total.exits), icon: <HaulingFleetIcon size={50} /> },
    { label: t("dash.scaleTon"), value: fmtTon(total.scaleKg), icon: <img src={scale} width={88} height={54} alt="" /> },
    { label: t("dash.docTon"), value: fmtTon(total.documentKg), icon: <img src={paper} width={74} height={54} alt="" /> },
  ];
  return <section className="sb-card sc-metrics" aria-live="polite">
    {metrics.map(({ label, value, icon }, i) => <div key={label} data-testid={`metric-${i}`}>
      <span>{phone && i > 1 ? `${i === 2 ? t("ws.scale") : t("ws.document")} · ${t("common.ton")}` : label}
        {!phone && i === 3 && <span data-testid="document-count"> · {documents}</span>}
      </span>
      <strong data-long={value.length > 8}><AnimatedMetric value={value} />{!phone && i > 1 && <small>{t("common.ton")}</small>}</strong>
      {phone && i === 3
        ? <span className="sc-badge" data-testid="document-count">{documents}</span>
        : <span className="sc-badge">{badge}</span>}
      <div className="sc-art">{icon}</div>
    </div>)}
  </section>;
}

function Heading({ title, badge, children }: { title: string; badge?: string; children: ReactNode }) {
  return <div className="sc-head">
    <h2>{title}{badge && <span className="sc-badge">{badge}</span>}</h2>
    <div className="sc-toggle">{children}</div>
  </div>;
}

function Track({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0;
  return <span className="sc-track" aria-hidden="true"><span style={{ width: width + "%" }} /></span>;
}

function Pager({ page, count, set }: { page: number; count: number; set: (n: number) => void }) {
  const pages = Math.ceil(count / pageSize);
  if (pages <= 1) return null;
  return <div className="sc-pager">
    <button aria-label={t("common.prev")} disabled={!page} onClick={() => set(page - 1)}><ChevronLeft size={15} /></button>
    <span>{page + 1} / {pages}</span>
    <button aria-label={t("common.next")} disabled={page + 1 >= pages} onClick={() => set(page + 1)}><ChevronRight size={15} /></button>
  </div>;
}

type Breakdown = ReturnType<typeof summarize>;
type OpenProject = (id: number) => void;
type Column = "name" | keyof ConstructionFigures;

/** Each project remains one tap target. Keep all six measures visible,
 * including zeroes, without pinching a ten-column table to fit a phone. */
function ProjectCard({ project: p, open }: { project: Project; open: OpenProject }) {
  const quantity = fmtQuantities(p.quantities);
  return <button type="button" className="sc-project-card" onClick={() => open(p.id)}>
    <span className="sc-project-name"><small>№ {p.id}</small><b>{p.name}</b><ChevronRight size={18} aria-hidden /></span>
    <span className="sc-counts">
      <span>{t("daily.col.records")}<b>{fmtNum(p.records)}</b></span>
      <span>{t("construction.entries")}<b>{fmtNum(p.entries)}</b></span>
      <span>{t("construction.exits")}<b>{fmtNum(p.exits)}</b></span>
      <span>{t("mobile.onSite")}<b className={p.onSite ? "sc-on" : "sc-off"}>{fmtNum(p.onSite)}</b></span>
    </span>
    <span className="sc-weights">
      <span>{t("ws.scale")}<b>{fmtTon(p.scaleKg)} {t("common.ton")}</b></span>
      <span>{t("ws.document")}<b>{fmtTon(p.documentKg)} {t("common.ton")}</b></span>
    </span>
    {quantity && <span className="sc-quantity">{t("rec.quantity")} <b>{quantity}</b></span>}
  </button>;
}

function ProjectsTable({ data, badge, open, all, setAll, catalog, reset }: {
  data: Breakdown; badge: string; open: OpenProject; all: boolean; setAll: (v: boolean) => void;
  catalog: () => void; reset: () => void;
}) {
  const [sort, setSort] = useState<{ column: Column; dir: number }>({ column: "entries", dir: -1 });
  const [position, setPosition] = useState(0);
  const wide = useBreakpoint("md");
  const cards = useRef<HTMLDivElement>(null);
  const columns: [Column, string][] = [
    ["name", t("hl.col.project")], ["records", t("daily.col.records")], ["entries", t("construction.entries")],
    ["exits", t("construction.exits")], ["onSite", t("status.onSite")],
    ["scaleKg", `${t("ws.scale")} (${t("common.ton")})`], ["documentKg", `${t("ws.document")} (${t("common.ton")})`],
  ];
  const { column, dir } = sort;
  const changeSort = (key: Column) => {
    setSort({ column: key, dir: column === key ? -dir : key === "name" ? 1 : -1 });
    setPosition(0);
  };
  const Direction = dir < 0 ? ArrowDown : ArrowUp;
  const items = (all ? data.items : data.active).slice().sort((a, b) =>
    (column === "name" ? azOrder.compare(a.name, b.name) : a[column] - b[column]) * dir || a.id - b.id);
  const max = Math.max(0, ...items.map(p => p.scaleKg));
  const page = Math.min(position, Math.max(0, Math.ceil(items.length / pageSize) - 1));
  const start = page * pageSize;
  const shown = items.slice(start, start + pageSize);
  return <section className="sb-card sc-projects" data-testid="construction-table">
    <Heading title={t("construction.projects")} badge={badge}>
      {[false, true].map(showAll => <button key={String(showAll)} aria-pressed={showAll === all}
        onClick={() => { setAll(showAll); setPosition(0); }}>
        {showAll ? t("common.all") : t("construction.active")} ({showAll ? data.items.length : data.active.length})
      </button>)}
    </Heading>
    {items.length ? (wide ? <div className="sc-table"><table aria-label={t("construction.projects")}>
      <thead><tr><th>№</th>
        {columns.map(([key, label]) => {
          const Icon = column !== key ? ArrowUpDown : dir < 0 ? ArrowDown : ArrowUp;
          return <th key={key} aria-sort={column !== key ? "none" : dir < 0 ? "descending" : "ascending"}>
            <button onClick={() => changeSort(key)}>{label}<Icon size={12} aria-hidden /></button>
          </th>;
        })}
        <th className="sc-amount">{t("rec.quantity")}</th>
        <th aria-hidden />
      </tr></thead>
      <tbody>{shown.map(p => <tr key={p.id} onClick={() => open(p.id)}>
        <td>{p.id}</td>
        <td><button data-num={`№ ${p.id}`}>{p.name}</button></td>
        <td>{fmtNum(p.records)}</td><td>{fmtNum(p.entries)}</td><td>{fmtNum(p.exits)}</td>
        <td><span className={p.onSite ? "sc-on" : "sc-off"}>{fmtNum(p.onSite)}</span></td>
        <td title={fmtKg(p.scaleKg)}><div><Track value={p.scaleKg} max={max} />{fmtTon(p.scaleKg)}</div></td>
        <td title={fmtKg(p.documentKg)}>{fmtTon(p.documentKg)}</td>
        <td className="sc-amount" data-label={t("rec.quantity")}>{fmtQuantities(p.quantities) || "—"}</td>
        <td><ChevronRight size={13} aria-hidden /></td>
      </tr>)}</tbody>
    </table></div> : <div className="sc-project-cards" ref={cards}>
      <div className="sc-sort">
        <label id="sc-sort-label" htmlFor="sc-sort-key">{getLang() === "ru" ? "Сортировка" : "Sırala"}</label>
        <select id="sc-sort-key" aria-labelledby="sc-sort-label" className="sb-input" value={column} onChange={e => changeSort(e.target.value as Column)}>
          {columns.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" onClick={() => changeSort(column)}
          aria-label={getLang() === "ru"
            ? (dir < 0 ? "Сортировать по возрастанию" : "Сортировать по убыванию")
            : (dir < 0 ? "Artan sıra ilə düz" : "Azalan sıra ilə düz")}>
          <Direction size={18} aria-hidden />
        </button>
      </div>
      {shown.map(p => <ProjectCard key={p.id} project={p} open={open} />)}
    </div>) : <div className="sc-empty">
      <PackageOpen size={23} /><span>{t("construction.empty")}</span>
      <button className="sc-link" onClick={reset}>{t("construction.reset")}</button>
    </div>}
    <div className="sc-foot">
      <span>{items.length ? `${start + 1}–${start + shown.length}` : 0} / {t("construction.count", { n: items.length })}</span>
      <Pager page={page} count={items.length} set={next => {
        setPosition(next);
        // Six project cards may fill more than a screen on phones.
        if (cards.current && cards.current.getBoundingClientRect().top < 0)
          cards.current.scrollIntoView({ block: "start" });
      }} />
      <button className="sc-link" onClick={catalog}>{t("construction.catalog")} <ChevronRight size={13} /></button>
    </div>
  </section>;
}

function WeightSwitch({ value, onChange }: { value: WeightKey; onChange: (w: WeightKey) => void }) {
  return <>{(["total", "scaleKg", "documentKg"] as const).map(key =>
    <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>
      {key === "total" ? t("construction.sum") : key === "scaleKg" ? t("ws.scale") : t("ws.document")}
    </button>)}</>;
}

function Ranking({ items, open }: { items: Project[]; open: OpenProject }) {
  const [key, set] = useState<WeightKey>("total");
  const top = items.filter(p => weightOf(p, key) > 0).sort((a, b) => weightOf(b, key) - weightOf(a, key)).slice(0, 6);
  return <section className="sb-card sc-ranking" data-testid="construction-ranking">
    <Heading title={t("construction.ranking")}><WeightSwitch value={key} onChange={set} /></Heading>
    {top.length ? <div className="sc-ranks">
      {top.map(p => <button key={p.id} onClick={() => open(p.id)}>
        <span>{p.name}</span><Track value={weightOf(p, key)} max={weightOf(top[0]!, key)} />
        <b>{fmtTon(weightOf(p, key))} {t("common.ton")}</b>
      </button>)}
    </div> : <div className="sc-empty">{t("construction.noWeight")}</div>}
  </section>;
}

function Materials({ items, total, badge, selected, select }: {
  items: Material[]; total: Figures; badge: string; selected: string[]; select: (name: string) => void;
}) {
  const [key, set] = useState<WeightKey>("total");
  const [position, setPosition] = useState(0);
  const page = Math.min(position, Math.max(0, Math.ceil(items.length / pageSize) - 1));
  const sorted = items.slice().sort((a, b) => weightOf(b, key) - weightOf(a, key) || b.entries - a.entries);
  const shown = sorted.slice(page * pageSize, (page + 1) * pageSize);
  const remainder = weightOf(total, key) - items.reduce((sum, m) => sum + weightOf(m, key), 0);
  return <section className="sb-card sc-materials" data-testid="construction-breakdown">
    <Heading title={t("construction.materials")} badge={badge}>
      <WeightSwitch value={key} onChange={k => { set(k); setPosition(0); }} />
    </Heading>
    <div className="sc-goods" style={{ "--count": shown.length } as React.CSSProperties}>
      {shown.map(m => {
        const quantity = key === "total" ? fmtQuantities(m.quantities) : "";
        const quantityOnly = !!quantity && !weightOf(m, key);
        return <button key={m.name} type="button" aria-pressed={selected.includes(m.name)} onClick={() => select(m.name)}>
          <span><b>{m.name || t("construction.missing")}</b>
            {!quantityOnly && <em>{weightOf(total, key) ? fmtKg(Math.round(1000 * weightOf(m, key) / weightOf(total, key)) / 10) + "%" : "—"}</em>}</span>
          {quantityOnly ? <strong>{quantity}</strong> : <>
            <strong>{fmtTon(weightOf(m, key))} <small>{t("common.ton")}</small></strong>
            <Track value={weightOf(m, key)} max={weightOf(total, key)} />
            {quantity && <b className="text-sm">{quantity}</b>}
          </>}
          <small>{t("construction.trips", { entries: m.entries, exits: m.exits })}</small>
        </button>;
      })}
    </div>
    {(items.length > pageSize || remainder > 0.5) && <div className="sc-foot">
      <span>{remainder > 0.5 && `${t("construction.mixed")} · ${fmtTon(remainder)} ${t("common.ton")}`}</span>
      <Pager page={page} count={items.length} set={setPosition} />
    </div>}
  </section>;
}

export function ConstructionDashboard({ picker, period }: {
  picker: PeriodControl; period: { dateFrom: string; dateTo: string };
}) {
  const qc = useQueryClient();
  const { op } = useLabels();
  const query = constructionQuery(period);
  const enabled = useDashboardEnabled(query.queryKey);
  const q = useQuery({ ...query, enabled, refetchInterval: liveInterval(30_000) });
  const rows = q.data?.rows ?? empty;
  const [filters, setFilters] = useViewState<Filters>("construction.filters", NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [view, setView] = useState<ProjectView>();
  const summary = useMemo(() => summarize(rows, filters), [rows, filters]);
  const materials = useMemo(() => {
    const names = new Set<string>();
    for (const row of rows) for (const m of row.materials) names.add(m.name);
    for (const name of filters.materials) names.add(name);
    return [...names].sort(azOrder.compare).map(key => ({ key, label: key || t("construction.missing") }));
  }, [rows, filters.materials]);
  const operations = useMemo(() => {
    const kinds = new Set<string>(OP_TYPES_SELECTABLE);
    for (const row of rows) kinds.add(row.operation);
    for (const op of filters.operations) kinds.add(op);
    return [...kinds];
  }, [rows, filters.operations]);
  const badge = t(`hl.p.${picker.key}`);
  const caption = periodCaption(picker.range);
  const open = (id: number) => setView({ id, catalog: false });
  const catalog = () => setView({ catalog: true });
  const analysis = useRef<HTMLDivElement>(null);
  const [minHeight, setMinHeight] = useState<number>();
  // Keep the cards under the pointer when the projects above them shrink.
  // Allow a new layout when the period or available width changes.
  useEffect(() => setMinHeight(undefined), [period.dateFrom, period.dateTo]);
  useEffect(() => {
    const node = analysis.current;
    if (!node || minHeight === undefined || typeof ResizeObserver === "undefined") return;
    const width = node.clientWidth;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth !== width) setMinHeight(undefined);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [minHeight]);
  const apply = (next: Filters, height?: number) => {
    setMinHeight(height);
    setFilters(next);
    setAll(false);
  };
  const selectMaterial = (name: string) => {
    const materials = toggleMaterial(filters.materials, name);
    apply({ ...filters, materials }, materials.length ? analysis.current?.getBoundingClientRect().height : undefined);
  };
  const reset = () => { apply(NO_FILTERS); picker.setKey("today"); };
  const selectedCount = filters.projects.length + filters.materials.length + filters.operations.length;
  const selectedNames = [
    filters.projects.length === 1 ? projectChoices.find(p => p.key === filters.projects[0])?.label
      : filters.projects.length && `${t("hl.col.project")} (${filters.projects.length})`,
    filters.materials.length === 1 ? filters.materials[0] || t("construction.missing")
      : filters.materials.length && `${t("bot.req.material")} (${filters.materials.length})`,
    filters.operations.length === 1 ? op(filters.operations[0])
      : filters.operations.length && `${t("rec.type")} (${filters.operations.length})`,
  ].filter(Boolean).join(" · ");
  const scoped = picker.key !== "today" || selectedCount > 0;
  const filterKey = JSON.stringify([period, filters]);
  const materialKey = JSON.stringify([period, filters.projects, filters.operations]);
  const showMaterials = summary.breakdown.items.length > 0;
  return <Page title={t("construction.title")} sub={<>
    <button className="sc-catalog inline-flex items-center gap-1.5 text-[#526982]" disabled={!q.data} onClick={catalog} data-testid="construction-catalog">
      SeaBreeze Construction · <b className="font-semibold text-[#1763c5]">{t("construction.count", { n: projects.length })}</b><ChevronDown size={13} />
    </button>
    <PeriodRefresh active={q.isRefetching && !!q.data} />
  </>}>
    <div className="sb-construction">
      {q.data ? <Overview total={summary.total} badge={badge} /> : !q.isError && <SkeletonBlock className="sc-overview-loading h-[140px]" />}
      <section className="sb-card sc-filters p-3.5" data-testid="dashboard-period-filter">
        <div className="sc-period flex flex-wrap items-center justify-between gap-2">
          <PeriodPicker period={{ ...picker, caption }} testId="dashboard-period" onPrepare={key => {
            const { from, to } = periodRange(key);
            return qc.prefetchQuery({ ...constructionQuery({ dateFrom: from, dateTo: to }), retry: false });
          }} />
          <button type="button" className="sc-filter-toggle" aria-controls="sc-filter-fields" aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}>
            <SlidersHorizontal size={15} aria-hidden />{t("list.moreFilters")}
            {selectedCount > 0 && <b>{selectedCount}</b>}
            <ChevronDown size={16} aria-hidden />
          </button>
          <button className={scoped ? "sc-link" : "sc-link invisible"} disabled={!scoped} onClick={reset} data-testid="construction-reset">{t("construction.reset")}</button>
        </div>
        {!filtersOpen && selectedNames && <p className="sc-filter-summary">{selectedNames}</p>}
        <div id="sc-filter-fields" data-open={filtersOpen} className="mt-3 grid gap-3 md:grid-cols-3">
          <ConstructionFilter name="projects" label={t("hl.col.project")} value={filters.projects} choices={projectChoices}
            onApply={projects => apply({ ...filters, projects })} />
          <ConstructionFilter name="materials" label={t("bot.req.material")} value={filters.materials} choices={materials}
            onApply={materials => apply({ ...filters, materials })} />
          <ConstructionFilter name="operations" label={t("rec.type")} value={filters.operations}
            choices={operations.map(key => ({ key, label: op(key) }))} onApply={operations => apply({ ...filters, operations })} />
        </div>
      </section>
      {q.isError && <ErrorState onRetry={() => void q.refetch()} />}
      {q.data ? <>
        <div ref={analysis} className={showMaterials ? "sc-analysis" : ""} style={{ minHeight: showMaterials ? minHeight : undefined }}>
          <ProjectsTable key={filterKey} data={summary} badge={badge} all={all} setAll={setAll}
            open={open} catalog={catalog} reset={reset} />
          {showMaterials && <Ranking items={summary.active} open={open} />}
        </div>
        {showMaterials && <Materials key={materialKey} {...summary.breakdown} badge={badge}
          selected={filters.materials} select={selectMaterial} />}
      </> : !q.isError && <SkeletonBlock className="h-72" />}
    </div>
    {view && q.data && <ProjectDialog view={view} rows={rows} period={caption} filters={filters} onChange={setView}
      onSelect={next => { setMinHeight(undefined); setFilters(next); setAll(true); setView(undefined); }} />}
  </Page>;
}
