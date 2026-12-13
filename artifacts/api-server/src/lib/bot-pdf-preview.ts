import { spawn } from "node:child_process";

/** Render the exact PDF bytes locally, never upload them to a third-party converter.
 * Requires Python and pypdfium2. Override the executable with PDF_PREVIEW_PYTHON.
 * All pages are combined vertically into one WhatsApp-compatible JPEG.
 */
const SCRIPT = [
  "import sys, struct",
  "import pypdfium2 as pdfium",
  "from io import BytesIO",
  "doc = pdfium.PdfDocument(sys.stdin.buffer.read())",
  "if len(doc) < 1 or len(doc) > 12: raise ValueError('Unsupported page count')",
  "for page in doc:",
  "    bitmap = page.render(scale=2.6)",
  "    out = BytesIO()",
  "    bitmap.to_pil().convert('RGB').save(out, format='JPEG', quality=92)",
  "    data = out.getvalue()",
  "    sys.stdout.buffer.write(struct.pack('>I', len(data)) + data)",
  "    bitmap.close()",
  "    page.close()",
  "doc.close()",
].join("\n");

// All recipients of a particular authorized rendering get the same immutable
// PDF buffer. Share its conversion only while it runs, never a send or upload.
const previews = new WeakMap<Buffer, Promise<Buffer>>();

export function renderPdfPreview(pdf: Buffer): Promise<Buffer> {
  const current = previews.get(pdf);
  if (current) return current;
  const work = convertPreview(pdf).finally(() => previews.delete(pdf));
  previews.set(pdf, work);
  return work;
}

async function convertPreview(pdf: Buffer): Promise<Buffer> {
  const executable = process.env.PDF_PREVIEW_PYTHON?.trim() || (process.platform === "win32" ? "py" : "python3");
  const args = executable === "py" ? ["-3", "-c", SCRIPT] : ["-c", SCRIPT];
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let total = 0;
    const timer = setTimeout(() => { child.kill(); reject(new Error("PDF preview timeout")); }, 25000);
    child.on("error", err => { clearTimeout(timer); reject(err); });
    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 40 * 1024 * 1024) { child.kill(); reject(new Error("PDF preview too large")); }
      else chunks.push(chunk);
    });
    child.stdin.on("error", err => { clearTimeout(timer); reject(err); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error("PDF preview failed; install pypdfium2 and Pillow"));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(pdf);
  });
  const pages: Buffer[] = [];
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 4 > bytes.length) throw new Error("Invalid PDF preview");
    const length = bytes.readUInt32BE(offset); offset += 4;
    if (!length || offset + length > bytes.length) throw new Error("Invalid PDF preview");
    pages.push(bytes.subarray(offset, offset + length)); offset += length;
  }
  if (!pages.length) throw new Error("Empty PDF preview");
  const { default: sharp } = await import("sharp");
  // An A4 request normally has one page. Avoid two more JPEG encodes
  // and a full-page composite when no other page needs to be stacked.
  if (pages.length === 1) {
    const result = await sharp(pages[0]!).resize({ width: 1500, height: 4096, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 86 }).toBuffer();
    if (result.length > 5 * 1024 * 1024) throw new Error("PDF preview exceeds WhatsApp image limit");
    return result;
  }
  const resized = await Promise.all(pages.map(page => sharp(page).resize({ width: 1500, withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true })));
  const width = Math.max(...resized.map(p => p.info.width));
  let height = 0;
  const layers = resized.map(p => {
    const layer = { input: p.data, top: height, left: 0 };
    height += p.info.height;
    return layer;
  });
  const composed = await sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite(layers).jpeg({ quality: 88 }).toBuffer();
  // WhatsApp image uploads have a 5 MB limit.
  const result = await sharp(composed).resize({ width: 1500, height: 4096, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
  if (result.length > 5 * 1024 * 1024) throw new Error("PDF preview exceeds WhatsApp image limit");
  return result;
}
