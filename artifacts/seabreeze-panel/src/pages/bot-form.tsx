import { writing, isWritingChange, usePanelWriting } from "@/components/sb/writing-assist";
import logo from "@/assets/seabreeze-logo-alpha.png";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useParams } from "wouter";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";
import { isDocumentType, type DocumentType } from "@/lib/bot-document";
import { BotDocumentForm, type CentralForm, type DocumentSender, type StoredDocument } from "./bot-document-form";

/**
 * The form a WhatsApp user opens from the link the bot sends (all five data fields of a request in one card).
 * It is a public page — the link carries a token that belongs to one unfinished request — so it uses neither
 * the panel's session nor its language: it is shown in Azerbaijani, like the bot.
 */
const FIELDS = [
  { key: "project", label: "Haradan", multiline: false, style: "words" },
  { key: "destination", label: "Haraya", multiline: false, style: "words" },
  { key: "material", label: "Materialın adı", multiline: false, style: "none" },
  { key: "plate", label: "Maşın nömrəsi", multiline: false, style: "upper" },
  { key: "purpose", label: "İstifadə məqsədi", multiline: true, style: "none" },
] as const;
type FieldStyle = (typeof FIELDS)[number]["style"];

/** The capitals a field shows while it is typed or pasted into: plate in capitals, places with a capital at every word (i → İ, ı → I). */
function styled(style: FieldStyle, value: string): string {
  if (style === "upper") return value.toUpperCase();
  if (style === "words") return value.replace(/(^|\s)(\S)/gu, (_m, space: string, first: string) => space + first.toLocaleUpperCase("az"));
  return value;
}
type Key = (typeof FIELDS)[number]["key"];
type Values = Record<Key, string>;
const EMPTY: Values = { project: "", material: "", plate: "", destination: "", purpose: "" };
const REQUIRED = (label: string) => `«${label}» sahəsi mütləq doldurulmalıdır`;

type Loaded = { requestType: string; answers: Partial<Values>; photos: number; document: StoredDocument | null; sender: DocumentSender; central: CentralForm | null };
type Phase =
  | { name: "loading" }
  | { name: "gone"; message: string }
  | { name: "form"; photos: number }
  | { name: "document"; type: DocumentType; sender: DocumentSender; document: StoredDocument | null; central: CentralForm | null }
  | { name: "saved"; notified: boolean; whatsappUrl: string | null };

const api = (token: string) => `${import.meta.env.BASE_URL}api/bot/form/${encodeURIComponent(token)}`;

export default function BotForm() {
  usePanelWriting();
  const { token = "" } = useParams<{ token: string }>();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [docErrors, setDocErrors] = useState<Record<string, string | undefined>>({});

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const response = await fetch(api(token), { headers: { Accept: "application/json" } });
        const body = (await response.json().catch(() => null)) as (Loaded & { error?: string }) | null;
        if (!live) return;
        if (!response.ok || !body) return setPhase({ name: "gone", message: body?.error ?? "Keçid açılmadı. Bir az sonra yenidən cəhd edin." });
        if (isDocumentType(body.requestType)) return setPhase({ name: "document", type: body.requestType, sender: body.sender, document: body.document, central: body.central ?? null });
        setValues({ ...EMPTY, ...body.answers });
        setPhase({ name: "form", photos: body.photos });
      } catch {
        if (live) setPhase({ name: "gone", message: "Serverlə əlaqə yoxdur. Bir az sonra yenidən cəhd edin." });
      }
    })();
    return () => { live = false; };
  }, [token]);

  const send = async (payload: unknown, isDocument: boolean) => {
    setFormError(null);
    setBusy(true);
    try {
      const response = await fetch(api(token), {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => null)) as { error?: string; fields?: Record<string, string>; notified?: boolean; whatsappUrl?: string | null } | null;
      if (response.ok) {
        const whatsappUrl = typeof body?.whatsappUrl === "string" && /^https:\/\/wa\.me\/\d{8,15}$/.test(body.whatsappUrl) ? body.whatsappUrl : null;
        setPhase({ name: "saved", notified: body?.notified !== false, whatsappUrl });
        return;
      }
      // Whatever was typed stays where it is; the answer says which field is wrong.
      if (body?.fields && Object.keys(body.fields).length) {
        if (isDocument) setDocErrors(body.fields);
        else setErrors(body.fields as Partial<Record<Key, string>>);
      }
      if (response.status === 404 || response.status === 410) return setPhase({ name: "gone", message: body?.error ?? "Bu keçid köhnəlib." });
      setFormError(body?.error ?? "Cavablar saxlanmadı. Yenidən cəhd edin.");
    } catch {
      setFormError("Serverlə əlaqə yoxdur. Yazdıqlarınız saxlanıb — yenidən cəhd edin.");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const missing: Partial<Record<Key, string>> = {};
    for (const f of FIELDS) if (!values[f.key].trim()) missing[f.key] = REQUIRED(f.label);
    setErrors(missing);
    if (Object.keys(missing).length) return;
    void send(values, false);
  };

  // Saved: go back to the bot's chat at once. If the browser blocks it, the button below does the same.
  const returnUrl = phase.name === "saved" ? phase.whatsappUrl : null;
  useEffect(() => {
    if (returnUrl) window.location.assign(returnUrl);
  }, [returnUrl]);

  const shell = (children: ReactNode) => (
    <main className="min-h-[100dvh] bg-[#F3F7FC] px-3 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-[760px]">
        <img src={logo} alt="SeaBreeze Construction" className="mx-auto mb-5 h-12 w-auto" />
        {children}
      </div>
    </main>
  );

  if (phase.name === "loading") {
    return shell(<div className="flex justify-center py-16 text-[#657990]" data-testid="bot-form-loading"><Loader2 className="animate-spin" /></div>);
  }
  if (phase.name === "gone") {
    return shell(
      <div className="sb-card flex items-start gap-3 p-6" data-testid="bot-form-gone">
        <TriangleAlert className="mt-0.5 shrink-0 text-[#a4413a]" size={20} />
        <div>
          <b className="text-[15px]">Forma açılmır</b>
          <p className="mt-1 text-[13px] text-[#4b6078]">{phase.message}</p>
          <p className="mt-2 text-[13px] text-[#4b6078]">WhatsApp-da botdan yeni keçid istəmək üçün istənilən mesaj yazın.</p>
        </div>
      </div>,
    );
  }
  if (phase.name === "saved") {
    return shell(
      <div className="sb-card flex items-start gap-3 p-6" data-testid="bot-form-saved">
        <CheckCircle2 className="mt-0.5 shrink-0 text-[#26775e]" size={20} />
        <div>
          <b className="text-[15px]">Cavablar saxlanıldı</b>
          <p className="mt-1 text-[13px] text-[#4b6078]">
            {phase.whatsappUrl
              ? "WhatsApp açılır. Açılmasa, aşağıdakı düyməyə basın."
              : "WhatsApp-a qayıdın: cavablarınız orada göstərilir."}
            {" "}Müraciət yalnız oradakı «Bitdi» düyməsinə basanda göndərilir.
          </p>
          {phase.whatsappUrl && (
            <a href={phase.whatsappUrl} className="mt-3 inline-block rounded-md bg-[#26775e] px-5 py-2.5 text-[15px] font-semibold text-white" data-testid="link-bot-form-whatsapp">
              WhatsApp-a qayıt
            </a>
          )}
        </div>
      </div>,
    );
  }

  if (phase.name === "document") {
    return shell(
      <BotDocumentForm
        type={phase.type} central={phase.central} sender={phase.sender} document={phase.document} busy={busy} formError={formError} serverErrors={docErrors} suggestUrl={`${api(token)}/suggest`}
        onSubmit={(payload) => { setDocErrors({}); void send(payload, true); }}
      />,
    );
  }

  return shell(
    <form onSubmit={submit} noValidate className="sb-card overflow-hidden" data-testid="bot-form">
      <div className="border-b border-[#e3ebf4] px-4 py-3 sm:px-6">
        <h1 className="text-[16px] font-bold">Müraciətin məlumatları</h1>
        <p className="mt-0.5 text-[12.5px] text-[#657990]">Bütün sahələr mütləq doldurulmalıdır. {phase.photos} şəkil qəbul edilib.</p>
      </div>
      <div className="divide-y divide-[#eef2f7]">
        {FIELDS.map((f) => {
          const id = `bot-form-${f.key}`;
          const error = errors[f.key];
          const common = {
            ...writing(f.key === "plate" ? undefined : f.key === "destination" ? "place" : f.key === "purpose" ? "text" : f.key),
            id, name: f.key, value: values[f.key], disabled: busy, "aria-invalid": !!error, "aria-describedby": error ? `${id}-error` : undefined,
            onChange: (ev: { target: HTMLInputElement | HTMLTextAreaElement }) => {
              const typed = ev.target.value;
              const shown = isWritingChange(ev.target) ? typed : styled(f.style, typed);
              if (shown !== typed) {
                // Written into the field itself, with the caret kept where it was, so typing in the middle of a text does not jump to its end.
                const caret = ev.target.selectionStart;
                ev.target.value = shown;
                if (caret !== null) ev.target.setSelectionRange(caret, caret);
              }
              setValues((v) => ({ ...v, [f.key]: shown }));
              if (error) setErrors((x) => ({ ...x, [f.key]: undefined }));
            },
            className: `block w-full rounded-md border bg-white px-3 py-2 text-[15px] outline-none focus:border-[#007be3] focus:ring-2 focus:ring-[#007be3]/20 ${error ? "border-[#d9534f]" : "border-[#cdd9e6]"}`,
            "data-testid": `input-${f.key}`,
          };
          return (
            <div key={f.key} className="grid gap-1.5 px-4 py-3.5 sm:grid-cols-[240px_1fr] sm:items-start sm:gap-4 sm:px-6">
              <label htmlFor={id} className="text-[14px] font-semibold text-[#30465f] sm:pt-2">{f.label}</label>
              <div>
                {f.multiline ? <textarea rows={4} maxLength={2000} {...common} /> : <input type="text" maxLength={500} autoComplete="off" autoCapitalize={f.style === "upper" ? "characters" : f.style === "words" ? "words" : "none"} {...common} />}
                {error && <p id={`${id}-error`} role="alert" className="mt-1 text-[12.5px] text-[#c0392b]" data-testid={`error-${f.key}`}>{error}</p>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="border-t border-[#e3ebf4] bg-[#fafcff] px-4 py-3.5 sm:px-6">
        {formError && <p role="alert" className="mb-2 text-[13px] text-[#c0392b]" data-testid="bot-form-error">{formError}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-md bg-[#007be3] px-5 py-2.5 text-[15px] font-semibold text-white disabled:opacity-60 sm:w-auto" data-testid="button-bot-form-save">
          {busy ? "Saxlanılır…" : "Cavabı saxla"}
        </button>
      </div>
    </form>,
  );
}
