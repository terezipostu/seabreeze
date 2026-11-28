import { sql } from "drizzle-orm";
import { db, botFormAreasTable, botFormItemsTable, botFormUnitsTable, type BotDocument } from "@workspace/db";

/**
 * The starting lists of the electronic forms (given by the company, 24.11.2026). Names are kept exactly as given: the search ignores capitals and the Azerbaijani letters.
 */
export const FORM_AREAS = [
  "ROYALE CASİNO", "VENETİAN HARBOUR MALL", "RİXOS VİLLAS", "RİXOS HOTEL", "HALFMOON RESİDENTİAL APARTMENTS", "HALFMOON CASİNO", "200 VİLLA",
  "PARK RESİDENCE 4", "PARK RESİDENCE 5", "PARKİNG 2", "PARKİNG 3", "FİVE STONES", "PALM BEACH", "SKYLİNE", "SKY PARK", "DREAMLİNER",
  "GARDEN RESİDENCE", "PRİME RESİDENCE", "MİAMİ RESİDENCE", "PARK RESİDENCE 3", "HALFMOON BRANDED APARTMENTS", "LİGHT HOUSE 2",
  "SATIŞ OFİSİ (AĞ ŞƏHƏR)", "SATIŞ OFİSİ (Nizami küç.156-158)", "SATIŞ OFİSİ (Üzeyir Hacıbəyli küç.33/35)",
];
export const FORM_ITEMS = [
  "Armatur", "Sement", "Qum", "Çınqıl", "Beton", "Kərpic", "Qazbeton blok", "Beton blok", "Gips", "Alçıpan", "Suvaq qarışığı", "Macun", "Astar", "Boya",
  "Keramik plitə", "Keramoqranit", "Kafel yapışdırıcısı", "Taxta", "Faner", "OSB lövhə", "Metal profil", "Metal boru", "PVC boru", "Elektrik kabeli",
  "Mineral yun", "Penoplast", "XPS izolyasiya lövhəsi", "Hidroizolyasiya membranı", "Montaj köpüyü", "Bağlayıcı məftil",
];
export const FORM_UNITS: { name: string; short: string }[] = [
  { name: "Ədəd", short: "ədəd" }, { name: "Kiloqram", short: "kq" }, { name: "Ton", short: "ton" }, { name: "Metr", short: "m" },
  { name: "Kvadrat metr", short: "m²" }, { name: "Kubmetr", short: "m³" }, { name: "Litr", short: "l" }, { name: "Kisə", short: "kisə" },
  { name: "Rulon", short: "rulon" }, { name: "Dəst", short: "dəst" },
];

/**
 * How two writings are compared: capitals, the Azerbaijani İ/ı, the letters ə ö ü ş ç ğ and spaces do not matter
 * («Çınqıl» is found by «cinqil», «PARKİNG» by «parking» and by «PARKING»).
 */
export const foldName = (value: string): string => value.replace(/\s+/g, " ").trim().toLocaleLowerCase("az")
  .replace(/ı/g, "i").replace(/ə/g, "e").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
  .replace(/̇/g, "");

/**
 * Adds the starting values that are not in the lists yet (compared by `foldName`, so a goods name already learned from a sent form
 * in other capitals is not doubled). Safe to run on every start and from several servers at once (the unique names decide).
 */
export async function ensureFormLists(): Promise<void> {
  const areas = new Set((await db.select({ name: botFormAreasTable.name }).from(botFormAreasTable)).map((r) => foldName(r.name)));
  const missingAreas = FORM_AREAS.filter((name) => !areas.has(foldName(name)));
  if (missingAreas.length) await db.insert(botFormAreasTable).values(missingAreas.map((name) => ({ name }))).onConflictDoNothing();
  const items = new Set((await db.select({ name: botFormItemsTable.name }).from(botFormItemsTable)).map((r) => foldName(r.name)));
  const missingItems = FORM_ITEMS.filter((name) => !items.has(foldName(name)));
  if (missingItems.length) await db.insert(botFormItemsTable).values(missingItems.map((name) => ({ name }))).onConflictDoNothing();
  const units = await db.select({ name: botFormUnitsTable.name, short: botFormUnitsTable.short }).from(botFormUnitsTable);
  const known = new Set(units.flatMap((r) => [foldName(r.name), foldName(r.short)]));
  const missingUnits = FORM_UNITS.map((u, i) => ({ ...u, position: i + 1 })).filter((u) => !known.has(foldName(u.name)) && !known.has(foldName(u.short)));
  if (missingUnits.length) await db.insert(botFormUnitsTable).values(missingUnits).onConflictDoNothing();
}

type Tx = Pick<typeof db, "select" | "insert">;
/**
 * A sent form teaches the lists: a goods name or a unit that is not there yet (whatever the capitals) is added, never twice.
 * Areas are not added: that list is the company's own project list.
 */
export async function rememberFormValues(tx: Tx, document: BotDocument): Promise<void> {
  const items = await tx.select({ name: botFormItemsTable.name }).from(botFormItemsTable);
  const knownItems = new Set(items.map((r) => foldName(r.name)));
  const units = await tx.select({ name: botFormUnitsTable.name, short: botFormUnitsTable.short, position: botFormUnitsTable.position }).from(botFormUnitsTable);
  const knownUnits = new Set(units.flatMap((r) => [foldName(r.name), foldName(r.short)]));
  let position = units.reduce((max, r) => Math.max(max, r.position), 0);
  for (const row of document.items) {
    const name = row.name.replace(/\s+/g, " ").trim(), unit = row.unit.replace(/\s+/g, " ").trim();
    if (name && !knownItems.has(foldName(name))) {
      knownItems.add(foldName(name));
      await tx.insert(botFormItemsTable).values({ name }).onConflictDoNothing();
    }
    if (unit && !knownUnits.has(foldName(unit))) {
      knownUnits.add(foldName(unit));
      await tx.insert(botFormUnitsTable).values({ name: unit, short: unit, position: ++position }).onConflictDoNothing();
    }
  }
}
