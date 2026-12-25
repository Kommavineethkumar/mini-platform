// What the parts of the view share: the calls to the worker, and the ways a picture leaves the app, all by the person's press.
import { mini } from "@mini/sdk";
import type { QrCode } from "@mini/kit";
import type { Actions } from "./worker";

export const codes = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

/** Hands the person a file to save, and answers with what to tell them: nothing else shows that it went. */
export function saveFile(name: string, data: BlobPart, type: string): string {
  const url = URL.createObjectURL(new Blob([data], { type })), a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return `Saving “${name}” to your downloads.`;
}

/** The quiet margin a phone needs to find a code, in its own squares. */
export const MARGIN = 4;
/** About as wide as a picture for print should be. Every square is a whole number of pixels, so no edge is blurred. */
const PNG_WIDTH = 1200;

/** The code as a PNG picture: dark on white, whatever Mini's theme. */
export function pngOf(qr: QrCode): Promise<Blob> {
  const dim = qr.size + 2 * MARGIN, scale = Math.ceil(PNG_WIDTH / dim), canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = canvas.height = dim * scale;
  return new Promise((done, fail) => {
    if (!pen) { fail(new Error("This window could not draw the picture. Save it as SVG instead.")); return; }
    pen.fillStyle = "#fff"; // style-ok: a camera needs black on white
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = "#000"; // style-ok: a camera needs black on white
    qr.modules.forEach((row, y) => { row.forEach((dark, x) => { if (dark) pen.fillRect((x + MARGIN) * scale, (y + MARGIN) * scale, scale, scale); }); });
    canvas.toBlob((b) => (b ? done(b) : fail(new Error("This window could not draw the picture. Save it as SVG instead."))), "image/png");
  });
}

/** Some windows can not copy a picture at all: then there is no button for it. */
export const canCopy = (): boolean => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
export async function copyPicture(qr: QrCode): Promise<void> {
  // The picture goes in as a promise: some browsers take a copy only in the same moment as the press.
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(qr) })]); } catch { throw new Error("This window may not copy pictures. Download it instead."); }
}
