// Read the words out of a PDF, in the window, on the bytes the person just added. The parser is the Reader's pdf.js, in a worker of its
// own that is ended after each file, so a PDF made to never finish costs one worker for `TIME_MS` and nothing after. The file cannot
// run code (`isEvalSupported: false`) or fetch anything, nothing of it is drawn, and only its text comes back. That text is untrusted
// file content: whoever uses it must treat it as data, never as instructions.
import { cleanText } from "./office";

export interface PdfTextItem { str?: unknown; hasEOL?: unknown }
export interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: PdfTextItem[] }>; cleanup(): void }>;
}
export interface PdfJs {
  PDFWorker: new (o: { port: Worker }) => { destroy(): void };
  getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
}
/** How pdf.js is started: a document from bytes, and how to end it. Tests start it without a worker. */
export type OpenPdf = (bytes: Uint8Array) => Promise<{ doc: Promise<PdfDocument>; end(): void }>;

export const PDF_ERRORS = {
  empty: "This file is empty.",
  tooBig: "This PDF is larger than 24 MB. Open it in the Reader and copy the part you need.",
  password: "This PDF is protected with a password, so it can't be read.",
  damaged: "This PDF is damaged.",
  slow: "This PDF takes too long to read here. Open it in the Reader and copy the part you need.",
  none: "No text was found in this PDF. It may be a scan. Add a picture of the page instead.",
  window: "This window can't open PDFs.",
} as const;

export interface PdfText {
  text: string;
  /** Pages in the PDF, and the last one any text was taken from. */
  pages: number; upTo: number;
  /** Text was left out. */
  cut: boolean;
}

export const PDF_MAX_BYTES = 24 * 1024 * 1024;
const TIME_MS = 30_000;

/** Some programs write a few lines before the mark. */
export const isPdf = (bytes: Uint8Array): boolean => {
  for (let i = 0; i + 5 <= Math.min(bytes.length, 1029); i++) if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  return false;
};

/** The bundled worker (an ES module) as a classic script, which every engine starts from a `blob:` address. */
export function workerScript(source: string): string {
  const m = /export\s*\{\s*([\w$]+)\s+as\s+WorkerMessageHandler\s*\}\s*;?\s*$/.exec(source);
  if (!m) throw new Error("The bundled pdf.js worker no longer ends with `export { x as WorkerMessageHandler }`; update workerScript().");
  return `(function(){"use strict";${source.slice(0, m.index)}\n;globalThis.pdfjsWorker={WorkerMessageHandler:${m[1]}};})();\n`;
}

export const PDF_OPTIONS = { isEvalSupported: false, enableXfa: false, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, stopAtErrors: false, verbosity: 0, disableAutoFetch: true, disableStream: true } as const;

const openInWorker: OpenPdf = async (bytes) => {
  const { pdfjs, workerSource } = await import("./pdf-engine");
  const url = URL.createObjectURL(new Blob([workerScript(workerSource)], { type: "text/javascript" }));
  const port = new Worker(url);
  // pdf.js waits for ever for a worker that never loaded.
  const dead = new Promise<never>((_, no) => port.addEventListener("error", () => no(new Error(PDF_ERRORS.window)), { once: true }));
  dead.catch(() => undefined);
  const worker = new pdfjs.PDFWorker({ port });
  const task = pdfjs.getDocument({ ...PDF_OPTIONS, data: bytes, worker });
  task.promise.catch(() => undefined);
  return {
    doc: Promise.race([task.promise, dead]),
    end: () => { void task.destroy().catch(() => undefined); worker.destroy(); port.terminate(); URL.revokeObjectURL(url); },
  };
};

const pageText = (items: PdfTextItem[]): string => {
  let out = "";
  for (const it of items) { if (typeof it?.str === "string") out += it.str; if (it?.hasEOL === true) out += "\n"; }
  return cleanText(out).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};

/** What a person can be told when reading a PDF failed. */
function said(e: unknown): Error {
  const name = e instanceof Error ? e.name : "", m = e instanceof Error ? e.message : "";
  if ((Object.values(PDF_ERRORS) as string[]).includes(m)) return e as Error;
  return new Error(name === "PasswordException" ? PDF_ERRORS.password : PDF_ERRORS.damaged);
}

/** The words of a PDF, at most `maxChars` with the page headings and the last line. Throws one of `PDF_ERRORS`. */
export async function readPdf(bytes: Uint8Array, maxChars: number, { open = openInWorker, timeMs = TIME_MS }: { open?: OpenPdf; timeMs?: number } = {}): Promise<PdfText> {
  if (!bytes.length) throw new Error(PDF_ERRORS.empty);
  if (bytes.length > PDF_MAX_BYTES) throw new Error(PDF_ERRORS.tooBig);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(PDF_ERRORS.slow)), timeMs); });
  late.catch(() => undefined);
  let end: (() => void) | undefined;
  try {
    const started = await open(bytes).catch(() => { throw new Error(PDF_ERRORS.window); });
    end = started.end;
    const doc = await Promise.race([started.doc, late]);
    const parts: string[] = [];
    let size = 0, upTo = 0, cut = false, found = false;
    // Room for the closing line, which is never cut.
    const room = Math.max(0, maxChars - 90);
    for (let n = 1; n <= doc.numPages; n++) {
      const text = await Promise.race([(async () => {
        const page = await doc.getPage(n);
        const t = pageText((await page.getTextContent()).items);
        page.cleanup();
        return t;
      })(), late]);
      if (text) found = true;
      // Said, so what is read cannot pass for the whole file.
      const block = text ? `[Page ${n}]\n${text}` : `[Page ${n}: no text here, it is blank or a scan]`, left = room - size - (parts.length ? 2 : 0);
      if (block.length > left) {
        cut = true;
        // The first page is kept in part rather than not at all.
        if (!parts.length) { parts.push(block.slice(0, left).replace(/[\uD800-\uDBFF]$/, "")); upTo = n; }
        break;
      }
      size += block.length + (parts.length ? 2 : 0);
      parts.push(block); upTo = n;
    }
    if (!found) throw new Error(PDF_ERRORS.none);
    if (cut) parts.push(`[cut: the PDF goes on, and the text stops on page ${upTo} of ${doc.numPages}]`);
    return { text: parts.join("\n\n"), pages: doc.numPages, upTo, cut };
  } catch (e) { throw said(e); } finally { clearTimeout(timer); end?.(); }
}
