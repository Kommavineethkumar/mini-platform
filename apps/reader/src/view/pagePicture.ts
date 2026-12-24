// A page as a picture, for "Send page as a picture…": drawn once more off screen, large enough to read, and never kept.
import type { PdfDocument } from "../pdf";

/** Larger than the copy that is sent (`PICTURE_SENT`), so its small print is drawn and not enlarged. */
const SIDE = 1600;

export async function pagePicture(doc: Pick<PdfDocument, "getPage">, n: number, rotation = 0): Promise<Blob | null> {
  const page = await doc.getPage(n), turned = (page.rotate + rotation) % 360, plain = page.getViewport({ scale: 1, rotation: turned });
  const viewport = page.getViewport({ scale: SIDE / Math.max(plain.width, plain.height, 1), rotation: turned });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  try {
    await page.render({ canvasContext: ctx, viewport }).promise;
    return await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  } finally { canvas.width = 0; canvas.height = 0; }
}
