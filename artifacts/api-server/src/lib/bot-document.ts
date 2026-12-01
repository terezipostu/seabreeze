import type { BotDocument, BotDocumentItem, BotDocumentSigner, BotRequestRow, BotRequestType } from "@workspace/db";
import { pdfLine } from "./bot-send";
import { approverButtonId, botButtonId, capitalizeWords, managerButtonId } from "./bot-messages";
import type { BotReply } from "./bot-transport";

/**
 * The two electronic forms: «Buraxılış aktı» («MAL-MATERİAL BURAXILIŞ AKTI», the form of 26.11.2026 that replaced the earlier one)
 * and «Giriş Bəyannaməsi» (the form of 28.11.2026 that replaced «Şəxsi Malın Giriş Deklarasiyası»). Each needs at least TWO photos (the car and the load): after the second the bot sends the form link once; more photos join the request.
 */
export type DocumentType = Exclude<BotRequestType, "regular">;
export const isDocumentType = (type: BotRequestType): type is DocumentType => type !== "regular";
/** «Buraxılış aktı» and «Rəhbərliyin buraxılış aktı» are one form and one PDF layout; only the title, the number series and the approvals differ. */
export const isReleaseLike = (type: BotRequestType): boolean => type === "release_act" || type === "leadership_act";
/** The direction is a fact of the document: goods are released from the area, personal goods are declared at the entry. */
export const documentDirection = (type: DocumentType): "entry" | "exit" => (type === "declaration" ? "entry" : "exit");

export const DOCUMENT_TITLES: Record<DocumentType, string> = {
  release_act: "MAL-MATERİAL BURAXILIŞ AKTI",
  leadership_act: "ƏRAZİ ÜZRƏ MAL-MATERİAL BURAXILIŞ AKTI",
  declaration: "GİRİŞ BƏYANNAMƏSİ",
};
export const RELEASE_ACT_SUBTITLE = "Ərazidən / Anbardan çıxarılan mal və avadanlıqlar üçün vahid qeydiyyat sənədi";
export const DECLARATION_SUBTITLE = "Əraziyə / Obyektə gətirilən mal-material və şəxsi əşyalar üçün qeydiyyat sənədi";
export const DOCUMENT_SUBTITLES: Record<DocumentType, string> = { release_act: RELEASE_ACT_SUBTITLE, leadership_act: RELEASE_ACT_SUBTITLE, declaration: DECLARATION_SUBTITLE };
/** The rows of the paper originals; the printed form is padded to this many lines. */
export const DOCUMENT_PAPER_ROWS: Record<DocumentType, number> = { release_act: 12, leadership_act: 12, declaration: 12 };
export const DOCUMENT_ID_LABEL: Record<DocumentType, string> = { release_act: "Aktın nömrəsi", leadership_act: "Aktın nömrəsi", declaration: "Bəyannamənin nömrəsi" };
export const DOCUMENT_AREA_LABEL: Record<DocumentType, string> = { release_act: "Malın çıxarıldığı ərazi", leadership_act: "Malın çıxarıldığı ərazi", declaration: "Daxil olunan ərazi" };
export const DOCUMENT_RESPONSIBLE_LABEL: Record<DocumentType, string> = { release_act: "Malı çıxaran şəxsin ad, soyadı", leadership_act: "Malı çıxaran şəxsin ad, soyadı", declaration: "Malı bəyan edən şəxsin ad, soyadı" };
export const ORGANIZATION_LABEL = "Təşkilatın adı";
/** The labels of the release act's general block (the form of 26.11.2026). */
export const RELEASE_ORGANIZATION_LABEL = "Malın göndərildiyi təşkilatın adı";
export const CONTACT_PHONE_LABEL = "Malı çıxaran şəxsin əlaqə nömrəsi";
export const PLATE_LABEL = "Nəqliyyat vasitəsinin nömrəsi";
/** The labels of the Giriş Bəyannaməsi's first block (the paper says «Əlaqə nömrəsi» twice; the error texts tell the two apart). */
export const DECLARATION_ORGANIZATION_LABEL = "Göndərən təşkilatın adı";
export const DECLARATION_PHONE_LABEL = "Malı bəyan edən şəxsin əlaqə nömrəsi";
export const DRIVER_NAME_LABEL = "Sürücünün adı, soyadı";
export const DRIVER_PHONE_LABEL = "Sürücünün əlaqə nömrəsi";
export const SERIAL_LABEL = "Seriya № / Fərqli əlamət";
export const RETURN_DECLARATION_LABEL = "Giriş bəyannaməsi №";
export const DECLARATION_OBLIGATION =
  "Bəyan edirəm ki, yuxarıdakı cədvəldə göstərilən mal, avadanlıq və ya alətlər şirkətə (obyektə) məxsus deyil, şəxsi mülkiyyətimdədir və ya təmsil etdiyim təşkilatın nəzarətindədir. Bu əşyaların əraziyə daxil olmasına icazə verilməsini xahiş edirəm. Ərazidən geri çıxarılarkən bu bəyannamənin nömrəsinə istinad edilməklə müvafiq Mal-Material Buraxılış Aktı əsasında qeydiyyatdan keçəcəyəm.";
export const DECLARATION_CONFIRM_LABEL = "Öhdəliyi oxudum və təsdiq edirəm.";

/** The purposes of the act in the order of the paper form (the ones the form offers). */
export const RELEASE_PURPOSES = [
  { id: "internal", label: "Daxili yerdəyişmə (digər sahəyə / anbara)" },
  { id: "sale", label: "Satış məqsədilə çıxarılır" },
  { id: "contractor", label: "Podratçıya / İcarəçiyə təhvil verilir" },
  { id: "personal_tool", label: "Şəxsi əl aləti / avadanlığı (işçiyə məxsus)" },
  { id: "repair", label: "Təmirə / Texniki baxışa göndərilir" },
  { id: "damaged", label: "Zərər görmüş / istismara yararsız mal" },
  { id: "return", label: "Geri qaytarılır (Giriş bəyannaməsi №: ____)" },
  { id: "other", label: "Digər: ____" },
] as const;
const PURPOSE_IDS: Set<string> = new Set(RELEASE_PURPOSES.map((p) => p.id));
/** Choices of the earlier act, still shown on the acts that were made with them (the form no longer offers them). */
const LEGACY_PURPOSES = [
  { id: "surplus", label: "Artıq qalan mal / ehtiyat material" },
  { id: "tenant", label: "İcarəçiyə təhvil verilir" },
  { id: "rented", label: "İcarəyə verilmiş avadanlıq" },
] as const;
/** The two rows of the signature block («4. TƏSDİQ VƏ İMZALAR»). */
export const SIGNER_ROLES = { chief: "Sahə rəisi / Baş anbardar", handover: "Malı təhvil verən / Anbardar" } as const;
export const RELEASE_ITEMS_MAX = 12;

export const DOCUMENT_LIMITS = { area: 200, responsible: 100, organization: 200, contactPhone: 30, purposeOther: 500, itemName: 200, unit: 30, note: 300, serial: 100, items: RELEASE_ITEMS_MAX, releaseItems: RELEASE_ITEMS_MAX, plate: 30, returnDeclarationNo: 60, quantity: 1_000_000_000 };

export type DocumentErrors = Record<string, string>;
const REQUIRED = (label: string) => `«${label}» sahəsi mütləq doldurulmalıdır`;
const TOO_LONG = (label: string, max: number) => `«${label}» sahəsi ${max} simvoldan uzun ola bilməz`;

/** «1,5» and «1.5» are both read; anything that is not a plain positive number is refused. */
export function parseQuantity(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replace(",", ".") : "";
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(text)) return null;
  const n = Number(text);
  return n > 0 && n <= DOCUMENT_LIMITS.quantity ? n : null;
}
export const formatQuantity = (n: number) => String(n).replace(".", ",");
const validPhone = (value: string) => /^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length >= 7 && value.replace(/\D/g, "").length <= 15;
const PHONE_INVALID = (label: string) => `«${label}» düzgün deyil: yalnız rəqəmlər yazın, məsələn +994 50 123 45 67`;
const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/**
 * Checks what the form sent. Names of people and places get a capital at the start of every word (i → İ, ı → I).
 * Returns every wrong field at once; nothing is kept on a failure (the form still holds what was typed).
 */
export function validateDocument(type: DocumentType, body: unknown, previousAcceptedAt: string | null, now = new Date()): { document: BotDocument } | { errors: DocumentErrors } {
  const given = body !== null && typeof body === "object" ? body as Record<string, unknown> : {};
  const errors: DocumentErrors = {};
  const area = capitalizeWords(text(given["area"]));
  if (!area) errors["area"] = REQUIRED(DOCUMENT_AREA_LABEL[type]);
  else if (area.length > DOCUMENT_LIMITS.area) errors["area"] = TOO_LONG(DOCUMENT_AREA_LABEL[type], DOCUMENT_LIMITS.area);
  const destination = text(given["destination"]);
  if (destination.length > 200) errors["destination"] = TOO_LONG("Malın göndərildiyi yer", 200);
  const responsible = capitalizeWords(text(given["responsible"]));
  if (!responsible) errors["responsible"] = REQUIRED(DOCUMENT_RESPONSIBLE_LABEL[type]);
  else if (responsible.length > DOCUMENT_LIMITS.responsible) errors["responsible"] = TOO_LONG(DOCUMENT_RESPONSIBLE_LABEL[type], DOCUMENT_LIMITS.responsible);

  // A release act is made for somebody else's goods as often as for the sender's own: its organisation, responsible person and contact number are typed.
  let organization = "";
  let contactPhone = "";
  let plate = "";
  let driverName = "";
  let driverPhone = "";
  {
    // Both forms ask for the organisation, the responsible person's contact number and the vehicle number by hand (the goods are often somebody else's).
    const orgLabel = isReleaseLike(type) ? RELEASE_ORGANIZATION_LABEL : DECLARATION_ORGANIZATION_LABEL;
    const phoneLabel = isReleaseLike(type) ? CONTACT_PHONE_LABEL : DECLARATION_PHONE_LABEL;
    organization = text(given["organization"]);
    if (!organization) errors["organization"] = REQUIRED(orgLabel);
    else if (organization.length > DOCUMENT_LIMITS.organization) errors["organization"] = TOO_LONG(orgLabel, DOCUMENT_LIMITS.organization);
    contactPhone = text(given["contactPhone"]);
    if (!contactPhone) errors["contactPhone"] = REQUIRED(phoneLabel);
    else if (!validPhone(contactPhone)) errors["contactPhone"] = PHONE_INVALID(phoneLabel);
    plate = text(given["plate"]).toUpperCase();
    if (!plate) errors["plate"] = REQUIRED(PLATE_LABEL);
    else if (plate.length > DOCUMENT_LIMITS.plate) errors["plate"] = TOO_LONG(PLATE_LABEL, DOCUMENT_LIMITS.plate);
    if (type === "declaration") {
      driverName = capitalizeWords(text(given["driverName"]));
      if (!driverName) errors["driverName"] = REQUIRED(DRIVER_NAME_LABEL);
      else if (driverName.length > DOCUMENT_LIMITS.responsible) errors["driverName"] = TOO_LONG(DRIVER_NAME_LABEL, DOCUMENT_LIMITS.responsible);
      driverPhone = text(given["driverPhone"]);
      if (!driverPhone) errors["driverPhone"] = REQUIRED(DRIVER_PHONE_LABEL);
      else if (!validPhone(driverPhone)) errors["driverPhone"] = PHONE_INVALID(DRIVER_PHONE_LABEL);
    }
  }

  let purposes: string[] = [];
  let purposeOther = "";
  let returnDeclarationNo = "";
  if (isReleaseLike(type)) {
    const raw = Array.isArray(given["purposes"]) ? given["purposes"] : [];
    purposes = RELEASE_PURPOSES.map((p) => p.id).filter((id) => raw.includes(id)); // the order of the paper form, no duplicates, no unknown value
    if (raw.some((id) => typeof id !== "string" || !PURPOSE_IDS.has(id))) errors["purposes"] = "Məqsəd / Təyinat seçimi yanlışdır";
    else if (!purposes.length) errors["purposes"] = "Məqsəd / Təyinatdan ən azı birini seçin";
    if (purposes.includes("other")) {
      purposeOther = text(given["purposeOther"]);
      if (!purposeOther) errors["purposeOther"] = "«Digər» seçilib: ətraflı izah yazın";
      else if (purposeOther.length > DOCUMENT_LIMITS.purposeOther) errors["purposeOther"] = TOO_LONG("Digər", DOCUMENT_LIMITS.purposeOther);
    }
    // Written on the paper only when the load comes back; may stay empty if the number is not known yet.
    if (purposes.includes("return")) {
      returnDeclarationNo = text(given["returnDeclarationNo"]);
      if (returnDeclarationNo.length > DOCUMENT_LIMITS.returnDeclarationNo) errors["returnDeclarationNo"] = TOO_LONG(RETURN_DECLARATION_LABEL, DOCUMENT_LIMITS.returnDeclarationNo);
    }
  }

  const maxItems = DOCUMENT_LIMITS.items;
  const rawItems = Array.isArray(given["items"]) ? given["items"] : [];
  const items: BotDocumentItem[] = [];
  if (!rawItems.length) errors["items"] = "Ən azı bir mal əlavə edin";
  else if (rawItems.length > maxItems) errors["items"] = `Cədvəldə ən çoxu ${maxItems} sətir ola bilər`;
  else rawItems.forEach((raw, i) => {
    const row = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const name = text(row["name"]), unit = text(row["unit"]), note = text(row["note"]), serial = text(row["serial"]);
    const quantity = parseQuantity(row["quantity"]);
    if (!name) errors[`items.${i}.name`] = "Malın adı mütləqdir";
    else if (name.length > DOCUMENT_LIMITS.itemName) errors[`items.${i}.name`] = TOO_LONG("Malın adı", DOCUMENT_LIMITS.itemName);
    if (quantity === null) errors[`items.${i}.quantity`] = text(row["quantity"]) ? "Miqdar sıfırdan böyük ədəd olmalıdır" : "Miqdar mütləqdir";
    if (!unit) errors[`items.${i}.unit`] = "Ölçü vahidi mütləqdir";
    else if (unit.length > DOCUMENT_LIMITS.unit) errors[`items.${i}.unit`] = TOO_LONG("Ölçü vahidi", DOCUMENT_LIMITS.unit);
    if (note.length > DOCUMENT_LIMITS.note) errors[`items.${i}.note`] = TOO_LONG("Qeyd", DOCUMENT_LIMITS.note);
    if (type === "declaration" && serial.length > DOCUMENT_LIMITS.serial) errors[`items.${i}.serial`] = TOO_LONG(SERIAL_LABEL, DOCUMENT_LIMITS.serial);
    items.push({ name, quantity: quantity ?? 0, unit, note, ...(type === "declaration" ? { serial } : {}) });
  });

  // 26.11.2026: nothing is written by hand on an electronic act, so both signature rows need a name; the picture, the contact details and the time are put in from it.
  let chief: BotDocumentSigner | undefined, handover: BotDocumentSigner | undefined;
  if (isReleaseLike(type)) {
    for (const [key, label] of [["chief", SIGNER_ROLES.chief], ["handover", SIGNER_ROLES.handover]] as const) {
      const raw = given[key] !== null && typeof given[key] === "object" ? given[key] as Record<string, unknown> : {};
      const signer: BotDocumentSigner = { name: capitalizeWords(text(raw["name"])), organization: text(raw["organization"]), phone: text(raw["phone"]) };
      if (!signer.name) errors[`${key}.name`] = REQUIRED(`${label} — Ad və Soyad`);
      else if (signer.name.length > DOCUMENT_LIMITS.responsible) errors[`${key}.name`] = TOO_LONG(`${label} — Ad və Soyad`, DOCUMENT_LIMITS.responsible);
      if (signer.organization.length > DOCUMENT_LIMITS.organization) errors[`${key}.organization`] = TOO_LONG(`${label} — Təşkilatın adı`, DOCUMENT_LIMITS.organization);
      if (signer.phone && !validPhone(signer.phone)) errors[`${key}.phone`] = PHONE_INVALID(`${label} — Əlaqə №`);
      if (key === "chief") chief = signer; else handover = signer;
    }
  }
  let obligationAcceptedAt: string | null = null;
  if (type === "declaration") {
    if (given["obligation"] !== true) errors["obligation"] = "Öhdəliyi oxuyub təsdiq etmədən forma yekunlaşdırıla bilməz";
    else obligationAcceptedAt = previousAcceptedAt ?? now.toISOString(); // the first time the box was ticked stays the time of the confirmation
  }
  if (Object.keys(errors).length) return { errors };
  return { document: { area, ...(destination && isReleaseLike(type) ? { destination } : {}), responsible, purposes, purposeOther, items, obligationAcceptedAt, organization, contactPhone, plate, ...(isReleaseLike(type) ? { returnDeclarationNo, chief: chief!, handover: handover! } : { driverName, driverPhone }) } };
}

/** Whether a stored form is whole (checked again when «Əminəm» is pressed). */
export function isCompleteDocument(type: DocumentType, document: BotDocument | null): document is BotDocument {
  if (!document) return false;
  const again = validateDocument(type, { ...document, obligation: document.obligationAcceptedAt !== null }, document.obligationAcceptedAt, new Date());
  return "document" in again;
}

/** A purpose as the act says it: «Digər: …» and «Giriş bəyannaməsi №: …» carry what was typed. */
export function purposeLabel(id: string, document: BotDocument): string {
  const known = [...RELEASE_PURPOSES, ...LEGACY_PURPOSES].find((p) => p.id === id);
  if (id === "other") return `Digər: ${document.purposeOther}`;
  if (id === "return" && document.returnDeclarationNo) return `Geri qaytarılır (${RETURN_DECLARATION_LABEL}: ${document.returnDeclarationNo})`;
  return known?.label ?? id;
}
export const purposeLabels = (document: BotDocument): string[] =>
  [...RELEASE_PURPOSES, ...LEGACY_PURPOSES].filter((p) => document.purposes.includes(p.id)).map((p) => purposeLabel(p.id, document));
export const itemLine = (item: BotDocumentItem) => `${item.name} — ${formatQuantity(item.quantity)} ${item.unit}${item.note ? ` (${item.note})` : ""}`;

/**
 * What an electronic form says in the chat. The data is NOT written out again: the PDF carries it, and only the final approver also
 * gets the photos. Two messages, one per audience:
 *  - the sender after «Cavabı saxla»: one sentence + the PDF (the file is the message's header) + «Bitdi» / «Düzəliş» / «Ləğv et»;
 *  - the Texniki Admin / Departament Müdiri (final approval): the photos as one picture + the number and the secure PDF link + the two buttons.
 */
export const DOCUMENT_ACCEPTED_TEXT = "Məlumatlar qəbul edildi və aidiyyəti şəxslərdən təsdiq gözlənilir.";
export type PdfRef = NonNullable<BotReply["pdf"]>;

export function botDocumentConfirm(token: number, pdf: PdfRef | null = null): BotReply {
  return {
    text: DOCUMENT_ACCEPTED_TEXT,
    buttons: [
      // Only «Bitdi» is shown here; «Əminəm» / «Düzəliş et» / «Ləğv et» follow when it is pressed.
      { id: botButtonId("done", "confirm", token), title: "Bitdi" },
    ],
    ...(pdf ? { pdf } : {}),
  };
}

/**
 * The request at its final approval, for the person who decides it: ONE message with the two photos (the car, the load) as one picture,
 * the organisation of the sender and the secure PDF link; nothing else. WhatsApp carries one header file per message, so the two
 * photos are joined into one picture (the originals stay stored apart). A request without a link goes without that line.
 */
export function managerDocumentMessage(request: BotRequestRow, image: string | undefined, pdfUrl: string | null): BotReply {
  const lines = [`Təşkilatın adı: ${request.document?.organization ?? request.sender.company}`, ...(pdfUrl ? [pdfLine(pdfUrl)] : [])];
  return {
    text: lines.join("\n\n"),
    buttons: [
      { id: managerButtonId(request.id, "approved"), title: "Təsdiqlə" },
      { id: managerButtonId(request.id, "cancelled"), title: "Ləğv et" },
    ],
    ...(image ? { image } : {}),
  };
}

/** The same message for a PRELIMINARY approver (Mərkəzi Anbar acts): the act's name first, the same photos, organisation and PDF link, the buttons answer to him alone. */
export function approverDocumentMessage(request: BotRequestRow, image: string | undefined, pdfUrl: string | null): BotReply {
  const base = managerDocumentMessage(request, image, pdfUrl);
  return {
    ...base,
    text: request.requestType === "leadership_act" && request.centralRelated
      ? `Rəhbərliyin təsdiq edəcəyi mal-material buraxılış aktı\n\nMüraciəti hazırlayan şəxs:\n\n${request.sender.firstName} ${request.sender.lastName}${pdfUrl ? `\n\n${pdfLine(pdfUrl)}` : ""}`
      : `${DOCUMENT_TITLES[request.requestType as DocumentType] ?? "Akt"} — ${request.approvals?.some((a) => a.final) ? "təsdiq" : "ilkin təsdiq"}\n\n${base.text}`,
    buttons: [
      { id: approverButtonId(request.id, "approved"), title: "Təsdiqlə" },
      { id: approverButtonId(request.id, "cancelled"), title: "Ləğv et" },
    ],
  };
}

/** What the request's ordinary columns hold for a document, so the lists, the search and the exports show something meaningful. */
export function centralFinalApprovalMessage(request: BotRequestRow, image: string | undefined, _url: string, reminder = false, recipient = "Rəhbər"): BotReply {
  const chief = request.approvals?.find(a => a.role === "central" && a.step === 1 && a.status === "approved");
  const chiefName = chief?.name ?? request.document?.chief?.name ?? "—";
  const chiefPosition = chief?.position?.trim() || "Baş anbardar";
  return { text: reminder ? `Salam ${recipient} bəy,\n${request.number} nömrəli müraciət hələ də təsdiqinizi gözləyir.` : `Salam ${recipient} bəy,\n\nMərkəzi anbardan çıxışla bağlı müraciət: N${request.number}\n\nMüraciəti edən: ${chiefPosition}, ${chiefName}`, ...(image ? { image } : {}), buttons: [{ id: approverButtonId(request.id, "approved"), title: "Təsdiqlə" }, { id: approverButtonId(request.id, "cancelled"), title: "Ləğv et" }] };
}
export function centralFinalInformation(request: BotRequestRow, _url: string, recipient = "Rəhbər", deciderFirstName?: string): BotReply {
  const name = deciderFirstName?.trim() || request.decidedByName?.trim() || "Rəhbər";
  return { text: `Salam ${recipient} bəy,\n\n${name} bəyin təsdiq etdiyi müraciət: N${request.number}` };
}

export function documentColumns(type: DocumentType, document: BotDocument) {
  return {
    project: document.area,
    destination: document.destination ?? null,
    plate: null,
    material: document.items.map((i) => `${i.name} — ${formatQuantity(i.quantity)} ${i.unit}`).join("; "),
    purpose: isReleaseLike(type) ? purposeLabels(document).join("; ") : null,
  };
}
