// Make a table from these files (Labs): the part that needs a browser and the disk. Files are read through Mini, on this device, and only
// read. What a cell keeps is the value and the line it came from; the words of a file are let go when the table closes.
import { mini } from "@mini/sdk";
import { officeReadError, readOfficeFile } from "@mini/filetext/office";
import { PdfPasswordError, type PdfDocument } from "../../../reader/src/pdf";
import { contentHash } from "../core";
import { pathSafety } from "../policy";
import { putAway, showPdf } from "../pdfpages/shown";
import { packSteps } from "../zip/disk";
import { readHad, readMine, VERSION, type Had, type Mine } from "./keep";
import { MOST_TEXT, paperOf, paperOfText, type Paper } from "./paper";
import { formOf, pageOf, pagesToRead, textOfFile, type Item } from "./sources";

const MB = 1024 * 1024, WHOLE = 8 * MB, MOST_BYTES = { pdf: 200 * MB, other: 8 * MB }, TIME = 30_000;

export type Got = { paper: Paper; skipped?: number } | { none: true } | { failed: string };
const FAILED = "It could not be read. The file may be damaged.";

async function openPdf(item: Item): Promise<PdfDocument> {
  // A small file comes whole; of a large one only what is asked for.
  const whole = item.size <= WHOLE ? await packSteps.read(item.path, 0, item.size) : undefined;
  const read = whole ? async (from: number, to: number) => whole.subarray(from, to) : async (from: number, to: number) => packSteps.read(item.path, from, to - from);
  return showPdf({ length: whole ? whole.length : item.size, initial: whole ? whole.subarray(0, 65_536) : await packSteps.read(item.path, 0, 65_536), reads: 0, read });
}
async function pdfPaper(doc: PdfDocument, go: () => boolean): Promise<Got> {
  const wanted = pagesToRead(doc.numPages), pages: ReturnType<typeof pageOf>[] = [];
  for (let n = 0; n < doc.numPages; n++) {
    if (!wanted.includes(n)) { pages.push({ w: 1, h: 1, runs: [] }); continue; }
    if (!go()) break;
    const page = await doc.getPage(n + 1), view = page.getViewport({ scale: 1 }), { items } = await page.getTextContent();
    pages.push(pageOf(view.width, view.height, items, view));
    page.cleanup();
  }
  const paper = paperOf(pages), skipped = doc.numPages - wanted.length;
  // A stamp or a page number on a scan is not its text.
  return paper.lines.reduce((n, l) => n + l.text.length, 0) < 12 ? { none: true } : { paper, ...(skipped ? { skipped } : {}) };
}
const pdfFault = (e: unknown) => (e instanceof PdfPasswordError ? "It is locked with a password." : FAILED);

async function wordsOf(item: Item): Promise<Got & { text?: string }> {
  if (item.size > MOST_BYTES.other) return { failed: "It is too large to be read here." };
  const bytes = await packSteps.read(item.path, 0, item.size), form = formOf(item.name);
  let text: string | undefined;
  if (form === "office" || /\.xlsx$/i.test(item.name)) {
    try { text = (await readOfficeFile(new File([bytes.slice().buffer as ArrayBuffer], item.name), MOST_TEXT)).text; }
    catch (e) { const said = officeReadError(e); return /No text/.test(said) ? { none: true } : { failed: said }; }
  } else text = textOfFile(item.name, bytes);
  if (text === undefined) return { failed: "It is not text." };
  return text.trim() ? { paper: paperOfText(text), text } : { none: true };
}

/** One file as a paper, or in words why there is none. */
export async function readItem(item: Item, go: () => boolean): Promise<Got> {
  if (pathSafety(item.path).blocked) return { failed: "Files keeps this one closed." };
  if (formOf(item.name) === "picture") return { none: true };
  let doc: PdfDocument | undefined, over = false, timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Got>((ok) => { timer = setTimeout(() => ok({ failed: "It takes too long to read." }), TIME); });
  try {
    if (formOf(item.name) !== "pdf") return await Promise.race([wordsOf(item), late]);
    if (item.size > MOST_BYTES.pdf) return { failed: "It is too large to be read here." };
    return await Promise.race([(async () => { doc = await openPdf(item); if (over) { void putAway(doc); return { none: true as const }; } return pdfPaper(doc, go); })().catch((e): Got => ({ failed: pdfFault(e) })), late]);
  } catch { return { failed: "Files could not read it." }; }
  finally { over = true; clearTimeout(timer); if (doc) void putAway(doc); }
}

// ---- looking at a file beside its row

export type Source = { kind: "pages"; paper: Paper; count: number; draw: (page: number, width: number) => Promise<{ url: string; ratio: number }>; close: () => void }
  | { kind: "text"; paper: Paper; lines: string[]; office: boolean; close: () => void }
  | { kind: "picture"; url: string; close: () => void };

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
export async function openSource(item: Item): Promise<Source> {
  if (pathSafety(item.path).blocked) throw new Error("Files keeps this one closed.");
  const form = formOf(item.name);
  if (form === "picture") {
    if (item.size > 60 * MB) throw new Error("It is too large to show here.");
    const parts: ArrayBuffer[] = [];
    for (let at = 0; at < item.size; at += WHOLE) parts.push((await packSteps.read(item.path, at, Math.min(WHOLE, item.size - at))).slice().buffer as ArrayBuffer);
    const url = URL.createObjectURL(new Blob(parts, { type: TYPES[item.name.slice(item.name.lastIndexOf(".") + 1).toLowerCase()] ?? "image/jpeg" }));
    return { kind: "picture", url, close: () => URL.revokeObjectURL(url) };
  }
  if (form !== "pdf") {
    const got = await wordsOf(item);
    if ("failed" in got) throw new Error(got.failed);
    return { kind: "text", paper: "paper" in got ? got.paper : paperOfText(""), lines: (got.text ?? "").slice(0, MOST_TEXT).split(/\r\n|\r|\n/), office: form === "office" || form === "sheet", close: () => {} };
  }
  let doc: PdfDocument;
  try { doc = await openPdf(item); } catch (e) { throw new Error(pdfFault(e)); }
  const got = await pdfPaper(doc, () => true).catch((): Got => ({ none: true }));
  return {
    kind: "pages", paper: "paper" in got ? got.paper : paperOf([]), count: doc.numPages, close: () => void putAway(doc),
    draw: async (n, width) => {
      const page = await doc.getPage(n + 1), whole = page.getViewport({ scale: 1 }), view = page.getViewport({ scale: Math.min(4, width / Math.max(1, whole.width)) });
      const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      canvas.width = Math.max(1, Math.round(view.width)); canvas.height = Math.max(1, Math.round(view.height));
      if (!ctx) throw new Error("There was not enough memory to draw it.");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: view }).promise;
      const url = canvas.toDataURL("image/jpeg", 0.9);
      page.cleanup();
      canvas.width = canvas.height = 0;
      return { url, ratio: whole.width / Math.max(1, whole.height) };
    },
  };
}

// ---- what is kept

/** Files in one entry, so that none comes near the most Mini keeps under one name (1 MB). */
const EACH = 40;
export interface Store { load(): Promise<{ mine: Mine; had: Map<string, Had> }>; mine(mine: Mine): Promise<void>; had(had: ReadonlyMap<string, Had>): Promise<void> }
export function storeFor(folder: string, workspace: string | undefined): Store {
  const key = `filestable:${contentHash(folder)}`;
  return {
    load: async () => {
      const mine = readMine(await mini.kv.get(key, workspace)), had = new Map<string, Had>();
      for (let i = 0; i < 100; i++) {
        const part = await mini.kv.get(`${key}:${i}`, workspace);
        if (!part) break;
        for (const [path, h] of readHad(part)) had.set(path, h);
      }
      return { mine, had };
    },
    mine: async (value) => { await mini.kv.set(key, value, workspace); },
    had: async (value) => {
      const all = [...value];
      let i = 0;
      for (; i * EACH < all.length; i++) await mini.kv.set(`${key}:${i}`, { v: VERSION, files: Object.fromEntries(all.slice(i * EACH, (i + 1) * EACH)) }, workspace);
      for (; i < 100 && (await mini.kv.get(`${key}:${i}`, workspace)); i++) await mini.kv.delete(`${key}:${i}`, workspace);
    },
  };
}
