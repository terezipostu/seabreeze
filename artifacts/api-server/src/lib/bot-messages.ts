import type { BotAnswers, BotDraftStep, BotNumberKind, BotRequestRow, BotRequestType } from "@workspace/db";
import { formatBakuDateTime } from "./time";
import type { BotReply } from "./bot-transport";

/**
 * The only buttons of the request conversation after the greeting are the three under the summary
 * («Bitdi», «Düzəliş», «Ləğv et»). They carry `<action>:<step>:<draft token>`; a button of an earlier
 * version, of a draft that is gone or of another step is answered with «köhnəlib» and the current prompt.
 * `entry` / `exit` (the greeting) and the typed word «Bitdi» (only under the summary) also work.
 */
export type BotAction = "done" | "edit" | "reset" | "skip" | "sure";
export function botButtonId(action: BotAction, step: BotDraftStep, token: number): string {
  return `${action}:${step}:${token}`;
}
/** Also reads the buttons of earlier versions of the conversation («skip», per-step «done»); they are answered as outdated, never acted on. */
export function parseBotButton(text: string | null): { action: BotAction; step: string; token: number } | null {
  const m = text ? /^(done|edit|reset|skip|sure):([a-z]+):(\d{1,16})$/.exec(text) : null;
  return m ? { action: m[1] as BotAction, step: m[2]!, token: Number(m[3]) } : null;
}

/** An ordinary request has two photos; Giriş Bəyannaməsi and Buraxılış aktı have one (the car). */
export const BOT_MIN_PHOTOS = 2;
/** Every request, an ordinary one or an electronic form, needs at least two photos. */
export const botPhotosNeeded = (_type: BotRequestType): number => BOT_MIN_PHOTOS;
/** An electronic form takes further photos after the two (they join the same request) up to this many; an ordinary request keeps exactly two. */
export const BOT_DOCUMENT_PHOTOS_MAX = 10;
export const botPhotoCap = (type: BotRequestType): number => (type === "regular" ? BOT_MIN_PHOTOS : BOT_DOCUMENT_PHOTOS_MAX);
export const BOT_MIN_PHOTOS_TEXT = "Müraciəti tamamlamaq üçün ən azı 2 şəkil əlavə etməlisiniz.";
export const BOT_STALE_BUTTON = "Bu düymə artıq aktiv deyil.";

/** The data fields of a request, in the order of the form; every one is mandatory. */
export const BOT_QUESTIONS = ["project", "destination", "material", "plate", "purpose"] as const;
export type BotQuestion = (typeof BOT_QUESTIONS)[number];
export const BOT_FIELD_LABELS: Record<BotQuestion, string> = {
  project: "Haradan",
  destination: "Haraya",
  material: "Materialın adı",
  plate: "Maşın nömrəsi",
  purpose: "İstifadə məqsədi",
};
export const BOT_FIELD_MAX: Record<BotQuestion, number> = { project: 500, destination: 500, material: 500, plate: 500, purpose: 2000 };

/** «merkezi anbar» → «Merkezi Anbar»: the first letter of every word, with the Azerbaijani i/İ and ı/I; the rest of the word is left as typed. */
export const capitalizeWords = (value: string): string => value.replace(/(^|\s)(\S)/gu, (_m, space: string, first: string) => space + first.toLocaleUpperCase("az"));
/** A number plate is kept in capitals: «10bb100» → «10BB100». */
export const upperPlate = (value: string): string => value.toUpperCase();
/** What a form answer is stored as: the capitals the form shows, whatever sent it. */
export function tidyAnswer(field: BotQuestion, value: string): string {
  if (field === "plate") return upperPlate(value);
  if (field === "project" || field === "destination") return capitalizeWords(value);
  return value;
}
export const botFieldRequired = (field: BotQuestion) => `«${BOT_FIELD_LABELS[field]}» sahəsi mütləq doldurulmalıdır`;
export const botFieldTooLong = (field: BotQuestion) => `«${BOT_FIELD_LABELS[field]}» sahəsi ${BOT_FIELD_MAX[field]} simvoldan uzun ola bilməz`;
/** The first mandatory field that has no (non-blank) answer, or null when the five are all there. */
export function firstMissingField(answers: BotAnswers): BotQuestion | null {
  return BOT_QUESTIONS.find((q) => !answers[q]?.trim()) ?? null;
}

export const botPhotos = (type: BotRequestType = "regular"): BotReply => ({ text: type === "regular" ? "2 şəkil göndərin." : "Maşının və yükün şəklini göndərin.\nQeyd: Minimum 2 şəkil əlavə edin." });
export const botMinPhotos = (_type: BotRequestType = "regular"): BotReply => ({ text: BOT_MIN_PHOTOS_TEXT });
export const BOT_PHOTOS_FULL: BotReply = { text: "2 şəkil artıq qəbul edilib." };
export const botFormLink = (url: string, lead = ""): BotReply => ({
  text: `${lead ? `${lead} ` : ""}Məlumatları doldurun: ${url}`,
});
/** «Düzəliş et» under the confirmation question: the same form, filled with everything given so far. */
export const botEditLink = (url: string): BotReply => ({ text: `Məlumatlara düzəliş edin: ${url}` });
/** Said when a request ran past its 20 minutes (or a button of one that is gone is pressed after that). */
export const BOT_EXPIRED: BotReply = { text: "Vaxt bitdi. Yeni müraciət yaradın." };

const clip = (value: string, max = 100) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const oneLine = (value: string | undefined, max = 100) => clip((value ?? "").replace(/\s+/g, " ").trim(), max);
/** The summary under the two photos, with the final «Bitdi». The WhatsApp body holds 1024 characters, so long answers are shortened here only. */
export const botConfirm = (token: number, answers: BotAnswers, kind: "entry" | "exit" | null, requestType: BotRequestType = "regular"): BotReply => ({
  text:
    "Məlumatlar qəbul edildi.\n\n" +
    (requestType === "regular" ? "" : `Növ: ${BOT_REQUEST_TYPE_NAMES[requestType]}\n`) +
    `Hərəkət: ${kind === "exit" ? "Çıxış" : "Giriş"}\n` +
    `${BOT_FIELD_LABELS.project}: ${oneLine(answers.project)}\n` +
    `${BOT_FIELD_LABELS.destination}: ${oneLine(answers.destination)}\n` +
    `${BOT_FIELD_LABELS.material}: ${oneLine(answers.material)}\n` +
    `${BOT_FIELD_LABELS.plate}: ${oneLine(answers.plate, 60)}\n` +
    `${BOT_FIELD_LABELS.purpose}: ${oneLine(answers.purpose, 300)}`,
  buttons: [
    { id: botButtonId("done", "confirm", token), title: "Bitdi" },
    { id: botButtonId("edit", "confirm", token), title: "Düzəliş" },
    { id: botButtonId("reset", "confirm", token), title: "Ləğv et" },
  ],
});
/** «Bitdi» only opens this question; nothing is sent until «Əminəm». */
export const BOT_SURE_QUESTION = "Müraciəti göndərməyə əminsiniz?";
export const botSure = (token: number): BotReply => ({
  text: BOT_SURE_QUESTION,
  buttons: [
    { id: botButtonId("sure", "final", token), title: "Əminəm" },
    { id: botButtonId("edit", "final", token), title: "Düzəliş et" },
    { id: botButtonId("reset", "final", token), title: "Ləğv et" },
  ],
});
/** «Əminəm» over an electronic form that is not whole (an older draft, a form saved by something other than the page). */
export const BOT_DOCUMENT_INCOMPLETE = "Müraciət göndərilmədi: forma tam doldurulmayıb.";
export const BOT_CANCELLED_BY_SENDER: BotReply = { text: "Müraciət ləğv edildi." };
export const botIncomplete = (field: BotQuestion) => `Müraciət göndərilmədi: ${botFieldRequired(field)}.`;

/**
 * What each kind of bot number may do. The bot menu and the server both read this one table, and nothing else
 * gives a role the right to decide: only these kinds receive a finished request and may approve or cancel it.
 *   create — makes requests (greeting, entry/exit, two photos, form, «Bitdi»)
 *   decide — receives finished requests with «Təsdiqlə» / «Ləğv et» and may press them
 */
export const BOT_RIGHTS: Partial<Record<BotNumberKind, { create: boolean; decide: boolean }>> = {
  // 26.11.2026: the two kinds that replace all the cancelled ones. `operator` sends receipts only, so it has no entry here.
  request: { create: true, decide: false },
  standard: { create: true, decide: false },
  warehouse: { create: true, decide: false },
  tech_admin: { create: true, decide: true },
  department_head: { create: false, decide: true },
  // 24.11.2026: the field hierarchy makes all four kinds of request; they never decide a general request (only the release acts addressed to them, as a first approval).
  project_lead: { create: true, decide: false },
  field_chief: { create: true, decide: false },
  storekeeper: { create: true, decide: false },
};
export const botCanCreate = (kind: BotNumberKind) => BOT_RIGHTS[kind]?.create === true;
export const botCanDecide = (kind: BotNumberKind) => BOT_RIGHTS[kind]?.decide === true;
export const BOT_DECIDERS = (Object.keys(BOT_RIGHTS) as BotNumberKind[]).filter(botCanDecide);

export const BOT_KIND_NAMES: Partial<Record<BotNumberKind, string>> = { department_head: "Departament Müdiri", tech_admin: "Texniki Admin" };
export const BOT_UNKNOWN: BotReply = { text: "Bu nömrə üçün xidmət əlçatan deyil." };
export const BOT_RECEIPT: BotReply = { text: "Tərəzi qəbzinin şəklini və ya PDF sənədini göndərin." };
/** The four things a request can be. `entry` / `exit` are ordinary requests (the choice is the direction); the other two are document types. */
export const BOT_REQUEST_TYPE_NAMES: Record<Exclude<BotRequestType, "regular">, string> = { declaration: "Giriş Bəyannaməsi", release_act: "Buraxılış aktı", leadership_act: "Rəhbərliyin buraxılış aktı" };
export const BOT_DIRECTION_NAMES = { entry: "Əraziyə giriş", exit: "Ərazidən çıxış" } as const;
export const BOT_KIND_CHOICES = [
  { id: "entry", title: BOT_DIRECTION_NAMES.entry },
  { id: "exit", title: BOT_DIRECTION_NAMES.exit },
  { id: "declaration", title: BOT_REQUEST_TYPE_NAMES.declaration },
  { id: "release_act", title: BOT_REQUEST_TYPE_NAMES.release_act },
];
/** Mərkəzi Anbar staff (28.11.2026) see these two only: no entry, no exit, no declaration. Nobody else is offered «Rəhbərliyin buraxılış aktı». */
export const CENTRAL_KIND_CHOICES = [
  { id: "release_act", title: BOT_REQUEST_TYPE_NAMES.release_act },
  // WhatsApp refuses a list row title longer than 24 characters (the whole message then never leaves): the full name is 26.
  { id: "leadership_act", title: "Rəhbərlik buraxılış aktı" },
];
export type KindChoice = "entry" | "exit" | "declaration" | "release_act" | "leadership_act";
/** What the sender typed or tapped at the greeting: an ordinary direction or one of the document types he is offered. */
export function parseKindChoice(text: string | null, central = false): KindChoice | null {
  const t = text?.trim().toLocaleLowerCase("az");
  if (!t) return null;
  const choices = central ? CENTRAL_KIND_CHOICES : BOT_KIND_CHOICES;
  const typedFull = central && t === BOT_REQUEST_TYPE_NAMES.leadership_act.toLocaleLowerCase("az");
  return typedFull ? "leadership_act" : choices.find((c) => c.id === t || c.title.toLocaleLowerCase("az") === t)?.id as KindChoice | undefined ?? null;
}
export function botGreeting(first: string, last: string, central = false): BotReply {
  return { text: `Salam, ${first} ${last}!`, list: { button: "Müraciətinizi seçin", rows: central ? CENTRAL_KIND_CHOICES : BOT_KIND_CHOICES } };
}

export const requestAcceptedText = (n: number) => `Müraciət göndərildi. №${n}`;
/** Mərkəzi Anbar invoices keep their own wording. */
export const cargoApprovedText = (n: number) => `${n} nömrəli müraciətiniz təsdiq olundu.`;
export const cargoCancelledText = (n: number) => `${n} nömrəli müraciətiniz ləğv olundu.`;
/** The result told to the person who made the request: never names who decided (the name stays in the request's history). */
export const requestApprovedText = (n: number) => `${n} nömrəli müraciətiniz təsdiqləndi.`;
export const requestCancelledText = (n: number) => `${n} nömrəli müraciətiniz ləğv edildi.`;
/** Requests that went through the Mərkəzi Anbar preliminary approvals tell the requester with the request number: «N13 nömrəli müraciətiniz təsdiqləndi.» (never who decided). */
export const centralApprovedText = (n: number) => `N${n} nömrəli müraciətiniz təsdiqləndi.`;
export const centralCancelledText = (n: number) => `N${n} nömrəli müraciətiniz ləğv edildi.`;
/** To the other people who received the request: «№0 müraciət Hüseynov Şirməmməd tərəfindən təsdiqləndi.» A Super Admin leaves no name. */
export const managerDecisionNotice = (n: number, status: "approved" | "cancelled", by: string | null) =>
  `№${n} müraciət ${by ? `${by} tərəfindən ` : ""}${status === "approved" ? "təsdiqləndi" : "ləğv edildi"}.`;

/**
 * The two buttons under a request sent to the Departament Müdiri: `bd:<request id>:ok|no`. They belong to one request;
 * what they do is decided on the server from the request's current status, never from the button.
 */
export type ManagerDecision = "approved" | "cancelled";
export const managerButtonId = (requestId: number, decision: ManagerDecision) => `bd:${requestId}:${decision === "approved" ? "ok" : "no"}`;
export function parseManagerButton(text: string | null): { requestId: number; decision: ManagerDecision } | null {
  const m = text ? /^bd:(\d{1,9}):(ok|no)$/.exec(text) : null;
  return m ? { requestId: Number(m[1]), decision: m[2] === "ok" ? "approved" : "cancelled" } : null;
}
/**
 * The two buttons of a preliminary approval (Mərkəzi Anbar acts): `ap:<request id>:ok|no`. They belong to one request and one person:
 * the server decides from the stored approvals, never from the button.
 */
export const approverButtonId = (requestId: number, decision: ManagerDecision) => `ap:${requestId}:${decision === "approved" ? "ok" : "no"}`;
export function parseApproverButton(text: string | null): { requestId: number; decision: ManagerDecision } | null {
  const m = text ? /^ap:(\d{1,9}):(ok|no)$/.exec(text) : null;
  return m ? { requestId: Number(m[1]), decision: m[2] === "ok" ? "approved" : "cancelled" } : null;
}
export const APPROVER_NOT_YOURS = "Bu müraciət sizin təsdiqinizə göndərilməyib.";
export const APPROVER_ALREADY_ANSWERED = "Bu müraciət üzrə qərarınız artıq qeyd olunub.";
export const APPROVER_SUPERSEDED = "Bu müraciət üzrə təsdiq mərhələsi əvəzedici tərəfindən artıq tamamlanıb.";
export const approverRecorded = (n: number, status: ManagerDecision, waitingForOthers: boolean) =>
  status === "cancelled" ? `№${n} müraciəti ləğv edildi. Müraciət edənə bildiriş göndərilir.`
    : waitingForOthers ? `№${n} müraciəti üzrə təsdiqiniz qeyd olundu. Digər təsdiqlər gözlənilir.` : `№${n} müraciəti üzrə təsdiqiniz qeyd olundu. Müraciət yekun təsdiqə göndərildi.`;
export const approverFinalDone = (n: number) => `№${n} müraciəti üzrə təsdiqiniz qeyd olundu. Müraciət təsdiqləndi, müraciət edənə bildiriş göndərilir.`;
export const managerAlreadyDecided = (n: number, status: "approved" | "cancelled", by: string | null = null) =>
  `№${n} müraciəti üzrə qərar artıq verilib: ${status === "approved" ? "Təsdiqləndi" : "Ləğv edildi"}${by ? ` (${by})` : ""}.`;
export const managerDecisionDone = (n: number, status: "approved" | "cancelled") =>
  `№${n} müraciəti ${status === "approved" ? "təsdiqləndi" : "ləğv edildi"}. Müraciət edənə bildiriş göndərilir.`;
export const MANAGER_REQUEST_GONE = "Bu müraciət tapılmadı.";
export const managerNothingPending = (): BotReply => ({ text: "Hazırda sizin qərarınızı gözləyən müraciət yoxdur." });

/**
 * The template that opens a recipient's 24 hours. It must exist, approved, in WhatsApp Manager under these settings:
 * name `WHATSAPP_REQUEST_TEMPLATE` (default `yeni_muraciet`), language `WHATSAPP_REQUEST_TEMPLATE_LANG` (default `az`),
 * category Utility, body «Yeni müraciət №{{1}} gəldi. Müraciət edən: {{2}}. Təşkilat: {{3}}. Müraciəti görmək və qərar vermək
 * üçün aşağıdakı düyməni basın.» and ONE quick-reply button «Müraciətə bax».
 */
export const BOT_REQUEST_TEMPLATE_TEXT =
  "Yeni müraciət №{{1}} gəldi. Müraciət edən: {{2}}. Təşkilat: {{3}}. Müraciəti görmək və qərar vermək üçün aşağıdakı düyməni basın.";
export function managerRequestTemplate(request: BotRequestRow, buttonPayload: string) {
  // Template parameters cannot hold line breaks; long text is shortened.
  const one = (value: string, max: number) => { const t = value.replace(/\s+/g, " ").trim() || "—"; return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
  return {
    name: process.env["WHATSAPP_REQUEST_TEMPLATE"] || "yeni_muraciet",
    language: process.env["WHATSAPP_REQUEST_TEMPLATE_LANG"] || "az",
    bodyParams: [String(request.number), one(`${request.sender.firstName} ${request.sender.lastName}`, 80), one(request.sender.company, 100)],
    buttonPayload,
  };
}
/** The tap on the template's button: it only opens the 24 hours, so it neither decides nor starts a request. */
export const parseTemplateOpen = (text: string | null) => (text !== null && /^bo:\d{1,9}$/.test(text));

/** The WhatsApp body holds 1024 characters: long answers are shortened here only, the stored request is whole. */
export function managerRequestMessage(request: BotRequestRow): BotReply {
  const one = (value: string | null, max: number) => {
    const text = (value ?? "").replace(/\s+/g, " ").trim() || "—";
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  };
  // The nine lines, in this order, and nothing else: the data of THIS request (the sender's own company, not the recipient's).
  const lines = [
    `Müraciət nömrəsi N${request.number}`,
    `Təşkilatın adı: ${one(request.sender.company, 80)}`,
    `Məsul şəxs: ${one(`${request.sender.firstName} ${request.sender.lastName}`, 80)}`,
    `Təyinat növü: ${request.kind === "entry" ? BOT_DIRECTION_NAMES.entry : BOT_DIRECTION_NAMES.exit}`,
    `Haradan: ${one(request.project, 100)}`,
    `Haraya: ${one(request.destination, 100)}`,
    `Materialın adı: ${one(request.material, 100)}`,
    `Maşın nömrəsi: ${one(request.plate, 60)}`,
    `İstifadə məqsədi: ${one(request.purpose, 300)}`,
  ];
  return {
    text: lines.join("\n").slice(0, 1024),
    buttons: [
      { id: managerButtonId(request.id, "approved"), title: "Təsdiqlə" },
      { id: managerButtonId(request.id, "cancelled"), title: "Ləğv et" },
    ],
  };
}
