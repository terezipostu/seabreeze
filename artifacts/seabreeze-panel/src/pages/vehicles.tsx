import { useViewState } from "@/lib/view-memory";
import { useCompanyNames } from "@/lib/writing/scale-companies";
import { writing, searchWriting } from "@/components/sb/writing-assist";
import { templateIndex } from "@/lib/registration-template-search";
import { WindowedRows } from "@/components/sb/windowed-body";
import { DirectorySearch } from "@/components/sb/search-field";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Plus, Trash2, Truck, UserRound } from "lucide-react";
import {
  getGetDriverQueryKey, getGetVehicleQueryKey, getListDriversQueryKey, getListVehiclesQueryKey,
  useCreateDriver, useCreateVehicle, useDeleteDriver, useDeleteVehicle, useGetDriver, useGetVehicle, useListDrivers, useListVehicles, useUpdateDriver, useUpdateVehicle,
  type Driver, type Vehicle,
} from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { apiErrorMessage, apiStatus, fmtDT, fmtNum } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, Input, KV, LinkBtn, Modal, ModalFooter, Page, Section, SkeletonBlock, SkeletonRows, Tabs } from "@/components/sb/ui";
import { RecordsTable } from "@/components/sb/records";

type DeleteTarget = { kind: "vehicle"; item: Vehicle } | { kind: "driver"; item: Driver };

/**
 * Deleting a card: operators (and Admin) may remove a card nobody has used yet
 * — typically a plate typed with a mistake. Cards with trips stay; Admin edits
 * them instead. Shared by the list and the two detail pages.
 */
function useDeleteCard(onDone?: () => void) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const delV = useDeleteVehicle();
  const delD = useDeleteDriver();
  const pending = delV.isPending || delD.isPending;
  const name = target ? (target.kind === "vehicle" ? target.item.plateNumber : target.item.fullName) : "";
  const confirm = () => {
    if (!target) return;
    const opts = {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: [(target.kind === "vehicle" ? getListVehiclesQueryKey() : getListDriversQueryKey())[0]] });
        setTarget(null);
        toast({ title: t("cat.deleted"), description: name });
        onDone?.();
      },
      onError: (e: unknown) => { setTarget(null); toast({ title: apiErrorMessage(e), variant: "destructive" as const }); },
    };
    if (target.kind === "vehicle") delV.mutate({ id: target.item.id }, opts);
    else delD.mutate({ id: target.item.id }, opts);
  };
  const modal = target && (
    <Modal open onClose={() => setTarget(null)} title={target.kind === "vehicle" ? t("veh.deleteVehicle") : t("veh.deleteDriver")} description={name}>
      <p className="text-[13.5px] text-[#30465f]" data-testid="text-delete-confirm">{t("cat.deleteConfirm", { name })}</p>
      <ModalFooter>
        <Btn onClick={() => setTarget(null)}>{t("common.cancel")}</Btn>
        <Btn variant="danger" disabled={pending} onClick={confirm} testId="button-confirm-delete-card"><Trash2 size={13} />{t("detail.delete")}</Btn>
      </ModalFooter>
    </Modal>
  );
  return { ask: setTarget, modal };
}

function DeleteCardBtn({ tripCount, onClick, testId, className }: { tripCount: number; onClick: () => void; testId: string; className?: string }) {
  const used = tripCount > 0;
  return (
    <Btn
      variant="ghost"
      className={cn("h-7 px-2", used ? "text-[#a9b7c7]" : "text-[#b45b58] hover:text-[#8e3b36]", className)}
      disabled={used}
      onClick={onClick}
      testId={testId}
      title={used ? t("veh.deleteInUse") : t("detail.delete")}
    >
      <Trash2 size={12} />
    </Btn>
  );
}

export default function Vehicles() {
  const { can, canAny } = useAuth();
  const [, go] = useLocation();
  const [tab, setTab] = useViewState<"vehicles" | "drivers">("tab", "vehicles");
  const [q, setQ] = useViewState("q", "");
  const [vEdit, setVEdit] = useState<Vehicle | "new" | null>(null);
  const [dEdit, setDEdit] = useState<Driver | "new" | null>(null);
  const vp = q ? { q } : undefined;
  const vehicles = useListVehicles(vp, { query: { enabled: tab === "vehicles", queryKey: getListVehiclesQueryKey(vp) } });
  const drivers = useListDrivers(vp, { query: { enabled: tab === "drivers", queryKey: getListDriversQueryKey(vp) } });
  const searchNames = useMemo(() => templateIndex(tab === "vehicles"
    ? (vehicles.data ?? []).flatMap(v => [v.make ?? "", v.ownerCompanyName ?? ""])
    : (drivers.data ?? []).map(d => d.fullName), [], "senders"), [tab, vehicles.data, drivers.data]);
  // Admin manages cards fully; operators add cards and remove unused ones (feedback round 5, 02.11.2026).
  const manage = can("vehicles.manage");
  const canAdd = canAny("vehicles.manage", "catalogs.add");
  const canDelete = canAny("vehicles.manage", "catalogs.delete");
  const del = useDeleteCard();

  return (
    <Page
      title={t("veh.title")}
      sub={t("veh.sub")}
      actions={canAdd && (tab === "vehicles"
        ? <Btn variant="primary" onClick={() => setVEdit("new")} testId="button-add-vehicle"><Plus size={13} />{t("veh.add")}</Btn>
        : <Btn variant="primary" onClick={() => setDEdit("new")} testId="button-add-driver"><Plus size={13} />{t("veh.addDriver")}</Btn>)}
    >
      <Tabs value={tab} onChange={(k) => setTab(k as "vehicles" | "drivers")} items={[{ key: "vehicles", label: <><Truck size={14} />{t("veh.tabVehicles")}</> }, { key: "drivers", label: <><UserRound size={14} />{t("veh.tabDrivers")}</> }]} />
      <section className="sb-card overflow-hidden">
        <div className="border-b border-[#e1e9f3] p-3">
          <DirectorySearch initialSearch={q} {...searchWriting("query", searchNames)} className="w-full sm:w-[280px]" onApply={setQ} placeholder={t("common.search")} testId="input-search-vehicles" />
        </div>
        {tab === "vehicles" ? (
          vehicles.isLoading ? <SkeletonRows /> : vehicles.isError ? <ErrorState onRetry={() => vehicles.refetch()} /> : !vehicles.data?.length ? <EmptyState title={t("veh.empty")} icon={<Truck size={20} />} /> : (
            <div className="overflow-x-auto">
              <table className="sb-table w-full">
                <thead><tr>{[t("rec.plate"), t("rec.make"), t("veh.owner"), t("veh.lastDriver"), t("veh.tripCount"), t("veh.lastTrip"), ""].map((h, i) => <th key={i} className="px-4 py-2.5">{h}</th>)}</tr></thead>
                <WindowedRows columns={7} items={vehicles.data}>
                  {(v) => (
                    <tr key={v.id} className="sb-click" onClick={() => go(`/vehicles/${v.id}`)} data-testid={`row-vehicle-${v.id}`}>
                      <td className="px-4 py-2.5 font-semibold tracking-[.3px]">{v.plateNumber}</td>
                      <td className="px-4">{v.make ?? "—"}</td>
                      <td className="max-w-[180px] truncate px-4">{v.ownerCompanyName ?? "—"}</td>
                      <td className="px-4">{v.lastDriverName ?? "—"}</td>
                      <td className="px-4 font-semibold">{fmtNum(v.tripCount)}</td>
                      <td className="px-4 text-[#657990]">{fmtDT(v.lastTripAt)}</td>
                      <td className="px-4 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-1">
                          {manage && <Btn variant="ghost" className="h-7 px-2" onClick={() => setVEdit(v)} testId={`button-edit-vehicle-${v.id}`} title={t("common.edit")}><Pencil size={12} /></Btn>}
                          {canDelete && <DeleteCardBtn tripCount={v.tripCount} onClick={() => del.ask({ kind: "vehicle", item: v })} testId={`button-delete-vehicle-${v.id}`} />}
                        </div>
                      </td>
                    </tr>
                  )}
                </WindowedRows>
              </table>
            </div>
          )
        ) : drivers.isLoading ? <SkeletonRows /> : drivers.isError ? <ErrorState onRetry={() => drivers.refetch()} /> : !drivers.data?.length ? <EmptyState title={t("veh.emptyDrivers")} icon={<UserRound size={20} />} /> : (
          <div className="overflow-x-auto">
            <table className="sb-table w-full">
              <thead><tr>{[t("veh.fullName"), t("veh.phone"), t("veh.tripCount"), t("veh.lastTrip"), ""].map((h, i) => <th key={i} className="px-4 py-2.5">{h}</th>)}</tr></thead>
              <WindowedRows columns={5} items={drivers.data}>
                {(d) => (
                  <tr key={d.id} className="sb-click" onClick={() => go(`/drivers/${d.id}`)} data-testid={`row-driver-${d.id}`}>
                    <td className="px-4 py-2.5 font-semibold">{d.fullName}</td>
                    <td className="px-4">{d.phone ?? "—"}</td>
                    <td className="px-4 font-semibold">{fmtNum(d.tripCount)}</td>
                    <td className="px-4 text-[#657990]">{fmtDT(d.lastTripAt)}</td>
                    <td className="px-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-1">
                        {manage && <Btn variant="ghost" className="h-7 px-2" onClick={() => setDEdit(d)} testId={`button-edit-driver-${d.id}`} title={t("common.edit")}><Pencil size={12} /></Btn>}
                        {canDelete && <DeleteCardBtn tripCount={d.tripCount} onClick={() => del.ask({ kind: "driver", item: d })} testId={`button-delete-driver-${d.id}`} />}
                      </div>
                    </td>
                  </tr>
                )}
              </WindowedRows>
            </table>
          </div>
        )}
      </section>
      {vEdit && <VehicleDialog vehicle={vEdit === "new" ? null : vEdit} onClose={() => setVEdit(null)} />}
      {dEdit && <DriverDialog driver={dEdit === "new" ? null : dEdit} onClose={() => setDEdit(null)} />}
      {del.modal}
    </Page>
  );
}

function VehicleDialog({ vehicle, onClose }: { vehicle: Vehicle | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const companies = useCompanyNames();
  const ownerOptions = useMemo(() => companies.rows.map(c => <option key={c.id} value={c.name} />), [companies.rows]);
  const [plate, setPlate] = useState(vehicle?.plateNumber ?? "");
  const [make, setMake] = useState(vehicle?.make ?? "");
  const [owner, setOwner] = useState(vehicle?.ownerCompanyName ?? "");
  const [note, setNote] = useState(vehicle?.note ?? "");
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateVehicle();
  const update = useUpdateVehicle();
  const done = () => {
    qc.invalidateQueries({ queryKey: [getListVehiclesQueryKey()[0]] });
    if (vehicle) qc.invalidateQueries({ queryKey: getGetVehicleQueryKey(vehicle.id) });
    toast({ title: t("common.saved") });
    onClose();
  };
  const submit = () => {
    const ownerId = companies.rows.find((c) => c.name === owner.trim())?.id;
    if (vehicle) {
      update.mutate({ id: vehicle.id, data: { make: make.trim() || null, note: note.trim() || null, ...(ownerId ? { ownerCompanyId: ownerId } : owner.trim() ? { ownerCompanyName: owner.trim() } : { ownerCompanyId: null }) } }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
    } else {
      if (plate.trim().length < 2) return setErr(t("common.required"));
      create.mutate({ data: { plateNumber: plate.trim().toUpperCase(), make: make.trim() || undefined, note: note.trim() || undefined, ...(ownerId ? { ownerCompanyId: ownerId } : owner.trim() ? { ownerCompanyName: owner.trim() } : {}) } }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
    }
  };
  return (
    <Modal open onClose={onClose} title={vehicle ? `${t("veh.editTitle")} · ${vehicle.plateNumber}` : t("veh.add")}>
      <div className="space-y-3">
        <Field label={t("rec.plate")} required><Input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} readOnly={!!vehicle} data-writing-off="" data-testid="input-vehicle-plate" autoFocus={!vehicle} /></Field>
        <Field label={t("rec.make")}><Input value={make} onChange={(e) => setMake(e.target.value)} {...writing("make")} data-testid="input-vehicle-make" /></Field>
        <Field label={t("veh.owner")}><Input list="dl-veh-companies" value={owner} onChange={(e) => setOwner(e.target.value)} {...writing("company", companies.index)} data-testid="input-vehicle-owner" /></Field>
        <datalist id="dl-veh-companies">{ownerOptions}</datalist>
        <Field label={t("rec.note")}><Input value={note} onChange={(e) => setNote(e.target.value)} {...writing("text", companies.index)} data-testid="input-vehicle-note" /></Field>
      </div>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="primary" onClick={submit} disabled={create.isPending || update.isPending} testId="button-save-vehicle">{t("common.save")}</Btn>
      </ModalFooter>
    </Modal>
  );
}

function DriverDialog({ driver, onClose }: { driver: Driver | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(driver?.fullName ?? "");
  const [phone, setPhone] = useState(driver?.phone ?? "");
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateDriver();
  const update = useUpdateDriver();
  const done = () => {
    qc.invalidateQueries({ queryKey: [getListDriversQueryKey()[0]] });
    if (driver) qc.invalidateQueries({ queryKey: getGetDriverQueryKey(driver.id) });
    toast({ title: t("common.saved") });
    onClose();
  };
  const submit = () => {
    if (!name.trim()) return setErr(t("common.required"));
    if (driver) update.mutate({ id: driver.id, data: { fullName: name.trim(), phone: phone.trim() || null } }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
    else create.mutate({ data: { fullName: name.trim(), phone: phone.trim() || undefined } }, { onSuccess: done, onError: (e) => setErr(apiErrorMessage(e)) });
  };
  return (
    <Modal open onClose={onClose} title={driver ? t("veh.driverTitle") : t("veh.addDriver")}>
      <div className="space-y-3">
        <Field label={t("veh.fullName")} required><Input value={name} onChange={(e) => setName(e.target.value)} {...writing("person")} data-testid="input-driver-name" autoFocus /></Field>
        <Field label={t("veh.phone")}><Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="input-driver-phone" /></Field>
      </div>
      <FormError message={err} />
      <ModalFooter>
        <Btn onClick={onClose}>{t("common.cancel")}</Btn>
        <Btn variant="primary" onClick={submit} disabled={create.isPending || update.isPending} testId="button-save-driver">{t("common.save")}</Btn>
      </ModalFooter>
    </Modal>
  );
}

function DetailShell({ loading, error, notFound, onRetry, children }: { loading: boolean; error: boolean; notFound: boolean; onRetry: () => void; children: () => ReactNode }) {
  if (loading) return <div className="space-y-3"><SkeletonBlock className="h-10 w-64" /><SkeletonBlock className="h-[140px]" /><SkeletonBlock className="h-[260px]" /></div>;
  if (error) return <div className="sb-card">{notFound ? <EmptyState title={t("nf.title")} action={<LinkBtn href="/vehicles">{t("nav.vehicles")}</LinkBtn>} /> : <ErrorState onRetry={onRetry} />}</div>;
  return <>{children()}</>;
}

export function VehicleCard() {
  const { can, canAny } = useAuth();
  const [, go] = useLocation();
  const id = Number(useParams<{ id: string }>().id);
  const q = useGetVehicle(id, { query: { enabled: !!id, queryKey: getGetVehicleQueryKey(id) } });
  const [edit, setEdit] = useState(false);
  const del = useDeleteCard(() => go("/vehicles"));
  return (
    <DetailShell loading={q.isLoading} error={q.isError || (!q.isLoading && !q.data)} notFound={apiStatus(q.error) === 404} onRetry={() => q.refetch()}>
      {() => {
        const v = q.data!;
        return (
          <Page
            title={<span className="tracking-[.3px]">{v.plateNumber}</span>}
            sub={<Link href="/vehicles" className="inline-flex items-center gap-1 text-[#647b96]" data-testid="link-back-vehicles"><ArrowLeft size={12} />{t("nav.vehicles")}</Link>}
            actions={<>
              {can("vehicles.manage") && <Btn onClick={() => setEdit(true)} testId="button-edit-vehicle"><Pencil size={13} />{t("common.edit")}</Btn>}
              {canAny("vehicles.manage", "catalogs.delete") && v.tripCount === 0 && <Btn variant="danger" onClick={() => del.ask({ kind: "vehicle", item: v })} testId="button-delete-vehicle"><Trash2 size={13} />{t("detail.delete")}</Btn>}
            </>}
          >
            <section className="sb-card mb-3 grid grid-cols-2 gap-4 p-4 md:grid-cols-5">
              <KV label={t("rec.make")} value={v.make ?? "—"} />
              <KV label={t("veh.owner")} value={v.ownerCompanyName ?? "—"} />
              <KV label={t("veh.lastDriver")} value={v.lastDriverId ? <Link href={`/drivers/${v.lastDriverId}`} className="text-[#1e6fd9]">{v.lastDriverName}</Link> : v.lastDriverName ?? "—"} />
              <KV label={t("veh.tripCount")} value={fmtNum(v.tripCount)} testId="text-trip-count" />
              <KV label={t("veh.lastTrip")} value={fmtDT(v.lastTripAt)} />
              {v.note && <div className="col-span-full text-[12.5px] text-[#5a6d83]">{v.note}</div>}
            </section>
            <Section title={t("veh.recent")}>{v.recentRecords.length ? <RecordsTable items={v.recentRecords} /> : <EmptyState title={t("common.empty")} />}</Section>
            {edit && <VehicleDialog vehicle={v} onClose={() => setEdit(false)} />}
            {del.modal}
          </Page>
        );
      }}
    </DetailShell>
  );
}

export function DriverCard() {
  const { can, canAny } = useAuth();
  const [, go] = useLocation();
  const id = Number(useParams<{ id: string }>().id);
  const q = useGetDriver(id, { query: { enabled: !!id, queryKey: getGetDriverQueryKey(id) } });
  const [edit, setEdit] = useState(false);
  const del = useDeleteCard(() => go("/vehicles"));
  return (
    <DetailShell loading={q.isLoading} error={q.isError || (!q.isLoading && !q.data)} notFound={apiStatus(q.error) === 404} onRetry={() => q.refetch()}>
      {() => {
        const d = q.data!;
        return (
          <Page
            title={d.fullName}
            sub={<Link href="/vehicles" className="inline-flex items-center gap-1 text-[#647b96]" data-testid="link-back-drivers"><ArrowLeft size={12} />{t("veh.tabDrivers")}</Link>}
            actions={<>
              {can("vehicles.manage") && <Btn onClick={() => setEdit(true)} testId="button-edit-driver"><Pencil size={13} />{t("common.edit")}</Btn>}
              {canAny("vehicles.manage", "catalogs.delete") && d.tripCount === 0 && <Btn variant="danger" onClick={() => del.ask({ kind: "driver", item: d })} testId="button-delete-driver"><Trash2 size={13} />{t("detail.delete")}</Btn>}
            </>}
          >
            <section className="sb-card mb-3 grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
              <KV label={t("veh.phone")} value={d.phone ?? "—"} />
              <KV label={t("veh.tripCount")} value={fmtNum(d.tripCount)} />
              <KV label={t("veh.lastTrip")} value={fmtDT(d.lastTripAt)} />
              <KV label={t("common.createdAt")} value={fmtDT(d.createdAt)} />
            </section>
            <Section title={t("veh.recent")}>{d.recentRecords.length ? <RecordsTable items={d.recentRecords} /> : <EmptyState title={t("common.empty")} />}</Section>
            {edit && <DriverDialog driver={d} onClose={() => setEdit(false)} />}
            {del.modal}
          </Page>
        );
      }}
    </DetailShell>
  );
}
