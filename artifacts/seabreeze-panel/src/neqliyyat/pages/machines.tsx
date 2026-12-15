import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useViewState } from "@/lib/view-memory";
import { SearchField } from "@/components/sb/search-field";
import { useMemo, useState } from "react";
import { isSameMonth } from "date-fns";
import { fmtD, fmtNum } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, KV, Modal, ModalFooter, Page, Section, Tabs } from "@/components/sb/ui";
import { MACHINE_STATUSES, type Machine } from "../data";
import { useTransport } from "../store";
import { MachineStatusPill, OrderStatusPill, Select, Table, hrs, typeLabel } from "../shared";

type Tab = "all" | "own" | "rented";

export default function MachinesPage() {
  const { state, project, counterparty, operator } = useTransport();
  const searchNames = useMemo(() => templateIndex(state.machines.flatMap(m => [m.name, typeLabel(m.type)]), [], "makes"), [state.machines]);
  const [tab, setTab] = useViewState<Tab>("tab", "all");
  const [status, setStatus] = useViewState<string>("status", "");
  const [q, setQ] = useViewState("q", "");
  const [selected, setSelected] = useState<Machine | null>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.machines.filter((m) =>
      (tab === "all" || m.ownership === tab) &&
      (!status || m.status === status) &&
      (!needle || `${m.code} ${m.name} ${typeLabel(m.type)} ${m.plate ?? ""}`.toLowerCase().includes(needle)),
    );
  }, [state.machines, tab, status, q]);

  const monthHours = useMemo(() => {
    const now = new Date();
    const map = new Map<number, number>();
    for (const h of state.hours) if (isSameMonth(new Date(h.date), now)) map.set(h.machineId, (map.get(h.machineId) ?? 0) + h.normalHours + h.overtimeHours);
    return map;
  }, [state.hours]);

  const counts = { all: state.machines.length, own: state.machines.filter((m) => m.ownership === "own").length, rented: state.machines.filter((m) => m.ownership === "rented").length };
  const current = selected ? state.machines.find((m) => m.id === selected.id) ?? null : null;

  return (
    <Page title={t("tr.m.title")} sub={t("tr.m.sub")}>
      <Tabs value={tab} onChange={(v) => setTab(v as Tab)} items={[
        { key: "all", label: <>{t("common.all")} <span className="text-[#8a9bb0]">{counts.all}</span></> },
        { key: "own", label: <>{t("tr.m.own")} <span className="text-[#8a9bb0]">{counts.own}</span></> },
        { key: "rented", label: <>{t("tr.m.rented")} <span className="text-[#8a9bb0]">{counts.rented}</span></> },
      ]} />
      <Section
        title={<span className="inline-block min-w-[80px] whitespace-nowrap tabular-nums">{rows.length} / {state.machines.length}</span>}
        extra={
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <Select value={status} onChange={setStatus} className="!h-8 !w-[150px]" testId="select-machine-status-filter">
              <option value="">{t("tr.m.status")}: {t("common.all")}</option>
              {MACHINE_STATUSES.map((s) => <option key={s} value={s}>{tk("tr.ms", s)}</option>)}
            </Select>
            <SearchField {...searchWriting("query", searchNames)} className="w-full sm:w-[200px]" value={q} onChange={setQ} placeholder={t("common.search")} testId="input-machine-search" />
          </div>
        }
      >
        {!rows.length ? (
          <EmptyState title={t("tr.m.empty")} />
        ) : (
          <Table head={[t("tr.m.code"), t("tr.m.name"), t("tr.m.type"), t("tr.m.ownership"), t("tr.m.project"), t("tr.m.operator"), t("tr.m.status"), t("tr.m.hoursMonth"), `${t("tr.m.rate")}, ${t("tr.m.hourly")}`]} right={[7, 8]}>
            {rows.map((m) => (
              <tr key={m.id} className="sb-click" onClick={() => setSelected(m)} data-testid={`row-machine-${m.id}`}>
                <td className="px-3 py-2 font-bold tracking-[.3px]">{m.code}</td>
                <td className="px-3 py-2 font-semibold">{m.name}{m.plate && <span className="block text-[10.5px] font-normal text-[#8291a3]">{m.plate}</span>}</td>
                <td className="px-3 py-2">{typeLabel(m.type)}</td>
                <td className="px-3 py-2">
                  {m.ownership === "own" ? <span className="text-[#26775e]">{t("tr.m.own")}</span> : <span>{t("tr.m.rented")}<span className="block text-[10.5px] text-[#8291a3]">{counterparty(m.supplierId)}</span></span>}
                </td>
                <td className="px-3 py-2">{m.projectId ? project(m.projectId) : <span className="text-[#9fb0c4]">—</span>}</td>
                <td className="px-3 py-2">{m.operatorId ? operator(m.operatorId) : <span className="text-[#9fb0c4]">—</span>}</td>
                <td className="px-3 py-2"><MachineStatusPill status={m.status} /></td>
                <td className="px-3 py-2 text-right font-semibold">{monthHours.get(m.id) ? hrs(monthHours.get(m.id)!) : "—"}</td>
                <td className="px-3 py-2 text-right">{fmtNum(m.hourlyRate)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      {current && <MachineCard machine={current} onClose={() => setSelected(null)} />}
    </Page>
  );
}

function MachineCard({ machine, onClose }: { machine: Machine; onClose: () => void }) {
  const { state, project, counterparty, operator } = useTransport();
  const recent = useMemo(() => state.hours.filter((h) => h.machineId === machine.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6), [state.hours, machine.id]);
  const order = state.orders.find((o) => o.machineId === machine.id && o.status === "active");
  const now = new Date();
  const month = state.hours.filter((h) => h.machineId === machine.id && isSameMonth(new Date(h.date), now));
  const mNormal = month.reduce((s, h) => s + h.normalHours, 0);
  const mOver = month.reduce((s, h) => s + h.overtimeHours, 0);

  return (
    <Modal open onClose={onClose} title={`${machine.code} · ${machine.name}`} description={`${typeLabel(machine.type)} · ${machine.plate ?? "—"} · ${machine.year}`} wide>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KV label={t("tr.m.ownership")} value={machine.ownership === "own" ? t("tr.m.own") : t("tr.m.rented")} />
        <KV label={t("tr.m.supplier")} value={machine.supplierId ? counterparty(machine.supplierId) : "—"} />
        <KV label={t("tr.m.project")} value={machine.projectId ? project(machine.projectId) : t("tr.m.noProject")} />
        <KV label={t("tr.m.operator")} value={machine.operatorId ? operator(machine.operatorId) : "—"} />
        <KV label={`${t("tr.m.rate")} (${t("tr.m.hourly")})`} value={fmtNum(machine.hourlyRate)} />
        <KV label={`${t("tr.o.overtimeRate")} (${t("tr.m.hourly")})`} value={fmtNum(machine.overtimeRate)} />
        <KV label={t("tr.m.hoursMonth")} value={<>{hrs(mNormal)} <span className="text-[#b08126]">+{hrs(mOver)}</span></>} testId="text-machine-month-hours" />
        <div className="min-w-0">
          <div className="sb-label text-[11.5px]">{t("tr.m.status")}</div>
          <div className="mt-1"><MachineStatusPill status={machine.status} testId="text-machine-status" /></div>
        </div>
      </div>

      {order && (
        <div className="mt-3 flex items-center justify-between rounded-md border border-[#c6daf3] bg-[#e4effd] px-3 py-2 text-[12.5px]">
          <span><b>{t("tr.m.activeOrder")}:</b> {order.no} · {counterparty(order.counterpartyId)} · {fmtD(order.startDate)} – {fmtD(order.endDate)}</span>
          <OrderStatusPill status={order.status} />
        </div>
      )}

      <div className="sb-card mt-4 overflow-hidden">
        <div className="border-b border-[#e3eaf3] px-3 py-2 text-[12.5px] font-bold">{t("tr.m.recentHours")}</div>
        {!recent.length ? <p className="px-3 py-4 text-[12.5px] text-[#8392a6]">{t("tr.h.empty")}</p> : (
          <Table head={[t("tr.h.date"), t("tr.h.operator"), t("tr.h.normal"), t("tr.h.overtime")]} right={[2, 3]}>
            {recent.map((h) => (
              <tr key={h.id}>
                <td className="px-3 py-1.5">{fmtD(h.date)}</td>
                <td className="px-3 py-1.5">{operator(h.operatorId)}</td>
                <td className="px-3 py-1.5 text-right">{hrs(h.normalHours)}</td>
                <td className={cn("px-3 py-1.5 text-right", h.overtimeHours > 0 && "font-bold text-[#b08126]")}>{h.overtimeHours ? hrs(h.overtimeHours) : "—"}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <ModalFooter>
        <Btn onClick={onClose} testId="button-machine-close">{t("common.close")}</Btn>
      </ModalFooter>
    </Modal>
  );
}
