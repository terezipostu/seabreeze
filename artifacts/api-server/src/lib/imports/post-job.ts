import { pool, type User } from "@workspace/db";
import { HttpError } from "../http-error";
import { createSession, loadSession, loadSheets, sessionCounts } from "./sessions";
import { validateSession, startRun, resumeStalledRuns } from "./process";
import { POST_REGISTER_COUNT, POST_REGISTER_FLAG, POST_REGISTER_SHA, registerSettings, verifiedPreview } from "./post-register";
import { sha256 } from "./workbook";

export async function verifyPostTarget() {
  if (
    process.env.PUBLIC_APP_URL !== "https://test.sbconstruction.az" ||
    Reflect.get(globalThis, Symbol.for("sbstage-entry-1")) !== true
  )
    throw new HttpError(404, "Yalnız sınaq bazası üçün");
  const { rows } = await pool.query(
    `select current_database()='seabreeze_stage' and current_user='sbstage' and session_user=current_user
      and current_setting('port')='55458' and current_setting('listen_addresses')=''
      and inet_server_addr() is null as ok`,
  );
  if (!rows[0]?.ok) throw new HttpError(403, "Sınaq bazası təsdiqlənmədi");
}
export async function preparePostImport(buffer: Buffer, fileName: string, user: User) {
  if (sha256(buffer) !== POST_REGISTER_SHA)
    throw new HttpError(400, "Bu düymə yalnız yoxlanılmış orijinal Tərəzi postu hesabatı üçündür.");
  const schema = await pool.query(`select exists (select 1 from pg_enum
    where enumtypid='public.operation_type'::regtype and enumlabel='scale_receipt') as ok`);
  if (!schema.rows[0]?.ok) throw new HttpError(409, "Sınaq bazasında tərəzi qəbzi növü hazır deyil.");
  const { rows } = await pool.query<{ session_id: number }>(
    "select session_id from import_files where sha256=$1",
    [POST_REGISTER_SHA],
  );
  const session = rows[0] ? await loadSession(rows[0].session_id) : await createSession(buffer, fileName, user);
  if (!session || session.department !== "scale") throw new HttpError(409, "İdxal sessiyasını yoxlayın");
  if (session.status === "done") return session;
  const [sheet, other] = await loadSheets(session.id);
  const mismatch = () => new HttpError(409, "Faylın ilkin sütun və növ ayarlarını yoxlayın.");
  if (!sheet || other || !sheet.selected || sheet.kind !== "detail" || sheet.sheetNo !== 1 ||
      sheet.totalRows !== POST_REGISTER_COUNT || sheet.headerRowNo !== 3 || sheet.weightUnit !== "kg" ||
      sheet.typeMapping[POST_REGISTER_FLAG] !== "v1") throw mismatch();
  const expected = registerSettings(sheet.headers, sheet.totalRows, sheet.headerRowNo, []);
  if (Object.entries(expected.mapping).some(([k, v]) => sheet.mapping[k] !== v)) throw mismatch();
  if (session.status === "running") {
    await resumeStalledRuns();
    return session;
  }
  const retry = session.status === "failed";
  const prior = retry ? await sessionCounts(session.id) : null;
  if (prior && (prior.rows !== POST_REGISTER_COUNT || prior.notes || prior.totals)) throw mismatch();
  const checked = await validateSession(session.id);
  if (!verifiedPreview(checked.preview, prior ? prior.records + prior.review + prior.duplicates : 0)) {
    throw new HttpError(409, "Sətir yoxlaması tamamlanmadı. İdxal siyahısında nəticəyə baxın.");
  }
  return startRun(session.id, user, retry && !!prior?.errors);
}
