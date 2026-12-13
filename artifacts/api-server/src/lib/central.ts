import { and, eq, isNull, ne } from "drizzle-orm";
import {
  db, botNumbersTable, botFormAreasTable, centralStaffTable, usersTable, botAuthorityChangesTable,
  type BotApproval, type BotDocument, type BotNumberRow, type BotRequestRow, type BotRequestType, type CentralStaffRow,
} from "@workspace/db";
import { foldName } from "./form-lists";
import { capitalizeWords } from "./bot-messages";
import { logger } from "./logger";

/** Staff acts use the selected supervisor. An outside creator choosing the
 * central area needs a preliminary warehouse check before general approval. */
export const CENTRAL_AREA = "Mərkəzi Anbar";
export const isCentralArea = (area: string | null | undefined) => !!area && foldName(area) === foldName(CENTRAL_AREA);

type Db = Pick<typeof db, "select" | "insert" | "update">;

/** The people of the department, by the name written on their Users and Bot numbers registrations (the chief first). */
export const CENTRAL_PEOPLE = [
  { name: "Bəhmən Əliyev", chief: true },
  { name: "Hüseynqulu Cavadov", chief: false }, { name: "Malik Kərimov", chief: false }, { name: "Rasim Əlifov", chief: false },
  { name: "Rəsul Niftəli", chief: false }, { name: "Telman Məlikov", chief: false }, { name: "Yusif Yusifov", chief: false }, { name: "Zaur Məmmədov", chief: false },
] as const;
/** The internal approver of the leadership act: found by the name on his bot number; his name is never shown anywhere. */
const HIDDEN_APPROVER = "Mirzəyev Tural";

/** Names are compared without case, spaces and the Azerbaijani letters' marks, in either order («Əliyev Bəhmən» = «Bəhmən Əliyev»). */
const plain = (value: string) => foldName(value).replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g");
const nameKeys = (first: string, last: string) => [plain(`${first} ${last}`), plain(`${last} ${first}`)];
export const sameName = (row: Pick<BotNumberRow, "firstName" | "lastName">, name: string) => nameKeys(row.firstName, row.lastName).includes(plain(name));
export const personNameOf = (row: Pick<BotNumberRow, "firstName" | "lastName">) => capitalizeWords(`${row.firstName} ${row.lastName}`.replace(/\s+/g, " ").trim());

export async function centralStaffOf(tx: Pick<Db, "select">, numberId: number): Promise<CentralStaffRow | undefined> {
  return (await tx.select().from(centralStaffTable).where(eq(centralStaffTable.botNumberId, numberId)))[0];
}
/** The numbers that act as the Baş anbardar's equal substitute right now (temporary, until the owner orders the restore). */
export async function deputyNumbers(tx: Pick<Db, "select">): Promise<BotNumberRow[]> {
  const rows = await tx.select({ n: botNumbersTable }).from(botAuthorityChangesTable)
    .innerJoin(botNumbersTable, eq(botNumbersTable.id, botAuthorityChangesTable.botNumberId))
    .where(and(eq(botAuthorityChangesTable.role, "deputy"), isNull(botAuthorityChangesTable.restoredAt)));
  return rows.map((r) => r.n);
}
export async function isDeputy(tx: Pick<Db, "select">, numberId: number): Promise<boolean> {
  return (await deputyNumbers(tx)).some((n) => n.id === numberId);
}
/** The Baş anbardar's bot number (null while the department is not set up). A temporary substitute is never «the chief». */
export async function chiefNumber(tx: Pick<Db, "select">): Promise<BotNumberRow | null> {
  const rows = await tx.select({ n: botNumbersTable }).from(centralStaffTable)
    .innerJoin(botNumbersTable, eq(botNumbersTable.id, centralStaffTable.botNumberId)).where(eq(centralStaffTable.isChief, true));
  const substitutes = new Set((await deputyNumbers(tx)).map((n) => n.id));
  return rows.find((r) => !substitutes.has(r.n.id))?.n ?? null;
}
/** The internal approver's number, or null when he is not registered. Several equal registrations count as «not found»: never a guess. */
export async function hiddenApproverNumber(tx: Pick<Db, "select">): Promise<BotNumberRow | null> {
  const hits = (await tx.select().from(botNumbersTable)).filter((r) => sameName(r, HIDDEN_APPROVER));
  return hits.length === 1 ? hits[0]! : null;
}
export const isHiddenApprover = (row: Pick<BotNumberRow, "firstName" | "lastName">) => sameName(row, HIDDEN_APPROVER);

/** Number kinds that may be named as the handing-over Anbardar: they are people of the field, not the two final approvers or receipt senders. */
const NOT_HANDOVER_KINDS = new Set(["operator", "receipt", "department_head", "tech_admin"]);
/** The active bot numbers a chosen name can be (one name = one person, otherwise «not found»). */
export async function numbersNamed(tx: Pick<Db, "select">, name: string): Promise<BotNumberRow[]> {
  return (await tx.select().from(botNumbersTable).where(eq(botNumbersTable.isActive, true)))
    .filter((r) => !NOT_HANDOVER_KINDS.has(r.kind) && sameName(r, name));
}
/** The names offered to the Baş anbardar when he picks the handing-over Anbardar: every active person but himself and the internal approver. */
export async function handoverNames(tx: Pick<Db, "select">, chiefId: number): Promise<string[]> {
  const rows = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.isActive, true));
  return rows.filter((r) => r.id !== chiefId && !NOT_HANDOVER_KINDS.has(r.kind) && !isHiddenApprover(r)).map(personNameOf);
}

export type CentralMode = "chief" | "subordinate" | "other";
/** How a creator is treated: a member of the department, or (release act only) anyone who names the area «Mərkəzi Anbar». */
export async function centralModeOf(tx: Pick<Db, "select">, creator: BotNumberRow, type: BotRequestType, area: string | null | undefined): Promise<CentralMode | null> {
  return modeForStaff(await centralStaffOf(tx, creator.id), type, area);
}
function modeForStaff(staff: CentralStaffRow | undefined, type: BotRequestType, area: string | null | undefined): CentralMode | null {
  if (staff) return staff.isChief ? "chief" : "subordinate";
  return type === "release_act" && isCentralArea(area) ? "other" : null;
}

export const CENTRAL_NOT_READY = "Mərkəzi Anbar üzrə təsdiqləyici şəxslərin qeydiyyatı tapılmadı. Müraciət göndərilmədi, Admin ilə əlaqə saxlayın.";
export const handoverNotFound = (name: string) => name ? `«${name}» adlı Anbardar üçün qeydiyyatdan keçmiş WhatsApp nömrəsi tapılmadı. Siyahıdan seçin.` : "Malı təhvil verən Anbardarı siyahıdan seçin.";

/** Receiving the decision buttons and pressing them must use the same
 * boundary. Only the outside-creator flow can return to general approval.
 * Neither the area label alone nor an incomplete approval history suffices. */
export function acceptsGeneralDecision(request: Pick<BotRequestRow, "approvalStage" | "centralRelated" | "requestType" | "approvals">) {
  if (request.approvalStage !== "final") return false;
  if (!request.centralRelated) return true;
  if (request.requestType !== "release_act") return false;
  const checks = request.approvals?.filter(a => a.role === "central" && !a.superseded);
  return checks?.length === 1 && checks[0]!.group === "chief" && !checks[0]!.step &&
    !checks[0]!.final && checks[0]!.status === "approved";
}

/** Delivery and decision must agree on the exact assigned number and stage.
 * A recycled phone number cannot take over an existing approval. */
export function canTakeCentralStep(
  request: Pick<BotRequestRow, "requestType" | "approvals" | "createdByNumberId">,
  assigned: BotApproval,
  number: Pick<BotNumberRow, "id" | "phone" | "isActive" | "finalApproval">,
) {
  if (!number.isActive || assigned.role !== "central" || assigned.numberId !== number.id ||
      assigned.phone !== number.phone || assigned.status !== "pending" || assigned.superseded) return false;
  if (assigned.step !== 2) return true;
  return request.requestType === "leadership_act" && !!assigned.final && number.finalApproval &&
    number.id !== request.createdByNumberId && !!request.approvals?.some(a =>
      a.role === "central" && a.step === 1 && a.numberId !== number.id && !a.superseded && a.status === "approved");
}

export type Plan =
  | { related: false }
  | { related: true; approvals: BotApproval[]; waiting: BotNumberRow[] }
  | { refusal: string };

/**
 * Who must approve a Mərkəzi Anbar act before it goes to the final approvers, and the stored list of approvals (the creator's own final send
 * is his approval; nobody is listed twice). A required approver that is not registered, or has no number, refuses the whole request —
 * it is never sent to a wrong number and never skipped.
 */
export async function planCentralApproval(tx: Pick<Db, "select">, creator: BotNumberRow, type: BotRequestType, document: BotDocument, now: Date): Promise<Plan> {
  if (type !== "release_act" && type !== "leadership_act") return { related: false };
  const membership = await centralStaffOf(tx, creator.id);
  const mode = modeForStaff(membership, type, document.area);
  if (!mode) return type === "leadership_act" ? { refusal: CENTRAL_NOT_READY } : { related: false };
  const chief = membership && !membership.isChief ? (membership.chiefNumberId ? (await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, membership.chiefNumberId)))[0] : null) : await chiefNumber(tx);
  if (!chief?.isActive) return { refusal: "Tabe olduğunuz rəhbərin aktiv bot nömrəsi tapılmadı. Admin ilə əlaqə saxlayın." };
  // A staff release act ends with its supervisor. Leadership acts always require another signer.
  const staffMade = mode === "subordinate";
  const finalPeople = type === "leadership_act" ? await tx.select().from(botNumbersTable).where(and(
    eq(botNumbersTable.isActive, true), eq(botNumbersTable.finalApproval, true),
    ne(botNumbersTable.id, creator.id), ne(botNumbersTable.id, chief.id),
  )) : [];
  // Information-only recipients must not block creation or approval.
  const wanted: { row: BotNumberRow; hidden: boolean; group?: string; final?: boolean; step?: number }[] = [];
  if (mode === "chief") {
    // The Baş anbardar's temporary substitute names the handing-over Anbardar himself (never himself).
    const found = await numbersNamed(tx, document.handover?.name ?? "");
    if (found.length !== 1 || found[0]!.id === creator.id || isHiddenApprover(found[0]!)) return { refusal: handoverNotFound(document.handover?.name ?? "") };
    wanted.push({ row: found[0]!, hidden: false, ...(type === "leadership_act" ? { step: 1 } : {}) });
  } else {
    // Only external acts use the chief/deputy group. Staff acts have one assigned supervisor.
    const equals = (staffMade ? [chief] : [chief, ...(await deputyNumbers(tx))]).filter((r) => r.isActive && r.phone);
    if (!equals.length) return { refusal: CENTRAL_NOT_READY };
    for (const row of equals) wanted.push({
      row, hidden: false, ...(!staffMade ? { group: "chief" } : {}),
      ...(staffMade ? { step: 1, ...(type === "release_act" ? { final: true } : {}) } : {}),
    });
  }
  if (type === "leadership_act") {
    // Missing/revoked grants must never turn the first stage into a final decision.
    const eligible = finalPeople.filter(n => n.phone && !wanted.some(w => w.row.id === n.id));
    if (!eligible.length) return { refusal: CENTRAL_NOT_READY };
    for (const extra of eligible) wanted.push({ row: extra, hidden: true, group: "leadership-final", step: 2, final: true });
  }
  const approvals: BotApproval[] = [{
    role: "requester", numberId: creator.id, name: personNameOf(creator), phone: creator.phone, position: creator.position || undefined, status: "approved", decidedAt: now.toISOString(),
  }];
  const waiting: BotNumberRow[] = [];
  for (const { row, hidden, group, final, step } of wanted) {
    if (row.id === creator.id || approvals.some((a) => a.numberId === row.id)) continue; // the creator's own send is his approval; a person is recorded once
    if (!row.isActive || !row.phone) return { refusal: CENTRAL_NOT_READY };
    approvals.push({
      role: "central", numberId: row.id, name: personNameOf(row), phone: row.phone, position: row.position || undefined, status: "pending", decidedAt: null,
      ...(hidden ? { hidden: true } : {}), ...(group ? { group } : {}), ...(final ? { final: true } : {}), ...(step ? { step } : {}),
    });
    // A step-2 approver is asked only after step 1 approved: nothing is sent to him now.
    if (!(step && step > 1)) waiting.push(row);
  }
  return { related: true, approvals, waiting };
}

/**
 * Start-up step, safe to repeat: registers the department's eight people in `central_staff` (matched by name in Users and Bot numbers),
 * switches their bot numbers on the first time they are linked, and adds «Mərkəzi Anbar» to the list of areas. It never touches `users.bot_number_id`
 * (a linked Anbardar account would become a field role). People not found are skipped and tried again at the next start.
 */
export async function ensureCentralStaff(): Promise<{ linked: number; missing: string[] }> {
  const numbers = await db.select().from(botNumbersTable);
  const users = await db.select({ id: usersTable.id, fullName: usersTable.fullName }).from(usersTable);
  const chiefRow = numbers.find((n) => sameName(n, CENTRAL_PEOPLE[0].name));
  const known = new Set((await db.select({ id: centralStaffTable.botNumberId }).from(centralStaffTable)).map((r) => r.id));
  let linked = 0;
  const missing: string[] = [];
  for (const person of CENTRAL_PEOPLE) {
    const number = numbers.find((n) => sameName(n, person.name));
    if (!number) { missing.push(person.name); continue; }
    if (known.has(number.id)) continue;
    const user = users.find((u) => plain(u.fullName) === plain(person.name));
    await db.insert(centralStaffTable).values({ botNumberId: number.id, userId: user?.id ?? null, isChief: person.chief, chiefNumberId: person.chief ? null : chiefRow?.id ?? null }).onConflictDoNothing();
    await db.update(botNumbersTable).set({ isActive: true, kind: person.chief ? "warehouse" : "storekeeper", supervisorId: person.chief ? null : chiefRow?.id ?? null }).where(eq(botNumbersTable.id, number.id));
    linked += 1;
  }
  // Backfill legacy central membership into the visible bot registry without changing existing reporting lines.
  const members = await db.select().from(centralStaffTable);
  for (const member of members) {
    const n = numbers.find(x => x.id === member.botNumberId);
    if (n?.kind === "request") await db.update(botNumbersTable).set({ kind: member.isChief ? "warehouse" : "storekeeper", supervisorId: member.chiefNumberId }).where(eq(botNumbersTable.id, member.botNumberId));
  }
  const areas = await db.select({ name: botFormAreasTable.name }).from(botFormAreasTable);
  if (!areas.some((a) => foldName(a.name) === foldName(CENTRAL_AREA))) await db.insert(botFormAreasTable).values({ name: CENTRAL_AREA }).onConflictDoNothing();
  if (missing.length) logger.warn({ event: "central.staff.missing", count: missing.length }, "Some Mərkəzi Anbar people are not registered yet");
  return { linked, missing };
}


/** The real Baş anbardar creates nothing in the bot: he only approves or cancels his subordinates' requests. His temporary substitute is not «the real chief». */
export async function isRealChief(tx: Pick<Db, "select">, numberId: number): Promise<boolean> {
  const staff = await centralStaffOf(tx, numberId);
  return !!staff?.isChief && !(await isDeputy(tx, numberId));
}
export const CHIEF_CANNOT_CREATE = "Siz müraciət yarada bilməzsiniz. Alt işçilərinizin göndərdiyi müraciətləri təsdiq edə və ya ləğv edə bilərsiniz.";
