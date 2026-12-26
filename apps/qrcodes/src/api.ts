// What the parts of the view share: the calls to the worker, and the ways a picture leaves the app, all by the person's press.
import { mini } from "@mini/sdk";
import { type Drawing, drawingOf, LETTERS, MARGIN, pictureBox, PICTURE_MAX } from "./design";
import type { Shown } from "./Picture";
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

export { MARGIN } from "./design";
/** About as wide as a picture for print should be. Every square is a whole number of pixels, so no edge is blurred. */
const PNG_WIDTH = 1200;

const NO_PICTURE = "This window could not draw the picture. Save it as SVG instead.";
/** The code as a PNG picture, in its own colours whatever Mini's theme. */
export async function pngOf(code: Shown): Promise<Blob> {
  const { qr, design } = code;
  if (design) return paint(drawingOf(code, design));
  const dim = qr.size + 2 * MARGIN, scale = Math.ceil(PNG_WIDTH / dim), canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = canvas.height = dim * scale;
  return new Promise((done, fail) => {
    if (!pen) { fail(new Error(NO_PICTURE)); return; }
    pen.fillStyle = "#fff"; // style-ok: a camera needs black on white
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = "#000"; // style-ok: a camera needs black on white
    qr.modules.forEach((row, y) => { row.forEach((dark, x) => { if (dark) pen.fillRect((x + MARGIN) * scale, (y + MARGIN) * scale, scale, scale); }); });
    canvas.toBlob((b) => (b ? done(b) : fail(new Error(NO_PICTURE))), "image/png");
  });
}

/** Some windows can not copy a picture at all: then there is no button for it. */
export const canCopy = (): boolean => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
export async function copyPicture(code: Shown): Promise<void> {
  // The picture goes in as a promise: some browsers take a copy only in the same moment as the press.
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(code) })]); } catch { throw new Error("This window may not copy pictures. Download it instead."); }
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error("That file is not a picture this window can open.")); i.src = src; });
}
/** Paints it part by part. An SVG drawn as one picture would leave out the picture in its middle in some windows. */
async function paint(g: Drawing): Promise<Blob> {
  const scale = Math.ceil(PNG_WIDTH / g.w), canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = Math.round(g.w * scale); canvas.height = Math.round(g.h * scale);
  if (!pen) throw new Error(NO_PICTURE);
  pen.scale(scale, scale);
  let ink: string | CanvasGradient = g.ink;
  if (g.inkEnd) { ink = pen.createLinearGradient(0, 0, g.w, g.h); ink.addColorStop(0, g.ink); ink.addColorStop(1, g.inkEnd); }
  for (const p of g.parts) {
    if ("d" in p) { pen.fillStyle = p.fill === "ink" ? ink : g.paper; pen.fill(new Path2D(p.d)); continue; }
    pen.save();
    if ("line" in p) {
      pen.translate(p.x, p.y); pen.scale(p.scale, p.scale);
      pen.strokeStyle = g.ink; pen.lineWidth = p.width; pen.lineCap = pen.lineJoin = "round";
      for (const d of p.line) pen.stroke(new Path2D(d));
    } else if ("words" in p) {
      pen.fillStyle = g.paper; pen.textAlign = "center"; pen.font = `700 100px ${LETTERS}`;
      // Set at a size letters are made for, then made smaller: at three pixels their gaps would be rounded.
      pen.translate(p.x, p.y); pen.scale(p.size / 100, p.size / 100); pen.fillText(p.words.trim(), 0, 0);
    } else {
      pen.clip(new Path2D(pictureBox(p.x, p.y, p.size, p.size, p.round))); fitIn(pen, await load(p.picture), p.x, p.y, p.size);
    }
    pen.restore();
  }
  return new Promise((done, fail) => { canvas.toBlob((b) => (b ? done(b) : fail(new Error(NO_PICTURE))), "image/png"); });
}
/** The whole picture, as large as fits in a square and in the middle of it. */
function fitIn(pen: CanvasRenderingContext2D, i: HTMLImageElement, x: number, y: number, side: number): void {
  const wide = i.naturalWidth || side, high = i.naturalHeight || side, by = side / Math.max(wide, high);
  pen.drawImage(i, x + (side - wide * by) / 2, y + (side - high * by) / 2, wide * by, high * by);
}

/** A picture file the person chose, ready to draw. */
export async function openPicture(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try { return await load(url); } finally { URL.revokeObjectURL(url); }
}
/** Small enough to keep with a code, and sharp enough for its middle. See-through parts stay so where the picture is small as a PNG. */
export async function smallPicture(file: File): Promise<string> {
  const image = await openPicture(file);
  for (const [side, type] of [[160, "image/png"], [112, "image/png"], [160, "image/jpeg"], [96, "image/jpeg"]] as const) {
    const canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
    canvas.width = canvas.height = side;
    if (!pen) break;
    if (type === "image/jpeg") { pen.fillStyle = "#fff"; pen.fillRect(0, 0, side, side); } // style-ok: what is see-through in a photo turns black otherwise
    fitIn(pen, image, 0, 0, side);
    const data = canvas.toDataURL(type, 0.85);
    if (data.length <= PICTURE_MAX && data.startsWith("data:image/")) return data;
  }
  throw new Error("That picture could not be made small enough. Try another one.");
}
