import { Router, type IRouter } from "express";
import { ticketMass } from "@workspace/scale";
import { requirePermission } from "../lib/auth";
import { STATUS_LABELS } from "../lib/meta";
import { qrRuns } from "../lib/qr-matrix";
import { parseReceiptCode, receiptStatus, receiptUrl } from "../lib/receipt-qr";
import { canSeeRecord, serializeRecordById } from "../lib/records";

const router: IRouter = Router();
const headings = {
  verified: "Qəbz təsdiqləndi",
  pending: "Qeyd yoxlama gözləyir",
  changed: "Qeyd çapdan sonra dəyişib",
  cancelled: "Qəbz ləğv edilib",
  deleted: "Qeyd silinib",
  unknown: "Qəbz təsdiqlənmədi",
  unavailable: "Yoxlama müvəqqəti mümkün deyil",
};
function page(status: keyof typeof headings, info: string) {
  const color = status === "verified" ? "#08694c" : status === "pending" || status === "changed" ? "#8c4909" : "#ac2424";
  return `<!doctype html><html lang="az"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Qəbzin yoxlanması · SeaBreeze</title><style>
body{font:16px/1.5 system-ui,sans-serif;background:#eef4fa;color:#142940;margin:0;padding:6vh 4vw}
main{max-width:27rem;margin:auto;background:white;border-radius:16px;padding:1.5rem;box-shadow:0 10px 30px #213d5810}
b{color:#105ba5}h1{font-size:1.5rem;color:${color};line-height:1.25;margin:1rem 0}
p,dt{color:#496076}dl{margin:1.4rem 0}div{display:flex;justify-content:space-between;gap:1rem;border-bottom:1px solid #dae4ee;padding:.65rem 0}
dd{margin:0;text-align:right;font-weight:650;overflow-wrap:anywhere}p:last-child{margin-bottom:0;font-size:.9rem}
</style><main><b>SeaBreeze Construction</b><h1>${headings[status]}</h1>${info}</main></html>`;
}

function field(label: string, value: string | number) {
  const escaped = String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<div><dt>${label}</dt><dd>${escaped}</dd></div>`;
}

// Public verification uses only a signed reference. Reject invalid signatures
// before touching the records table and never send a record object to a scanner.
router.get("/q", async (req, res): Promise<void> => {
  res.set({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, noarchive, nofollow",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  try {
    const code = parseReceiptCode(req.query.t);
    const r = code && await serializeRecordById(code.id);
    const status = r && code ? receiptStatus(code, r) : "unknown";
    if (!r || !code || status === "unknown") {
      res.status(404).send(page("unknown", "<p>QR kodu yoxlayın və ya tərəzi postu ilə əlaqə saxlayın.</p>"));
      return;
    }
    if (status === "deleted") {
      res.status(410).send(page("deleted", "<p>Bu qəbz qüvvədən düşüb.</p>"));
      return;
    }
    const number = r.origin === "historical_excel" ? r.originalReceiptNo || r.receiptNo : r.receiptNo;
    const mass = ticketMass(r, r.lines);
    const kg = (n: number | null) => n == null ? "—" : n.toLocaleString("az-AZ", { maximumFractionDigits: 6 }) + " kq";
    const note = status === "verified" ? "Kağızdakı nömrəni və çəkiləri bu məlumatlarla tutuşdurun."
      : status === "changed" ? "Aşağıda cari məlumatlar göstərilir. Yenilənmiş qəbzi tələb edin."
      : status === "cancelled" ? "Bu qəbz qüvvədən düşüb." : "Yoxlama tamamlanana qədər qəbz təsdiqlənmiş sayılmır.";
    const rows = [
      field("Qeyd №", r.id), number && field("Qəbz №", number), field("Nüsxə", code.copy),
      field("Status", r.isOnSite && r.status === "active" ? "Ərazidə" : STATUS_LABELS[r.status]),
      field("Brutto", kg(r.grossKg)), field("Tara", kg(r.tareKg)), field("Netto", kg(mass.netKg)),
      mass.documentKg == null ? "" : field("Sənəd üzrə çəki", kg(mass.documentKg)),
    ].join("");
    res.send(page(status, `<dl>${rows}</dl><p>${note}</p>`));
  } catch {
    res.status(503).send(page("unavailable", "<p>Bir qədər sonra yenidən yoxlayın.</p>"));
  }
});

router.get("/records/:id/qr", requirePermission("records.view"), requirePermission("records.print"), async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const id = Number(req.params.id);
  const r = Number.isInteger(id) && id > 0 && id <= 2147483647 ? await serializeRecordById(id) : null;
  if (!r || !canSeeRecord(req.user!, r)) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  if (req.query.v !== String(r.version)) {
    res.status(409).json({ error: "Qeyd dəyişib. Qəbzi yenidən açın." });
    return;
  }
  const paths = ([1, 2] as const).map(copy => qrRuns(receiptUrl(r, copy))
    .map(([x, y, width]) => `M${x} ${y}h${width}v1h-${width}z`).join(""));
  res.json({ version: r.version, paths });
});

export default router;
