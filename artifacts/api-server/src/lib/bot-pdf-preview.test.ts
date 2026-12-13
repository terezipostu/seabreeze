import assert from "node:assert/strict";
import test from "node:test";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { renderPdfPreview } from "./bot-pdf-preview";

async function samplePdf(pages: number) {
  const doc = new PDFDocument({ size: [240, 340], margin: 12 });
  const chunks: Buffer[] = [];
  const ready = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (let page = 1; page <= pages; page++) {
    if (page > 1) doc.addPage();
    doc.text("Preview test " + page);
  }
  doc.end();
  return ready;
}

test("one conversion for concurrent reads of one PDF and separate previews for different documents", async () => {
  const one = await samplePdf(1);
  const two = await samplePdf(2);
  const first = renderPdfPreview(one);
  const repeated = renderPdfPreview(one);
  const separate = renderPdfPreview(two);
  assert.equal(first, repeated);
  assert.notEqual(first, separate);
  const [single, multi] = await Promise.all([first, separate]);
  const a = await sharp(single).metadata(), b = await sharp(multi).metadata();
  assert.equal(a.format, "jpeg");
  assert.equal(b.format, "jpeg");
  assert.equal(b.width, a.width);
  assert.equal(b.height, 2 * a.height!);
  for (const image of [single, multi]) assert.ok(image.length > 0 && image.length <= 5 * 1024 * 1024);
});

test("a failed conversion leaves no failed promise attached to the PDF", async () => {
  const invalid = Buffer.from("broken");
  const failed = renderPdfPreview(invalid);
  await assert.rejects(failed);
  const retried = renderPdfPreview(invalid);
  assert.notEqual(failed, retried);
  await assert.rejects(retried);
});
