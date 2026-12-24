import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { ConstructionGroup } from "@workspace/scale";
import { t } from "@/i18n";
import { fmtNum, fmtTon, fmtQuantities } from "@/lib/format";
import { searchChoices, NO_FILTERS, projects, summarize, type Filters } from "@/lib/construction";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SearchField } from "./search-field";
import { Btn, Modal, ModalFooter } from "./ui";

type Choice = { key: string; label: string; id?: number };
export const projectChoices = projects.map(p => ({ key: String(p.id), label: p.name, id: p.id }));

export function ConstructionFilter({ label, choices, value, onApply, name }: {
  label: string; choices: Choice[]; value: string[]; onApply: (next: string[]) => void; name: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<string[]>([]);
  const selected = value.length > 1 ? t("construction.chosen", { n: value.length })
    : value.length ? choices.find(o => o.key === value[0])?.label : t("common.all");
  const names = useMemo(() => templateIndex(choices.map(o => o.label), [], "projects"), [choices]);
  const shown = searchChoices(choices, search, o => o.label);
  const id = "construction-" + name;
  return <div className="min-w-0">
    <label className="mb-1 block text-[13px] font-medium text-[#425978]" htmlFor={id}>{label}</label>
    <Popover open={open} onOpenChange={next => {
      if (next) { setDraft(value); setSearch(""); }
      setOpen(next);
    }}>
      <PopoverTrigger asChild>
        <button id={id} data-testid={id} className="sb-input sb-choice-trigger flex w-full items-center justify-between gap-2 text-left" style={{ height: 36 }}>
          <span className={value.length ? "truncate text-[#1763c5]" : "truncate"}>{selected}</span>
          <ChevronDown className="shrink-0" size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} aria-label={label}
        onOpenAutoFocus={e => {
          // A touch selection shouldn't summon the software keyboard until search is tapped.
          if (window.matchMedia("(max-width: 63.999rem) and (pointer: coarse)").matches) e.preventDefault();
        }}
        className="sb-choice-panel sc-filter-popover flex flex-col gap-2 bg-white p-2 text-[#0b1f3a]"
        style={{ width: "min(var(--radix-popover-trigger-width), 100vw - 16px)", maxHeight: "min(380px, var(--radix-popover-content-available-height))" }}>
        <SearchField {...searchWriting(name === "projects" ? "project" : name === "materials" ? "material" : "option", names)} testId={id + "-search"} value={search} onChange={setSearch} placeholder={t("common.search")} aria-label={label} />
        <div key={search} className="min-h-0 overflow-y-auto">
          {shown.map(o => <label key={o.key} className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-[#eaf2fc]">
            <input type="checkbox" className="size-4 shrink-0 accent-[#1e6fd9]" checked={draft.includes(o.key)}
              onChange={e => setDraft(e.target.checked ? [...draft, o.key] : draft.filter(k => k !== o.key))} />
            <span className="min-w-0 flex-1 break-words">{o.label}</span>
            {o.id && <small className="text-[#60758e]">№ {o.id}</small>}
          </label>)}
          {!shown.length && <p className="p-3 text-[13px]">{t("list.emptyTitle")}</p>}
        </div>
        <div className="flex justify-between border-t pt-2">
          <Btn variant="ghost" onClick={() => { setDraft([]); setSearch(""); }}>{t("common.clear")}</Btn>
          <Btn variant="primary" testId={id + "-apply"} onClick={() => { onApply(draft); setOpen(false); }}>{t("construction.apply")}</Btn>
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}

export type ProjectView = { id?: number; catalog: boolean };

export function ProjectDialog({ view, rows, filters, period, onChange, onSelect }: {
  view: ProjectView; rows: ConstructionGroup[]; filters: Filters; period: string;
  onChange: (view?: ProjectView) => void; onSelect: (filters: Filters) => void;
}) {
  const [search, setSearch] = useState("");
  const close = () => onChange();
  if (!view.id) {
    const list = searchChoices(projects, search, p => p.name);
    return <Modal open wide title={t("construction.catalog")} description="SeaBreeze Construction" onClose={close}>
      <SearchField {...searchWriting("project")} testId="catalog-lookup" value={search} onChange={setSearch} placeholder={t("construction.lookup")} />
      <div key={search} className="sc-catalog-list grid max-h-[55dvh] overflow-y-auto sm:grid-cols-2">
        {list.map(p => <button key={p.id} className="flex items-center gap-2 border-b p-2 text-left text-[13px] hover:bg-[#eaf2fc]"
          onClick={() => onChange({ id: p.id, catalog: true })}>
          <span className="w-6 shrink-0 text-right text-[#61768e]">{p.id}.</span>
          <span className="flex-1">{p.name}</span><ChevronRight size={14} />
        </button>)}
        {!list.length && <span className="p-3 text-[13px]">{t("list.emptyTitle")}</span>}
      </div>
    </Modal>;
  }
  const next = { ...(view.catalog ? NO_FILTERS : filters), projects: [String(view.id)] };
  const { total, materials, items } = summarize(rows, next);
  const quantity = fmtQuantities(total.quantities);
  const labels = [t("shift.entries"), t("shift.exits"), t("dash.scaleTon"), t("dash.docTon")];
  const weights = [fmtNum(total.entries), fmtNum(total.exits), fmtTon(total.scaleKg), fmtTon(total.documentKg)];
  return <Modal open wide title={items[0]!.name} description={`SeaBreeze Construction · № ${view.id} · ${period} · ${t("daily.col.records")} ${fmtNum(total.records)} · ${t("construction.sum")} ${fmtTon(total.scaleKg + total.documentKg)} ${t("common.ton")} · ${t("construction.docs", { n: fmtNum(total.documents) })}`} onClose={close}>
    <div className="sc-detail-grid max-h-[55dvh] overflow-y-auto">
      <div className="grid grid-cols-2 gap-2 rounded-md bg-[#f3f7fd] p-3 sm:grid-cols-4">
        {labels.map((label, i) => <div key={label}>
          <span className="text-[12px] text-[#536a88]">{label}</span>
          <strong className="block text-xl">{weights[i]} {i > 1 && t("common.ton")}</strong>
        </div>)}
      </div>
      {quantity && <div className="mt-2 break-words text-sm">{t("rec.quantity")} <b>{quantity}</b></div>}
      <h3 className="mb-1 mt-4 text-sm font-semibold">{t("construction.materials")}</h3>
      {materials.map(m => <div key={m.name} className="flex flex-wrap justify-between gap-2 border-b py-2 text-[13px]">
        <b className="min-w-0 break-words">{m.name || t("construction.missing")}
          <span className="ml-2 text-[#1264c8]">{fmtQuantities(m.quantities)}</span>
        </b>
        <span>{t("construction.trips", { entries: m.entries, exits: m.exits })} · {t("ws.scale")} {fmtTon(m.scaleKg)} {t("common.ton")} · {t("ws.document")} {fmtTon(m.documentKg)} {t("common.ton")}</span>
      </div>)}
      {!materials.length && <p className="py-2 text-sm">{t("construction.empty")}</p>}
    </div>
    <ModalFooter>
      <Btn variant="ghost" onClick={() => onChange(view.catalog ? { catalog: true } : undefined)}>
        <ChevronLeft size={14} />{view.catalog ? t("construction.back") : t("new.backToPanel")}
      </Btn>
      <Btn variant="primary" testId="select-project" onClick={() => onSelect(next)}>{t("construction.select")}</Btn>
    </ModalFooter>
  </Modal>;
}
