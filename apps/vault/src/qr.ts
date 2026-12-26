// Reads the QR code in a picture, on this computer: the picture goes nowhere and is not kept. The reader (jsQR, Apache-2.0) is
// loaded when a picture is first given.
export const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/gif,image/bmp";
const MAX_BYTES = 20 * 1024 * 1024;
/** Long sides to try: a photo reads better small, a screenshot of a whole screen needs its detail. */
const SIDES = [1000, 2000, 500];
export type ReadPicture = { ok: true; text: string } | { ok: false; why: string };

export async function readQr(file: Blob): Promise<ReadPicture> {
  if (file.type && !file.type.startsWith("image/")) return { ok: false, why: "That is not a picture. Give Vault a screenshot or photo of the QR code." };
  if (file.size > MAX_BYTES) return { ok: false, why: "This picture is too large. Cut it down to the QR code and try again." };
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file); } catch { return { ok: false, why: "Vault cannot open this picture. Save it as PNG or JPEG and try again." }; }
  try {
    const { default: jsQR } = await import("jsqr");
    const long = Math.max(picture.width, picture.height), tried = new Set<number>();
    for (const side of SIDES) {
      const scale = Math.min(1, side / long), width = Math.max(1, Math.round(picture.width * scale)), height = Math.max(1, Math.round(picture.height * scale));
      if (tried.has(width)) continue;
      tried.add(width);
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const pen = canvas.getContext("2d", { willReadFrequently: true });
      if (!pen) break;
      // A picture with a clear ground is read as if it lay on white.
      pen.fillStyle = "white"; pen.fillRect(0, 0, width, height); pen.drawImage(picture, 0, 0, width, height);
      const found = jsQR(pen.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: "attemptBoth" });
      canvas.width = 0;
      if (found?.data) return { ok: true, text: found.data };
    }
    return { ok: false, why: "Vault found no QR code in this picture. Take one with the whole code in it, straight and sharp." };
  } catch { return { ok: false, why: "Vault could not read this picture. Use the key the site shows beside the QR code instead." }; } finally { picture.close(); }
}
