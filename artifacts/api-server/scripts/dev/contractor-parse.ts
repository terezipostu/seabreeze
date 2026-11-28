/**
 * Hand check of the contractor-report parser against real «Daşıntı» files:
 * prints, per sheet, the tables found, the rows kept/skipped, trips, m³ and
 * the date range, plus the contractor name the import screen would suggest.
 *
 *   cd artifacts/api-server && pnpm exec tsx scripts/dev/contractor-parse.ts ../../attached_assets/*.xlsx
 *
 * No database is touched — only the parser runs.
 */
import fs from "node:fs";
import path from "node:path";
import { parseContractorWorkbook, suggestContractorName } from "../../src/lib/hauling/contractor-parser";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: tsx scripts/dev/contractor-parse.ts <file.xlsx> […]");
  process.exit(1);
}

const n = (v: number) => v.toLocaleString("en-US");

for (const file of files) {
  const t0 = Date.now();
  const { sheets } = await parseContractorWorkbook(fs.readFileSync(file));
  const name = suggestContractorName(path.basename(file), sheets.filter((s) => s.recognized));
  console.log(`\n=== ${path.basename(file)}  (${Date.now() - t0} ms)`);
  console.log(`    podratçı təklifi: «${name.suggested}»  alternativlər: ${name.alternatives.map((a) => `«${a}»`).join(", ") || "—"}`);
  let rows = 0;
  let trips = 0;
  let volume = 0;
  for (const s of sheets) {
    if (!s.recognized) {
      console.log(`  - ${s.name}: cədvəl tapılmadı`);
      continue;
    }
    rows += s.rowCount;
    trips += s.trips;
    volume += s.volume;
    const cats = s.categories.length ? `  kateqoriya: ${s.categories.join(" / ")}` : "";
    const companies = s.companyNames.map((c) => `${c.name}×${c.rows}`).join(", ");
    console.log(
      `  - ${s.name}: ${s.tableCount} cədvəl [${s.columns.join(",")}]${s.hasTripsColumn ? "" : "  (REYS yoxdur → 1)"}  sətir ${n(s.rowCount)}  buraxılan ${s.skippedRows}  reys ${n(s.trips)}  m³ ${n(s.volume)}  ${s.dateFrom} … ${s.dateTo}${cats}  şirkət: ${companies}`,
    );
    for (const sk of s.skippedSamples) console.log(`      buraxılan sətir ${sk.rowNo}: ${sk.text}`);
    const noPlate = s.rows.filter((r) => !r.plateNumber).length;
    const zeroTrips = s.rows.filter((r) => r.trips === 0).length;
    const zeroVol = s.rows.filter((r) => r.volume === 0).length;
    if (noPlate || zeroTrips || zeroVol) console.log(`      diqqət: maşınsız ${noPlate}, reys=0 ${zeroTrips}, m³=0 ${zeroVol}`);
  }
  console.log(`    CƏMİ: sətir ${n(rows)}  reys ${n(trips)}  m³ ${n(Math.round(volume * 1000) / 1000)}`);
}
