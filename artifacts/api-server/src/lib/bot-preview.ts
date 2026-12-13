const MAX_HEIGHT = 1100;
const MAX_WIDTH = 2000;
const GAP = 8;
/** WhatsApp takes pictures up to 5 MB. */
const MAX_BYTES = 4_500_000;

/**
 * ONE preview picture of a request's photos, side by side (left to right in the order they were sent), for the single
 * summary message. Each photo is turned upright by its camera orientation, shrunk to the same height and placed
 * whole: nothing is cropped and the proportions of each photo are kept. The originals are never touched.
 */
export async function composePhotoPreview(photos: Buffer[]): Promise<Buffer> {
  if (!photos.length) throw new Error("No photos to compose");
  const { default: sharp } = await import("sharp");
  const upright = await Promise.all(photos.map(async (bytes) => {
    const { data, info } = await sharp(bytes, { failOn: "none" }).rotate().flatten({ background: "#ffffff" }).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  }));
  // A common height, never enlarging a photo; then the whole row is brought inside the width limit.
  let height = Math.min(MAX_HEIGHT, ...upright.map((p) => p.height));
  const rowWidth = (h: number) => upright.reduce((sum, p) => sum + Math.round(p.width * h / p.height), 0) + GAP * (upright.length - 1);
  if (rowWidth(height) > MAX_WIDTH) height = Math.max(1, Math.floor(height * (MAX_WIDTH - GAP * (upright.length - 1)) / (rowWidth(height) - GAP * (upright.length - 1))));
  const cells = await Promise.all(upright.map(async (p) => {
    const width = Math.max(1, Math.round(p.width * height / p.height));
    return { width, input: await sharp(p.data).resize(width, height, { fit: "fill" }).toBuffer() };
  }));
  let left = 0;
  const composite = cells.map((c) => { const item = { input: c.input, left, top: 0 }; left += c.width + GAP; return item; });
  const canvas = () => sharp({ create: { width: left - GAP, height, channels: 3, background: "#ffffff" } }).composite(composite);
  for (const quality of [88, 75, 60, 45]) {
    const out = await canvas().jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_BYTES) return out;
  }
  throw new Error("Preview is too large");
}
