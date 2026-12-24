// Arrange PDF pages (Labs): the part that needs a browser and the disk. A file is read through Mini, its pages are drawn on
// this device, and the new file is written beside the first. Nothing is sent anywhere.
import { mini } from "@mini/sdk";
// The one place that starts pdf.js, with its worker and its way round a frame that allows none. Reader owns it; both apps carry the same built piece.
import { openPdf, type PdfDocument } from "../../../reader/src/pdf";
import { formatBytes, nextFreeName } from "../core";
import { finishedPage } from "../papers/draw";
import { pageFor, writePdf } from "../papers/pdf";
import { photoType } from "../papers/plan";
import { joinPath, pathSafety, WORKSPACE } from "../policy";
import { packSteps } from "../zip/disk";
import { fileWriter } from "../zip/unpack";
import { MOST_ALL, MOST_FILE } from "./deck";
import { arrange, factsOf, hasNotes, type Facts } from "./pdf/arrange";
import { PdfProblem, type Pieces } from "./pdf/objects";
import { PdfFile } from "./pdf/open";
import { isEmpty, printOf, sideOf, type Seen } from "./see";

export class Stopped extends Error {}
const PIECE = 4 * 1024 * 1024;

export interface Opened { file: PdfFile; bytes: number; facts: Facts; /** What is drawn. */ shown: PdfDocument; close: () => void }

export async function readAll(path: string, size: number, go: () => boolean, far: (share: number) => void): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let next = 0, got = 0;
  // A few pieces at a time: most of the wait is on the way here.
  const reader = async () => {
    for (let at = next; at < size && go(); at = next) {
      const want = Math.min(PIECE, size - at);
      next += want;
      const piece = await packSteps.read(path, at, want);
      if (piece.length !== want) throw new PdfProblem("damaged", "It changed while it was being read. Try again.");
      out.set(piece, at);
      got += want;
      if (go()) far(got / size);
    }
  };
  await Promise.all([reader(), reader(), reader()]);
  if (!go()) throw new Stopped();
  return out;
}

/** What pdf.js draws from: it asks for the bytes it needs, which are here already. */
const asSource = (pieces: Pieces) => ({ length: pieces.length, initial: pieces.read(0, 65_536), reads: 0, read: async (from: number, to: number) => pieces.read(from, to) });

/**
 * One opening or closing at a time, across sheets too. pdf.js refuses to open a document on its worker while another one is
 * still being closed there, which would look like a damaged file.
 */
let gate: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = gate.then(work);
  gate = mine.catch(() => {});
  return mine;
}
export const show = (pieces: Pieces) => inTurn(() => openPdf(asSource(pieces)));
/** A close that never ends does not hold up what comes after it. */
export const putAway = (doc: PdfDocument) => inTurn(() => Promise.race([doc.destroy().catch(() => {}), new Promise<void>((ok) => { setTimeout(ok, 3000); })]));

/** Opens a PDF, or a picture as a PDF of one page. `held` is what the others take already. */
export async function openFile(path: string, held: number, go: () => boolean, far: (share: number) => void): Promise<Opened> {
  const { blocked, reason } = pathSafety(path), name = path.slice(path.lastIndexOf("/") + 1);
  if (blocked) throw new PdfProblem("none", reason ?? "This path is blocked.");
  const now = await mini.fs.stat(`${WORKSPACE}/${path}`);
  if (now.exists === false || now.kind !== "file") throw new PdfProblem("none", "It is no longer in this folder.");
  if (now.size > MOST_FILE) throw new PdfProblem("large", `It is ${formatBytes(now.size)}. Files up to ${formatBytes(MOST_FILE)} can go in.`);
  if (held + now.size > MOST_ALL) throw new PdfProblem("large", `All files together can be ${formatBytes(MOST_ALL)} at most.`);
  let bytes: Uint8Array;
  if (photoType(name)) {
    const page = await finishedPage(path, name, now.size, { quad: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], turn: 0, look: "photo" }, 6 * 1024 * 1024, go);
    bytes = writePdf([{ jpeg: page.jpeg, ...pageFor(page.w, page.h, "auto") }], name);
  } else bytes = await readAll(path, now.size, go, far);
  if (!go()) throw new Stopped();
  const file = new PdfFile(bytes);
  // Drawn from what would be saved, so a page that comes out wrong is seen here and not after sending it.
  const { pieces } = arrange(file.pages.map((_, page) => ({ file, page, turn: 0 as const })), name);
  let shown: PdfDocument;
  try { shown = await show(pieces); } catch { throw new PdfProblem("damaged", "Its pages could not be read. The file may be damaged."); }
  const close = () => void putAway(shown);
  if (!go()) { close(); throw new Stopped(); }
  if (shown.numPages !== file.pages.length) { close(); throw new PdfProblem("damaged", "Its pages could not be read. The file may be damaged."); }
  return { file, bytes: bytes.length, facts: factsOf(file), shown, close };
}

export interface Drawn { url: string; w: number; h: number }
export async function draw(shown: PdfDocument, at: number, long: number): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; page: Awaited<ReturnType<PdfDocument["getPage"]>> }> {
  const page = await shown.getPage(at + 1), whole = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(6, long / Math.max(whole.width, whole.height, 1)) });
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return { canvas, ctx, page };
}
/** Pixels along the long side of a little page. */
const LITTLE = 440;
/** A little page, and what can be told from it. */
export async function lookAt({ shown, file }: Opened, at: number): Promise<{ look: Drawn; seen: Seen }> {
  const { canvas, ctx, page } = await draw(shown, at, LITTLE), { width: w, height: h } = canvas, raster = { rgba: ctx.getImageData(0, 0, w, h).data, w, h };
  const runs = await page.getTextContent().then((text) => text.items, () => []), side = sideOf(runs, page.rotate);
  const seen: Seen = { empty: !runs.some((run) => run.str?.trim()) && !hasNotes(file, at) && isEmpty(raster), print: printOf(raster, runs), ...(side === undefined ? {} : { side }) };
  const look = { url: canvas.toDataURL("image/jpeg", 0.86), w, h };
  page.cleanup();
  canvas.width = canvas.height = 0;
  return { look, seen };
}
/** A page large enough to read. */
export async function lookCloser({ shown }: Opened, at: number): Promise<Drawn> {
  const { canvas, page } = await draw(shown, at, Math.min(2400, Math.max(1200, window.innerHeight * 2))), out = { url: canvas.toDataURL("image/jpeg", 0.9), w: canvas.width, h: canvas.height };
  page.cleanup();
  canvas.width = canvas.height = 0;
  return out;
}

/** The new file is opened once before it is kept: a PDF that can't be read is never left behind. */
async function sound(pieces: Pieces, pages: number): Promise<void> {
  let doc: PdfDocument | undefined;
  try { doc = await show(pieces); await doc.getPage(pages); if (doc.numPages !== pages) throw new Error("count"); }
  catch { throw new Error("The new PDF did not come out right, so nothing was saved."); }
  finally { if (doc) void putAway(doc); }
}

/** Writes one PDF under a name nothing has. It has no name of its own until it is whole. */
export async function savePdf(folder: string, name: string, pieces: Pieces, pages: number, go: () => boolean, far: (share: number) => void): Promise<string> {
  await sound(pieces, pages);
  const out = fileWriter(folder, packSteps);
  try {
    for (let at = 0; at < pieces.length; at += PIECE) {
      if (!go()) throw new Stopped();
      await out.write(pieces.read(at, at + PIECE));
      far(Math.min(1, (at + PIECE) / pieces.length));
    }
    if (!go()) throw new Stopped();
    return await out.finish(async () => nextFreeName(name, await packSteps.names(folder)));
  } catch (e) { await out.drop(); throw e; }
}

/** Makes a folder for several, under a name nothing has. */
export async function newFolder(beside: string, name: string): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const path = joinPath(beside, nextFreeName(name, await packSteps.names(beside), "dir"));
    if (await packSteps.folder(path)) return path;
    if (attempt >= 3) throw new Error("Files could not make the folder. Something else has its name.");
  }
}
