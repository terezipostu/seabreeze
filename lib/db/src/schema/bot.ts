import { pgTable, serial, text, integer, boolean, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { warehouseCargoTable } from "./warehouse";

/**
 * Text discriminators deliberately permit future number kinds without enum migrations.
 * `warehouse` — the number of an «Anbar müdiri»: it makes the same requests as a standard number (since 23.11.2026), and its
 *   finished request is shown in Mərkəzi Anbar «Müraciətlər» as well as in Tərəzi (`bot_requests.source_kind = warehouse`).
 * `tech_admin` — the number of a «Texniki Admin»: makes requests like a standard number AND approves / cancels them on WhatsApp.
 * `department_head` — «Departament Müdiri»: receives every finished request on WhatsApp and approves / cancels it there; makes none.
 * `field_chief` (Sahə rəisi), `project_lead` (Layihə rəhbəri), `storekeeper` (Anbardar) — recognised, no bot action defined yet.
 * 25.11.2026: `warehouse` is shown as «Baş anbardar»; `material_coordinator`, `warehouse_inspector`, `work_executor`, `storekeeper_assistant`
 *   and `registration_operator` are registered but have no bot right at all (not in `BOT_RIGHTS`); their numbers are kept switched off.
 * 26.11.2026: only four kinds are offered now — `tech_admin`, `department_head`, `operator` (sends tərəzi receipts, like the old `receipt`)
 *   and `request` (makes requests, decides none). Every other kind is cancelled: it cannot be given any more and the numbers that had it were
 *   moved to `request` (the old `receipt` ones to `operator`) by the start-up step in `bot-kind-retire.ts`.
 */
export type BotNumberKind = "request" | "operator" | "standard" | "receipt" | "warehouse" | "tech_admin" | "department_head" | "field_chief" | "project_lead" | "storekeeper"
  | "material_coordinator" | "warehouse_inspector" | "work_executor" | "storekeeper_assistant" | "registration_operator";
/** What the sender answered to the bot's questions so far; the free note is the only text kept as a message. */
export type BotAnswers = Partial<Record<"project" | "material" | "plate" | "destination" | "purpose" | "note", string>>;
/** `confirm` — the summary with «Bitdi» is shown; `final` — «Bitdi» was pressed and «Müraciəti göndərməyə əminsiniz?» waits for «Əminəm» / «Ləğv et». */
/**
 * `regular` — the two original choices (Əraziyə giriş / Ərazidən çıxış, which are the direction itself);
 * `declaration` — «Giriş Deklarasiyası»; `release_act` — «Buraxılış aktı». The two new types are asked for their direction separately.
 */
export type BotRequestType = "regular" | "declaration" | "release_act" | "leadership_act";
/** One line of the goods table of an electronic form. */
/** `serial` — «Seriya № / Fərqli əlamət» of a Giriş Bəyannaməsi row (28.11.2026); the release act has none. */
export type BotDocumentItem = { name: string; quantity: number; unit: string; note: string; serial?: string };
/**
 * What the electronic form of «Buraxılış aktı» / «Giriş Deklarasiyası» collects. The organisation, the mobile number and the date
 * are not stored here: they come from the sender's registration and the request itself. `purposes` / `purposeOther` belong to
 * the release act only; `obligationAcceptedAt` (an ISO time) to the declaration only.
 */
export type BotDocument = {
  area: string; responsible: string; purposes: string[]; purposeOther: string;
  items: BotDocumentItem[]; obligationAcceptedAt: string | null;
  /** Release act only (25.11.2026): the organisation and the contact number are typed on the form, not taken from the sender's registration; `responsible` is typed too. Older acts have none and show the sender's. */
  organization?: string; contactPhone?: string;
  destination?: string;
  /** Release act only: the two people named on the form's «Təsdiqlər» block, chosen from the registered bot numbers (`numberId` is `bot_numbers.id`). */
  storekeeper?: BotDocumentPerson; fieldChief?: BotDocumentPerson;
  /**
   * Release act of 26.11.2026 («MAL-MATERİAL BURAXILIŞ AKTI»): the vehicle number, the number of the entry declaration of a returned
   * load and the two signature rows (the person's name, organisation and contact number are typed; the signature and time are written by hand on the printed act).
   * Acts made before that have none of these and keep `storekeeper` / `fieldChief` above.
   */
  plate?: string; returnDeclarationNo?: string;
  chief?: BotDocumentSigner; handover?: BotDocumentSigner;
  /**
   * Giriş Bəyannaməsi of 28.11.2026: `organization` is the sending organisation, `responsible` the declarant (typed, no longer the sender's own
   * name), `contactPhone` the declarant's number, and these two the driver. Declarations made before have none of them and show the sender's.
   */
  driverName?: string; driverPhone?: string;
};
export type BotDocumentSigner = { name: string; organization: string; phone: string };
export type BotDocumentPerson = { numberId: number; name: string };
/** Who gives a preliminary approval of a release act: the sender, the Anbardar (`storekeeper`) and the Sahə rəisi (`field_chief`). */
export type BotApprovalRole = "requester" | "storekeeper" | "field_chief" | "central";
/** One preliminary approval of a release act, kept with the person's identity and the time of the decision. */
export type BotApproval = {
  role: BotApprovalRole; numberId: number; name: string; phone: string;
  /** The job title written on the registration at the time the approval was made (older approvals have none). */
  position?: string;
  status: "pending" | "approved" | "cancelled"; decidedAt: string | null;
  /** An internal approver (Mərkəzi Anbar rule): kept in the history only, never shown on the document, the PDF or the panel. */
  hidden?: boolean;
  /**
   * Equal approvers of one stage (the Baş anbardar and his temporary substitute): the first valid decision of the group completes the stage.
   * `superseded` marks a member who was not needed any more because another member of the group decided; it is kept hidden.
   */
  group?: string; superseded?: boolean;
  /** Mərkəzi Anbar staff acts: this approver's «approved» is the FINAL decision (the request is approved and stamped at once). */
  final?: boolean;
  /** Sequential approvers: 1 is asked first, 2 only after 1 approved. Unset = asked together with the others. */
  step?: number;
};
/** `preliminary` — a release act that still waits for its three first approvals (invisible to the panel and the managers); `final` — every other request, and a release act after all three approved. */
export type BotApprovalStage = "preliminary" | "final";
export type BotDraftStep = "kind" | "direction" | "photos" | "form" | "project" | "material" | "plate" | "destination" | "purpose" | "note" | "confirm" | "final";
export type BotSender = { phone: string; firstName: string; lastName: string; position: string; company: string };
export const botNumbersTable = pgTable("bot_numbers", {
  id: serial("id").primaryKey(),
  phone: text("phone").notNull().unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  position: text("position").notNull(),
  company: text("company").notNull(),
  kind: text("kind").$type<BotNumberKind>().notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /** WhatsApp business phone id this person last wrote to: the sender of a later notice (approval, cancellation). */
  phoneId: text("phone_id"),
  /** The last time this number wrote to the bot: free-form messages may be sent to it for 24 hours after that. */
  lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
  /** The Layihə Rəhbəri (`bot_numbers.id` of a `project_lead` number) a Sahə Rəisi / Sahə Anbardarı reports to; null for every other kind. */
  supervisorId: integer("supervisor_id"),
  finalApproval: boolean("final_approval").notNull().default(false),
  generalApproval: boolean("general_approval").notNull().default(false),
  approvalInformation: boolean("approval_information").notNull().default(false),
});
export type BotNumberRow = typeof botNumbersTable.$inferSelect;

export const botDraftsTable = pgTable("bot_drafts", {
  numberId: integer("number_id").primaryKey().references(() => botNumbersTable.id),
  step: text("step").$type<BotDraftStep>().notNull(),
  kind: text("kind").$type<"entry" | "exit">(),
  requestType: text("request_type").$type<BotRequestType>().notNull().default("regular"),
  mediaIds: jsonb("media_ids").$type<number[]>().notNull().default([]),
  answers: jsonb("answers").$type<BotAnswers>().notNull().default({}),
  /** The saved form of a document type (no photos, no five answers). */
  document: jsonb("document").$type<BotDocument>(),
  rawText: text("raw_text").notNull().default(""),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** The summary message (photos + data + «Bitdi») of the saved answers: claimed while it is being sent, stamped once the provider accepted it. A repeated save of the same answers sends no second summary. */
  summaryClaimedAt: timestamp("summary_claimed_at", { withTimezone: true }),
  summarySentAt: timestamp("summary_sent_at", { withTimezone: true }),
});
/** A marker is committed in the same transaction as the message's effects. No message body is retained here. */
export const botMessagesTable = pgTable("bot_messages", {
  id: text("id").primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});
export const botRequestsTable = pgTable("bot_requests", {
  id: serial("id").primaryKey(),
  number: integer("number").notNull().unique(),
  kind: text("kind").$type<"entry" | "exit">().notNull(),
  /** What the sender chose: an ordinary entry/exit request or one of the two document types; `kind` is the direction in every case. */
  requestType: text("request_type").$type<BotRequestType>().notNull().default("regular"),
  /** Which kind of number made the request: a `warehouse` one is listed in Mərkəzi Anbar too. */
  sourceKind: text("source_kind").$type<"standard" | "warehouse">().notNull().default("standard"),
  status: text("status").$type<"pending" | "approved" | "cancelled">().notNull().default("pending"),
  sender: jsonb("sender").$type<BotSender>().notNull(),
  project: text("project"),
  material: text("material"),
  destination: text("destination"),
  purpose: text("purpose"),
  plate: text("plate"),
  /** The whole form of a document type (area, responsible person, purposes, goods table, obligation); null for an ordinary request. */
  document: jsonb("document").$type<BotDocument>(),
  rawText: text("raw_text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decidedByName: text("decided_by_name"),
  /** Where the final decision was made: the panel or the Departament Müdiri's WhatsApp. */
  decidedVia: text("decided_via").$type<"panel" | "whatsapp">(),
  /** The WhatsApp number that decided (only for `decidedVia = whatsapp`). */
  decidedByPhone: text("decided_by_phone"),
  /** Who decided, as an identifier: the bot number (WhatsApp) or the panel user (panel; none for a Super Admin, who leaves no identity). */
  decidedByNumberId: integer("decided_by_number_id"),
  decidedByUserId: integer("decided_by_user_id"),
  approvalStage: text("approval_stage").$type<BotApprovalStage>().notNull().default("final"),
  /** The preliminary approvals of a release act (requester, Anbardar, Sahə rəisi); null for every other request. */
  approvals: jsonb("approvals").$type<BotApproval[]>(),
  /** The number of the paper document: the own series of «Giriş Deklarasiyası» and of «Buraxılış aktı» (1, 2, 3 …, each type counted alone); null for an ordinary request. */
  documentNumber: integer("document_number"),
  /** The bot number (`bot_numbers.id`) that made the request: «my requests» of a panel account are the rows with its number. Older rows are filled from the sender's phone. */
  createdByNumberId: integer("created_by_number_id"),
  /** Made by Mərkəzi Anbar staff or for the area «Mərkəzi Anbar»: listed (read-only) in the Mərkəzi Anbar department «Müraciətlər». */
  centralRelated: boolean("central_related").notNull().default(false),
}, (t) => [
  index("bot_requests_created_by_idx").on(t.createdByNumberId, t.createdAt),
  index("bot_requests_status_date_idx").on(t.status, t.createdAt),
  uniqueIndex("bot_requests_document_number_idx").on(t.requestType, t.documentNumber),
]);
/**
 * The last document number given in each series (`declaration`, `release_act`). It lives apart from the requests so that a number
 * is never handed out twice, even after the requests of a series are deleted (the Tərəzi wipe).
 */
export const botDocumentSeriesTable = pgTable("bot_document_series", {
  requestType: text("request_type").$type<BotRequestType>().primaryKey(),
  lastNumber: integer("last_number").notNull().default(0),
});
/**
 * The names offered by «Malın götürüldüyü ərazi» on the electronic forms (projects / areas): the company's 25 projects and objects,
 * written exactly as the company gave them. A typed name that is not in the list is still accepted but is not added to it.
 */
export const botFormAreasTable = pgTable("bot_form_areas", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
/** The goods offered by «Malın adı» on the electronic forms. Starts with the 30 building materials; names typed on sent forms are added. */
export const botFormItemsTable = pgTable("bot_form_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
/** The units offered by «Ölçü vahidi»: the full name for searching and the short writing that goes into the form and the PDF. */
export const botFormUnitsTable = pgTable("bot_form_units", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  short: text("short").notNull(),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
/**
 * The signature pictures of the people who sign the electronic acts (26.11.2026). A name written in a signature row of the release act
 * is looked up here by `nameKey` (the name in lower case, one space between words); the picture and the contact details are drawn on
 * the PDF automatically. `imageData` is the picture itself, base64 (a few tens of kilobytes), empty until a picture is uploaded.
 */
export const botSignatoriesTable = pgTable("bot_signatories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().unique(),
  organization: text("organization").notNull().default(""),
  phone: text("phone").notNull().default(""),
  imageData: text("image_data"),
  imageMime: text("image_mime"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const botMediaTable = pgTable("bot_media", {
  id: serial("id").primaryKey(),
  messageId: text("message_id").notNull(),
  objectKey: text("object_key").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  caption: text("caption").notNull().default(""),
  sender: jsonb("sender").$type<BotSender>().notNull(),
  archive: boolean("archive").notNull().default(false),
  requestId: integer("request_id").references(() => botRequestsTable.id),
  /** A page of the invoice of a Mərkəzi Anbar cargo. */
  cargoId: integer("cargo_id").references(() => warehouseCargoTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("bot_media_message_idx").on(t.messageId),
  index("bot_media_request_idx").on(t.requestId),
  index("bot_media_cargo_idx").on(t.cargoId),
  index("bot_media_archive_date_idx").on(t.archive, t.createdAt),
]);
export type BotMediaRow = typeof botMediaTable.$inferSelect;
export type BotRequestRow = typeof botRequestsTable.$inferSelect;

/**
 * `manager_request` — the finished request to ONE person who may decide it (one row per such number);
 * `manager_decision` — «№n … tərəfindən təsdiqləndi/ləğv edildi» to ONE other such person who received the request;
 * `requester_decision` — the result to the sender;
 * `approver_request` — a release act that waits for its first approval, to the Anbardar / Sahə rəisi named on it.
 */
export type BotOutboxKind = "manager_request" | "manager_decision" | "requester_decision" | "approver_request" | "central_information" | "central_reminder";
/** `skipped`: the notice became pointless (the request was decided in the panel before it went out). */
export type BotOutboxStatus = "pending" | "waiting" | "sent" | "skipped";
/** Why a notice is not on its way: it is fixed from the panel (numbers) or by the person writing to the bot. */
/** `awaiting_reply`: the recipient's 24 hours are over, the template message was sent; the request itself follows when he answers it. */
export type BotOutboxReason = "no_recipient" | "ambiguous_recipient" | "window_closed" | "awaiting_reply" | "no_phone_id" | "send_failed";
export type BotDelivery = "accepted" | "sent" | "delivered" | "read" | "failed";
/**
 * The durable queue of WhatsApp notices (to the Departament Müdiri when a request is finished, to the sender when it
 * is decided). A row is written in the same transaction as the request / the decision, so the notice survives a
 * restart; one row per request and kind keeps a repeated delivery from sending it twice. The request's own status and
 * this notice's state are separate: a notice that cannot be delivered never undoes a decision.
 */
export const botOutboxTable = pgTable("bot_outbox", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id").notNull().references(() => botRequestsTable.id),
  kind: text("kind").$type<BotOutboxKind>().notNull(),
  status: text("status").$type<BotOutboxStatus>().notNull().default("pending"),
  reason: text("reason").$type<BotOutboxReason>(),
  recipientPhone: text("recipient_phone"),
  /** The recipient's phone for the per-person kinds, '' otherwise (and for a `manager_request` that found nobody yet): with the request and kind it makes a notice unique. */
  recipientKey: text("recipient_key").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  claimedUntil: timestamp("claimed_until", { withTimezone: true }),
  providerMessageId: text("provider_message_id"),
  delivery: text("delivery").$type<BotDelivery>(),
  deliveryError: text("delivery_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  /** When the template message that opens the 24 hours was accepted (once per notice; the request follows the recipient's answer). */
  templateSentAt: timestamp("template_sent_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("bot_outbox_request_kind_idx").on(t.requestId, t.kind, t.recipientKey),
  index("bot_outbox_due_idx").on(t.status, t.nextAttemptAt),
  index("bot_outbox_provider_idx").on(t.providerMessageId),
]);
export type BotOutboxRow = typeof botOutboxTable.$inferSelect;

/**
 * Mərkəzi Anbar staff with a bot number (28.11.2026): the Baş anbardar (`isChief`) and his subordinates (`chiefNumberId` = the chief's bot number).
 * Kept apart from `bot_numbers.supervisor_id` because the start-up step of the retired kinds clears that column for ordinary numbers.
 */
export const centralStaffTable = pgTable("central_staff", {
  botNumberId: integer("bot_number_id").primaryKey().references(() => botNumbersTable.id, { onDelete: "cascade" }),
  userId: integer("user_id"),
  isChief: boolean("is_chief").notNull().default(false),
  chiefNumberId: integer("chief_number_id"),
});
export type CentralStaffRow = typeof centralStaffTable.$inferSelect;

/** The state of one bot number before a temporary change of authority (what the restore puts back). */
export type BotAuthoritySnapshot = {
  number: { kind: BotNumberKind; isActive: boolean; supervisorId: number | null; position: string; company: string };
  centralStaff: { userId: number | null; isChief: boolean; chiefNumberId: number | null } | null;
};
/**
 * Temporary changes of WhatsApp-bot authority (27.11.2026): `deputy` — acts together with the Baş anbardar as his equal substitute;
 * `subordinate` — counts as one of the Baş anbardar's subordinates. The person's earlier state is kept in `snapshot`; nothing is deleted,
 * and `restoredAt` is set only when the owner orders the restore. One row per person, ever (the number must never be changed twice by accident).
 */
export const botAuthorityChangesTable = pgTable("bot_authority_changes", {
  id: serial("id").primaryKey(),
  botNumberId: integer("bot_number_id").notNull().unique().references(() => botNumbersTable.id),
  role: text("role").$type<"deputy" | "subordinate">().notNull(),
  snapshot: jsonb("snapshot").$type<BotAuthoritySnapshot>().notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
});
export type BotAuthorityChangeRow = typeof botAuthorityChangesTable.$inferSelect;
