import { eq } from "drizzle-orm";
import { db, settingsTable, type SettingsRow, type User } from "@workspace/db";
import { isValidConnection, sameConnection, type ScaleConnection } from "@workspace/scale";
import { HttpError } from "./http-error";
import { getSettings } from "./settings";
import { decodeOfficialFrame, sameKg } from "./readings";

/**
 * The indicator connection (v2.6): the serial settings the panel opens the
 * port with, and «Bağlantı yoxlanıldı» — the confirmation Admin or Super Admin
 * gives at the post after comparing the panel with the indicator's display.
 * Without the confirmation no weight is accepted into a record.
 */

export function connectionOf(s: SettingsRow): ScaleConnection {
  return {
    baudRate: s.scaleBaudRate,
    dataBits: s.scaleDataBits,
    stopBits: s.scaleStopBits,
    parity: s.scaleParity as ScaleConnection["parity"],
    flowControl: s.scaleFlowControl as ScaleConnection["flowControl"],
    requestMode: s.scaleRequestMode as ScaleConnection["requestMode"],
    deviceId: s.scaleDeviceId,
  };
}

export function serializeConnection(s: SettingsRow) {
  return {
    ...connectionOf(s),
    confirmedAt: s.scaleConfirmedAt,
    confirmedByName: s.scaleConfirmedByName,
    confirmedKg: s.scaleConfirmedKg,
  };
}

export async function getConnection() {
  return serializeConnection(await getSettings());
}

/**
 * Changes the port settings. A real change withdraws the confirmation: what
 * was compared with the indicator's display was the old settings.
 */
export async function updateConnection(
  patch: Partial<ScaleConnection>,
): Promise<{ row: SettingsRow; changed: (keyof ScaleConnection)[] }> {
  const current = await getSettings();
  const before = connectionOf(current);
  const after: ScaleConnection = { ...before };
  for (const key of Object.keys(before) as (keyof ScaleConnection)[]) {
    const value = patch[key];
    if (value !== undefined) (after as Record<string, unknown>)[key] = value;
  }
  if (!isValidConnection(after)) throw new HttpError(400, "Bağlantı parametrlərindən biri dəstəklənmir");
  if (sameConnection(before, after)) return { row: current, changed: [] };
  const changed = (Object.keys(before) as (keyof ScaleConnection)[]).filter((k) => before[k] !== after[k]);
  const [row] = await db
    .update(settingsTable)
    .set({
      scaleBaudRate: after.baudRate,
      scaleDataBits: after.dataBits,
      scaleStopBits: after.stopBits,
      scaleParity: after.parity,
      scaleFlowControl: after.flowControl,
      scaleRequestMode: after.requestMode,
      scaleDeviceId: after.deviceId,
      scaleConfirmedAt: null,
      scaleConfirmedById: null,
      scaleConfirmedByName: null,
      scaleConfirmedKg: null,
      updatedAt: new Date(),
    })
    .where(eq(settingsTable.id, 1))
    .returning();
  return { row: row!, changed };
}

/**
 * «Bağlantı yoxlanıldı». The frame that was on screen is sent along and has to
 * be what an official weight has to be: recognised, stable, gross, above zero.
 * The name of whoever confirmed is kept for every role — the screen shows who
 * stood at the post.
 */
export async function confirmConnection(
  data: { rawHex: string; weightKg: number },
  actor: User,
): Promise<SettingsRow> {
  const decoded = decodeOfficialFrame(data.rawHex);
  if (!decoded.ok) throw new HttpError(400, `Bağlantı təsdiqlənmədi: ${decoded.message}`);
  if (!sameKg(decoded.kg, data.weightKg))
    throw new HttpError(400, "Bağlantı təsdiqlənmədi: göndərilən çəki indikatorun sətri ilə üst-üstə düşmür");
  await getSettings();
  const [row] = await db
    .update(settingsTable)
    .set({
      scaleConfirmedAt: new Date(),
      scaleConfirmedById: actor.id,
      scaleConfirmedByName: actor.fullName,
      scaleConfirmedKg: decoded.kg,
      updatedAt: new Date(),
    })
    .where(eq(settingsTable.id, 1))
    .returning();
  return row!;
}
