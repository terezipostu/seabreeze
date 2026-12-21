import { pool, type User } from "@workspace/db";
import { HttpError } from "../http-error";
import { createSession, loadSession } from "./sessions";
import { validateSession, startRun, resumeStalledRuns } from "./process";
import { POST_REGISTER_COUNT, POST_REGISTER_SHA } from "./post-register";
import { sha256 } from "./workbook";

export async function verifyPostTarget() {
  if (
    process.env.PUBLIC_APP_URL !== "https://test.sbconstruction.az" ||
    Reflect.get(globalThis, Symbol.for("sbstage-entry-1")) !== true
  )
    throw new HttpError(404, "Yalnız sınaq bazası üçün");
  const { rows } = await pool.query(
    "select current_database()='seabreeze_stage' and current_user='sbstage' and inet_server_addr() is null as ok",
  );
  if (!rows[0]?.ok) throw new HttpError(403, "Sınaq bazası təsdiqlənmədi");
}
export async function preparePostImport(buffer: Buffer, fileName: string, user: User) {
  if (sha256(buffer) !== POST_REGISTER_SHA)
    throw new HttpError(400, "Bu düymə yalnız yoxlanılmış orijinal Tərəzi postu hesabatı üçündür.");
  const { rows } = await pool.query<{ session_id: number }>(
    "select session_id from import_files where sha256=$1",
    [POST_REGISTER_SHA],
  );
  const session = rows[0] ? await loadSession(rows[0].session_id) : await createSession(buffer, fileName, user);
  if (!session || session.department !== "scale") throw new HttpError(409, "İdxal sessiyasını yoxlayın");
  if (session.status === "running") {
    await resumeStalledRuns();
    return session;
  }
  if (session.status === "done") return session;
  const checked = await validateSession(session.id);
  const preview = checked.preview;
  if (
    !preview ||
    preview.rows !== POST_REGISTER_COUNT ||
    preview.errors ||
    preview.notes ||
    preview.totals ||
    preview.records + preview.review + preview.duplicates !== POST_REGISTER_COUNT
  ) {
    throw new HttpError(409, "Sətir yoxlaması tamamlanmadı. İdxal siyahısında nəticəyə baxın.");
  }
  return startRun(session.id, user, false);
}
