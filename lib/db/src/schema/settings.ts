import {
  pgTable,
  integer,
  text,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const settingsTable = pgTable("settings", {
  id: integer("id").primaryKey().default(1),
  companyName: text("company_name").notNull().default("SeaBreeze Construction"),
  checkpointName: text("checkpoint_name").notNull().default("Dolğu, Daşınma və Tərəzi Nəzarəti Departamenti"),
  receiptFooter: text("receipt_footer").notNull().default(""),
  journalHidden: boolean("journal_hidden").notNull().default(false),
  defaultImportMapping: jsonb("default_import_mapping")
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  /** Serial settings of the indicator port, as the panel opens it (indicator defaults). */
  scaleBaudRate: integer("scale_baud_rate").notNull().default(9600),
  scaleDataBits: integer("scale_data_bits").notNull().default(8),
  scaleStopBits: integer("scale_stop_bits").notNull().default(1),
  scaleParity: text("scale_parity").notNull().default("none"),
  scaleFlowControl: text("scale_flow_control").notNull().default("none"),
  scaleRequestMode: text("scale_request_mode").notNull().default("stream"),
  scaleDeviceId: integer("scale_device_id").notNull().default(0),
  /**
   * «Bağlantı yoxlanıldı»: set when Admin or Super Admin compared the panel
   * with the indicator's display at the post. Empty means no official weight
   * may be taken yet; changing the port settings empties it again.
   */
  scaleConfirmedAt: timestamp("scale_confirmed_at", { withTimezone: true }),
  scaleConfirmedById: integer("scale_confirmed_by_id").references(() => usersTable.id),
  scaleConfirmedByName: text("scale_confirmed_by_name"),
  scaleConfirmedKg: doublePrecision("scale_confirmed_kg"),
  /** Last receipt sequence number handed out; only ever grows. */
  receiptCounter: integer("receipt_counter").notNull().default(0),
  /**
   * «İlkin sıfırlama»: when the one-time clean start was carried out. Once
   * set, it cannot be run again. Who ran it is not kept (Super Admin leaves no trace).
   */
  initialResetAt: timestamp("initial_reset_at", { withTimezone: true }),
  /** When the full export was last downloaded from the reset screen; the reset asks for one taken after the last change. */
  resetExportAt: timestamp("reset_export_at", { withTimezone: true }),
  /**
   * Fingerprint of everything the reset removes, as it was when that export
   * was written. The export counts as current only while the data still has
   * the same fingerprint.
   */
  resetExportMark: text("reset_export_mark"),
  /**
   * «Tərəzi məlumatlarının silinməsi»: when the weighbridge data was last wiped (records, cards, catalogs, uploads, requests).
   * An operation that waited on a post computer and was made before this moment is closed instead of applied, so the
   * wiped records cannot come back from a browser's queue. Empty means «never wiped». It can be run again.
   */
  scaleWipedAt: timestamp("scale_wiped_at", { withTimezone: true }),
  /**
   * Daşınma › Podratçı hesabatları › «Xülasə»: when the figures were reset. The summary then counts only
   * workbooks imported after this moment; no imported file or row is deleted, and empty means «not reset».
   */
  contractorSummaryResetAt: timestamp("contractor_summary_reset_at", { withTimezone: true }),
  /**
   * When the one-time account roster of 23.11.2026 (renamed logins, extra accounts) was applied. Once set the
   * roster never runs again, so a later password change or a deleted account is not undone by a restart.
   */
  accountRosterAppliedAt: timestamp("account_roster_applied_at", { withTimezone: true }),
  /**
   * When the staff update of 25.11.2026 (old Mərkəzi anbar / Tərəzi accounts removed, eight Mərkəzi anbar accounts and their bot numbers
   * created) was applied. It runs once, so a later change or a deleted account is never undone by a restart.
   */
  staffUpdateAppliedAt: timestamp("staff_update_applied_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});
export type SettingsRow = typeof settingsTable.$inferSelect;
