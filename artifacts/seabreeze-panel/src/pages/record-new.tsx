import { RegistrationReview, useRegistrationReview, WeightReview } from "@/components/sb/registration-review";
import { scaleSaved } from "@/lib/scale-success";
import { ScaleReminder, askToClear, useScaleDraft } from "@/components/sb/scale-registration";
import { newSlot, type DraftSlot } from "@/lib/offline/scale-drafts";
import { useCompanyNames } from "@/lib/writing/scale-companies";
import { AddProjectRow, RemoveProjectRow } from "@/components/sb/edit-project-rows";
import { WritingField } from "@/components/sb/writing-feedback";
import { isWritingChange, writing } from "@/components/sb/writing-assist";
import { operatorFirstReading, scaleProjectName } from "@workspace/scale";
import { ignorePlateKey, registrationPlate } from "@/lib/registration-plate";
import { registrationClock, registrationInstant, registrationTimeField, type RegistrationTime } from "@/lib/registration-time";
import { DateTimeField } from "@/components/sb/date-time-field";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCircle2, AlertTriangle, CloudOff, LayoutGrid, Plus, Printer, Scale, FileText, Trash2, LogOut as ExitIcon } from "lucide-react";
import {
  getCheckDuplicateDocumentQueryKey,
  getListDriversQueryKey, getListOnSiteVehiclesQueryKey, getListProductsQueryKey, getListProjectsQueryKey,
  getLookupVehicleQueryKey, useCheckDuplicateDocument, useCreateRecord, useListDrivers, useListOnSiteVehicles, useListProducts,
  useListProjects, useLookupVehicle, type BotRequest, type Direction, type OperationType, type RecordInput, type TripRecord, type Unit,
} from "@workspace/api-client-react";
import { Form } from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { OP_TYPES_SELECTABLE, UNITS, useLabels, useMeta } from "@/lib/meta";
import { apiErrorMessage, fromLocalInput, toLocalInput, fmtKg, recordDisplayNo } from "@/lib/format";
import { getLang, t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, FormError, FormGroup, Page, SkeletonBlock } from "@/components/sb/ui";
import { LiveIndicator, ScaleReadField, UnconfirmedNotice, lastReading, useScaleReady } from "@/components/sb/scale-read";
import { MakeField } from "@/components/sb/make-field";
import { RegistrationTemplateField } from "@/components/sb/registration-template-field";
import { operatorIndexes, useRegistrationTemplates } from "@/lib/registration-templates";
import { scaleProjectIndex, templateIndex } from "@/lib/registration-template-search";
import { type TakenReading } from "@/lib/scale";
import { applyNameCapitals } from "@/lib/person-name";
import { useOnline, useTripIndicators } from "@/lib/offline/hooks";
import { mergeOnSite, normalizePlate } from "@/lib/offline/local-trip";
import { offline } from "@/lib/offline/runtime";
import { prepareRecord } from "@/lib/open-record";
import { preloadRoute } from "@/lib/route-page";
import { refreshCreatedRecord } from "@/lib/live-updates";
import { validAmount } from "@/lib/record-lines";
import { positiveInt } from "@/lib/url-state";
import { dispatchProblem, type DispatchChoice } from "@/lib/record-dispatch";
import { DispatchField, useDispatchLookup } from "@/components/sb/record-dispatch";
import { requestAutofill, type FillResult } from "@/lib/request-autofill";
import { RequestReference, useRegistrationReference } from "@/components/sb/request-reference";

const lineSchema = z.object({
  sourceTag: z.string().optional(),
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
  extraProjects: z.array(z.object({ name: z.string() })),
  documentNo: z.string(),
  documentWeightKg: z.string(),
  receivedBy: z.string(),
  note: z.string(),
  lines: z.array(lineSchema),
});
type Values = z.infer<typeof schema>;
function projectErrors(v: Values) {
  const label = (s: string) => scaleProjectName(s.normalize("NFC").trim().replace(/\s+/gu, " "));
  const primary = label(v.project);
  const used = new Set([primary.toLocaleLowerCase("az")]);
  const folded = new Set([primary.toLowerCase()]);
  return v.extraProjects.map(({ name }) => {
    const normalized = label(name);
    const key = normalized.toLocaleLowerCase("az");
    const common = normalized.toLowerCase();
    const duplicate = used.has(key) || folded.has(common);
    used.add(key);
    folded.add(common);
    return !key ? t("common.required") : duplicate
      ? (getLang() === "ru" ? "Проект уже указан" : "Bu layihə artıq seçilib") : null;
  });
}

type FieldName = Exclude<keyof Values, "lines" | "extraProjects">;

const fieldMap: [string, FieldName][] = [
      ["entryAt", "entryAt"], ["exitAt", "exitAt"], ["plateNumber", "plateNumber"], ["vehicleMake", "vehicleMake"], ["driverName", "driverName"], ["driverPhone", "driverPhone"],
      ["senderCompany", "senderCompany"], ["receiverCompany", "receiverCompany"], ["project", "project"], ["documentNo", "documentNo"],
      ["documentWeightKg", "documentWeightKg"], ["receivedBy", "receivedBy"], ["note", "note"],
    ];
type SaveAction = "view" | "next" | "print";
type SavedFields = { values: Values; editedTime: RegistrationTime | null; readings: TakenReading[]; dispatch: DispatchChoice; sourceId?: number };
type Draft = SavedFields & { slot: DraftSlot; source?: BotRequest };
type Recovery =
  | { kind: "previous"; draft: Draft; message: string; duplicate?: number }
  | { kind: "next"; draft: Draft };

function byName<T extends { id: number }>(rows: readonly T[] | undefined, label: (row: T) => string) {
  const map = new Map<string, number>();
  for (const row of rows ?? []) {
    const name = label(row).trim().toLocaleLowerCase("az");
    if (!map.has(name)) map.set(name, row.id);
  }
  return (name: string) => map.get(name.trim().toLocaleLowerCase("az"));
}

const emptyLine = { productName: "", quantity: "", unit: "", documentWeightKg: "" };
function blank(): Values {
  return {
    direction: "in", entryAt: toLocalInput(new Date()), exitAt: "", plateNumber: "", vehicleMake: "", driverName: "", driverPhone: "",
    senderCompany: "", receiverCompany: "", project: "", extraProjects: [], documentNo: "",
    documentWeightKg: "", receivedBy: "", note: "", lines: [{ ...emptyLine }],
  };
}

const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));
const str = (s: string) => (s.trim() === "" ? null : s.trim());

export default function RecordNew() {
  const { can, session } = useAuth();
  const operatorTemplates = session.user.role === "op_1c" || session.user.role === "op_excel";
  const registrationOperator = session.user.role === "op_excel";
  const adminTime = session.user.role === "admin" || session.user.role === "super_admin";
  const meta = useMeta();
  const L = useLabels();
  const search = useSearch();
  const [, go] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();

  const allowed = useMemo(
    () => OP_TYPES_SELECTABLE.filter(o => o === "scale" ? can("records.create.scale") : o === "scale_receipt" ? (registrationOperator || adminTime) && can("records.create.other") : can("records.create.other")),
    [can, registrationOperator, adminTime],
  );
  const params = new URLSearchParams(search);
  const [dispatchStart, setDispatchStart] = useState(() => positiveInt(params.get("dispatch") ?? ""));
  const [requestStart, setRequestStart] = useState(() => dispatchStart ? undefined : positiveInt(params.get("request") ?? ""));
  const [source, setSource] = useState<BotRequest>();
  const [restoredRequest, setRestoredRequest] = useState<number>();
  const [slot, setSlot] = useState(() => newSlot(session.user.id));
  const [dispatch, setDispatch] = useState<DispatchChoice>(null);
  const selectedAct = dispatch && "act" in dispatch ? dispatch.act : null;
  const preset = dispatchStart ? (can("records.create.other") ? "release_act" : "scale") : params.get("type");
  const [op, setOp] = useState<OperationType>(() => (allowed.includes(preset as never) ? (preset as OperationType) : allowed[0] ?? "scale"));

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank() });
  const projectRows = useFieldArray({ control: form.control, name: "extraProjects" });
  const lines = useFieldArray({ control: form.control, name: "lines" });
  const watch = useWatch({ control: form.control });
  const [formError, setFormError] = useState<string | null>(null);
  const [action, setAction] = useState<SaveAction>("view");
  const [lastSaved, setLastSaved] = useState<{ id: number; display: number } | null>(null);
  const [waiting, setWaiting] = useState<{ key: string; receipt: string } | null>(null);
  const [pendingPlate, setPendingPlate] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);

  useEffect(() => {
    if (!pendingPlate && !recovery) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pendingPlate, recovery]);

  const companies = useCompanyNames();
  // Operator fields use their own short list. Avoid creating thousands of
  // unused options or rebuilding them on every keystroke in native fields.
  const companyOptions = useMemo(() => operatorTemplates ? null :
    companies.rows.map(c => <option key={c.id} value={c.name} />), [companies.rows, operatorTemplates]);
  const projects = useListProjects(undefined, { query: { queryKey: getListProjectsQueryKey(), staleTime: 60_000 } });
  const products = useListProducts(undefined, { query: { queryKey: getListProductsQueryKey(), staleTime: 60_000 } });
  const drivers = useListDrivers(undefined, { query: { queryKey: getListDriversQueryKey(), staleTime: 60_000 } });
  // Keep the directories and native options stable as the operator types.
  const ids = useMemo(() => ({
    company: byName(companies.rows, c => c.name),
    project: byName(projects.data, p => p.name),
    product: byName(products.data, p => p.name),
    driver: byName(drivers.data, d => d.fullName),
  }), [companies.rows, projects.data, products.data, drivers.data]);
  const productList = useMemo(() => (products.data ?? []).filter(c => c.isActive), [products.data]);
  const productOptions = useMemo(() => operatorTemplates ? null :
    productList.map(c => <option key={c.id} value={c.name} />), [operatorTemplates, productList]);
  const driverOptions = useMemo(() => (drivers.data ?? []).map(d =>
    <option key={d.id} value={d.fullName}>{d.phone ?? ""}</option>), [drivers.data]);
  const templates = useRegistrationTemplates(operatorTemplates);
  const people = useMemo(() => templateIndex((drivers.data ?? []).map(d => d.fullName), [], "senders"), [drivers.data]);
  // Directories still resolve IDs and default units. They are never a fallback
  // for operator suggestions, even while the first template request is pending.
  const indexes = useMemo(() => operatorTemplates ? operatorIndexes(templates.data) : ({
    plates: templateIndex([], templates.data?.plates ?? [], "plates"),
    makes: [],
    senders: templates.data?.senders.length ? templateIndex(companies.names, templates.data.senders, "senders") : companies.index,
    receivers: templates.data?.receivers.length ? templateIndex(companies.names, templates.data.receivers, "receivers") : companies.index,
    projects: scaleProjectIndex(projects.data ?? [], templates.data?.projects ?? []),
    products: templateIndex(productList.map(c => c.name), templates.data?.products ?? [], "products"),
  }), [operatorTemplates, templates.data, companies, projects.data, productList]);
  const reviewProducts = useMemo(() => operatorTemplates
    ? indexes.products.map(({ value }) => ({ name: value })) : productList, [operatorTemplates, indexes.products, productList]);

  // ---------- rules ----------
  const direction = op === "entry_decl" ? "in" : op === "release_act" ? "out" : watch.direction ?? "in";
  const documentOperator = registrationOperator && op !== "scale";
  // New documents have one event time. Avoid a hidden default entry timestamp
  // taking precedence over an administrator's historical exit in reports.
  const adminDocument = adminTime && op !== "scale";
  const scaleOperator = session.user.role === "op_1c" && op === "scale";
  const projectRowsAllowed = documentOperator || scaleOperator;
  const operatorTime = !adminTime;
  const timeField = registrationTimeField(op, direction);
  const atExit = timeField === "exitAt";
  const firstWeight = op === "scale" ? operatorFirstReading(session.user.role, direction) : null;
  const hideAmounts = scaleOperator || (registrationOperator && op === "scale_receipt");
  const rules = meta.data?.fieldRules?.[op] ?? (op === "scale_receipt" ? meta.data?.fieldRules?.invoice : undefined) ?? {};
  const rule = (k: string) => {
    if (adminDocument && k === "entryAt") return direction === "out" ? "absent" : "required";
    if (adminDocument && k === "exitAt") return direction === "out" ? "required" : "absent";
    if (hideAmounts && (k === "quantity" || k === "unit")) return "absent";
    if (scaleOperator && k === "exitAt") return "absent";
    if (operatorTemplates && ["senderCompany", "receiverCompany", "project"].includes(k)) return "optional";
    if (documentOperator) {
      if (k === "documentNo" && op === "invoice") return "optional";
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

  const [editedTime, setEditedTime] = useState<RegistrationTime | null>(null);
  const [clock, setClock] = useState(() => registrationClock(new Date()));
  // A manual time belongs to the Baku day on which it was entered.
  // Never silently re-date a restored draft or a retry after midnight.
  const staleTime = !!editedTime && editedTime.date !== clock.date;
  const changedDay = getLang() === "ru"
    ? "Дата изменилась. Выберите время заново или нажмите «Сейчас»."
    : "Tarix dəyişib. Saatı yenidən seçin və ya «İndi» düyməsini basın.";
  useEffect(() => {
    if (!operatorTime) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = new Date();
      setClock(registrationClock(now));
      timer = setTimeout(tick, 60_000 - now.getTime() % 60_000);
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [operatorTime]);
  const editTime = (time: string | null) => {
    const now = registrationClock(new Date());
    setClock(now);
    setEditedTime(time == null ? null : { date: now.date, time });
    form.clearErrors(["entryAt", "exitAt"]);
  };
  useEffect(() => {
    if (operatorTime) return;
    if (adminTime && op === "scale" && !form.getValues("entryAt") && form.getValues("exitAt")) {
      form.setValue("entryAt", form.getValues("exitAt"));
      form.setValue("exitAt", "");
      form.clearErrors("exitAt");
      return;
    }
    if (adminDocument) {
      const active = atExit ? "exitAt" : "entryAt";
      const inactive = atExit ? "entryAt" : "exitAt";
      const value = form.getValues(active) || form.getValues(inactive) || toLocalInput(new Date());
      form.setValue(active, value);
      form.setValue(inactive, "");
      form.clearErrors(inactive);
      return;
    }
    if (direction === "out" && op !== "scale") {
      if (!form.getValues("exitAt")) form.setValue("exitAt", toLocalInput(new Date()));
    } else if (!form.getValues("entryAt")) form.setValue("entryAt", toLocalInput(new Date()));
  }, [direction, op, form, operatorTime, adminDocument, adminTime, atExit]);

  // ---------- plate lookup ----------
  const [lookupPlate, setLookupPlate] = useState("");
  const lookup = useLookupVehicle({ plate: lookupPlate }, { request: { priority: "high" }, query: { enabled: lookupPlate.length >= 2, queryKey: getLookupVehicleQueryKey({ plate: lookupPlate }), staleTime: 0 } });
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
    // Do not teach a retired spelling back to the list through a plate lookup.
    const approved = (raw: string | null | undefined, list: { value: string }[]) => {
      if (!raw || !operatorTemplates) return raw;
      const key = (v: string) => v.trim().normalize("NFC").replace(/\s+/g, " ").toLocaleLowerCase("az");
      const wanted = key(raw);
      return list.find(({ value }) => key(value) === wanted)?.value;
    };
    const owner = approved(v?.ownerCompanyName, indexes.senders);
    const make = approved(v?.make, indexes.makes);
    if (owner && !form.getValues("senderCompany")) form.setValue("senderCompany", owner);
    if (make && !form.getValues("vehicleMake")) form.setValue("vehicleMake", make);
  }, [lookup.data, lookupPlate, form, operatorTemplates, indexes]);
  const openRecord = lookup.data?.openRecord ?? null;

  // ---------- without connection ----------
  // A weighbridge record is written to this computer first and sent from there, so it is not lost when the
  // server cannot be reached. The other documents are only ever written with the server.
  const online = useOnline();
  const [keeping, setKeeping] = useState(false);
  const docOffline = !online && op !== "scale";
  // The look-up above needs the server. Without it the list this computer has still tells that the truck is on site.
  // The plate warning needs only trip identity and state. Share the shell's
  // queue projection instead of resolving every kept trip against all catalogs.
  const trips = useTripIndicators(op === "scale");
  const onSite = useListOnSiteVehicles({ query: { queryKey: getListOnSiteVehiclesQueryKey(), enabled: false } });
  const typedPlate = normalizePlate(watch.plateNumber ?? "");
  const plates = useMemo(() => op === "scale"
    ? new Set(mergeOnSite(onSite.data, onSite.dataUpdatedAt, trips).map(x => x.record.plateNumber))
    : null, [op, onSite.data, onSite.dataUpdatedAt, trips]);
  const knownOnSite = !openRecord && typedPlate.length >= 2 && plates?.has(typedPlate);

  // A specific request must never pick up another act for the same truck.
  const cargoId = dispatchStart ?? selectedAct?.cargoId;
  const reference = useRegistrationReference(requestStart ?? restoredRequest, cargoId, online);
  const sourceId = source?.id ?? restoredRequest;
  const dispatchPlate = !sourceId && !requestStart && direction === "out" && can("cargo.view") ? typedPlate : "";
  const dispatches = useDispatchLookup(cargoId, dispatchPlate, online);
  useEffect(() => {
    const r = reference.data;
    if (!requestStart || !r || r.id !== requestStart) return;
    setRequestStart(undefined);
    // Direct links to warehouse requests still go through the dispatch check.
    if (r.dispatchCargoId != null) {
      setDispatchStart(r.dispatchCargoId);
      setOp(can("records.create.other") ? "release_act" : "scale");
      return;
    }
    setSource(r);
    form.setValue("direction", r.kind === "exit" ? "out" : "in");
    const plate = registrationPlate(r.document?.plate || r.plate || "");
    if (plate) {
      form.setValue("plateNumber", plate);
      setLookupPlate(plate);
    }
    if (r.document?.driverName) form.setValue("driverName", r.document.driverName);
    if (r.document?.driverPhone) form.setValue("driverPhone", r.document.driverPhone);
    if ((op === "entry_decl" || op === "release_act") && r.documentNumber != null) {
      form.setValue("documentNo", String(r.documentNumber));
    }
    go(`/records/new?type=${op}`, { replace: true });
  }, [requestStart, reference.data, form, op, can, go]);
  useEffect(() => {
    if (!dispatchStart) return;
    const act = dispatches.rows?.find(item => item.cargoId === dispatchStart);
    if (!act) return;
    form.setValue("direction", "out");
    form.setValue("senderCompany", "Mərkəzi Anbar");
    if (act.plateNumber) {
      const plate = registrationPlate(act.plateNumber);
      form.setValue("plateNumber", plate);
      setLookupPlate(plate);
    }
    if (op === "release_act" && act.documentNumber != null) form.setValue("documentNo", String(act.documentNumber));
    setDispatch({ act });
    setDispatchStart(undefined);
    go(`/records/new?type=${op}`, { replace: true });
  }, [dispatchStart, dispatches.rows, form, op, go]);
  useEffect(() => {
    if (dispatch && "skipPlate" in dispatch && dispatch.skipPlate !== dispatchPlate) setDispatch(null);
  }, [dispatch, dispatchPlate]);

  // ---------- duplicate doc ----------
  const [dupDoc, setDupDoc] = useState("");
  const dup = useCheckDuplicateDocument({ documentNo: dupDoc }, { query: { enabled: op === "invoice" && dupDoc.length > 0, queryKey: getCheckDuplicateDocumentQueryKey({ documentNo: dupDoc }) } });
  const [serverDupId, setServerDupId] = useState<number | null>(null);
  const currentDoc = (watch.documentNo ?? "").trim();
  const dupId = op === "invoice" && currentDoc
    ? (dupDoc === currentDoc && dup.data?.exists ? dup.data.record?.id ?? null : serverDupId)
    : null;

  const create = useCreateRecord({ request: { priority: "high", headers: { "X-SB-Record-Detail": "1" } } });
  // A second click or Ctrl+Enter before the screen has redrawn must not send the same record twice.
  // An offline delivery can finish after navigation or an account change.
  // Never populate another session's cache or redirect its current screen.
  const activeForm = useRef(false);
  useLayoutEffect(() => {
    activeForm.current = true;
    return () => { activeForm.current = false; };
  }, [session.user.id]);
  const sending = useRef(false);
  const nextEdited = useRef(false);
  const saving = create.isPending || keeping;

  // ---------- weights ----------
  // One reading per permitted weight on the active trip.
  const [readings, setReadings] = useState<TakenReading[]>([]);
  const [weightError, setWeightError] = useState<string | null>(null);
  const { unconfirmed } = useScaleReady();
  const grossReading = lastReading(readings, "gross");
  const tareReading = lastReading(readings, "tare");
  const grossKg = grossReading?.weightKg ?? null;
  const tareKg = tareReading?.weightKg ?? null;
  const netKg = grossKg != null && tareKg != null ? grossKg - tareKg : null;
  const senderCompanyName = show("senderCompany") ? watch.senderCompany ?? "" : "";
  const receiverCompanyName = show("receiverCompany") ? watch.receiverCompany ?? "" : "";
  const reviewTime = editedTime ?? clock;
  const review = useRegistrationReview({
    kind: op, direction, plateNumber: typedPlate, senderCompanyName, receiverCompanyName,
    driverName: show("driverName") ? watch.driverName ?? "" : "",
    documentNo: show("documentNo") ? currentDoc : "",
    companies: [ids.company(senderCompanyName), ids.company(receiverCompanyName)].filter((id): id is number => !!id),
    projectId: show("project") ? ids.project(watch.project ?? "") : undefined,
    at: fromLocalInput(operatorTime ? reviewTime.date + "T" + reviewTime.time : watch[timeField] ?? ""),
    grossKg, tareKg,
  }, online);
  // A slow serial read started on the previous trip must not fill the next one.
  const trip = useRef(0);
  const readingTrip = trip.current;
  const onRead = (r: TakenReading) => {
    if (readingTrip !== trip.current || sending.current || (firstWeight && r.kind !== firstWeight)) return;
    setReadings(all => all.some(sample => sample.kind === r.kind) ? all : [...all, r]);
    setWeightError(null);
  };

  // ---------- driver name ----------
  // The text of the field before the keystroke being handled (see `applyNameCapitals`).
  const driverBefore = useRef("");
  const driverNow = watch.driverName ?? "";
  useEffect(() => { driverBefore.current = driverNow; }, [driverNow]);

  const reset = (nextDirection?: Direction, draft?: Draft) => {
    trip.current++;
    const initial = blank();
    initial.direction = op === "release_act" ? "out" : nextDirection ?? "in";
    if (initial.direction === "out" && op !== "scale") {
      initial.entryAt = "";
      initial.exitAt = toLocalInput(new Date());
    }
    if (op === "machinery") initial.lines = [{ ...emptyLine, quantity: "1", unit: "pcs" }];
    form.reset(draft ? { ...initial, ...draft.values } : initial);
    setEditedTime(draft?.editedTime ?? null);
    if (operatorTime) setClock(registrationClock(new Date()));
    setDispatch(draft?.dispatch ?? null);
    setSource(draft?.source);
    setRestoredRequest(draft?.source ? undefined : draft?.sourceId);
    setSlot(draft?.slot ?? newSlot(session.user.id));
    driverBefore.current = draft?.values.driverName ?? "";
    setReadings(draft?.readings ?? []);
    setWeightError(null);
    const plate = registrationPlate(draft?.values.plateNumber ?? "");
    setLookupPlate(plate);
    appliedFor.current = plate;
    setDupDoc("");
    setServerDupId(null);
    setFormError(null);
    requestAnimationFrame(() => document.getElementById("f-plateNumber")?.focus());
  };

  const correctPrevious = () => {
    if (recovery?.kind !== "previous") return;
    setRecovery({ kind: "next", draft: { values: structuredClone(form.getValues()), editedTime, readings, dispatch, source, sourceId, slot } });
    reset(undefined, recovery.draft);
    setServerDupId(recovery.duplicate ?? null);
    setFormError(recovery.message);
  };

  // Ignore clock ticks and fresh form defaults. A captured weight alone
  // is already valuable and must survive closing an unfinished form.
  const hasWork = scaleOperator && (!!editedTime || !!readings.length || !!dispatch || !!sourceId ||
    !!watch.extraProjects?.some(p => p?.name?.trim()) ||
    fieldMap.some(([, k]) => k !== "entryAt" && k !== "exitAt" && !!watch[k]?.trim()) ||
    !!watch.lines?.some(line => line && Object.values(line).some(value => !!value?.trim())));
  const current = hasWork ? form.getValues() : null;
  const draft = useScaleDraft<SavedFields>(
    slot, scaleOperator && slot.userId === session.user.id,
    current ? { values: current, editedTime, dispatch, readings, sourceId } : null,
    saving || !!recovery || !!pendingPlate,
    (stored, claimed) => reset(undefined, { ...stored, slot: claimed }),
  );
  const clear = () => {
    if (saving || sending.current || recovery || (hasWork && !askToClear())) return;
    draft.erase();
    reset();
  };
  const activeReading = firstWeight === "tare" ? tareReading : firstWeight === "gross" ? grossReading : readings.at(-1);
  const protect = !!(scaleOperator && current && activeReading && meta.data && !saving && !pendingPlate && recovery?.kind !== "previous");
  const readyToSave = !!(!review.restricted && protect && current && !staleTime && (!editedTime || registrationInstant(editedTime, new Date()))
    && (!firstWeight || readings.every(r => r.kind === firstWeight)) && (netKg == null || netKg >= 0)
    && (!current.extraProjects?.length || (!!current.project.trim() && !projectErrors(current).some(Boolean)))
    && fieldMap.every(([k, field]) => !req(k) || !!current[field].trim())
    && (!show("productName") || (
      (!req("productName") || current.lines.length > 0 && current.lines.every(line => !!line.productName.trim()))
      && (!req("quantity") || current.lines.every(line => !!line.quantity.trim()))))
    && (!show("documentWeightKg") || validAmount(current.documentWeightKg))
    && !dispatchProblem(dispatch, dispatchPlate, dispatches, online));

  const submit = (v: Values, after: SaveAction) => {
    if (review.restricted || draft.claiming || saving || sending.current || docOffline || recovery?.kind === "previous") return;
    if (recovery) after = "next";
    setFormError(null);
    if (operatorTime) {
      const now = new Date();
      if (editedTime && editedTime.date !== registrationClock(now).date) {
        setClock(registrationClock(now));
        form.setError(timeField, { message: changedDay });
        return;
      }
      const instant = registrationInstant(editedTime, now);
      if (!instant) {
        form.setError(timeField, { message: t("common.required") });
        return;
      }
      v = { ...v, entryAt: atExit ? "" : instant, exitAt: atExit ? instant : "" };
    }
    let bad = false;
    const need = (k: FieldName, ok: boolean) => {
      if (!ok) { form.setError(k, { message: t("common.required") }); bad = true; }
    };
    for (const [rk, fk] of fieldMap) if (req(rk)) need(fk, String(v[fk]).trim() !== "");
    if (projectRowsAllowed && v.extraProjects.length) {
      need("project", !!v.project.trim());
      projectErrors(v).forEach((message, i) => {
        if (message) {
          form.setError(`extraProjects.${i}.name`, { message });
          bad = true;
        }
      });
    }
    if (firstWeight && (!readings.length || readings.some(r => r.kind !== firstWeight))) {
      setWeightError(t(firstWeight === "gross" ? "new.readGross" : "new.readTare"));
      bad = true;
    } else if (op === "scale" && !readings.length) { setWeightError(t("new.weightRequired")); bad = true; }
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
    if ((show("documentWeightKg") && !validAmount(v.documentWeightKg)) ||
        (show("quantity") && v.lines.some(l => l.productName.trim() && !validAmount(l.quantity)))) {
      setFormError(t("rec.massError")); bad = true;
    }
    if (dupId) { setFormError(t("new.dupDoc")); bad = true; }
    const problem = dispatchProblem(dispatch, dispatchPlate, dispatches, online);
    if (problem) { setFormError(t(problem)); bad = true; }
    if (bad) return;

    const dir = (op === "entry_decl" ? "in" : op === "release_act" ? "out" : v.direction) as Direction;
    const senderId = ids.company(v.senderCompany);
    const receiverId = ids.company(v.receiverCompany);
    const projectId = ids.project(v.project);
    const driverId = ids.driver(v.driverName);

    const data: RecordInput = {
      operationType: op,
      plateNumber: registrationPlate(v.plateNumber),
      lines: show("productName")
        ? v.lines.filter((l) => l.productName.trim()).map((l) => ({
            productName: l.productName.trim(),
            productId: ids.product(l.productName),
            quantity: show("quantity") ? num(l.quantity) : null,
            unit: (show("unit") ? (op === "machinery" ? "pcs" : l.unit || null) : null) as Unit | null,
            // The document weight is entered once for the whole record (right-hand panel), not per line.
            documentWeightKg: null,
          }))
        : [],
    };
    if (selectedAct) data.cargo = { cargoId: selectedAct.cargoId };
    if (show("direction")) data.direction = dir;
    if (operatorTime) {
      data[timeField] = v[timeField];
    } else {
      if (show("entryAt") && (!auto("entryAt") || v.entryAt)) data.entryAt = fromLocalInput(v.entryAt);
      if (show("exitAt")) data.exitAt = fromLocalInput(v.exitAt);
    }
    if (show("vehicleMake")) data.vehicleMake = str(v.vehicleMake);
    if (show("driverName")) { data.driverName = str(v.driverName); if (driverId) data.driverId = driverId; }
    if (show("driverPhone")) data.driverPhone = str(v.driverPhone);
    if (show("senderCompany")) { data.senderCompanyName = str(v.senderCompany); if (senderId) data.senderCompanyId = senderId; }
    if (show("receiverCompany")) { data.receiverCompanyName = str(v.receiverCompany); if (receiverId) data.receiverCompanyId = receiverId; }
    if (show("project")) { data.projectName = str(v.project); if (projectId) data.projectId = projectId; }
    if (projectRowsAllowed && show("project") && v.extraProjects.length)
      data.additionalProjectNames = v.extraProjects.map(p => p.name.trim());
    if (show("documentNo")) data.documentNo = str(v.documentNo);
    if (op === "scale") data.readings = readings;
    if (show("documentWeightKg")) data.documentWeightKg = num(v.documentWeightKg);
    if (show("receivedBy")) data.receivedBy = str(v.receivedBy);
    if (show("note")) data.note = str(v.note);

    sending.current = true;
    setAction(after);
    // One request at a time. While it is in flight the operator can type
    // the next trip. Keep a separate snapshot until the server answers.
    const advance = after === "next" && !recovery;
    const submitted = advance ? { values: structuredClone(v), editedTime, readings, dispatch, source, sourceId, slot } : null;
    if (advance) {
      nextEdited.current = false;
      setPendingPlate(data.plateNumber);
      reset(dir);
    } else if (after !== "next") {
      void preloadRoute(after === "print" ? "/records/:id/receipt" : "/records/:id");
    }
    const nextReady = () => {
      sending.current = false;
      setPendingPlate(null);
      if (recovery?.kind === "next") {
        reset(undefined, recovery.draft);
        setRecovery(null);
      }
    };
    const queued = (key: string, receipt?: string | null) => {
      draft.erase();
      if (!activeForm.current) return;
      if (after !== "next") {
        draft.release.current = true;
        return go(`/waiting/${key}`);
      }
      setLastSaved(null);
      setWaiting({ key, receipt: receipt ?? "" });
      nextReady();
    };
    const saved = (id: number, detail?: TripRecord) => {
      draft.erase();
      if (!activeForm.current) return;
      refreshCreatedRecord(qc, data);
      if (after !== "next") void prepareRecord(qc, id, detail?.createdById === session.user.id ? detail : undefined);
      const display = recordDisplayNo(detail ?? { id }, session.user.role);
      if (scaleOperator) scaleSaved(data.plateNumber, display);
      else toast({ title: t("new.saved", { id: display }) });
      if (after === "next") {
        setWaiting(null);
        setLastSaved({ id, display });
        nextReady();
        return;
      }
      draft.release.current = true;
      go(after === "print" ? `/records/${id}/receipt` : `/records/${id}?created=1`);
    };
    /** The server's refusal, shown on the form. */
    const refused = (message: string, body: unknown) => {
      sending.current = false;
      const ed = body as { error?: string; existingRecordId?: number; field?: string } | null | undefined;
      if (submitted) {
        setPendingPlate(null);
        // Never switch vehicles under a typing operator. Keep both drafts
        // and let them open the rejected one for correction explicitly.
        if (nextEdited.current) {
          setRecovery({ kind: "previous", draft: submitted, message, duplicate: ed?.existingRecordId });
          toast({ title: t("new.notSaved", { plate: data.plateNumber }), description: message });
          return;
        }
        reset(undefined, submitted);
      }
      if (ed?.existingRecordId) setServerDupId(ed.existingRecordId);
      if (ed?.field) {
        const f = ed.field as FieldName;
        if (f in v) form.setError(f, { message: ed.error });
      }
      setFormError(message);
    };
    const direct = () =>
      create.mutate({ data }, { onSuccess: (rec) => saved(rec.id, rec), onError: (e) => refused(apiErrorMessage(e), (e as { data?: unknown }).data) });

    if (op !== "scale") return direct();

    setKeeping(true);
    void offline.createRecord(data, scaleOperator ? slot : undefined).then((res) => {
      setKeeping(false);
      switch (res.kind) {
        case "saved":
          if (res.recordId != null) return saved(res.recordId, res.detail);
          return queued(res.op.clientKey, res.op.receiptNo);
        case "already":
          return refused(draft.conflict(), null);
        case "kept":
          if (activeForm.current) toast({ title: t("off.new.kept", { no: res.op.receiptNo ?? "" }), description: t(res.why === "offline" ? "off.new.keptText" : res.why === "account" ? "off.new.accountText" : "off.new.queuedText") });
          return queued(res.op.clientKey, res.op.receiptNo);
        case "rejected":
          return refused(res.message, res.data);
        case "noNumbers":
          // With the server at hand it numbers the receipt itself, as it always did.
          if (offline.getState().online) return direct();
          return refused(t("off.new.noNumbers"), null);
        default:
          if (offline.getState().online) return direct();
          return refused(t("off.new.unavailable"), null);
      }
    }, () => {
      setKeeping(false);
      refused(t("off.new.unavailable"), null);
    });
  };

  // Delegate to the same button, so validation, draft handling, disabled
  // states and the single-flight guard are identical for a click and Ctrl+S.
  const entryForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    function shortcut(e: globalThis.KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || e.defaultPrevented ||
        !(e.code === "KeyS" || e.key.toLowerCase() === "s") || !entryForm.current) return;
      e.preventDefault();
      if (e.repeat) return;
      // Radix suggestions are non-modal. Ctrl+S must still save the typed value.
      const modal = document.querySelector('[role="dialog"]:not(.sb-choice-panel),[role="alertdialog"],dialog[open]');
      if (modal) {
        modal.querySelector<HTMLButtonElement>('[data-testid="scale-dialog-next"]')?.click();
        return;
      }
      entryForm.current.querySelector<HTMLButtonElement>('[data-testid="button-save-next"]')?.click();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    // Photo/PDF dialogs render in a portal. Escape closes the viewer only.
    if (e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!e.repeat && !saving && !sending.current) void form.handleSubmit(v => submit(v, e.shiftKey ? "next" : "view"))();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (op !== "scale" && !e.repeat) clear();
      return;
    }
    const tgt = e.target as HTMLElement;
    if (tgt.id === "f-plateNumber" && ignorePlateKey(e.key)) {
      e.preventDefault();
      return;
    }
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
  if (dispatchStart && (!online || dispatches.error || (dispatches.rows && !dispatches.rows.some(act => act.cargoId === dispatchStart)))) {
    return (
      <Page title={t("new.title")} actions={<Link href="/requests">{t("nav.botRequests")}</Link>}>
        {!online ? <EmptyState title={t("wh.link.offline")} /> :
          dispatches.error ? <ErrorState onRetry={() => dispatches.retry()} /> : <EmptyState title={t("wh.dispatch.closed")} />}
      </Page>
    );
  }
  if (requestStart && (!online || reference.isError)) {
    return (
      <Page title={t("new.title")} actions={<Link href="/requests">{t("nav.botRequests")}</Link>}>
        {!online ? <EmptyState title={t("off.ph.title")} /> :
          reference.error && "status" in reference.error && reference.error.status === 404
            ? <EmptyState title={t("bot.req.empty")} /> : <ErrorState onRetry={() => reference.refetch()} />}
      </Page>
    );
  }
  if (meta.isLoading || dispatchStart || requestStart) {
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

  const plateField = form.register("plateNumber", {
    onChange: e => form.setValue("plateNumber", registrationPlate(e.target.value)),
    onBlur: e => {
      const plate = registrationPlate(e.target.value);
      if (plate !== lookupPlate) { appliedFor.current = ""; setLookupPlate(plate); }
    },
  });
  const unitOpts = meta.data?.units?.length ? meta.data.units : UNITS.map((u) => ({ key: u, label: L.unit(u) }));

  function applyRequest(request: BotRequest): FillResult {
    if (selectedAct && (selectedAct.cargoId !== request.dispatchCargoId ||
        (dispatches.rows && !dispatches.rows.some(row => row.cargoId === selectedAct.cargoId)))) {
      return { error: "wh.dispatch.closed" };
    }
    const plan = requestAutofill(request, form.getValues(), {
      op, direction, units: unitOpts, available: k => show(k) && (!auto(k) || k === "unit"),
    });
    if ("error" in plan) return plan;
    setFormError(null);
    for (const [name, raw] of Object.entries(plan.fields)) {
      const value = name === "plateNumber" ? registrationPlate(raw) : raw;
      form.setValue(name as keyof typeof plan.fields, value, { shouldDirty: true, shouldValidate: true });
      if (name === "plateNumber") setLookupPlate(value);
    }
    if (plan.rows) {
      lines.replace(plan.rows);
      form.clearErrors("lines");
    }
    return {
      changed: !!plan.rows || Object.keys(plan.fields).length > 0,
      checkUnits: plan.checkUnits, longNote: plan.longNote,
    };
  }

  return (
    <Page
      title={t("new.title")}
      sub={`${t("nav.home")} / ${t("new.sub")}`}
      actions={<Link href="/" className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#647b96]" data-testid="link-back-panel"><ArrowLeft size={13} />{t("new.backToPanel")}</Link>}
    >
      <Form {...form}>
        <form ref={entryForm} onSubmit={form.handleSubmit(v => submit(v, "view"))} onKeyDown={onKeyDown} noValidate
          data-writing-busy={saving || form.formState.isSubmitting ? "" : undefined}
          onInputCapture={() => { nextEdited.current = true; }}
          onClickCapture={() => { if (pendingPlate) nextEdited.current = true; }}>
          {draft.picker}
          {protect && activeReading && <ScaleReminder key={activeReading.clientKey}
            ready={readyToSave} plate={watch.plateNumber ?? ""} reading={activeReading}
            nextOnly={!!recovery} save={next => void form.handleSubmit(v => submit(v, next ? "next" : "view"))()} />}
          <fieldset className="min-w-0" disabled={draft.claiming || (saving && !pendingPlate)} aria-busy={saving}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#d7e5f7] bg-[#eaf2fd] px-3 py-2">
            <div className="flex items-center gap-2 text-[11.5px] text-[#486c98]"><LayoutGrid size={13} /><span>{L.role(session.user.role)} · <b>{session.user.fullName}</b></span></div>
            {pendingPlate && <span role="status" className="text-xs font-semibold text-[#1763c5]" data-testid="pending-record">
              {t("new.savingPrevious", { plate: pendingPlate })}
            </span>}
            {waiting && !pendingPlate && !recovery && <Link href={`/waiting/${waiting.key}`} className="text-xs font-semibold" data-testid="queued-record">
              {t("off.new.kept", { no: waiting.receipt })} ↗
            </Link>}
            {lastSaved !== null && !pendingPlate && !recovery && (
              <Link href={`/records/${lastSaved.id}`} className="text-xs font-semibold text-[#1763c5] hover:underline" data-testid="last-saved-record">
                {t("new.saved", { id: lastSaved.display })} ↗
              </Link>
            )}
            <span className="text-[11.5px] text-[#718baa]">{L.op(op)}</span>
          </div>

          {recovery && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#eed4a0] bg-[#fff7e4] p-3 text-xs text-[#724b0e]" role="alert">
              {recovery.kind === "previous" ? <>
                <span>{t("new.notSaved", { plate: recovery.draft.values.plateNumber })} {recovery.message}</span>
                <Btn onClick={correctPrevious} testId="button-fix-previous">{t("new.fixPrevious")}</Btn>
              </> : <>
                <span>{t("new.draftWaiting")}</span>
                <Btn disabled={saving} onClick={() => { if (hasWork && !askToClear()) return; draft.erase(); reset(undefined, recovery.draft); setRecovery(null); }} testId="button-skip-previous">
                  {t("new.skipPrevious")}
                </Btn>
              </>}
            </div>
          )}
          <div className="sb-entry-options sb-card mb-3 flex flex-wrap items-center gap-1.5 p-2.5">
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
                disabled={saving || !!recovery || !!selectedAct}
                data-testid={`button-type-${o}`}
                className={cn("rounded-md px-2.5 py-2 text-[12px] transition-colors", op === o ? "bg-[#1e6fd9] font-semibold text-[#f6faff]" : "bg-[#f0f3f7] text-[#4f6680] hover:bg-[#e3ecf7]")}
              >
                {L.op(o)}
              </button>
            ))}
          </div>

          <div className={cn("grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_300px]",
            (sourceId || selectedAct) && "xl:grid-cols-[minmax(0,1fr)_340px]")}>
            <div className="min-w-0 space-y-3">
              <FormGroup number="01" title={t("new.g1")}>
                {adminTime && (
                  <p className="mb-2 text-xs text-[#435c77]" data-testid="admin-record-time">
                    {getLang() === "ru"
                      ? "Укажите фактическую дату и время операции по Баку. Запись попадёт в отчёт за выбранную дату."
                      : "Əməliyyatın baş verdiyi tarixi və saatı Bakı vaxtı ilə seçin. Qeyd seçilmiş tarixin hesabatına düşəcək."}
                  </p>
                )}
                <div className="sb-trip-fields grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  {show("direction") && (
                    <Field label={label("direction")} required={req("direction")}>
                      <select {...form.register("direction", {
                        onChange: () => {
                          if (!scaleOperator) return;
                          // A pending read from the old direction must not populate this trip.
                          trip.current++;
                          setReadings([]);
                          setWeightError(null);
                        },
                      })} disabled={!!selectedAct || auto("direction") || op === "entry_decl" || op === "release_act"} className="sb-input" data-testid="select-direction">
                        {(["in", "out", "internal"] as const).map((d) => (
                          <option key={d} value={d}>{L.dir(d)}</option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {operatorTime ? (
                    <>
                      <Field label={t(atExit ? "new.exitDate" : "new.entryDate")} required>
                        <input type="text" value={clock.date.split("-").reverse().join(".")} readOnly tabIndex={-1}
                          className={cn(inputCls(), "bg-[#f1f5f9] text-[#526982]")}
                          data-testid={atExit ? "input-exit-date" : "input-entry-date"} />
                      </Field>
                      <div className="relative min-w-0">
                        <Field label={t(atExit ? "new.exitTime" : "new.entryTime")} required
                          error={staleTime ? changedDay : err[timeField]?.message}>
                          <DateTimeField type="time" step={60} clearable={false}
                            value={staleTime ? "" : (editedTime ?? clock).time}
                            onChange={e => editTime(e.target.value)}
                            className={inputCls(staleTime || err[timeField])}
                            data-testid={atExit ? "input-exit-time" : "input-entry-time"} />
                        </Field>
                        {editedTime && (
                          <button type="button" className="absolute right-0 top-0 text-xs font-semibold text-[#1763c5] hover:underline"
                            title={t("new.useClock")} aria-label={t("new.useClock")} data-testid="button-registration-now"
                            onClick={() => editTime(null)}>{t("picker.now")}</button>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                  {show("entryAt") && (
                    <Field label={label("entryAt")} required={req("entryAt")} error={err.entryAt?.message}>
                      <DateTimeField type="datetime-local" {...form.register("entryAt")} min={adminTime ? "1000-01-01T00:00" : undefined} readOnly={auto("entryAt")} className={inputCls(err.entryAt)} data-testid="input-entryAt" />
                    </Field>
                  )}
                  {show("exitAt") && (
                    <Field label={label("exitAt")} required={req("exitAt")} error={err.exitAt?.message} hint={op === "scale" && !watch.exitAt ? t("new.openTrip") : undefined}>
                      <DateTimeField type="datetime-local" {...form.register("exitAt")} min={adminTime ? "1000-01-01T00:00" : undefined} readOnly={auto("exitAt")} className={inputCls(err.exitAt)} data-testid="input-exitAt" />
                    </Field>
                  )}
                    </>
                  )}
                  <Field label={label("plateNumber")} required error={err.plateNumber?.message}>
                    {operatorTemplates ? (
                      <RegistrationTemplateField
                        kind="plates" index={indexes.plates} value={watch.plateNumber ?? ""}
                        id="f-plateNumber" autoFocus={!window.matchMedia("(max-width: 63.999rem) and (pointer: coarse)").matches}
                        inputProps={plateField}
                        onPick={raw => {
                          const p = registrationPlate(raw);
                          form.setValue("plateNumber", p, { shouldDirty: true, shouldValidate: true });
                          if (p !== lookupPlate) { appliedFor.current = ""; setLookupPlate(p); }
                        }}
                        className={cn(inputCls(err.plateNumber), "sb-search-lookup font-semibold tracking-[.4px]")}
                        placeholder="10-AB-123" data-writing-off="" data-testid="input-plateNumber"
                      />
                    ) : (
                    <input
                      id="f-plateNumber"
                      autoFocus={!window.matchMedia("(max-width: 63.999rem) and (pointer: coarse)").matches}
                      {...plateField}
                      className={cn(inputCls(err.plateNumber), "sb-search-lookup font-semibold tracking-[.4px]")}
                      placeholder="10-AB-123"
                      data-writing-off="" data-testid="input-plateNumber"
                    />
                    )}
                  </Field>
                  {show("vehicleMake") && (
                    <WritingField value={watch.vehicleMake ?? ""}>
                      <Field label={label("vehicleMake")} required={req("vehicleMake")} error={err.vehicleMake?.message}>
                        {operatorTemplates ? <RegistrationTemplateField kind="makes" templatesOnly index={indexes.makes} value={watch.vehicleMake ?? ""} inputProps={form.register("vehicleMake")} onPick={make => form.setValue("vehicleMake", make, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.vehicleMake)} placeholder={t("new.makePh")} data-testid="input-vehicleMake" /> : (
                        <MakeField
                          inputProps={form.register("vehicleMake")}
                          onPick={(make) => form.setValue("vehicleMake", make, { shouldDirty: true })}
                          invalid={!!err.vehicleMake}
                          testId="input-vehicleMake"
                        />
                        )}
                      </Field>
                    </WritingField>
                  )}
                  {show("driverName") && (
                    <Field label={label("driverName")} required={req("driverName")} span="col-span-2" error={err.driverName?.message}>
                      <input
                        list="dl-drivers"
                        {...form.register("driverName", {
                          onChange: (e) => {
                            const fixed = isWritingChange(e.currentTarget) ? e.currentTarget.value : applyNameCapitals(e, driverBefore.current);
                            driverBefore.current = fixed;
                            if (fixed !== form.getValues("driverName")) form.setValue("driverName", fixed);
                          },
                        })}
                        className={inputCls(err.driverName)}
                        autoCapitalize="words"
                        autoComplete="off"
                        {...writing("person", people)} data-testid="input-driverName"
                      />
                    </Field>
                  )}
                  {show("driverPhone") && (
                    <Field label={label("driverPhone")} required={req("driverPhone")} error={err.driverPhone?.message}>
                      <input type="tel" {...form.register("driverPhone")} className={inputCls(err.driverPhone)} placeholder="+994 __ ___ __ __" data-testid="input-driverPhone" />
                    </Field>
                  )}
                </div>
                <DispatchField choice={dispatch} plate={dispatchPlate} online={online} lookup={dispatches}
                  onChange={next => { setDispatch(next); setFormError(null); }} />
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
                      <ExitIcon size={12} />{t("new.openRecord", { id: recordDisplayNo(openRecord, session.user.role) })}
                    </Link>
                  </div>
                )}
              </FormGroup>

              {(show("senderCompany") || show("receiverCompany") || show("project")) && (
                <FormGroup number="02" title={t("new.g2")}>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {show("senderCompany") && (
                      <WritingField value={watch.senderCompany ?? ""}>
                        <Field label={label("senderCompany")} required={req("senderCompany")} error={err.senderCompany?.message}>
                          {operatorTemplates ? <RegistrationTemplateField kind="senders" templatesOnly index={indexes.senders} value={watch.senderCompany ?? ""} inputProps={form.register("senderCompany")} onPick={value => form.setValue("senderCompany", value, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.senderCompany)} data-testid="input-senderCompany" /> : <input {...writing("company", indexes.senders)} list="dl-companies" {...form.register("senderCompany")} className={inputCls(err.senderCompany)} autoComplete="off" data-testid="input-senderCompany" />}
                        </Field>
                      </WritingField>
                    )}
                    {show("receiverCompany") && (
                      <WritingField value={watch.receiverCompany ?? ""}>
                        <Field label={label("receiverCompany")} required={req("receiverCompany")} error={err.receiverCompany?.message}>
                          {operatorTemplates ? <RegistrationTemplateField kind="receivers" templatesOnly index={indexes.receivers} value={watch.receiverCompany ?? ""} inputProps={form.register("receiverCompany")} onPick={value => form.setValue("receiverCompany", value, { shouldDirty: true, shouldValidate: true })} className={inputCls(err.receiverCompany)} data-testid="input-receiverCompany" /> : <input {...writing("company", indexes.receivers)} list="dl-companies" {...form.register("receiverCompany")} className={inputCls(err.receiverCompany)} autoComplete="off" data-testid="input-receiverCompany" />}
                        </Field>
                      </WritingField>
                    )}
                    {show("project") && (
                      <div className="min-w-0">
                        <WritingField value={watch.project ?? ""}>
                          <Field label={label("project")} required={req("project") || (projectRowsAllowed && !!projectRows.fields.length)} error={err.project?.message}>
                            <RegistrationTemplateField kind="projects" templatesOnly={operatorTemplates} index={indexes.projects} value={watch.project ?? ""}
                              inputProps={form.register("project")}
                              onPick={value => form.setValue("project", value, { shouldDirty: true, shouldValidate: true })}
                              className={inputCls(err.project)} data-testid="input-project" />
                          </Field>
                        </WritingField>
                        {projectRowsAllowed && <>
                          {projectRows.fields.map((row, i) => (
                            <div key={row.id} className="mt-2 flex items-end gap-1">
                              <div className="min-w-0 flex-1">
                                <WritingField value={watch.extraProjects?.[i]?.name ?? ""}>
                                  <Field label={`${label("project")} ${i + 2}`} required error={err.extraProjects?.[i]?.name?.message}>
                                    <RegistrationTemplateField kind="projects" templatesOnly index={indexes.projects}
                                      value={watch.extraProjects?.[i]?.name ?? ""} maxLength={200}
                                      inputProps={form.register(`extraProjects.${i}.name`)}
                                      onPick={value => form.setValue(`extraProjects.${i}.name`, value, { shouldDirty: true, shouldValidate: true })}
                                      className={inputCls(err.extraProjects?.[i]?.name)} data-testid={`input-extra-project-${i}`} />
                                  </Field>
                                </WritingField>
                              </div>
                              <RemoveProjectRow index={i} onRemove={() => projectRows.remove(i)} />
                            </div>
                          ))}
                          <AddProjectRow count={projectRows.fields.length} onAdd={() => projectRows.append({ name: "" })} />
                        </>}
                      </div>
                    )}
                  </div>
                </FormGroup>
              )}

              <FormGroup number="03" title={t("new.g3")}>
                {show("productName") && (
                  <>
                    <div className="space-y-2">
                      {lines.fields.map((f, i) => (
                        <div key={f.id} className={cn("sb-goods-line grid items-start gap-2", hideAmounts ? "grid-cols-[minmax(0,1fr)_24px]" : "grid-cols-[1fr_72px_86px_24px] md:grid-cols-[1fr_84px_96px_24px]")}>
                          <WritingField value={watch.lines?.[i]?.productName ?? ""}>
                            <Field label={label("productName")} required={req("productName")} error={err.lines?.[i]?.productName?.message}>
                              {operatorTemplates ? (
                                <RegistrationTemplateField
                                  kind="products" templatesOnly index={indexes.products} value={watch.lines?.[i]?.productName ?? ""}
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
                                {...writing("material", indexes.products)}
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
                          </WritingField>
                          {show("quantity") ? (
                            <Field label={label("quantity")} required={req("quantity")} error={err.lines?.[i]?.quantity?.message}>
                              <input inputMode="decimal" {...form.register(`lines.${i}.quantity`)} readOnly={auto("quantity")} className={cn(inputCls(err.lines?.[i]?.quantity), "text-right")} placeholder="—" data-testid={`input-line-qty-${i}`} />
                            </Field>
                          ) : hideAmounts ? null : <span />}
                          {show("unit") ? (
                            <Field label={label("unit")} required={req("unit")}>
                              <select {...form.register(`lines.${i}.unit`)} disabled={op === "machinery" || auto("unit")} className="sb-input" data-testid={`select-line-unit-${i}`}>
                                <option value="">—</option>
                                {unitOpts.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
                              </select>
                            </Field>
                          ) : hideAmounts ? null : <span />}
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
                        data-writing-off="" data-testid="input-documentNo"
                      />
                    </Field>
                  )}
                  {show("receivedBy") && (
                    <Field label={label("receivedBy")} required={req("receivedBy")} error={err.receivedBy?.message}>
                      <input {...form.register("receivedBy")} className={inputCls(err.receivedBy)} {...writing("person")} data-testid="input-receivedBy" />
                    </Field>
                  )}
                </div>
                {dupId && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#f0d6d3] bg-[#fdf3f2] px-3 py-2 text-[12.5px] text-[#a4413a]" data-testid="notice-duplicate">
                    <span className="flex items-center gap-2"><AlertTriangle size={13} />{t("new.dupDoc")}</span>
                    <Link href={`/records/${dupId}`} className="font-semibold text-[#1e6fd9]" data-testid="link-duplicate-record">{t("new.dupDocLink", { id: dup.data?.record?.id === dupId ? recordDisplayNo(dup.data.record, session.user.role) : dupId })}</Link>
                  </div>
                )}
              </FormGroup>

              {show("note") && (
                <Field label={label("note")} required={req("note")} error={err.note?.message}>
                  <textarea rows={2} {...form.register("note")} className={inputCls(err.note)} {...writing("text", indexes.senders)} data-testid="input-note" />
                </Field>
              )}
            </div>

            <div className={cn("contents lg:flex lg:min-w-0 lg:flex-col lg:gap-3",
              (sourceId || selectedAct) && "lg:sticky lg:top-[62px] lg:self-start")}>
              {(sourceId || selectedAct) && <RequestReference key={sourceId ? "request-" + sourceId : cargoId}
                request={source ?? reference.data} compact={op === "scale"}
                applyRequest={applyRequest} busy={saving || recovery?.kind === "previous"}
                driverMissing={req("driverName") && !watch.driverName?.trim()}
                failed={reference.isError || !online} onRetry={reference.refetch} />}
              <RegistrationReview review={review} products={reviewProducts} lines={show("productName") ? watch.lines : undefined} />
              {op === "scale" ? (
                <section className="overflow-hidden rounded-lg border border-[#bad1ee] bg-[#f9fcff]" data-testid="panel-weight-console">
                  <div className="border-b border-[#d8e5f4] bg-[#e9f2fe] px-4 py-3">
                    <h2 className="flex items-center gap-2 text-[13.5px] font-bold"><Scale size={16} />{t("new.scaleConsole")}</h2>
                    <p className="mt-1 text-[11.5px] text-[#7189a5]">{t(firstWeight === "gross" ? "new.readGross" : firstWeight === "tare" ? "new.readTare" : "new.scaleSub")}</p>
                  </div>
                  <div className="flex flex-col gap-3 p-3">
                    {unconfirmed ? <UnconfirmedNotice /> : <LiveIndicator />}
                    {firstWeight !== "tare" && (
                      <ScaleReadField
                        key={`gross-${readingTrip}`}
                        kind="gross"
                        label={label("grossKg")}
                        value={grossKg}
                        reading={grossReading}
                        onRead={onRead}
                        disabled={unconfirmed || saving || recovery?.kind === "previous"}
                        testId="input-grossKg"
                      />
                    )}
                    {firstWeight !== "gross" && (
                      <ScaleReadField
                        key={`tare-${readingTrip}`}
                        kind="tare"
                        label={label("tareKg")}
                        value={tareKg}
                        reading={tareReading}
                        onRead={onRead}
                        disabled={unconfirmed || saving || recovery?.kind === "previous"}
                        testId="input-tareKg"
                      />
                    )}
                    <WeightReview key={slot.id} plate={typedPlate} online={online} gross={grossKg} tare={tareKg} />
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
              <div className="sb-card p-3">
                <p className="sb-label">{t("new.registrar")}</p>
                <p className="mt-1.5 text-[13.5px] font-semibold" data-testid="text-registrar">{session.user.fullName}</p>
                <p className="mt-1 text-[11.5px] text-[#7b8ea6]">{L.role(session.user.role)}</p>
              </div>
            </div>
          </div>

          <FormError message={docOffline ? t("off.new.docOffline") : formError} />

          <div className="mt-4 flex flex-col gap-3 border-t border-[#d8e3ef] pt-3 xl:flex-row xl:flex-wrap xl:items-center xl:justify-between">
            <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#7a8da4] md:flex">
              <span><span className="sb-kbd">Enter</span> {t("new.hintEnter")}</span>
              <span><span className="sb-kbd">Ctrl</span>+<span className="sb-kbd">Enter</span> {t("new.hintSave")}</span>
              <span><span className="sb-kbd">Ctrl + S</span> {t("new.saveNext")}</span>
              {op !== "scale" && <span><span className="sb-kbd">Esc</span> {t("new.hintClear")}</span>}
              <span><span className="text-[#1e6fd9]">*</span> {t("common.requiredHint")}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {op !== "scale" && <Btn disabled={saving || !!recovery} onClick={clear} testId="button-clear">{t("common.clear")}</Btn>}
              {op !== "scale" && can("records.print") && (
                <Btn onClick={() => void form.handleSubmit(v => submit(v, "print"))()} disabled={review.restricted || saving || !!dupId || docOffline || !!recovery} testId="button-save-print">
                  <Printer size={13} />{saving && action === "print" ? t("app.loading") : t("new.saveAndPrint")}
                </Btn>
              )}
              <Btn className={readyToSave ? "sb-save-reminder" : ""} onClick={() => void form.handleSubmit(v => submit(v, "next"))()} title="Ctrl + S / Ctrl + Shift + Enter" disabled={review.restricted || saving || !!dupId || docOffline || recovery?.kind === "previous"} testId="button-save-next">
                <Plus size={14} />{saving && action === "next" ? t("app.loading") : t("new.saveNext")}
              </Btn>
              <Btn type="submit" className={readyToSave && !recovery ? "sb-save-reminder" : ""} variant="primary" disabled={review.restricted || saving || !!dupId || docOffline || !!recovery} testId="button-save">
                <CheckCircle2 size={14} />{saving && action === "view" ? t("app.loading") : t("common.save")}
              </Btn>
            </div>
          </div>

          {companyOptions && <datalist id="dl-companies">{companyOptions}</datalist>}
          {productOptions && <datalist id="dl-products">{productOptions}</datalist>}
          <datalist id="dl-drivers">{driverOptions}</datalist>
          </fieldset>
        </form>
      </Form>
    </Page>
  );
}
