import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCircle2, AlertTriangle, CloudOff, LayoutGrid, Printer, Scale, FileText, Trash2, LogOut as ExitIcon } from "lucide-react";
import {
  getCheckDuplicateDocumentQueryKey, getGetDashboardSummaryQueryKey, getGetShiftSummaryQueryKey, getListCompaniesQueryKey,
  getListDriversQueryKey, getListOnSiteVehiclesQueryKey, getListProductsQueryKey, getListProjectsQueryKey, getListRecordsQueryKey,
  getLookupVehicleQueryKey, getListVehicleMakesQueryKey, useListVehicleMakes, useCheckDuplicateDocument, useCreateRecord, useListCompanies, useListDrivers, useListOnSiteVehicles, useListProducts,
  useListProjects, useLookupVehicle, type Direction, type OperationType, type RecordInput, type Unit,
} from "@workspace/api-client-react";
import { Form } from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { OP_TYPES_SELECTABLE, UNITS, useLabels, useMeta } from "@/lib/meta";
import { apiErrorMessage, fromLocalInput, toLocalInput, fmtKg } from "@/lib/format";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, FormGroup, Page, SkeletonBlock } from "@/components/sb/ui";
import { LiveIndicator, ScaleReadField, UnconfirmedNotice, lastReading, useScaleReady } from "@/components/sb/scale-read";
import { MakeField } from "@/components/sb/make-field";
import { RegistrationTemplateField } from "@/components/sb/registration-template-field";
import { useRegistrationTemplates } from "@/lib/registration-templates";
import { templateIndex } from "@/lib/registration-template-search";
import { type TakenReading } from "@/lib/scale";
import { applyNameCapitals } from "@/lib/person-name";
import { useLocalTrips, useOffline } from "@/lib/offline/hooks";
import { mergeOnSite, normalizePlate } from "@/lib/offline/local-trip";
import { offline } from "@/lib/offline/runtime";
import { invalidateCargo } from "@/components/sb/cargo";
import { CargoChoiceField, NO_CARGO_CHOICE, cargoChoiceInput, cargoChoiceProblem, type CargoChoice } from "@/components/sb/cargo-link";

const lineSchema = z.object({
  productName: z.string(),
  quantity: z.string(),
  unit: z.string(),
  documentWeightKg: z.string(),
});
const schema = z.object({
  direction: z.string(),
  entryAt: z.string(),
  exitAt: z.string(),
  plateNumber: z.string(),
  vehicleMake: z.string(),
  driverName: z.string(),
  driverPhone: z.string(),
  senderCompany: z.string(),
  receiverCompany: z.string(),
  project: z.string(),
  documentNo: z.string(),
  documentWeightKg: z.string(),
  receivedBy: z.string(),
  note: z.string(),
  lines: z.array(lineSchema),
});
type Values = z.infer<typeof schema>;
type FieldName = Exclude<keyof Values, "lines">;

const emptyLine = { productName: "", quantity: "", unit: "", documentWeightKg: "" };
function blank(): Values {
  return {
    direction: "in", entryAt: toLocalInput(new Date()), exitAt: "", plateNumber: "", vehicleMake: "", driverName: "", driverPhone: "",
    senderCompany: "", receiverCompany: "", project: "", documentNo: "",
    documentWeightKg: "", receivedBy: "", note: "", lines: [{ ...emptyLine }],
  };
}

const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));
const str = (s: string) => (s.trim() === "" ? null : s.trim());

export default function RecordNew() {
  const { can, session } = useAuth();
  const operatorTemplates = session.user.role === "op_1c" || session.user.role === "op_excel";
  const registrationOperator = session.user.role === "op_excel";
  const meta = useMeta();
  const L = useLabels();
  const search = useSearch();
  const [, go] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();

  const allowed = useMemo(
    () => OP_TYPES_SELECTABLE.filter(o => o === "scale" ? can("records.create.scale") : o === "scale_receipt" ? registrationOperator && can("records.create.other") : can("records.create.other")),
    [can, registrationOperator],
  );
  const preset = new URLSearchParams(search).get("type");
  const [op, setOp] = useState<OperationType>(() => (allowed.includes(preset as never) ? (preset as OperationType) : allowed[0] ?? "scale"));

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank() });
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const watch = useWatch({ control: form.control });
  const [formError, setFormError] = useState<string | null>(null);
  const [printAfter, setPrintAfter] = useState(false);
  // Mərkəzi Anbar: the cargo this record belongs to, if any. Whoever writes the record may link it at that moment.
  const canCargo = can("cargo.view");
  const [cargoChoice, setCargoChoice] = useState<CargoChoice>(NO_CARGO_CHOICE);
  const [cargoError, setCargoError] = useState<string | null>(null);

  const companies = useListCompanies(undefined, { query: { queryKey: getListCompaniesQueryKey(), staleTime: 60_000 } });
  const projects = useListProjects(undefined, { query: { queryKey: getListProjectsQueryKey(), staleTime: 60_000 } });
  const products = useListProducts(undefined, { query: { queryKey: getListProductsQueryKey(), staleTime: 60_000 } });
  const drivers = useListDrivers(undefined, { query: { queryKey: getListDriversQueryKey(), staleTime: 60_000 } });
  const templates = useRegistrationTemplates(operatorTemplates);
  const makes = useListVehicleMakes({ query: { queryKey: getListVehicleMakesQueryKey(), staleTime: 60_000, enabled: operatorTemplates } });
  const indexes = useMemo(() => ({
    plates: templateIndex([], templates.data?.plates ?? [], "plates"),
    makes: templateIndex(makes.data ?? [], templates.data?.makes ?? [], "makes"),
    senders: templateIndex((companies.data ?? []).filter(c => c.isActive).map(c => c.name), templates.data?.senders ?? [], "senders"),
    receivers: templateIndex((companies.data ?? []).filter(c => c.isActive).map(c => c.name), templates.data?.receivers ?? [], "receivers"),
    projects: templateIndex((projects.data ?? []).filter(c => c.isActive).map(c => c.name), templates.data?.projects ?? [], "projects"),
    products: templateIndex((products.data ?? []).filter(c => c.isActive).map(c => c.name), templates.data?.products ?? [], "products"),
  }), [templates.data, makes.data, companies.data, projects.data, products.data]);

  // ---------- rules ----------
  const direction = op === "entry_decl" ? "in" : op === "release_act" ? "out" : watch.direction ?? "in";
  const lockRegistrationDate = registrationOperator && op !== "scale";
  const receiptWithoutQuantity = registrationOperator && op === "scale_receipt";
  const rules = meta.data?.fieldRules?.[op] ?? (op === "scale_receipt" ? meta.data?.fieldRules?.invoice : undefined) ?? {};
  const rule = (k: string) => {
    if (operatorTemplates && ["senderCompany", "receiverCompany", "project"].includes(k)) return "optional";
    if (lockRegistrationDate) {
      if (k === "documentNo" && op === "invoice") return "optional";
      if (receiptWithoutQuantity && (k === "quantity" || k === "unit")) return "absent";
      if (k === "documentWeightKg") return op === "scale_receipt" ? "optional" : "absent";
      if (k === "entryAt") return direction === "out" ? "absent" : "required";
      if (k === "exitAt") return direction === "out" ? "required" : "absent";
    }
    return rules[k] ?? "optional";
  };
  const show = (k: string) => rule(k) !== "absent";
  const req = (k: string) => rule(k) === "required";
  const auto = (k: string) => rule(k) === "auto";
  const label = (k: string) => L.field(k);

  // direction auto per type
  useEffect(() => {
    if (op === "entry_decl") form.setValue("direction", "in");
    else if (op === "release_act") form.setValue("direction", "out");
    if (op === "machinery") {
      // One line per machinery record; quantity starts at 1 but can be changed, the unit is always "ədəd".
      form.setValue("lines", [{ ...emptyLine, productName: form.getValues("lines.0.productName") ?? "", quantity: form.getValues("lines.0.quantity") || "1", unit: "pcs" }]);
    }
  }, [op, form]);

  const [registrationDate, setRegistrationDate] = useState(() => toLocalInput(new Date()).slice(0, 10));
  useEffect(() => {
    if (!registrationOperator) return;
    const update = () => setRegistrationDate(toLocalInput(new Date()).slice(0, 10));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [registrationOperator]);
  useEffect(() => {
    if (lockRegistrationDate) {
      const active = direction === "out" ? "exitAt" : "entryAt";
      const inactive = active === "entryAt" ? "exitAt" : "entryAt";
      const previous = form.getValues(active);
      const time = previous ? previous.slice(11, 16) : toLocalInput(new Date()).slice(11, 16);
      form.setValue(active, registrationDate + "T" + time);
      form.setValue(inactive, "");
      return;
    }
    if (direction === "out" && op !== "scale") {
      if (!form.getValues("exitAt")) form.setValue("exitAt", toLocalInput(new Date()));
    } else if (!form.getValues("entryAt")) form.setValue("entryAt", toLocalInput(new Date()));
  }, [direction, op, form, lockRegistrationDate, registrationDate]);

  // ---------- plate lookup ----------
  const [lookupPlate, setLookupPlate] = useState("");
  const lookup = useLookupVehicle({ plate: lookupPlate }, { query: { enabled: lookupPlate.length >= 2, queryKey: getLookupVehicleQueryKey({ plate: lookupPlate }), staleTime: 0 } });
  const appliedFor = useRef("");
  useEffect(() => {
    const d = lookup.data;
    if (!d || appliedFor.current === lookupPlate) return;
    appliedFor.current = lookupPlate;
    const v = d.vehicle;
    const drv = d.lastDriver;
    if (drv && !form.getValues("driverName")) form.setValue("driverName", drv.fullName);
    if (drv?.phone && !form.getValues("driverPhone")) form.setValue("driverPhone", drv.phone);
    if (!drv && v?.lastDriverName && !form.getValues("driverName")) form.setValue("driverName", v.lastDriverName);
    if (!drv && v?.lastDriverPhone && !form.getValues("driverPhone")) form.setValue("driverPhone", v.lastDriverPhone);
    if (v?.ownerCompanyName && !form.getValues("senderCompany")) form.setValue("senderCompany", v.ownerCompanyName);
    if (v?.make && !form.getValues("vehicleMake")) form.setValue("vehicleMake", v.make);
  }, [lookup.data, lookupPlate, form]);
  const openRecord = lookup.data?.openRecord ?? null;

  // ---------- without connection ----------
  // A weighbridge record is written to this computer first and sent from there, so it is not lost when the
  // server cannot be reached. The other documents are only ever written with the server.
  const { online } = useOffline();
  const [keeping, setKeeping] = useState(false);
  const docOffline = !online && op !== "scale";
  // The look-up above needs the server. Without it the list this computer has still tells that the truck is on site.
  const trips = useLocalTrips();
  const onSite = useListOnSiteVehicles({ query: { queryKey: getListOnSiteVehiclesQueryKey(), enabled: false } });
  const typedPlate = normalizePlate(watch.plateNumber ?? "");
  const knownOnSite = !openRecord && op === "scale" && typedPlate.length >= 2 && (onSite.data || trips.length)
    ? mergeOnSite(onSite.data, onSite.dataUpdatedAt, trips).some((x) => x.record.plateNumber === typedPlate)
    : false;

  // ---------- duplicate doc ----------
  const [dupDoc, setDupDoc] = useState("");
  const dup = useCheckDuplicateDocument({ documentNo: dupDoc }, { query: { enabled: op === "invoice" && dupDoc.length > 0, queryKey: getCheckDuplicateDocumentQueryKey({ documentNo: dupDoc }) } });
  const [serverDupId, setServerDupId] = useState<number | null>(null);
  const currentDoc = (watch.documentNo ?? "").trim();
  const dupId = op === "invoice" && currentDoc
    ? (dupDoc === currentDoc && dup.data?.exists ? dup.data.record?.id ?? null : serverDupId)
    : null;

  const create = useCreateRecord();
  // A second click or Ctrl+Enter before the screen has redrawn must not send the same record twice.
  const sending = useRef(false);
  const saving = create.isPending || keeping;

  // ---------- weights ----------
  // Scale records: Brutto and Tara each have their own «Tərəzidən oxu» button, at entry and
  // again at exit. A weight comes from the indicator only; every reading taken here is sent
  // and kept, the latest of each kind is the one used. At least one is needed at entry;
  // Netto is shown as soon as both are known.
  const [readings, setReadings] = useState<TakenReading[]>([]);
  const [weightError, setWeightError] = useState<string | null>(null);
  const { unconfirmed } = useScaleReady();
  const grossReading = lastReading(readings, "gross");
  const tareReading = lastReading(readings, "tare");
  const grossKg = grossReading?.weightKg ?? null;
  const tareKg = tareReading?.weightKg ?? null;
  const netKg = grossKg != null && tareKg != null ? grossKg - tareKg : null;
  const onRead = (r: TakenReading) => { setReadings((all) => [...all, r]); setWeightError(null); };

  // ---------- driver name ----------
  // The text of the field before the keystroke being handled (see `applyNameCapitals`).
  const driverBefore = useRef("");
  const driverNow = watch.driverName ?? "";
  useEffect(() => { driverBefore.current = driverNow; }, [driverNow]);

  const reset = () => {
    const initial = blank();
    if (lockRegistrationDate && op === "release_act") {
      initial.direction = "out";
      initial.entryAt = "";
      initial.exitAt = toLocalInput(new Date());
    }
    form.reset(initial);
    setReadings([]);
    setWeightError(null);
    setLookupPlate("");
    appliedFor.current = "";
    setDupDoc("");
    setServerDupId(null);
    setFormError(null);
    setCargoChoice(NO_CARGO_CHOICE);
    setCargoError(null);
    if (op === "machinery") form.setValue("lines", [{ ...emptyLine, quantity: "1", unit: "pcs" }]);
    setTimeout(() => document.getElementById("f-plateNumber")?.focus(), 0);
  };

  const findId = (list: { id: number; name: string }[] | undefined, name: string) =>
    list?.find((x) => x.name.trim().toLocaleLowerCase("az") === name.trim().toLocaleLowerCase("az"))?.id;

  const submit = (v: Values) => {
    if (saving || sending.current || docOffline) return;
    if (lockRegistrationDate) {
      // Use today's Baku date again at submission, including across midnight.
      // Do not create a second timestamp for the hidden direction.
      const today = toLocalInput(new Date()).slice(0, 10);
      const active = direction === "out" ? "exitAt" : "entryAt";
      const inactive = active === "entryAt" ? "exitAt" : "entryAt";
      v = { ...v, [active]: v[active] ? today + "T" + v[active].slice(11, 16) : "", [inactive]: "" };
    }
    setFormError(null);
    let bad = false;
    const need = (k: FieldName, ok: boolean) => {
      if (!ok) { form.setError(k, { message: t("common.required") }); bad = true; }
    };
    const fieldMap: [string, FieldName][] = [
      ["entryAt", "entryAt"], ["exitAt", "exitAt"], ["plateNumber", "plateNumber"], ["vehicleMake", "vehicleMake"], ["driverName", "driverName"], ["driverPhone", "driverPhone"],
      ["senderCompany", "senderCompany"], ["receiverCompany", "receiverCompany"], ["project", "project"], ["documentNo", "documentNo"],
      ["documentWeightKg", "documentWeightKg"], ["receivedBy", "receivedBy"], ["note", "note"],
    ];
    for (const [rk, fk] of fieldMap) if (req(rk)) need(fk, String(v[fk]).trim() !== "");
    if (op === "scale" && !readings.length) { setWeightError(t("new.weightRequired")); bad = true; }
    // A record written with its exit time is a finished trip: both weights have to be read.
    else if (op === "scale" && v.exitAt && (grossKg == null || tareKg == null)) { setWeightError(t(tareKg == null ? "new.exitNeedsTare" : "new.exitNeedsGross")); bad = true; }
    if (op === "scale" && netKg != null && netKg < 0) { setWeightError(t("new.netNegative")); bad = true; }
    if (show("productName")) {
      v.lines.forEach((ln, i) => {
        if (req("productName") && !ln.productName.trim()) { form.setError(`lines.${i}.productName`, { message: t("common.required") }); bad = true; }
        if (req("quantity") && !ln.quantity.trim()) { form.setError(`lines.${i}.quantity`, { message: t("common.required") }); bad = true; }
      });
      if (req("productName") && !v.lines.some((l) => l.productName.trim())) { setFormError(t("new.lineRequired")); bad = true; }
    }
    if (dupId) { setFormError(t("new.dupDoc")); bad = true; }
    // Without connection the cargo cannot be chosen: a choice left half-made then links nothing, one made before goes with the record.
    const cargoProblem = canCargo && online ? cargoChoiceProblem(cargoChoice) : null;
    if (cargoProblem) { setCargoError(t(cargoProblem)); bad = true; }
    if (bad) return;

    const dir = (op === "entry_decl" ? "in" : op === "release_act" ? "out" : v.direction) as Direction;
    const senderId = findId(companies.data, v.senderCompany);
    const receiverId = findId(companies.data, v.receiverCompany);
    const projectId = findId(projects.data, v.project);
    const driverId = drivers.data?.find((d) => d.fullName.trim().toLocaleLowerCase("az") === v.driverName.trim().toLocaleLowerCase("az"))?.id;

    const data: RecordInput = {
      operationType: op,
      plateNumber: v.plateNumber.trim().toUpperCase(),
      lines: show("productName")
        ? v.lines.filter((l) => l.productName.trim()).map((l) => ({
            productName: l.productName.trim(),
            productId: findId(products.data, l.productName),
            quantity: show("quantity") ? num(l.quantity) : null,
            unit: (show("unit") ? (op === "machinery" ? "pcs" : l.unit || null) : null) as Unit | null,
            // The document weight is entered once for the whole record (right-hand panel), not per line.
            documentWeightKg: null,
          }))
        : [],
    };
    if (show("direction")) data.direction = dir;
    if (show("entryAt") && !auto("entryAt")) data.entryAt = fromLocalInput(v.entryAt);
    if (show("entryAt") && auto("entryAt") && v.entryAt) data.entryAt = fromLocalInput(v.entryAt);
    if (show("exitAt")) data.exitAt = fromLocalInput(v.exitAt);
    if (show("vehicleMake")) data.vehicleMake = str(v.vehicleMake);
    if (show("driverName")) { data.driverName = str(v.driverName); if (driverId) data.driverId = driverId; }
    if (show("driverPhone")) data.driverPhone = str(v.driverPhone);
    if (show("senderCompany")) { data.senderCompanyName = str(v.senderCompany); if (senderId) data.senderCompanyId = senderId; }
    if (show("receiverCompany")) { data.receiverCompanyName = str(v.receiverCompany); if (receiverId) data.receiverCompanyId = receiverId; }
    if (show("project")) { data.projectName = str(v.project); if (projectId) data.projectId = projectId; }
    if (show("documentNo")) data.documentNo = str(v.documentNo);
    if (op === "scale") data.readings = readings;
    if (show("documentWeightKg")) data.documentWeightKg = num(v.documentWeightKg);
    if (show("receivedBy")) data.receivedBy = str(v.receivedBy);
    if (show("note")) data.note = str(v.note);
    const cargo = canCargo ? cargoChoiceInput(cargoChoice) : null;
    if (cargo) data.cargo = cargo;

    sending.current = true;
    const saved = (id: number) => {
      if (cargo) void invalidateCargo(qc);
      for (const k of [getListRecordsQueryKey(), getListOnSiteVehiclesQueryKey(), getGetShiftSummaryQueryKey(), getGetDashboardSummaryQueryKey(), getListCompaniesQueryKey(), getListProjectsQueryKey(), getListProductsQueryKey(), getListDriversQueryKey()]) {
        qc.invalidateQueries({ queryKey: [k[0]] });
      }
      toast({ title: t("new.saved", { id }) });
      go(printAfter ? `/records/${id}/receipt` : `/records/${id}?created=1`);
    };
    /** The server's refusal, shown on the form. */
    const refused = (message: string, body: unknown) => {
      sending.current = false;
      const ed = body as { error?: string; existingRecordId?: number; field?: string } | null | undefined;
      if (ed?.existingRecordId) setServerDupId(ed.existingRecordId);
      // A cargo cancelled in the meantime is one of the reasons: the list of cargo is read again.
      if (cargo) void invalidateCargo(qc);
      if (ed?.field) {
        const f = ed.field as FieldName;
        if (f in v) form.setError(f, { message: ed.error });
      }
      setFormError(message);
    };
    const direct = () =>
      create.mutate({ data }, { onSuccess: (rec) => saved(rec.id), onError: (e) => refused(apiErrorMessage(e), (e as { data?: unknown }).data) });

    if (op !== "scale") return direct();

    setKeeping(true);
    void offline.createRecord(data).then((res) => {
      setKeeping(false);
      switch (res.kind) {
        case "saved":
          if (res.recordId != null) return saved(res.recordId);
          return go(`/waiting/${res.op.clientKey}`);
        case "kept":
          toast({ title: t("off.new.kept", { no: res.op.receiptNo ?? "" }), description: t(res.why === "offline" ? "off.new.keptText" : res.why === "account" ? "off.new.accountText" : "off.new.queuedText") });
          return go(`/waiting/${res.op.clientKey}`);
        case "rejected":
          return refused(res.message, res.data);
        case "noNumbers":
          // With the server at hand it numbers the receipt itself, as it always did.
          if (offline.getState().online) return direct();
          sending.current = false;
          return setFormError(t("off.new.noNumbers"));
        default:
          if (offline.getState().online) return direct();
          sending.current = false;
          return setFormError(t("off.new.unavailable"));
      }
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setPrintAfter(false);
      form.handleSubmit(submit)();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      reset();
      return;
    }
    const tgt = e.target as HTMLElement;
    if (e.key === "Enter" && (tgt.tagName === "INPUT" || tgt.tagName === "SELECT")) {
      e.preventDefault();
      const els = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input:not([readonly]):not([disabled]), select:not([disabled]), textarea"));
      const i = els.indexOf(tgt);
      (tgt as HTMLInputElement).blur();
      els[i + 1]?.focus();
    }
  };

  if (!allowed.length) {
    return <Page title={t("new.title")}><div className="sb-card"><EmptyState title={t("new.noTypes")} /></div></Page>;
  }
  if (meta.isLoading) {
    return (
      <Page title={t("new.title")} sub={t("new.sub")}>
        <SkeletonBlock className="mb-3 h-12 w-full" />
        <div className="grid gap-3 lg:grid-cols-[1fr_300px]"><SkeletonBlock className="h-[420px]" /><SkeletonBlock className="h-[320px]" /></div>
      </Page>
    );
  }
  // The field rules received earlier are enough to work with, even when asking for them again got no answer.
  if (!meta.data) {
    return (
      <Page title={t("new.title")}>
        <div className="sb-card">
          {online ? <ErrorState onRetry={() => meta.refetch()} /> : <EmptyState title={t("off.ph.title")} text={t("off.new.noLists")} icon={<CloudOff size={20} />} />}
        </div>
      </Page>
    );
  }

  const err = form.formState.errors;
  const inputCls = (bad?: unknown) => cn("sb-input", !!bad && "sb-err");

  const companyList = (companies.data ?? []).filter((c) => c.isActive);
  const projectList = (projects.data ?? []).filter((c) => c.isActive);
  const productList = (products.data ?? []).filter((c) => c.isActive);
  const unitOpts = meta.data?.units?.length ? meta.data.units : UNITS.map((u) => ({ key: u, label: L.unit(u) }));

  return (
    <Page
      title={t("new.title")}
      sub={`${t("nav.home")} / ${t("new.sub")}`}
      actions={<Link href="/" className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#647b96]" data-testid="link-back-panel"><ArrowLeft size={13} />{t("new.backToPanel")}</Link>}
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit(submit)} onKeyDown={onKeyDown} noValidate>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#d7e5f7] bg-[#eaf2fd] px-3 py-2">
            <div className="flex items-center gap-2 text-[11.5px] text-[#486c98]"><LayoutGrid size={13} /><span>{L.role(session.user.role)} · <b>{session.user.fullName}</b></span></div>
            <span className="text-[11.5px] text-[#718baa]">{L.op(op)}</span>
          </div>

          <div className="sb-card mb-3 flex flex-wrap items-center gap-1.5 p-2.5">
            <span className="mr-1 whitespace-nowrap text-[11.5px] font-semibold">{t("new.opType")}</span>
            {allowed.map((o) => (
              <button
                type="button"
                key={o}
                onClick={() => {
                  if (o !== op && registrationOperator) {
                    form.setValue("documentWeightKg", "");
                    setDupDoc("");
                    setServerDupId(null);
                  }
                  setOp(o); form.clearErrors(); setFormError(null);
                }}
                data-testid={`button-type-${o}`}
                className={cn("rounded-md px-2.5 py-2 text-[12px] transition-colors", op === o ? "bg-[#1e6fd9] font-semibold text-[#f6faff]" : "bg-[#f0f3f7] text-[#4f6680] hover:bg-[#e3ecf7]")}
              >
                {L.op(o)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_300px]">
            <div className="space-y-3">
              <FormGroup number="01" title={t("new.g1")}>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  {show("direction") && (
                    <Field label={label("direction")} required={req("direction")}>
                      <select {...form.register("direction")} disabled={auto("direction") || op === "entry_decl" || op === "release_act"} className="sb-input" data-testid="select-direction">
                        {(["in", "out", "internal"] as const).map((d) => (
                          <option key={d} value={d}>{L.dir(d)}</option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {lockRegistrationDate ? (
                    <>
                      <Field label={t(direction === "out" ? "new.exitDate" : "new.entryDate")} required>
                        <input type="text" value={registrationDate.split("-").reverse().join(".")} readOnly tabIndex={-1} className={cn(inputCls(), "bg-[#f1f5f9] text-[#526982]")} data-testid={direction === "out" ? "input-exit-date" : "input-entry-date"} />
                      </Field>
                      <Field label={t(direction === "out" ? "new.exitTime" : "new.entryTime")} required error={(direction === "out" ? err.exitAt : err.entryAt)?.message}>
                        <input type="time" step={60}
                          value={(direction === "out" ? watch.exitAt : watch.entryAt)?.slice(11, 16) ?? ""}
                          onChange={e => form.setValue(direction === "out" ? "exitAt" : "entryAt", e.target.value ? registrationDate + "T" + e.target.value : "", { shouldDirty: true, shouldValidate: true })}
                          className={inputCls(direction === "out" ? err.exitAt : err.entryAt)}
                          data-testid={direction === "out" ? "input-exit-time" : "input-entry-time"} />
                      </Field>
                    </>
                  ) : (
                    <>
                  {show("entryAt") && (
                    <Field label={label("entryAt")} required={req("entryAt")} error={err.entryAt?.message}>
                      <input type="datetime-local" {...form.register("entryAt")} readOnly={auto("entryAt")} className={inputCls(err.entryAt)} data-testid="input-entryAt" />
                    </Field>
                  )}
                  {show("exitAt") && (
                    <Field label={label("exitAt")} required={req("exitAt")} error={err.exitAt?.message} hint={op === "scale" && !watch.exitAt ? t("new.openTrip") : undefined}>
                      <input type="datetime-local" {...form.register("exitAt")} readOnly={auto("exitAt")} className={inputCls(err.exitAt)} data-testid="input-exitAt" />
                    </Field>
                  )}
                    </>
                  )}
                  <Field label={label("plateNumber")} required error={err.plateNumber?.message}>
                    {operatorTemplates ? (
                      <RegistrationTemplateField
                        kind="plates" index={indexes.plates} value={watch.plateNumber ?? ""}
                        id="f-plateNumber" autoFocus
                        inputProps={form.register("plateNumber", {
                          onChange: e => form.setValue("plateNumber", String(e.target.value).toUpperCase()),
                          onBlur: e => { const p = String(e.target.value).trim().toUpperCase(); if (p !== lookupPlate) { appliedFor.current = ""; setLookupPlate(p); } },
                        })}
                        onPick={p => {
                          form.setValue("plateNumber", p, { shouldDirty: true, shouldValidate: true });
                          if (p !== lookupPlate) { appliedFor.current = ""; setLookupPlate(p); }
                        }}
                        className={cn(inputCls(err.plateNumber), "font-semibold tracking-[.4px]")}
                        placeholder="10-AB-123" data-testid="input-plateNumber"
                      />
                    ) : (
                    <input
                      id="f-plateNumber"
                      autoFocus
                      {...form.register("plateNumber", {
                        onChange: (e) => form.setValue("plateNumber", String(e.target.value).toUpperCase()),
                        onBlur: (e) => { const p = String(e.target.value).trim().toUpperCase(); if (p !== lookupPlate) { appliedFor.current = ""; setLookupPlate(p); } },
                      })}
                      className={cn(inputCls(err.plateNumber), "font-semibold tracking-[.4px]")}
                      placeholder="10-AB-123"
                      data-testid="input-plateNumber"
                    />
                    )}
                  </Field>
                  {show("vehicleMake") && (
                    <Field label={label("vehicleMake")} required={req("vehicleMake")} error={err.vehicleMake?.message}>
                      {operatorTemplates ? <RegistrationTemplateField kind="makes" index={indexes.makes} value={watch.vehicleMake ?? ""} inputProps={form.register("vehicleMake")} onPick={make => form.setValue("vehicleMake", make, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.vehicleMake)} placeholder={t("new.makePh")} data-testid="input-vehicleMake" /> : (
                      <MakeField
                        inputProps={form.register("vehicleMake")}
                        onPick={(make) => form.setValue("vehicleMake", make, { shouldDirty: true })}
                        invalid={!!err.vehicleMake}
                        testId="input-vehicleMake"
                      />
                      )}
                    </Field>
                  )}
                  {show("driverName") && (
                    <Field label={label("driverName")} required={req("driverName")} span="col-span-2" error={err.driverName?.message}>
                      <input
                        list="dl-drivers"
                        {...form.register("driverName", {
                          onChange: (e) => {
                            const fixed = applyNameCapitals(e, driverBefore.current);
                            driverBefore.current = fixed;
                            if (fixed !== form.getValues("driverName")) form.setValue("driverName", fixed);
                          },
                        })}
                        className={inputCls(err.driverName)}
                        autoCapitalize="words"
                        autoComplete="off"
                        data-testid="input-driverName"
                      />
                    </Field>
                  )}
                  {show("driverPhone") && (
                    <Field label={label("driverPhone")} required={req("driverPhone")} error={err.driverPhone?.message}>
                      <input type="tel" {...form.register("driverPhone")} className={inputCls(err.driverPhone)} placeholder="+994 __ ___ __ __" data-testid="input-driverPhone" />
                    </Field>
                  )}
                </div>
                {lookupPlate.length >= 2 && lookup.data && (
                  <p className={cn("mt-2 flex items-center gap-1 text-[11.5px]", lookup.data.vehicle ? "text-[#28856a]" : "text-[#6f8298]")} data-testid="text-vehicle-lookup">
                    <Check size={11} />
                    {lookup.data.vehicle ? t("new.vehicleFound") : t("new.vehicleNew")}
                  </p>
                )}
                {knownOnSite && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-3 py-2 text-[12.5px] text-[#8a5f12]" data-testid="notice-onsite-local">
                    <span className="flex items-center gap-2"><AlertTriangle size={13} />{t("new.onSiteNotice")}</span>
                    <Link href="/on-site" className="inline-flex items-center gap-1 font-semibold text-[#1e6fd9]" data-testid="link-open-onsite">
                      <ExitIcon size={12} />{t("nav.onSite")}
                    </Link>
                  </div>
                )}
                {openRecord && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#f0dfb8] bg-[#fff8e8] px-3 py-2 text-[12.5px] text-[#8a5f12]" data-testid="notice-onsite">
                    <span className="flex items-center gap-2"><AlertTriangle size={13} />{t("new.onSiteNotice")}</span>
                    <Link href={`/records/${openRecord.id}`} className="inline-flex items-center gap-1 font-semibold text-[#1e6fd9]" data-testid="link-open-record">
                      <ExitIcon size={12} />{t("new.openRecord", { id: openRecord.id })}
                    </Link>
                  </div>
                )}
              </FormGroup>

              {(show("senderCompany") || show("receiverCompany") || show("project")) && (
                <FormGroup number="02" title={t("new.g2")}>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {show("senderCompany") && (
                      <Field label={label("senderCompany")} required={req("senderCompany")} error={err.senderCompany?.message}>
                        {operatorTemplates ? <RegistrationTemplateField kind="senders" index={indexes.senders} value={watch.senderCompany ?? ""} inputProps={form.register("senderCompany")} onPick={value => form.setValue("senderCompany", value, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.senderCompany)} data-testid="input-senderCompany" /> : <input list="dl-companies" {...form.register("senderCompany")} className={inputCls(err.senderCompany)} autoComplete="off" data-testid="input-senderCompany" />}
                      </Field>
                    )}
                    {show("receiverCompany") && (
                      <Field label={label("receiverCompany")} required={req("receiverCompany")} error={err.receiverCompany?.message}>
                        {operatorTemplates ? <RegistrationTemplateField kind="receivers" index={indexes.receivers} value={watch.receiverCompany ?? ""} inputProps={form.register("receiverCompany")} onPick={value => form.setValue("receiverCompany", value, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.receiverCompany)} data-testid="input-receiverCompany" /> : <input list="dl-companies" {...form.register("receiverCompany")} className={inputCls(err.receiverCompany)} autoComplete="off" data-testid="input-receiverCompany" />}
                      </Field>
                    )}
                    {show("project") && (
                      <Field label={label("project")} required={req("project")} error={err.project?.message}>
                        {operatorTemplates ? <RegistrationTemplateField kind="projects" index={indexes.projects} value={watch.project ?? ""} inputProps={form.register("project")} onPick={value => form.setValue("project", value, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.project)} data-testid="input-project" /> : <input list="dl-projects" {...form.register("project")} className={inputCls(err.project)} autoComplete="off" data-testid="input-project" />}
                      </Field>
                    )}
                  </div>
                </FormGroup>
              )}

              <FormGroup number="03" title={t("new.g3")}>
                {show("productName") && (
                  <>
                    <div className="space-y-2">
                      {lines.fields.map((f, i) => (
                        <div key={f.id} className={cn("grid items-start gap-2", receiptWithoutQuantity ? "grid-cols-[minmax(0,1fr)_24px]" : "grid-cols-[1fr_72px_86px_24px] md:grid-cols-[1fr_84px_96px_24px]")}>
                          <Field label={label("productName")} required={req("productName")} error={err.lines?.[i]?.productName?.message}>
                            {operatorTemplates ? (
                              <RegistrationTemplateField
                                kind="products" index={indexes.products} value={watch.lines?.[i]?.productName ?? ""}
                                inputProps={form.register(`lines.${i}.productName`, {
                                  onBlur: e => {
                                    const p = productList.find(x => x.name.toLocaleLowerCase("az") === String(e.target.value).trim().toLocaleLowerCase("az"));
                                    if (show("unit") && p?.defaultUnit && !form.getValues(`lines.${i}.unit`) && op !== "machinery") form.setValue(`lines.${i}.unit`, p.defaultUnit);
                                  },
                                })}
                                onPick={value => {
                                  form.setValue(`lines.${i}.productName`, value, { shouldDirty: true, shouldValidate: true });
                                  const p = productList.find(x => x.name.toLocaleLowerCase("az") === value.toLocaleLowerCase("az"));
                                  if (show("unit") && p?.defaultUnit && !form.getValues(`lines.${i}.unit`) && op !== "machinery") form.setValue(`lines.${i}.unit`, p.defaultUnit);
                                }}
                                className={inputCls(err.lines?.[i]?.productName)} data-testid={`input-line-product-${i}`}
                              />
                            ) : (
                            <input
                              list="dl-products"
                              {...form.register(`lines.${i}.productName`, {
                                onBlur: (e) => {
                                  const p = productList.find((x) => x.name.toLocaleLowerCase("az") === String(e.target.value).trim().toLocaleLowerCase("az"));
                                  if (show("unit") && p?.defaultUnit && !form.getValues(`lines.${i}.unit`) && op !== "machinery") form.setValue(`lines.${i}.unit`, p.defaultUnit);
                                },
                              })}
                              className={inputCls(err.lines?.[i]?.productName)}
                              autoComplete="off"
                              data-testid={`input-line-product-${i}`}
                            />
                            )}
                          </Field>
                          {show("quantity") ? (
                            <Field label={label("quantity")} required={req("quantity")} error={err.lines?.[i]?.quantity?.message}>
                              <input inputMode="decimal" {...form.register(`lines.${i}.quantity`)} readOnly={auto("quantity")} className={cn(inputCls(err.lines?.[i]?.quantity), "text-right")} placeholder="—" data-testid={`input-line-qty-${i}`} />
                            </Field>
                          ) : receiptWithoutQuantity ? null : <span />}
                          {show("unit") ? (
                            <Field label={label("unit")} required={req("unit")}>
                              <select {...form.register(`lines.${i}.unit`)} disabled={op === "machinery" || auto("unit")} className="sb-input" data-testid={`select-line-unit-${i}`}>
                                <option value="">—</option>
                                {unitOpts.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
                              </select>
                            </Field>
                          ) : receiptWithoutQuantity ? null : <span />}
                          <div className="pt-[22px]">
                            {i > 0 && (
                              <button type="button" aria-label={t("new.removeLine")} onClick={() => lines.remove(i)} className="flex h-8 w-6 items-center justify-center text-[#b45b58] hover:text-[#8e3b36]" data-testid={`button-remove-line-${i}`}>
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {op !== "machinery" && (
                      <button type="button" onClick={() => lines.append({ ...emptyLine })} className="mb-2 mt-1.5 text-[11.5px] font-semibold text-[#1e6fd9]" data-testid="button-add-line">
                        {t("new.addLine")}
                      </button>
                    )}
                  </>
                )}
                <div className="mt-1 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {show("documentNo") && (
                    <Field label={label("documentNo")} required={req("documentNo")} error={err.documentNo?.message}>
                      <input
                        {...form.register("documentNo", { onChange: () => setServerDupId(null), onBlur: (e) => { setServerDupId(null); setDupDoc(String(e.target.value).trim()); } })}
                        className={inputCls(err.documentNo || dupId)}
                        data-testid="input-documentNo"
                      />
                    </Field>
                  )}
                  {show("receivedBy") && (
                    <Field label={label("receivedBy")} required={req("receivedBy")} error={err.receivedBy?.message}>
                      <input {...form.register("receivedBy")} className={inputCls(err.receivedBy)} data-testid="input-receivedBy" />
                    </Field>
                  )}
                </div>
                {dupId && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#f0d6d3] bg-[#fdf3f2] px-3 py-2 text-[12.5px] text-[#a4413a]" data-testid="notice-duplicate">
                    <span className="flex items-center gap-2"><AlertTriangle size={13} />{t("new.dupDoc")}</span>
                    <Link href={`/records/${dupId}`} className="font-semibold text-[#1e6fd9]" data-testid="link-duplicate-record">{t("new.dupDocLink", { id: dupId })}</Link>
                  </div>
                )}
              </FormGroup>

              {show("note") && (
                <Field label={label("note")} required={req("note")} error={err.note?.message}>
                  <textarea rows={2} {...form.register("note")} className={inputCls(err.note)} data-testid="input-note" />
                </Field>
              )}
            </div>

            <div className="flex flex-col gap-3">
              {op === "scale" ? (
                <section className="overflow-hidden rounded-lg border border-[#bad1ee] bg-[#f9fcff]" data-testid="panel-weight-console">
                  <div className="border-b border-[#d8e5f4] bg-[#e9f2fe] px-4 py-3">
                    <h2 className="flex items-center gap-2 text-[13.5px] font-bold"><Scale size={16} />{t("new.scaleConsole")}</h2>
                    <p className="mt-1 text-[11.5px] text-[#7189a5]">{t("new.scaleSub")}</p>
                  </div>
                  <div className="flex flex-col gap-3 p-3">
                    {unconfirmed ? <UnconfirmedNotice /> : <LiveIndicator />}
                    <ScaleReadField
                      kind="gross"
                      label={label("grossKg")}
                      value={grossKg}
                      reading={grossReading}
                      taken={readings.filter((r) => r.kind === "gross").length}
                      onRead={onRead}
                      disabled={unconfirmed}
                      testId="input-grossKg"
                    />
                    <ScaleReadField
                      kind="tare"
                      label={label("tareKg")}
                      value={tareKg}
                      reading={tareReading}
                      taken={readings.filter((r) => r.kind === "tare").length}
                      onRead={onRead}
                      disabled={unconfirmed}
                      testId="input-tareKg"
                    />
                    {weightError && <p className="text-[12px] font-semibold text-[#b6463f]" data-testid="text-weight-error">{weightError}</p>}
                    <div className="rounded-md border border-[#c0d7f6] bg-[#e2efff] p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12.5px] font-semibold text-[#315b8e]">{label("netKg")}</span>
                        <span className="text-[10px] text-[#7194bf]">{t("new.netFormula")}</span>
                      </div>
                      <div className={cn("mt-2 text-right text-[36px] font-bold leading-none tracking-[-1.5px]", netKg != null && netKg < 0 ? "text-[#b6463f]" : "text-[#1763c5]")} data-testid="text-net">{netKg == null ? "—" : fmtKg(netKg)}</div>
                      {netKg == null && <p className="mt-1 text-right text-[10.5px] text-[#7194bf]">{t("new.netWhenBoth")}</p>}
                    </div>
                    <p className="text-[11.5px] text-[#6e86a3]">{label("weightSource")}: <b className="text-[#345879]">{L.ws("scale")}</b></p>
                  </div>
                </section>
              ) : (!registrationOperator || op === "scale_receipt") ? (
                <section className="overflow-hidden rounded-lg border border-[#d4e1f0] bg-[#f9fcff]" data-testid="panel-doc-weight">
                  <div className="border-b border-[#e0e9f4] bg-[#eef4fb] px-4 py-3">
                    <h2 className="flex items-center gap-2 text-[13.5px] font-bold"><FileText size={15} />{t("new.docConsole")}</h2>
                    <p className="mt-1 text-[11.5px] text-[#7189a5]">{t("new.docConsoleSub")}</p>
                  </div>
                  <div className="flex flex-col gap-3 p-3">
                    {show("documentWeightKg") && (
                      <div>
                        <label className="sb-label mb-1 block" htmlFor="f-documentWeightKg">{label("documentWeightKg")} {req("documentWeightKg") && <span className="text-[#1e6fd9]">*</span>}</label>
                        <input id="f-documentWeightKg" inputMode="numeric" {...form.register("documentWeightKg")} placeholder="—" className="h-[46px] w-full rounded-md border border-[#cbdbee] bg-[#fcfdff] px-3 text-right text-[26px] font-semibold tracking-[-.6px] outline-none focus:border-[#1e6fd9]" data-testid="input-documentWeightKg" />
                      </div>
                    )}
                    <p className="text-[11.5px] text-[#6e86a3]">{label("weightSource")}: <b className="text-[#345879]">{L.ws(show("documentWeightKg") ? "document" : "none")}</b></p>
                  </div>
                </section>
              ) : null}
              {canCargo && (
                <section className="sb-card p-3" data-testid="panel-cargo-link">
                  <p className="sb-label mb-2">{t("wh.link.title")}</p>
                  <CargoChoiceField value={cargoChoice} onChange={(c) => { setCargoChoice(c); setCargoError(null); }} allowNone online={online} error={cargoError} />
                </section>
              )}
              <div className="sb-card p-3">
                <p className="sb-label">{t("new.registrar")}</p>
                <p className="mt-1.5 text-[13.5px] font-semibold" data-testid="text-registrar">{session.user.fullName}</p>
                <p className="mt-1 text-[11.5px] text-[#7b8ea6]">{L.role(session.user.role)}</p>
              </div>
            </div>
          </div>

          <FormError message={docOffline ? t("off.new.docOffline") : formError} />

          <div className="mt-4 flex flex-col gap-3 border-t border-[#d8e3ef] pt-3 md:flex-row md:items-center md:justify-between">
            <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#7a8da4] md:flex">
              <span><span className="sb-kbd">Enter</span> {t("new.hintEnter")}</span>
              <span><span className="sb-kbd">Ctrl</span>+<span className="sb-kbd">Enter</span> {t("new.hintSave")}</span>
              <span><span className="sb-kbd">Esc</span> {t("new.hintClear")}</span>
              <span><span className="text-[#1e6fd9]">*</span> {t("common.requiredHint")}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn onClick={reset} testId="button-clear">{t("common.clear")}</Btn>
              {can("records.print") && (
                <Btn type="submit" onClick={() => setPrintAfter(true)} disabled={saving || !!dupId || docOffline} testId="button-save-print">
                  <Printer size={13} />{t("new.saveAndPrint")}
                </Btn>
              )}
              <Btn type="submit" variant="primary" onClick={() => setPrintAfter(false)} disabled={saving || !!dupId || docOffline} testId="button-save">
                <CheckCircle2 size={14} />{saving ? t("app.loading") : t("common.save")}
              </Btn>
            </div>
          </div>

          <datalist id="dl-companies">{companyList.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          <datalist id="dl-projects">{projectList.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          <datalist id="dl-products">{productList.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          <datalist id="dl-drivers">{(drivers.data ?? []).map((d) => <option key={d.id} value={d.fullName}>{d.phone ?? ""}</option>)}</datalist>
        </form>
      </Form>
    </Page>
  );
}
