/**
 * «Tarixi Excel idxalı»: uploading workbooks of the bookkeeping kept before
 * the system, deciding what every sheet and column is, and making records
 * from their rows — each row at most once, nothing assumed, nothing merged.
 */
import { logger } from "../logger";
import { adoptLegacySessions } from "./adopt";
import { resumeStalledRuns } from "./process";

export {
  BUSY_MESSAGE,
  attachFile,
  createSession,
  deleteSession,
  listPeriodTotals,
  listPeriodTotalsOverlapping,
  listRows,
  listSessions,
  listTypeLabels,
  loadFile,
  loadRecordSource,
  loadSession,
  loadSheets,
  serializeSession,
  serializeSessions,
  sessionCounts,
  tryImportLock,
  updateSheet,
  withImportLock,
  type SheetInput,
} from "./sessions";
export { decideRows, fixRows, resumeStalledRuns, startRun, validateSession, whenIdle } from "./process";
export { streamImportReport } from "./report";
export { adoptLegacySessions } from "./adopt";

/**
 * Start-up work, in the background: sessions uploaded before v2.6 get their
 * sheet, then a run the previous server process left half-way is continued.
 */
export async function startImports(): Promise<void> {
  try {
    await adoptLegacySessions();
  } catch (err) {
    logger.error({ err }, "Adopting the import sessions uploaded before v2.6 failed");
  }
  try {
    await resumeStalledRuns();
  } catch (err) {
    logger.error({ err }, "Continuing the interrupted import failed");
  }
}
