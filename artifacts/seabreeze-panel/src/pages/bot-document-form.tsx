import { templateIndex } from "@/lib/registration-template-search";
import { writing, isWritingChange } from "@/components/sb/writing-assist";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Plus, Trash2 } from "lucide-react";
import {
  DECLARATION_CONFIRM_LABEL, DECLARATION_OBLIGATION, DECLARATION_ORGANIZATION_LABEL, DECLARATION_PHONE_LABEL, DECLARATION_SUBTITLE, DOCUMENT_AREA_LABEL,
  DOCUMENT_RESPONSIBLE_LABEL, DOCUMENT_TITLES, DRIVER_NAME_LABEL, DRIVER_PHONE_LABEL, RELEASE_ACT_SUBTITLE, SERIAL_LABEL,
  RELEASE_ITEMS_MAX, RELEASE_ORGANIZATION_LABEL, RELEASE_PHONE_LABEL, RELEASE_PLATE_LABEL, RELEASE_PURPOSES, RETURN_DECLARATION_LABEL, SIGNATURES_TITLE, SIGNER_ROLES,
  formatQuantity, isReleaseLike, type DocumentType,
} from "@/lib/bot-document";
import { placeDropdown, type Placement } from "@/lib/dropdown-placement";

export type DocumentSender = { company: string; phone: string; responsible: string; date: string };
export type StoredDocument = {
  area: string; responsible: string; organization?: string; contactPhone?: string; purposes: string[]; purposeOther: string;
  items: { name: string; quantity: number; unit: string; note: string; serial?: string }[]; obligationAcceptedAt: string | null;
  driverName?: string; driverPhone?: string;
  destination?: string; plate?: string; returnDeclarationNo?: string; chief?: Signer; handover?: Signer;
};
type Signer = { name: string; organization: string; phone: string };
/** Mərkəzi Anbar acts: what the form fixes (the same data the server enforces). `staff` — the area is always «Mərkəzi Anbar»; otherwise it applies once that area is typed. */
export type CentralForm = { staff: boolean; area: string; chiefName: string; handoverName: string | null; pickHandover: boolean };
type Row = { id: number; name: string; serial: string; quantity: string; unit: string; note: string };
type Errors = Record<string, string | undefined>;

/** The capital at the start of every word (i → İ, ı → I): names of people and places. */
/** The same caps the server enforces (DOCUMENT_LIMITS.items / releaseItems): the button stops here instead of the send being refused. */
const PHONE_OK = (v: string) => /^\+?[\d\s().-]+$/.test(v) && v.replace(/\D/g, "").length >= 7 && v.replace(/\D/g, "").length <= 15;
const words = (value: string) => value.replace(/(^|\s)(\S)/gu, (_m, space: string, first: string) => space + first.toLocaleUpperCase("az"));
const REQUIRED = (label: string) => `«${label}» sahəsi mütləq doldurulmalıdır`;
const inputClass = (error?: string) =>
  `block w-full rounded-md border bg-white px-3 py-1.5 text-[15px] outline-none focus:border-[#007be3] focus:ring-2 focus:ring-[#007be3]/20 ${error ? "border-[#d9534f]" : "border-[#cdd9e6]"}`;

function Card({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="sb-card overflow-hidden" data-testid={testId}>
      <div className="border-b border-[#e3ebf4] px-4 py-2 sm:px-5"><h2 className="text-[14px] font-bold text-[#0b1f3a]">{title}</h2></div>
      <div className="px-4 py-2.5 sm:px-5">{children}</div>
    </section>
  );
}
function Line({ label, required, error, children, testId }: { label: string; required?: boolean; error?: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="grid gap-1 py-1.5 sm:grid-cols-[200px_1fr] sm:items-start sm:gap-4">
      <div className="text-[13.5px] font-semibold text-[#30465f] sm:pt-1.5">{label}{required && <span className="ml-0.5 text-[#c0392b]" aria-hidden>*</span>}</div>
      <div>
        {children}
        {error && <p role="alert" className="mt-1 text-[12.5px] text-[#c0392b]" data-testid={testId}>{error}</p>}
      </div>
    </div>
  );
}

const listStyle = (p: Placement | null): CSSProperties => p
  ? { zIndex: 1000, top: p.top, left: p.left, width: p.width, maxHeight: p.maxHeight, transform: p.up ? "translateY(-100%)" : undefined, WebkitOverflowScrolling: "touch" }
  : { zIndex: 1000, top: 0, left: 0, visibility: "hidden" }; // measured first, shown in place at once (before the screen is painted)

/**
 * Where the suggestion list stands. It lives in its own fixed layer on top of the page (a card with «overflow-hidden» or a later card can
 * never hide it) and is placed from where the input is on the screen NOW: below it, or above it when the keyboard / screen edge leaves no room.
 */
function useListPlacement(inputRef: React.RefObject<HTMLInputElement | null>, listRef: React.RefObject<HTMLUListElement | null>, shown: boolean, signature: unknown) {
  const [placement, setPlacement] = useState<Placement | null>(null);
  const place = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const box = input.getBoundingClientRect();
    const vv = window.visualViewport;
    const visible = vv
      ? { top: vv.offsetTop, bottom: vv.offsetTop + vv.height, left: vv.offsetLeft, right: vv.offsetLeft + vv.width }
      : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
    setPlacement(placeDropdown({ top: box.top, bottom: box.bottom, left: box.left, width: box.width }, visible, listRef.current?.scrollHeight));
  }, [inputRef, listRef]);
  useLayoutEffect(() => { if (shown) place(); }, [shown, signature, place]);
  useEffect(() => {
    if (!shown) return;
    const vv = window.visualViewport;
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
    };
  }, [shown, place]);
  return placement;
}

/**
 * A text field that offers matching values from the system while the person types (no search button). A value that is not in
 * the list is still accepted as typed. The list opens in a fixed layer, so it is never hidden behind a card or the keyboard.
 */
function SuggestInput({ value, onChange, suggestUrl, field, disabled, className, testId, capitalize, maxLength, ariaInvalid }: {
  value: string; onChange: (v: string, corrected?: boolean) => void; suggestUrl: string; field: "area" | "unit" | "item" | "signer" | "handover"; disabled: boolean; className: string; testId: string;
  capitalize?: boolean; maxLength: number; ariaInvalid?: boolean;
}) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const names = useMemo(() => templateIndex(options.map(o => o.value), [], field === "item" ? "products" : "projects"), [options, field]);
  const shown = open && options.length > 0 && !(options.length === 1 && options[0]!.value === value);
  const placement = useListPlacement(inputRef, listRef, shown, options);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${suggestUrl}/${field}?q=${encodeURIComponent(value)}`, { headers: { Accept: "application/json" } });
        const body = await response.json().catch(() => null);
        if (live && response.ok && Array.isArray(body)) setOptions(body as { value: string; label: string }[]);
      } catch { /* the suggestions are only a help: typing the whole value still works */ }
    }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [open, value, suggestUrl, field]);
  return (
    <>
      <input ref={inputRef}
        {...writing(field === "area" ? "place" : field === "item" ? "material" : field === "unit" ? "unit" : "person", names)}
        type="text" value={value} maxLength={maxLength} disabled={disabled} autoComplete="off" autoCapitalize={capitalize ? "words" : "sentences"}
        className={className} data-testid={`input-${testId}`} aria-invalid={ariaInvalid} role="combobox" aria-expanded={shown} aria-autocomplete="list"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { const corrected = isWritingChange(e.currentTarget); onChange(e.target.value, corrected); setOpen(!corrected); }} />
      {shown && createPortal(
        <ul ref={listRef} className="sb-choice-inline fixed overflow-y-auto overscroll-contain rounded-md border border-[#cdd9e6] bg-white shadow-lg" role="listbox" data-testid={`list-${testId}`}
          data-placement={placement?.up ? "up" : "down"} style={listStyle(placement)} onMouseDown={(e) => e.preventDefault()}>
          {options.map((option) => (
            <li key={option.value} role="option" aria-selected={option.value === value}>
              <button type="button" className="block w-full px-3 py-2.5 text-left text-[14px] hover:bg-[#eef5fc]" data-testid={`option-${testId}`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(option.value); setOpen(false); }}>{option.label}</button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </>
  );
}

/**
 * The page of «Buraxılış aktı» and «Giriş Bəyannaməsi». Both ask the organisation, the responsible person, the contact number and the vehicle by hand; the
 * declaration also asks the driver. The date and the document number are set by the system; everything else is filled in here
 * and sent in one piece. A wrong answer marks its own field and
 * keeps everything that was typed.
 */
export function BotDocumentForm({ type, central, document, busy, formError, serverErrors, onSubmit, suggestUrl }: {
  type: DocumentType; central: CentralForm | null; sender: DocumentSender; document: StoredDocument | null; busy: boolean; formError: string | null;
  serverErrors: Errors; onSubmit: (body: Record<string, unknown>) => void; suggestUrl: string;
}) {
  const next = useRef(1);
  const blank = (): Row => ({ id: next.current++, name: "", serial: "", quantity: "", unit: "", note: "" });
  const [area, setArea] = useState(central?.staff ? central.area : document?.area ?? "");
  // The organisation, the responsible person and the contact number are typed on both forms (they are often somebody else's).
  const [destination, setDestination] = useState(document?.destination ?? "");
  const destinations = ["Ağdam", "Füzuli", "Hadrut", "Qusar (Şahdağ)", "Qubadlı"];
  const [customDestination, setCustomDestination] = useState(!!document?.destination && !destinations.includes(document.destination));
  const [organization, setOrganization] = useState(document?.organization ?? "");
  const [responsible, setResponsible] = useState(document?.responsible ?? "");
  const [contactPhone, setContactPhone] = useState(document?.contactPhone ?? "");
  const [purposes, setPurposes] = useState<string[]>(document?.purposes ?? []);
  const [purposeOther, setPurposeOther] = useState(document?.purposeOther ?? "");
  const [obligation, setObligation] = useState(document?.obligationAcceptedAt != null);
  const [rows, setRows] = useState<Row[]>(() =>
    document?.items.length ? document.items.map((i) => ({ id: next.current++, name: i.name, serial: i.serial ?? "", quantity: formatQuantity(i.quantity), unit: i.unit, note: i.note })) : [blank()]);
  const [plate, setPlate] = useState(document?.plate ?? "");
  const [driverName, setDriverName] = useState(document?.driverName ?? "");
  const [driverPhone, setDriverPhone] = useState(document?.driverPhone ?? "");
  const [returnNo, setReturnNo] = useState(document?.returnDeclarationNo ?? "");
  const [chief, setChief] = useState<Signer>({ name: document?.chief?.name ?? "", organization: document?.chief?.organization ?? "", phone: document?.chief?.phone ?? "" });
  const [handover, setHandover] = useState<Signer>({ name: document?.handover?.name ?? "", organization: document?.handover?.organization ?? "", phone: document?.handover?.phone ?? "" });
  // Mərkəzi Anbar: the area, the chief and (except for the Baş anbardar, who picks him) the handing-over Anbardar are fixed by the system.
  const lockedByCentral = !!central && (central.staff || area.trim().toLocaleLowerCase("az") === central.area.toLocaleLowerCase("az"));
  const lockedArea = !!central?.staff;
  const [localErrors, setLocalErrors] = useState<Errors>({});
  const errors: Errors = { ...serverErrors, ...localErrors };
  const clear = (key: string) => setLocalErrors((e) => ({ ...e, [key]: undefined }));
  const patchRow = (id: number, patch: Partial<Row>, keys: string[]) => {
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    keys.forEach(clear);
  };

  const release = isReleaseLike(type);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const found: Errors = {};
    if (central?.staff && release && !destination.trim()) found["destination"] = "Malın göndərildiyi yer mütləqdir.";
    if (!area.trim()) found["area"] = REQUIRED(DOCUMENT_AREA_LABEL[type]);
    {
      const orgLabel = release ? RELEASE_ORGANIZATION_LABEL : DECLARATION_ORGANIZATION_LABEL;
      const phoneLabel = release ? RELEASE_PHONE_LABEL : DECLARATION_PHONE_LABEL;
      if (!organization.trim()) found["organization"] = REQUIRED(orgLabel);
      if (!responsible.trim()) found["responsible"] = REQUIRED(DOCUMENT_RESPONSIBLE_LABEL[type]);
      if (!contactPhone.trim()) found["contactPhone"] = REQUIRED(phoneLabel);
      else if (!PHONE_OK(contactPhone.trim())) found["contactPhone"] = `«${phoneLabel}» düzgün deyil: yalnız rəqəmlər yazın, məsələn +994 50 123 45 67`;
      if (!plate.trim()) found["plate"] = REQUIRED(RELEASE_PLATE_LABEL);
      if (!release) {
        if (!driverName.trim()) found["driverName"] = REQUIRED(DRIVER_NAME_LABEL);
        if (!driverPhone.trim()) found["driverPhone"] = REQUIRED(DRIVER_PHONE_LABEL);
        else if (!PHONE_OK(driverPhone.trim())) found["driverPhone"] = `«${DRIVER_PHONE_LABEL}» düzgün deyil: yalnız rəqəmlər yazın, məsələn +994 50 123 45 67`;
      }
    }
    if (release) {
      if (!purposes.length) found["purposes"] = "Məqsəd / Təyinatdan ən azı birini seçin";
      if (purposes.includes("other") && !purposeOther.trim()) found["purposeOther"] = "«Digər» seçilib: ətraflı izah yazın";
      for (const [key, who, label] of [["chief", chief, SIGNER_ROLES.chief], ["handover", handover, SIGNER_ROLES.handover]] as const) {
        if (lockedByCentral && (key === "chief" || !central?.pickHandover)) continue;
        if (!who.name.trim()) found[`${key}.name`] = REQUIRED(`${label} — Ad və Soyad`);
      }
    } else if (!obligation) found["obligation"] = "Öhdəliyi oxuyub təsdiq etmədən forma yekunlaşdırıla bilməz";
    rows.forEach((r, i) => {
      if (!r.name.trim()) found[`items.${i}.name`] = "Malın adı mütləqdir";
      const q = r.quantity.trim().replace(",", ".");
      if (!q) found[`items.${i}.quantity`] = "Miqdar mütləqdir";
      else if (!/^\d{1,10}(\.\d{1,3})?$/.test(q) || Number(q) <= 0) found[`items.${i}.quantity`] = "Miqdar sıfırdan böyük ədəd olmalıdır";
      if (!r.unit.trim()) found[`items.${i}.unit`] = "Ölçü vahidi mütləqdir";
    });
    setLocalErrors(found);
    if (Object.keys(found).length) return;
    onSubmit({
      area: lockedArea ? central!.area : area, purposes, purposeOther: purposes.includes("other") ? purposeOther : "", obligation: type === "declaration" ? obligation : undefined,
      items: rows.map((r) => ({ name: r.name, quantity: r.quantity, unit: r.unit, note: r.note, ...(release ? {} : { serial: r.serial }) })),
      organization, responsible, contactPhone, plate, ...(central?.staff && release ? { destination: destination.trim() } : {}),
      ...(!release ? { driverName, driverPhone } : {}),
      ...(release ? {
        returnDeclarationNo: purposes.includes("return") ? returnNo : "",
        chief: lockedByCentral ? { ...chief, name: central!.chiefName } : chief,
        handover: lockedByCentral && !central!.pickHandover ? { ...handover, name: central!.handoverName ?? "" } : handover,
      } : {}),
    });
  };
  const toggle = (id: string) => { setPurposes((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); clear("purposes"); };
  const itemsError = errors["items"];
  const maxRows = RELEASE_ITEMS_MAX;

  const areaLine = (
    <Line label={DOCUMENT_AREA_LABEL[type]} required error={errors["area"]} testId="error-area">
      {lockedArea ? <div className="py-1.5 text-[15px] font-semibold" data-testid="text-area-locked">{central!.area}</div> : <SuggestInput value={area} onChange={(v, corrected) => { setArea(corrected ? v : words(v)); clear("area"); }} suggestUrl={suggestUrl} field="area" disabled={busy} capitalize maxLength={200}
        className={inputClass(errors["area"])} testId="area" ariaInvalid={!!errors["area"]} />}
    </Line>
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-2.5" data-testid="bot-document-form">
      <div className="sb-card px-4 py-2.5 sm:px-5">
        <h1 className="text-[17px] font-bold text-[#0b1f3a]" data-testid="text-document-title">{DOCUMENT_TITLES[type]}</h1>
        <p className="mt-0.5 text-[12.5px] text-[#4b6078]" data-testid="text-document-subtitle">{release ? RELEASE_ACT_SUBTITLE : DECLARATION_SUBTITLE}</p>
        <p className="mt-0.5 text-[12.5px] text-[#657990]">Ulduzla (<span className="text-[#c0392b]">*</span>) işarələnmiş sahələr mütləq doldurulmalıdır.</p>
      </div>

      <Card title={release ? "1. ÜMUMİ MƏLUMATLAR" : "1. BƏYAN EDƏN TƏRƏFİN VƏ GİRİŞİN MƏLUMATLARI"}>
        {!release && areaLine}
        <Line label={release ? RELEASE_ORGANIZATION_LABEL : DECLARATION_ORGANIZATION_LABEL} required error={errors["organization"]} testId="error-organization">
          <input type="text" value={organization} maxLength={200} disabled={busy} autoComplete="off" className={inputClass(errors["organization"])} {...writing("company")} data-testid="input-organization" aria-invalid={!!errors["organization"]}
            onChange={(e) => { setOrganization(e.target.value); clear("organization"); }} />
        </Line>
        <Line label={DOCUMENT_RESPONSIBLE_LABEL[type]} required error={errors["responsible"]} testId="error-responsible">
          <input type="text" value={responsible} maxLength={100} disabled={busy} autoComplete="off" autoCapitalize="words" placeholder="Ad və soyad" className={inputClass(errors["responsible"])} {...writing("person")} data-testid="input-responsible" aria-invalid={!!errors["responsible"]}
            onChange={(e) => { setResponsible(words(e.target.value)); clear("responsible"); }} />
        </Line>
        <Line label={release ? RELEASE_PHONE_LABEL : "Əlaqə nömrəsi"} required error={errors["contactPhone"]} testId="error-contactPhone">
          <input type="tel" inputMode="tel" value={contactPhone} maxLength={30} disabled={busy} autoComplete="off" placeholder="+994 50 123 45 67" className={inputClass(errors["contactPhone"])} data-testid="input-contactPhone" aria-invalid={!!errors["contactPhone"]}
            onChange={(e) => { setContactPhone(e.target.value); clear("contactPhone"); }} />
        </Line>
        {!release && (
          <>
            <Line label={DRIVER_NAME_LABEL} required error={errors["driverName"]} testId="error-driverName">
              <input type="text" value={driverName} maxLength={100} disabled={busy} autoComplete="off" autoCapitalize="words" placeholder="Ad və soyad" className={inputClass(errors["driverName"])} {...writing("person")} data-testid="input-driverName" aria-invalid={!!errors["driverName"]}
                onChange={(e) => { setDriverName(words(e.target.value)); clear("driverName"); }} />
            </Line>
            <Line label="Əlaqə nömrəsi (sürücü)" required error={errors["driverPhone"]} testId="error-driverPhone">
              <input type="tel" inputMode="tel" value={driverPhone} maxLength={30} disabled={busy} autoComplete="off" placeholder="+994 50 123 45 67" className={inputClass(errors["driverPhone"])} data-testid="input-driverPhone" aria-invalid={!!errors["driverPhone"]}
                onChange={(e) => { setDriverPhone(e.target.value); clear("driverPhone"); }} />
            </Line>
          </>
        )}
        {release && areaLine}
        {release && central?.staff && <Line label="Malın göndərildiyi yer" required error={errors["destination"]} testId="error-destination"><select value={customDestination ? "__other" : destination} disabled={busy} className={`sb-choice-native ${inputClass(errors["destination"])}`} data-testid="select-destination" onChange={e => { const v = e.target.value; setCustomDestination(v === "__other"); setDestination(v === "__other" ? "" : v); clear("destination"); }}><option value="">Göndərilən yeri seçin</option>{destinations.map(p => <option key={p} value={p}>{p}</option>)}<option value="__other">Digər — əl ilə yaz</option></select>{customDestination && <input value={destination} maxLength={200} disabled={busy} onChange={e => { setDestination(e.target.value); clear("destination"); }} className={inputClass(errors["destination"])} {...writing("place")} data-testid="input-destination" placeholder="Göndərilən yeri yazın"/>}</Line>}
        <Line label={RELEASE_PLATE_LABEL} required error={errors["plate"]} testId="error-plate">
          <input type="text" value={plate} maxLength={30} disabled={busy} autoComplete="off" autoCapitalize="characters" placeholder="10 AA 123" className={inputClass(errors["plate"])} data-writing-off="" data-testid="input-plate" aria-invalid={!!errors["plate"]}
            onChange={(e) => { setPlate(e.target.value.toUpperCase()); clear("plate"); }} />
        </Line>
      </Card>

      {release ? (
        <Card title="2. ÇIXARIŞ MƏQSƏDİ" testId="card-purposes">
          <div className="grid gap-1 sm:grid-cols-2">
            {RELEASE_PURPOSES.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-2 text-[14.5px]">
                <input type="checkbox" checked={purposes.includes(p.id)} disabled={busy} onChange={() => toggle(p.id)} className="mt-1 h-[18px] w-[18px] shrink-0 accent-[#007be3]" data-testid={`check-purpose-${p.id}`} />
                <span>{p.label}</span>
              </label>
            ))}
          </div>
          {purposes.includes("return") && (
            <div className="mt-2">
              <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">{RETURN_DECLARATION_LABEL}</label>
              <input type="text" value={returnNo} maxLength={60} disabled={busy} autoComplete="off" className={inputClass(errors["returnDeclarationNo"])} data-writing-off="" data-testid="input-return-declaration"
                onChange={(e) => { setReturnNo(e.target.value); clear("returnDeclarationNo"); }} />
              {errors["returnDeclarationNo"] && <p role="alert" className="mt-1 text-[12.5px] text-[#c0392b]" data-testid="error-returnDeclarationNo">{errors["returnDeclarationNo"]}</p>}
            </div>
          )}
          {purposes.includes("other") && (
            <div className="mt-2">
              <textarea rows={3} maxLength={500} value={purposeOther} disabled={busy} placeholder="Ətraflı izah yazın" className={inputClass(errors["purposeOther"])} {...writing("text")} data-testid="input-purpose-other"
                onChange={(e) => { setPurposeOther(e.target.value); clear("purposeOther"); }} />
              {errors["purposeOther"] && <p role="alert" className="mt-1 text-[12.5px] text-[#c0392b]" data-testid="error-purposeOther">{errors["purposeOther"]}</p>}
            </div>
          )}
          {errors["purposes"] && <p role="alert" className="mt-2 text-[12.5px] text-[#c0392b]" data-testid="error-purposes">{errors["purposes"]}</p>}
        </Card>
      ) : null}

      <Card title={release ? "3. ÇIXARILAN MAL-MATERİALLARIN SİYAHISI" : "2. GƏTİRİLƏN MAL-MATERİAL / AVADANLIQ / ŞƏXSİ ƏŞYALARIN SİYAHISI"} testId="card-items">
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={r.id} className="rounded-md border border-[#dbe5f0] bg-[#fafcff] p-2.5" data-testid={`row-item-${i}`}>
              <div className="mb-1 flex items-center justify-between">
                <b className="text-[13px] text-[#30465f]">№ {i + 1}</b>
                <button type="button" disabled={busy || rows.length === 1} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12.5px] text-[#a4413a] disabled:opacity-40" aria-label={`${i + 1}-ci sətri sil`} data-testid={`button-remove-item-${i}`}>
                  <Trash2 size={15} /> Sil
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 sm:grid-cols-[1fr_110px_150px]">
                <div className="col-span-2 sm:col-span-1">
                  <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">{release ? "Malın/Avadanlığın Adı və Markası" : "Malın / Alətin Adı və Markası"} <span className="text-[#c0392b]">*</span></label>
                  <SuggestInput value={r.name} onChange={(v) => patchRow(r.id, { name: v }, [`items.${i}.name`, "items"])} suggestUrl={suggestUrl} field="item" disabled={busy} maxLength={200}
                    className={inputClass(errors[`items.${i}.name`])} testId={`item-name-${i}`} ariaInvalid={!!errors[`items.${i}.name`]} />
                  {errors[`items.${i}.name`] && <p role="alert" className="mt-1 text-[12px] text-[#c0392b]" data-testid={`error-item-name-${i}`}>{errors[`items.${i}.name`]}</p>}
                </div>
                <div>
                  <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">Miqdarı <span className="text-[#c0392b]">*</span></label>
                  <input type="text" inputMode="decimal" value={r.quantity} maxLength={14} disabled={busy} className={inputClass(errors[`items.${i}.quantity`])} data-testid={`input-item-quantity-${i}`}
                    onChange={(e) => patchRow(r.id, { quantity: e.target.value }, [`items.${i}.quantity`])} />
                  {errors[`items.${i}.quantity`] && <p role="alert" className="mt-1 text-[12px] text-[#c0392b]" data-testid={`error-item-quantity-${i}`}>{errors[`items.${i}.quantity`]}</p>}
                </div>
                <div>
                  <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">Ölçü vahidi <span className="text-[#c0392b]">*</span></label>
                  <SuggestInput value={r.unit} onChange={(v) => patchRow(r.id, { unit: v }, [`items.${i}.unit`])} suggestUrl={suggestUrl} field="unit" disabled={busy} maxLength={30}
                    className={inputClass(errors[`items.${i}.unit`])} testId={`item-unit-${i}`} ariaInvalid={!!errors[`items.${i}.unit`]} />
                  {errors[`items.${i}.unit`] && <p role="alert" className="mt-1 text-[12px] text-[#c0392b]" data-testid={`error-item-unit-${i}`}>{errors[`items.${i}.unit`]}</p>}
                </div>
              </div>
              {!release && (
                <div className="mt-1.5">
                  <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">{SERIAL_LABEL}</label>
                  <input type="text" value={r.serial} maxLength={100} disabled={busy} className={inputClass(errors[`items.${i}.serial`])} data-writing-off="" data-testid={`input-item-serial-${i}`}
                    onChange={(e) => patchRow(r.id, { serial: e.target.value }, [`items.${i}.serial`])} />
                  {errors[`items.${i}.serial`] && <p role="alert" className="mt-1 text-[12px] text-[#c0392b]" data-testid={`error-item-serial-${i}`}>{errors[`items.${i}.serial`]}</p>}
                </div>
              )}
              <div className="mt-1.5">
                <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">Qeyd (əgər varsa)</label>
                <input {...writing("text")} type="text" value={r.note} maxLength={300} disabled={busy} className={inputClass(errors[`items.${i}.note`])} data-testid={`input-item-note-${i}`}
                  onChange={(e) => patchRow(r.id, { note: e.target.value }, [`items.${i}.note`])} />
              </div>
            </div>
          ))}
        </div>
        {itemsError && <p role="alert" className="mt-2 text-[12.5px] text-[#c0392b]" data-testid="error-items">{itemsError}</p>}
        <button type="button" disabled={busy || rows.length >= maxRows} onClick={() => { setRows((all) => [...all, blank()]); clear("items"); }}
          className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-[#007be3] px-3.5 py-1.5 text-[14px] font-semibold text-[#007be3] disabled:opacity-50" data-testid="button-add-item">
          <Plus size={16} /> Çeşid əlavə et
        </button>
        <p className="mt-1.5 text-[12px] text-[#657990]">Cədvəldə ən çoxu {RELEASE_ITEMS_MAX} sətir ola bilər.</p>
      </Card>

      {!release && (
        <Card title="3. BƏYAN EDƏNİN ÖHDƏLİYİ" testId="card-obligation">
          <p className="text-[14px] leading-[1.55] text-[#30465f]" data-testid="text-obligation">{DECLARATION_OBLIGATION}</p>
          <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-[14.5px] font-semibold">
            <input type="checkbox" checked={obligation} disabled={busy} onChange={(e) => { setObligation(e.target.checked); clear("obligation"); }} className="mt-1 h-[18px] w-[18px] shrink-0 accent-[#007be3]" data-testid="check-obligation" />
            <span>{DECLARATION_CONFIRM_LABEL} <span className="text-[#c0392b]" aria-hidden>*</span></span>
          </label>
          {errors["obligation"] && <p role="alert" className="mt-2 text-[12.5px] text-[#c0392b]" data-testid="error-obligation">{errors["obligation"]}</p>}
        </Card>
      )}

      {release && (
        <Card title={`4. ${SIGNATURES_TITLE}`} testId="card-signers">
          <p className="mb-1 text-[12.5px] text-[#657990]">
            Ad və soyadı siyahıdan seçin. Şəxsin imzası, təşkilatı, əlaqə nömrəsi və akt yaranan tarix/saat sənədə özü yazılır.
          </p>
          {([["chief", SIGNER_ROLES.chief, chief, setChief], ["handover", SIGNER_ROLES.handover, handover, setHandover]] as const).map(([key, label, who, set]) => (
            <div key={key} className="mt-2 rounded-md border border-[#dbe5f0] bg-[#fafcff] p-2.5" data-testid={`signer-${key}`}>
              <b className="text-[13px] text-[#30465f]">{label}</b>
              <div className="mt-1.5">
                <label className="mb-0.5 block text-[12px] font-semibold text-[#4b6078]">Ad və Soyad <span className="text-[#c0392b]">*</span></label>
                {lockedByCentral && (key === "chief" || !central?.pickHandover) ? (
                  <div className="py-1.5 text-[15px] font-semibold" data-testid={`text-${key}-locked`}>{key === "chief" ? central!.chiefName : central!.handoverName}</div>
                ) : <SuggestInput value={who.name} onChange={(v) => { set({ ...who, name: words(v) }); clear(`${key}.name`); }} suggestUrl={suggestUrl} field={key === "handover" && central?.pickHandover ? "handover" : "signer"} disabled={busy} capitalize maxLength={100}
                  className={inputClass(errors[`${key}.name`])} testId={`input-${key}-name`} ariaInvalid={!!errors[`${key}.name`]} />}
                {errors[`${key}.name`] && <p role="alert" className="mt-1 text-[12px] text-[#c0392b]" data-testid={`error-${key}-name`}>{errors[`${key}.name`]}</p>}
              </div>
            </div>
          ))}
        </Card>
      )}

      <div className="sb-card bg-[#fafcff] px-4 py-3 sm:px-5">
        {formError && <p role="alert" className="mb-2 text-[13px] text-[#c0392b]" data-testid="bot-form-error">{formError}</p>}
        {Object.values(errors).some(Boolean) && !formError && <p role="alert" className="mb-2 text-[13px] text-[#c0392b]" data-testid="bot-form-summary-error">Qırmızı ilə işarələnmiş sahələri düzəldin. Yazdıqlarınız saxlanılıb.</p>}
        <button type="submit" disabled={busy} className="w-full rounded-md bg-[#007be3] px-5 py-2.5 text-[15px] font-semibold text-white disabled:opacity-60 sm:w-auto" data-testid="button-bot-form-save">
          {busy ? "Saxlanılır…" : "Cavabı saxla"}
        </button>
      </div>
    </form>
  );
}
