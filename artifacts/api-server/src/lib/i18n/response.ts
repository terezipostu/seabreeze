/**
 * Which parts of an answer are wording of the server, and the language of a request.
 *
 * A handler answers in Azerbaijani, as it always did. When the request asks
 * for another language, the answer is worded anew on its way out, and only
 * where this file says so:
 *
 *   - the `error` of any failed request;
 *   - the fields listed below, route by route.
 *
 * Everything else is what a person entered or what a source file holds — a
 * company, a note, the reason of a cancellation, a line of the journal — and
 * is never touched. A field that mixes the two («Göstərilməyib» among company
 * names) is translated only when it is exactly one of the server's own words.
 *
 * Excel files and the receipt are not JSON and never pass through here.
 */
import type { Request, RequestHandler, Response } from "express";
import { ORIGIN_LABELS, UNIT_LABELS } from "../meta";
import { asLang, leadingWord, translate, translateName, vocabulary, type Lang } from "./translate";

/** The object a field sits in. */
type Holder = Readonly<Record<string, unknown>>;
/** How one field is worded: its text, the language, the object that holds it, the whole answer. */
type Word = (text: string, lang: Lang, holder: Holder, body: unknown) => string;

type Step = { key: string | null; each: boolean };
type Field = { path: string; steps: Step[]; word: Word };

/** `items[].reason` — `reason` of every item; `[].error` — of every element of the answer; `notes[]` — every note. */
function field(path: string, word: Word): Field {
  const steps = path.split(".").map((part): Step => {
    const each = part.endsWith("[]");
    const key = each ? part.slice(0, -2) : part;
    return { key: key === "" ? null : key, each };
  });
  return { path, steps, word };
}

/** The same fields of every element when the answer is a list. */
const ofEach = (fields: readonly Field[]): Field[] => fields.map((f) => field(`[].${f.path}`, f.word));
/** The same fields one level down. */
const under = (prefix: string, fields: readonly Field[]): Field[] => fields.map((f) => field(`${prefix}.${f.path}`, f.word));

// ---------------------------------------------------------------- kinds of wording

/** A name the server gives: a role, a type, a status, a column. */
const label: Word = (text, lang) => translateName(text, lang);
/** A sentence the server composes: a reason, a note, an error. */
const sentence: Word = (text, lang) => translate(text, lang);
/** A field of entered text where only the given words are the server's. */
const only = vocabulary;
/** A text that starts with one of the given words. */
const startingWith = leadingWord;
/** A heading that counts things reads in the plural: «Qeyd» over a number is «Записи», not the note of a record. */
function heading(plural: Readonly<Record<string, Readonly<Record<string, string>>>>): Word {
  return (text, lang, holder) => {
    const key = holder["key"];
    const worded = typeof key === "string" ? plural[key]?.[text] : undefined;
    return worded !== undefined && lang === "ru" ? worded : translateName(text, lang);
  };
}

const NOT_GIVEN = "Göstərilməyib";
const UNITS = Object.values(UNIT_LABELS);
const MONTHS = ["Yanvar", "Fevral", "Mart", "Aprel", "May", "İyun", "İyul", "Avqust", "Sentyabr", "Oktyabr", "Noyabr", "Dekabr"];
const WEEKDAYS = ["Bazar ertəsi", "Çərşənbə axşamı", "Çərşənbə", "Cümə axşamı", "Cümə", "Şənbə", "Bazar"];

const notGiven = only([NOT_GIVEN]);
/** A sheet the source left unnamed is shown by its number; a named one keeps the name the file gives. */
const sheetName = only(["{0}-ci vərəq"]);

// ---------------------------------------------------------------- answers that several routes share

const META_LISTS = [
  "operationTypes",
  "directions",
  "units",
  "statuses",
  "weightSources",
  "origins",
  "importTargets",
  "importTotalTargets",
  "haulingImportTargets",
  "roles",
  "recordFields",
  "historyFields",
];

const CORRECTION: Field[] = [field("fieldLabel", label)];

const IMPORT_SESSION: Field[] = [
  field("error", sentence),
  field("reasons[].label", label),
  field("preview.reasons[].label", label),
  field("preview.warnings[].label", label),
];
const IMPORT_ROW: Field[] = [field("reason", sentence), field("warnings[].message", sentence)];

const RESET: Field[] = [field("removes[].label", label), field("keeps[].label", label)];

const SCALE_REPORT: Field[] = [
  field("title", label),
  field(
    "columns[].label",
    heading({
      records: { Qeyd: "Записи" },
      entries: { Giriş: "Въезды" },
      exits: { Çıxış: "Выезды" },
      // over many records; the same words as a field of one record read «Вес по документу (кг)»
      documentKg: { "Sənəd üzrə çəki (kq)": "Вес по документам (кг)" },
    }),
  ),
  field("notes[]", sentence),
  field("issues[].label", label),
  field("unitTotals[].unit", only([...UNITS, "vahid göstərilməyib"])),
  field("rows[].cells.bucket", startingWith(MONTHS)),
  field("rows[].cells.name", only([...Object.values(ORIGIN_LABELS), NOT_GIVEN])),
  field("rows[].cells.unit", only(UNITS)),
  field("rows[].cells.issue", label),
  field("rows[].cells.type", label),
  field("rows[].cells.detail", sentence),
];

/** In these two reports the first column is a word of the server; in the others it is a name from the source. */
const namedByServer = only([...WEEKDAYS, "Saatı göstərilməyib"]);
const HAULING_REPORT: Field[] = [
  field("title", label),
  field(
    "columns[].label",
    heading({
      vehicles: { Maşın: "Машины" },
      plates: { Maşın: "Машины" },
      drivers: { Sürücü: "Водители" },
      // the column of hour slots («08:00–09:00»), not a time of day
      label: { Saat: "Час" },
    }),
  ),
  field("rows[].label", (text, lang, _holder, body) => {
    const kind = (body as { kind?: unknown }).kind;
    return kind === "weekday" || kind === "hour" ? namedByServer(text, lang) : text;
  }),
];

const DAILY_DIGEST: Field[] = [
  field("scale.shifts[].label", label),
  field("scale.byType[].label", label),
  field("hauling.shifts[].label", label),
  field("hauling.byPoint[].label", notGiven),
  field("hauling.byProject[].label", notGiven),
  field("hauling.byContractor[].label", notGiven),
];

const MATCH_REVIEWS: Field[] = [
  field("items[].reason", sentence),
  field("items[].source.sheetName", sheetName),
  field("items[].candidates[].sheetName", sheetName),
];

// ---------------------------------------------------------------- the routes

/** Method and path as the router declares them, under /api. */
export const ROUTE_FIELDS: Readonly<Record<string, readonly Field[]>> = {
  "GET /meta": META_LISTS.map((list) => field(`${list}[].label`, label)),

  "GET /records/:id": under("correctionRequests[]", CORRECTION),
  "GET /correction-requests": under("items[]", CORRECTION),
  "POST /correction-requests": CORRECTION,
  "POST /correction-requests/:id/approve": CORRECTION,
  "POST /correction-requests/:id/reject": CORRECTION,

  "GET /dashboard/summary": [field("byType[].label", label)],
  "GET /dashboard/shift": [field("shiftLabel", label)],

  "GET /reports/scale": SCALE_REPORT,
  "GET /reports/daily": DAILY_DIGEST,

  "GET /imports": ofEach(IMPORT_SESSION),
  "POST /imports": IMPORT_SESSION,
  "GET /imports/:id": IMPORT_SESSION,
  "POST /imports/:id/file": IMPORT_SESSION,
  "PUT /imports/:id/sheets/:sheetId": IMPORT_SESSION,
  "POST /imports/:id/validate": IMPORT_SESSION,
  "POST /imports/:id/run": IMPORT_SESSION,
  "GET /import-rows": under("items[]", IMPORT_ROW),
  "PATCH /imports/:id/rows": under("rows[]", IMPORT_ROW),
  "POST /imports/:id/rows/decision": under("rows[]", IMPORT_ROW),

  "GET /system/initial-reset": RESET,
  "POST /system/initial-reset": RESET,

  "GET /hauling/match-reviews": MATCH_REVIEWS,
  "GET /hauling/receipts/:id": [field("sources[].sheetName", sheetName)],
  "GET /hauling/reports/detail": HAULING_REPORT,

  "POST /offline/operations": [field("reason", sentence)],
};

/** A failed request says why in `error`, whatever the route. */
const FAILURE: readonly Field[] = [field("error", sentence)];

// ---------------------------------------------------------------- wording an answer

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The value with one field worded anew. Nothing is changed in place: an answer
 * may hold objects the server keeps and gives to the next request as well, so
 * whatever lies on the way to a changed text is copied and the rest is shared.
 */
function reword(node: unknown, steps: readonly Step[], at: number, f: Field, lang: Lang, holder: Holder, body: unknown): unknown {
  if (at === steps.length) return typeof node === "string" ? f.word(node, lang, holder, body) : node;
  const step = steps[at]!;
  if (step.key === null) return rewordEach(node, steps, at + 1, f, lang, holder, body);
  if (!isPlainObject(node)) return node;
  const child = node[step.key];
  const next = step.each ? rewordEach(child, steps, at + 1, f, lang, node, body) : reword(child, steps, at + 1, f, lang, node, body);
  return next === child ? node : { ...node, [step.key]: next };
}

function rewordEach(list: unknown, steps: readonly Step[], at: number, f: Field, lang: Lang, holder: Holder, body: unknown): unknown {
  if (!Array.isArray(list)) return list;
  let copy: unknown[] | null = null;
  for (let i = 0; i < list.length; i++) {
    const item: unknown = list[i];
    const next = reword(item, steps, at, f, lang, holder, body);
    if (next !== item) (copy ??= list.slice())[i] = next;
  }
  return copy ?? list;
}

const NOWHERE: Holder = Object.freeze({});

/**
 * An answer in the language asked for.
 * @param route method and declared path («GET /records/:id»), null when no route answered
 */
export function localize(body: unknown, lang: Lang, route: string | null, status: number): unknown {
  if (lang === "az" || typeof body !== "object" || body === null) return body;
  const fields = status >= 400 ? FAILURE : route === null ? undefined : ROUTE_FIELDS[route];
  if (!fields) return body;
  let out: unknown = body;
  for (const f of fields) out = reword(out, f.steps, 0, f, lang, NOWHERE, out);
  return out;
}

// ---------------------------------------------------------------- the request

const HEADER = "x-language";

/** The header the panel sends, else the language of the signed-in account, else Azerbaijani. */
export function languageOf(req: Request): Lang {
  return asLang(req.get(HEADER)?.trim().toLowerCase()) ?? asLang(req.user?.language) ?? "az";
}

function routeOf(req: Request): string | null {
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === "string" ? `${req.method} ${path}` : null;
}

/**
 * Settles the language of the request and has whatever is answered as JSON
 * worded in it. Calling it again for the same request changes nothing.
 */
export function answerInLanguage(req: Request, res: Response): void {
  if (req.lang !== undefined) return;
  const lang = languageOf(req);
  req.lang = lang;
  // the same address answers differently by the header: nothing in between may hand one language to the other
  res.vary("X-Language");
  if (lang === "az") return;
  const send = res.json.bind(res);
  res.json = (body?: unknown) => send(localize(body, lang, routeOf(req), res.statusCode));
}

/** Goes after the session is read (the account's language is the fallback) and before the routes. */
export const requestLanguage: RequestHandler = (req, res, next) => {
  answerInLanguage(req, res);
  next();
};
