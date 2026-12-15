import { templateIndex } from "@/lib/registration-template-search";
import { searchWriting } from "@/components/sb/writing-assist";
import { useViewState } from "@/lib/view-memory";
import { SearchField } from "@/components/sb/search-field";
import { useEffect, useMemo, useState } from "react";
import { useSearch } from "wouter";
import { fmtD, fmtNum } from "@/lib/format";
import { t, tk } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, KV, Modal, ModalFooter, Page, Section, Tabs } from "@/components/sb/ui";
import { ORDER_STATUSES, orderTotal, periodsBetween, type OrderDirection, type OrderStatus, type RentalOrder } from "../data";
import { useTransport } from "../store";
import { DirectionPill, OrderStatusPill, Select, Table, azn, periodLabel, periodUnit, typeLabel } from "../shared";

type Tab = "all" | OrderDirection;

export default function OrdersPage() {
  const { state, project, counterparty } = useTransport();
  const searchNames = useMemo(() => templateIndex(state.orders.flatMap(o =>
    [o.machineName, counterparty(o.counterpartyId), project(o.projectId)]), [], "senders"), [state.orders, counterparty, project]);
  const search = useSearch();
  const [tab, setTab] = useViewState<Tab>("tab", "all");
  const [status, setStatus] = useViewState<string>("status", "");
  const [q, setQ] = useViewState("q", "");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Deep link from the dashboard («bitməyə yaxın» list): ?q=İS-2026-005
  useEffect(() => {
    const pre = new URLSearchParams(search).get("q");
    if (pre) setQ(pre);
  }, [search]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.orders
      .filter((o) =>
        (tab === "all" || o.direction === tab) &&
        (!status || o.status === status) &&
        (!needle || `${o.no} ${o.machineName} ${counterparty(o.counterpartyId)} ${project(o.projectId)}`.toLowerCase().includes(needle)),
      )
      .sort((a, b) => rank(a.status) - rank(b.status) || b.startDate.localeCompare(a.startDate));
  }, [state.orders, tab, status, q, counterparty, project]);

  const sums = useMemo(() => {
    const active = state.orders.filter((o) => o.status === "active");
    return {
      in: active.filter((o) => o.direction === "in").reduce((s, o) => s + orderTotal(o), 0),
      out: active.filter((o) => o.direction === "out").reduce((s, o) => s + orderTotal(o), 0),
      pending: state.orders.filter((o) => o.status === "pending").length,
    };
  }, [state.orders]);

  const selected = selectedId ? state.orders.find((o) => o.id === selectedId) ?? null : null;

  return (
    <Page title={t("tr.o.title")} sub={t("tr.o.sub")}>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-[#c6daf3] bg-[#e4effd] px-4 py-3">
          <div className="text-[11.5px] text-[#5f748c]">{t("tr.o.in")} · {tk("tr.os", "active")}</div>
          <b className="mt-1 block text-[22.5px] tracking-[-.6px] text-[#1763c5]" data-testid="text-sum-in">{azn(sums.in)}</b>
        </div>
        <div className="rounded-lg border border-[#cfe5da] bg-[#eaf4ef] px-4 py-3">
          <div className="text-[11.5px] text-[#5f748c]">{t("tr.o.out")} · {tk("tr.os", "active")}</div>
          <b className="mt-1 block text-[22.5px] tracking-[-.6px] text-[#26775e]" data-testid="text-sum-out">{azn(sums.out)}</b>
        </div>
        <div className="rounded-lg border border-[#f0dfb8] bg-[#fff8e8] px-4 py-3">
          <div className="text-[11.5px] text-[#5f748c]">{tk("tr.os", "pending")}</div>
          <b className="mt-1 block text-[22.5px] tracking-[-.6px] text-[#b08126]" data-testid="text-sum-pending">{sums.pending}</b>
        </div>
      </div>
      <Tabs value={tab} onChange={(v) => setTab(v as Tab)} items={[
        { key: "all", label: t("common.all") },
        { key: "in", label: t("tr.o.in") },
        { key: "out", label: t("tr.o.out") },
      ]} />
      <Section
        title={<span className="inline-block min-w-[80px] whitespace-nowrap tabular-nums">{rows.length} / {state.orders.length}</span>}
        extra={
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <Select value={status} onChange={setStatus} className="!h-8 !w-[150px]" testId="select-order-status-filter">
              <option value="">{t("tr.o.status")}: {t("common.all")}</option>
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{tk("tr.os", s)}</option>)}
            </Select>
            <SearchField {...searchWriting("query", searchNames)} className="w-full sm:w-[240px]" value={q} onChange={setQ} placeholder={t("tr.o.search")} testId="input-order-search" />
          </div>
        }
      >
        {!rows.length ? (
          <EmptyState title={t("tr.o.empty")} />
        ) : (
          <Table head={[t("tr.o.no"), t("tr.o.direction"), t("tr.o.machine"), t("tr.o.counterparty"), t("tr.o.project"), t("tr.o.period"), t("tr.o.dates"), t("tr.o.rate"), t("tr.o.total"), t("tr.o.status")]} right={[7, 8]}>
            {rows.map((o) => (
              <tr key={o.id} className="sb-click" onClick={() => setSelectedId(o.id)} data-testid={`row-order-${o.id}`}>
                <td className="px-3 py-2 font-bold tracking-[.2px]">{o.no}</td>
                <td className="px-3 py-2"><DirectionPill direction={o.direction} /></td>
                <td className="px-3 py-2 font-semibold">{o.machineName}<span className="block text-[10.5px] font-normal text-[#8291a3]">{typeLabel(o.machineType)}</span></td>
                <td className="px-3 py-2">{counterparty(o.counterpartyId)}</td>
                <td className="px-3 py-2">{o.projectId ? project(o.projectId) : <span className="text-[#9fb0c4]">—</span>}</td>
                <td className="px-3 py-2">{periodLabel(o.periodType)}<span className="block text-[10.5px] text-[#8291a3]">{periodsBetween(o.startDate, o.endDate, o.periodType)} {periodUnit(o.periodType)}</span></td>
                <td className="px-3 py-2">{fmtD(o.startDate)} – {fmtD(o.endDate)}</td>
                <td className="px-3 py-2 text-right">{fmtNum(o.rate)}<span className="ml-1 text-[10.5px] text-[#8291a3]">/{periodUnit(o.periodType)}</span></td>
                <td className={cn("px-3 py-2 text-right font-bold", o.direction === "out" ? "text-[#26775e]" : "")}>{azn(orderTotal(o))}</td>
                <td className="px-3 py-2"><OrderStatusPill status={o.status} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      {selected && <OrderCard order={selected} onClose={() => setSelectedId(null)} />}
    </Page>
  );
}

function rank(s: OrderStatus) {
  return s === "active" ? 0 : s === "pending" ? 1 : s === "finished" ? 2 : 3;
}

function OrderCard({ order: o, onClose }: { order: RentalOrder; onClose: () => void }) {
  const { project, counterparty } = useTransport();
  const periods = periodsBetween(o.startDate, o.endDate, o.periodType);
  return (
    <Modal open onClose={onClose} title={`${t("tr.o.detail")} ${o.no}`} description={`${o.direction === "in" ? t("tr.o.in") : t("tr.o.out")} · ${fmtD(o.createdAt)}`} wide>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KV label={t("tr.o.machine")} value={o.machineName} />
        <KV label={t("tr.m.type")} value={typeLabel(o.machineType)} />
        <KV label={o.direction === "in" ? t("tr.o.lessor") : t("tr.o.lessee")} value={counterparty(o.counterpartyId)} />
        <KV label={t("tr.o.project")} value={o.projectId ? project(o.projectId) : "—"} />
        <KV label={t("tr.o.period")} value={`${periodLabel(o.periodType)} · ${periods} ${periodUnit(o.periodType)}`} />
        <KV label={t("tr.o.dates")} value={`${fmtD(o.startDate)} – ${fmtD(o.endDate)}`} />
        <KV label={t("tr.o.rate")} value={`${fmtNum(o.rate)} ${t("tr.o.ratePer", { unit: periodUnit(o.periodType) })}`} />
        <KV label={t("tr.o.overtimeRate")} value={o.overtimeRate ? `${fmtNum(o.overtimeRate)} ${t("tr.m.hourly")}` : "—"} />
      </div>
      {o.note && <p className="mt-3 rounded-md bg-[#f3f7fc] px-3 py-2 text-[12.5px] text-[#30465f]"><b>{t("tr.o.note")}:</b> {o.note}</p>}
      <div className="mt-3 flex items-center justify-between rounded-md border border-[#c6daf3] bg-[#e4effd] px-4 py-3">
        <span className="flex items-center gap-2 text-[12.5px]"><OrderStatusPill status={o.status} testId="text-order-status" /><DirectionPill direction={o.direction} /></span>
        <b className={cn("text-[20.5px] tracking-[-.5px]", o.direction === "out" ? "text-[#26775e]" : "text-[#1763c5]")} data-testid="text-order-detail-total">{azn(orderTotal(o))}</b>
      </div>
      <ModalFooter>
        <Btn onClick={onClose} testId="button-order-close">{t("common.close")}</Btn>
      </ModalFooter>
    </Modal>
  );
}
