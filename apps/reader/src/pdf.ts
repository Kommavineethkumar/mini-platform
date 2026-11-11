// The pdf.js seam. Everything that touches the vendored build goes through here, so the rest of the app (and its tests)
// deal in small typed shapes, and a pdf.js upgrade changes one file.
//
// Sandbox note: an app frame is an opaque-origin document (CSP `sandbox`), so `new Worker("<package url>")` is refused as
// cross-origin, and (found by tools/e2e/reader.e2e.mjs) a *module* worker from a `blob:null/...` URL fails to load too, while
// pdf.js, handed a `workerPort`, never falls back and would hang on "Opening...". So the worker bundle is turned into a classic
// script (`workerScript`) and started from a `blob:` URL (the CSP allows `blob:`). If the worker cannot start, the very same
// script runs on the main thread (pdf.js's "fake worker"), slower on huge files but the PDF still opens.
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import workerSource from "../vendor/pdfjs/pdf.worker.min.mjs?raw";

export interface PdfViewport { width: number; height: number; scale: number }
export interface PdfTextContent { items: ({ str?: string; transform?: number[]; width?: number; dir?: string; fontName?: string })[]; styles: Record<string, { fontFamily?: string }> }
export interface PdfRenderTask { promise: Promise<void>; cancel(): void }
export interface PdfPage {
  pageNumber: number;
  getViewport(o: { scale: number; rotation?: number }): PdfViewport;
  getTextContent(): Promise<PdfTextContent>;
  streamTextContent(): ReadableStream;
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] }): PdfRenderTask;
  commonObjs: { has(id: string): boolean; get(id: string): { name?: string } };
  cleanup(): void;
}
export interface PdfOutlineEntry { title: string; dest: string | unknown[] | null; items?: PdfOutlineEntry[] }
export interface PdfDocument {
  numPages: number;
  fingerprints: (string | null)[];
  getPage(n: number): Promise<PdfPage>;
  getPageLabels(): Promise<string[] | null>;
  getOutline(): Promise<PdfOutlineEntry[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
  getMetadata(): Promise<{ info?: Record<string, unknown> }>;
  destroy(): Promise<void>;
}
export interface TextLayerCtor { new (o: { textContentSource: ReadableStream | PdfTextContent; container: HTMLElement; viewport: PdfViewport }): { render(): Promise<void>; cancel(): void } }
export interface PdfJs {
  getDocument(o: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
  GlobalWorkerOptions: { workerPort: Worker | null; workerSrc: string };
  TextLayer: TextLayerCtor;
  version: string;
}

const pdfjs = pdfjsModule as unknown as PdfJs;
export const pdfjsVersion = pdfjs.version;
export const TextLayer = pdfjs.TextLayer;

/** The bundled worker (an ES module) as a classic script: no `export`, strict, in a function scope, and it publishes
 *  `globalThis.pdfjsWorker` so the same text works as a Worker and, on the main thread, as pdf.js's fake worker. */
export function workerScript(source: string = workerSource): string {
  const m = /export\s*\{\s*([\w$]+)\s+as\s+WorkerMessageHandler\s*\}\s*;?\s*$/.exec(source);
  if (!m) throw new Error("The bundled pdf.js worker no longer ends with `export { x as WorkerMessageHandler }`; update workerScript().");
  return `(function(){"use strict";${source.slice(0, m.index)}\n;globalThis.pdfjsWorker={WorkerMessageHandler:${m[1]}};})();\n`;
}

let url: string | null = null;
let port: Worker | null = null;
let portFailed: Promise<never> | null = null;
let mainThread = false;
let started: Promise<void> | null = null;

const scriptUrl = () => (url ??= URL.createObjectURL(new Blob([workerScript()], { type: "text/javascript" })));

/** Run the worker script in this page: pdf.js then finds `globalThis.pdfjsWorker` and parses on the main thread. */
function runOnMainThread(): Promise<void> {
  mainThread = true;
  pdfjs.GlobalWorkerOptions.workerPort = null;
  port?.terminate(); port = null; portFailed = null;
  return new Promise<void>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = scriptUrl();
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("The PDF engine could not start in this window."));
    document.head.append(el);
  });
}

/** Start the parser once. Safe to call repeatedly. */
export function startPdf(): Promise<void> {
  started ??= (async () => {
    try {
      const w = new Worker(scriptUrl());
      port = w;
      // A worker that fails to load reports `error`; pdf.js with a `workerPort` would wait for ever, so openPdf races this.
      portFailed = new Promise<never>((_, reject) => w.addEventListener("error", () => reject(new WorkerFailed()), { once: true }));
      portFailed.catch(() => {}); // observed here; openPdf awaits it too
      pdfjs.GlobalWorkerOptions.workerPort = w;
    } catch { await runOnMainThread(); }
  })();
  return started;
}

class WorkerFailed extends Error { constructor() { super("The PDF worker could not start."); } }

export function decodeBase64(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class PdfPasswordError extends Error { constructor(readonly retry: boolean) { super(retry ? "That password is not right." : "This PDF is password protected."); } }

/** Whether the parser runs in a worker (`worker`) or had to fall back to this thread (`main`). For diagnostics and tests. */
export const engineMode = (): "worker" | "main" => (mainThread ? "main" : "worker");

/** Open a PDF from bytes. `password` is asked for by throwing `PdfPasswordError` (the caller prompts and calls again). */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PdfDocument> {
  await startPdf();
  const attempt = async (): Promise<PdfDocument> => {
    // pdf.js transfers `data` to the worker, so a retry needs its own copy.
    const task = pdfjs.getDocument({
      data: bytes.slice(), password, isEvalSupported: false, enableXfa: false, useSystemFonts: true, verbosity: 0,
      // Nothing is fetched by URL: the frame has no network of its own and the app declares none.
      disableAutoFetch: true, disableStream: true, cMapUrl: undefined, standardFontDataUrl: undefined,
    });
    try { return await (portFailed ? Promise.race([task.promise, portFailed]) : task.promise); }
    catch (e) { void task.destroy().catch(() => {}); throw e; }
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
