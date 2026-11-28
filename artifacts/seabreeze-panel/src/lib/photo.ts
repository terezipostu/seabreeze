/**
 * Profile photos are made small in the browser before they are sent: a centred
 * square, at most 320 px, JPEG. The server stores what it gets and only checks
 * the size and the real file type.
 */

/** Largest decoded photo the server stores. */
const MAX_BYTES = 256 * 1024;
/** Longest data URL the server accepts. */
const MAX_DATA_URL_LENGTH = 400_000;
const JPEG_PREFIX = "data:image/jpeg;base64,";
const SIDES = [320, 240, 160];
const QUALITIES = [0.86, 0.72, 0.58];

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("The file is not an image this browser can read"));
    };
    img.src = url;
  });
}

function fits(dataUrl: string): boolean {
  if (!dataUrl.startsWith(JPEG_PREFIX) || dataUrl.length > MAX_DATA_URL_LENGTH) return false;
  return Math.ceil(((dataUrl.length - JPEG_PREFIX.length) * 3) / 4) <= MAX_BYTES;
}

/**
 * Returns the picture as a small square JPEG data URL. Throws when the file
 * cannot be read as an image.
 */
export async function resizeProfilePhoto(file: Blob): Promise<string> {
  const img = await loadImage(file);
  const crop = Math.min(img.naturalWidth, img.naturalHeight);
  if (!crop) throw new Error("The image is empty");
  const sx = (img.naturalWidth - crop) / 2;
  const sy = (img.naturalHeight - crop) / 2;

  for (const side of SIDES) {
    const size = Math.min(side, crop);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available");
    // JPEG has no transparency: a see-through picture gets a white ground, not a black one.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, crop, crop, 0, 0, size, size);
    for (const quality of QUALITIES) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (fits(dataUrl)) return dataUrl;
    }
  }
  throw new Error("The image could not be made small enough");
}
