import { runCatalogJob, runGoodsJob, runTemplateJob } from "../lib/catalog-maintenance";
import { Router, type IRouter, type ErrorRequestHandler } from "express";
import { pool } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import { changed } from "../lib/live-updates";
import { ORIGIN } from "../lib/writing-policy";
import { HttpError } from "../lib/http-error";
import { accessList, toggleAccess } from "../lib/device-control";
import { ensureRecycleBin, recycleRecord, BIN_TAG } from "../lib/records";
import { monitor } from "../lib/server-monitor";

const router: IRouter = Router();
router.use(requireAuth, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!["super_admin", "admin"].includes(req.user!.role))
    throw new HttpError(403, "Səlahiyyət yoxdur");
  if (
    req.method === "POST" &&
    (req.get("origin") !== ORIGIN || !req.is("application/json"))
  )
    throw new HttpError(403, "Sorğu qəbul edilmədi");
  next();
});
router.get("/health", async (_req, res) => {
  res.json(await monitor());
});
router.get("/devices", async (req, res) => {
  res.json(await accessList(req.user!, req.sessionId!));
});
router.post("/devices", async (req, res) => {
  const { id, block } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || typeof block !== "boolean")
    throw new HttpError(400, "Cihazı seçin");
  await toggleAccess(req.user!, req.sessionId!, id, block);
  res.json({ ok: true });
});
router.use("/bin", (req, _res, next) => {
  if (req.user!.role !== "super_admin")
    throw new HttpError(403, "Səlahiyyət yoxdur");
  next();
});
router.get("/bin", async (_req, res) => {
  await ensureRecycleBin();
  const { rows } = await pool.query(
    `select b.record_id as id, r.plate_number, r.version, b.removed_at,b.expires_at,
    u.full_name, r.project_name from sb_registration.recycled_records b
    join public.records r on r.id=b.record_id left join public.users u on b.removed_by=u.id
    where r.cancel_reason=$1 and r.status='cancelled' and b.expires_at>now() order by b.removed_at desc`,
    [BIN_TAG],
  );
  res.json(rows);
});
router.post("/bin", async (req, res) => {
  const { id, version } = req.body ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(version))
    throw new HttpError(400, "Qeydi seçin");
  await recycleRecord(id, version, req.user!, true);
  changed("scale");
  res.json({ ok: true });
});
router.post("/catalog-maintenance", async (req,res) => {
  const user=req.user!;
  if (user.role!=="super_admin" || process.env.PUBLIC_APP_URL!=="https://test.sbconstruction.az" ||
      Reflect.get(globalThis,Symbol.for("sbstage-entry-1"))!==true)
    throw new HttpError(403,"Yalnız sınaq bazasının baş administratoru üçün.");
  const {list,apply,check}=req.body ?? {};
  if (typeof apply!=="boolean" || (apply && typeof check!=="string"))
    throw new HttpError(400,"Əvvəlcə nəticəni yoxlayın.");
  const data=await runCatalogJob(list,"stage",{id:user.id,fullName:user.fullName,role:user.role},apply,check);
  if (apply) {changed("scale"); changed("requests");}
  res.json(data);
});
router.post("/goods-maintenance", async (req,res) => {
  const user=req.user!;
  if (user.role!=="super_admin" || process.env.PUBLIC_APP_URL!=="https://test.sbconstruction.az" ||
      Reflect.get(globalThis,Symbol.for("sbstage-entry-1"))!==true)
    throw new HttpError(403,"Yalnız sınaq bazasının baş administratoru üçün.");
  const {packet,apply,preview}=req.body ?? {};
  if (typeof apply!=="boolean" || (apply && typeof preview!=="string"))
    throw new HttpError(400,"Əvvəlcə nəticəni yoxlayın.");
  const data=await runGoodsJob(packet,{id:user.id,fullName:user.fullName,role:user.role},apply,preview);
  if (apply) changed("scale");
  res.json(data);
});
router.post("/template-maintenance", async (req,res) => {
  const user=req.user!;
  if (user.role!=="super_admin" || process.env.PUBLIC_APP_URL!=="https://test.sbconstruction.az" ||
      Reflect.get(globalThis,Symbol.for("sbstage-entry-1"))!==true)
    throw new HttpError(403,"Yalnız sınaq bazasının baş administratoru üçün.");
  const {packet,apply,preview}=req.body ?? {};
  if (typeof apply!=="boolean" || (apply && typeof preview!=="string"))
    throw new HttpError(400,"Əvvəlcə nəticəni yoxlayın.");
  const data=await runTemplateJob(packet,"stage",{id:user.id,fullName:user.fullName,role:user.role},apply,preview);
  if (apply) changed("scale");
  res.json(data);
});
const fail: ErrorRequestHandler = (e, _req, res, _next) => {
  if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
  else
    res
      .status(503)
      .json({ error: "Əməliyyat tamamlanmadı. Vəziyyəti yeniləyin." });
};
router.use(fail);
export default router;
