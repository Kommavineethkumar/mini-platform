// The pdf.js seam. Everything that touches the vendored build goes through here (and its lazy half, `pdf-engine.ts`), so the
// rest of the app (and its tests) deal in small typed shapes, and a pdf.js upgrade changes these two files.
//
// Sandbox note: an app frame is an opaque-origin document (CSP `sandbox`), so `new Worker("<package url>")` is refused as
// cross-origin, and (found by tools/e2e/reader.e2e.mjs) a *module* worker from a `blob:null/...` URL fails to load too, while
// pdf.js, handed a `workerPort`, never falls back and would hang on "Opening...". So the worker bundle is turned into a classic
// script (`workerScript`) and started from a `blob:` URL (the CSP allows `blob:`). If the worker cannot start, the very same
// script runs on the main thread (pdf.js's "fake worker"), slower on huge files but the PDF still opens.
//
// Load note: the vendored build is ~1.6 MB, so it is imported lazily (`pdf-engine.ts`, one `import()` below) on the first
// `startPdf()`/`openPdf()` and never at startup. Only types and small helpers are in the startup bundle.
import { MIB, type RangeSource } from "./ranged";

/** `rotation`: the total rotation drawn, in degrees (the page's own /Rotate plus whatever was asked for). */
export interface PdfViewport {
  width: number; height: number; scale: number; rotation: number;
  /** A PDF user-space rectangle in viewport pixels; under rotation its corners may come back in either order. */
  convertToViewportRectangle(rect: [number, number, number, number]): [number, number, number, number];
}
export interface PdfTextContent { items: ({ str?: string; transform?: number[]; width?: number; dir?: string; fontName?: string; hasEOL?: boolean })[]; styles: Record<string, { fontFamily?: string }> }
/** One page's pdf.js text items in order (items whose `str` is undefined left out), and whether a line ends after each. */
export interface PageItems { strs: string[]; eol: boolean[] }
/**
 * A page's text items in the form find reads them. The text layer makes one span for every item whose `str` is not
 * undefined, so exactly those are kept, in order, and `strs[i]` is the text of span `i`; a `str` that is not a string
 * is kept as "" to hold its place. The content comes from the PDF: nothing here throws, a malformed object gives what
 * could be read before the fault.
 */
export function pageItemsOf(tc: PdfTextContent): PageItems {
  const strs: string[] = [], eol: boolean[] = [];
  try {
    const items: unknown = (tc as { items?: unknown } | null | undefined)?.items;
    if (!Array.isArray(items)) return { strs, eol };
    for (const it of items as unknown[]) {
      if (typeof it !== "object" || it === null) continue;
      const { str, hasEOL } = it as { str?: unknown; hasEOL?: unknown };
      if (str === undefined) continue;
      strs.push(typeof str === "string" ? str : "");
      eol.push(hasEOL === true);
    }
  } catch { /* a getter that throws: keep the items read so far */ }
  return { strs, eol };
}
export interface PdfRenderTask { promise: Promise<void>; cancel(): void }
export interface PdfPage {
  pageNumber: number;
  /** The page's own /Rotate in degrees (0, 90, 180 or 270); `getViewport` applies it when no rotation is passed. */
  readonly rotate: number;
  getViewport(o: { scale: number; rotation?: number }): PdfViewport;
  getTextContent(): Promise<PdfTextContent>;
  /** The page's annotations; untrusted, so read only through `linksOf`. */
  getAnnotations(): Promise<PdfAnnotation[]>;
  /** `annotationMode` 2 leaves out the form fields pdf.js would have a person type in. */
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[]; annotationMode?: number }): PdfRenderTask;
  /** Parses the page's drawing operators without drawing; this is what loads its fonts into `commonObjs`. */
  getOperatorList(): Promise<unknown>;
  /** Document-wide objects (fonts) by id. `get(id, callback)` waits for the object and calls back once it is resolved. */
  commonObjs: {
    has(id: string): boolean;
    get(id: string): { name?: string };
    get(id: string, callback: (data: { name?: string } | string | null) => void): null;
  };
  cleanup(): void;
}
/** One of a page's annotations as pdf.js gives it (only what links read). It comes from the PDF, so nothing in it is
 *  promised: every field is `unknown` and the reader checks each one. pdf.js means `subtype` (`"Link"`...), `rect` (four
 *  numbers), `unsafeUrl` (the raw URI), `url` (the URI pdf.js accepted and repaired), `action` (a named action such as
 *  `NextPage`) and `dest` (an explicit destination array or a named one). */
export interface PdfAnnotation { subtype: unknown; rect: unknown; url?: unknown; unsafeUrl?: unknown; dest?: unknown; action?: unknown }
export interface PdfOutlineEntry { title: string; dest: string | unknown[] | null; items?: PdfOutlineEntry[] }
export interface PdfDocument {
  numPages: number;
  fingerprints: (string | null)[];
  getPage(n: number): Promise<PdfPage>;
  getPageLabels(): Promise<string[] | null>;
  getOutline(): Promise<PdfOutlineEntry[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
  /** `metadata`: the file's XMP, by the name of each field in lower case ("dc:creator"); untrusted. */
  getMetadata(): Promise<{ info?: Record<string, unknown>; metadata?: { get(name: string): unknown } | null }>;
  destroy(): Promise<void>;
}
/** `textDivs`: one span per text item whose `str` is not undefined, in item order (a span for "" is never shown). */
export interface TextLayerCtor {
  new (o: { textContentSource: ReadableStream | PdfTextContent; container: HTMLElement; viewport: PdfViewport }):
    { readonly textDivs: HTMLElement[]; render(): Promise<void>; cancel(): void };
}
/** pdf.js's `PDFDataRangeTransport`: it asks `requestDataRange` for bytes and is answered with `onDataRange`. */
export interface RangeTransportBase { onDataRange(begin: number, chunk: Uint8Array): void; requestDataRange(begin: number, end: number): void; abort(): void }
export type RangeTransportCtor = new (length: number, initialData: Uint8Array | null, progressiveDone?: boolean, filename?: string | null) => RangeTransportBase;
export interface PdfJs {
  PDFDataRangeTransport: RangeTransportCtor;
  getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
  GlobalWorkerOptions: { workerPort: Worker | null; workerSrc: string };
  TextLayer: TextLayerCtor;
  version: string;
}

let engine: Promise<typeof import("./pdf-engine")> | null = null;
/** The pdf.js engine (`pdf-engine.ts`: `pdfjs`, `TextLayer`, `SourceTransport`, `pdfjsVersion`), fetched once. A failed fetch is not remembered, so the next open retries. */
export const loadPdfEngine = () => (engine ??= import("./pdf-engine").catch((e) => { engine = null; throw e; }));

/** The bundled worker (an ES module) as a classic script: no `export`, strict, in a function scope, and it publishes
 *  `globalThis.pdfjsWorker` so the same text works as a Worker and, on the main thread, as pdf.js's fake worker. */
export function workerScript(source: string): string {
  const m = /export\s*\{\s*([\w$]+)\s+as\s+WorkerMessageHandler\s*\}\s*;?\s*$/.exec(source);
  if (!m) throw new Error("The bundled pdf.js worker no longer ends with `export { x as WorkerMessageHandler }`; update workerScript().");
  return `(function(){"use strict";${source.slice(0, m.index)}\n;globalThis.pdfjsWorker={WorkerMessageHandler:${m[1]}};})();\n`;
}

let url: string | null = null;
let port: Worker | null = null;
let portFailed: Promise<never> | null = null;
let mainThread = false;
let started: Promise<void> | null = null;
let mainStart: Promise<void> | null = null;

const scriptUrl = (workerSource: string) => (url ??= URL.createObjectURL(new Blob([workerScript(workerSource)], { type: "text/javascript" })));

/** Run the worker script in this page: pdf.js then finds `globalThis.pdfjsWorker` and parses on the main thread. */
function runOnMainThread(): Promise<void> {
  // Concurrent opens share one fallback script; later opens must also wait for it to finish loading.
  mainThread = true;
  mainStart ??= (async () => {
    const { pdfjs, workerSource } = await loadPdfEngine();
    pdfjs.GlobalWorkerOptions.workerPort = null;
    port?.terminate(); port = null; portFailed = null;
    await new Promise<void>((resolve, reject) => {
      const el = document.createElement("script");
      el.src = scriptUrl(workerSource);
      el.onload = () => resolve();
      el.onerror = () => reject(new Error("The PDF engine could not start in this window."));
      document.head.append(el);
    });
  })().catch((e) => { mainStart = null; throw e; });
  return mainStart;
}

/** Start the parser once (this is what fetches pdf.js). Safe to call repeatedly; a start that failed is retried by the next call. */
export function startPdf(): Promise<void> {
  if (mainThread) return runOnMainThread();
  started ??= (async () => {
    const { pdfjs, workerSource } = await loadPdfEngine();
    try {
      const w = new Worker(scriptUrl(workerSource));
      port = w;
      // A worker that fails to load reports `error`; pdf.js with a `workerPort` would wait for ever, so openPdf races this.
      portFailed = new Promise<never>((_, reject) => w.addEventListener("error", () => reject(new WorkerFailed()), { once: true }));
      portFailed.catch(() => {}); // observed here; openPdf awaits it too
      pdfjs.GlobalWorkerOptions.workerPort = w;
    } catch { await runOnMainThread(); }
  })().catch((e) => { started = null; throw e; });
  return started;
}

class WorkerFailed extends Error { constructor() { super("The PDF worker could not start."); } }

export { decodeBase64 } from "./ranged";

export class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super(retry ? "That password is not right." : "This PDF is password protected."); } }

/** Whether the parser runs in a worker (`worker`) or had to fall back to this thread (`main`). For diagnostics and tests. */
export const engineMode = (): "worker" | "main" => (mainThread ? "main" : "worker");

/** pdf.js asks for ranges in chunks of this size; each is served from a 2 MiB `host.fs` slice, so most requests are cache hits. */
const RANGE_CHUNK = 1 * MIB;

/**
 * Open a PDF from bytes, or (a `RangeSource`) from a workspace file read on demand: only the parts pdf.js needs are fetched,
 * so a 30 MB book shows its first page after a few slices. `password` is asked for by throwing `PdfPasswordError`.
 * `onReadError` hears about a slice that could not be read after the document opened (pdf.js would wait for it for ever).
 */
export async function openPdf(input: Uint8Array | RangeSource, password?: string, onReadError?: (e: unknown) => void): Promise<PdfDocument> {
  await startPdf();
  const { pdfjs, SourceTransport } = await loadPdfEngine();
  const attempt = async (): Promise<PdfDocument> => {
    let failRead: (e: unknown) => void = () => {};
    const readFailed = new Promise<never>((_, reject) => { failRead = reject; });
    readFailed.catch(() => {});
    const base = {
      password, isEvalSupported: false, enableXfa: false, useSystemFonts: true, verbosity: 0,
      // Nothing is fetched by URL: the frame has no network of its own and the app declares none.
      disableAutoFetch: true, disableStream: true, cMapUrl: undefined, standardFontDataUrl: undefined,
    };
    const params = input instanceof Uint8Array
      // pdf.js transfers `data` to the worker, so a retry needs its own copy.
      ? { ...base, data: input.slice() }
      : { ...base, rangeChunkSize: RANGE_CHUNK, range: new SourceTransport(input, (e) => { failRead(e); onReadError?.(e); }) };
    const task = pdfjs.getDocument(params);
    try { return await Promise.race([task.promise, readFailed, ...(portFailed ? [portFailed] : [])]); }
    catch (e) {
      // The next attempt must not start while this worker is still going away; but a destroy that never answers must not hang the open.
      // This is a loading task, not a document: the session's one release() function only holds finished documents, and this
      // task never reached the session. So it keeps its own bounded wait, and says so when the limit runs out.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = await Promise.race([task.destroy().then(() => false, () => false), new Promise<true>((r) => { timer = setTimeout(() => r(true), 3000); })]);
      clearTimeout(timer);
      if (expired) console.warn("Reader: the loading task did not close within 3 s; trying the next attempt anyway.");
      throw e;
    }
  };
  try { return await attempt(); }
  catch (e) {
    if (e instanceof WorkerFailed) { await runOnMainThread(); return convert(attempt); }
    return convert(() => Promise.reject(e));
  }
}

async function convert(run: () => Promise<PdfDocument>): Promise<PdfDocument> {
  try { return await run(); }
  catch (e) {
    const err = e as { name?: string; code?: number };
    if (err?.name === "PasswordException") throw new PdfPasswordError(err.code === 2);
    throw e;
  }
}
