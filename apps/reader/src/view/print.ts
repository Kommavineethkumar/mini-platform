import type { Rotation } from "../core";
import type { PdfDocument, PdfRenderTask } from "../pdf";
import { outputScale } from "./renderQueue";

export type PrintChoice = { kind: "all" } | { kind: "current" } | { kind: "range"; text: string };
export const PRINT_DPI = 150, PRINT_WARN_PAGES = 100, PRINT_CHECK_MS = 1500;
/** On Linux: this long back in the page without a print, the print window was cancelled. */
export const CANCELLED_MS = 5000;

const LOCAL_PAGE_DIGITS = /[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\uff10-\uff19]/g;
const PAGE_ZEROES = [0x660, 0x6f0, 0x966, 0xff10];
const DASH = "[-–—−]";
const RANGE = new RegExp(`^[ \\t]*([0-9]+)(?:[ \\t]*${DASH}[ \\t]*([0-9]+))?[ \\t]*$`);

/** One page ("5") or two joined by a dash ("3-7", also en dash, em dash, minus sign), in 1..pages; null for anything else. */
export function parseRange(text: string, pages: number): { from: number; to: number } | null {
  // Normalize only the supported numerals, not punctuation or other text: the range grammar still decides validity.
  const digits = text.replace(LOCAL_PAGE_DIGITS, (digit) => {
    const code = digit.charCodeAt(0);
    const zero = PAGE_ZEROES.find((base) => code >= base && code < base + 10);
    return zero === undefined ? digit : String(code - zero);
  });
  const m = RANGE.exec(digits);
  if (!m || !Number.isSafeInteger(pages) || pages < 1) return null;
  const from = Number(m[1]), to = m[2] === undefined ? from : Number(m[2]);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to > pages || from > to) return null;
  return { from, to };
}

/** Pages and ranges with commas between them ("1, 3-5, 9"), each page once and in the order of the document; null when any part names none. */
export function parsePages(text: string, pages: number): number[] | null {
  const all = new Set<number>();
  for (const part of text.replace(/[,;،、，]\s*$/, "").split(/[,;،、，]/)) {
    const r = parseRange(part, pages);
    if (!r) return null;
    for (let n = r.from; n <= r.to; n++) all.add(n);
  }
  return [...all].sort((a, b) => a - b);
}

/** The page numbers a choice stands for, or null when it names none. Never an empty array. */
export function pagesFor(choice: PrintChoice, current: number, pages: number): number[] | null {
  if (!Number.isSafeInteger(pages) || pages < 1) return null;
  if (choice.kind === "current") return Number.isInteger(current) && current >= 1 && current <= pages ? [current] : null;
  return choice.kind === "all" ? Array.from({ length: pages }, (_, i) => i + 1) : parsePages(choice.text, pages);
}

/** One print job: the container it put in the page, and everything that must be undone when it ends. */
interface Job {
  stopped: boolean;
  /** Settles when the job is stopped from outside, so a wait can give up at once. */
  signal: Promise<void>;
  stop(): void;
  /** Idempotent: removes the container and attribute, revokes the URLs, cancels a running render, drops listeners and timer. */
  clean(): void;
}

/** The job that is preparing, and the job whose container is waiting for `afterprint`. */
let preparing: Job | null = null;
let waiting: Job | null = null;

/** Removes anything a print job left behind and stops one that is still preparing. Safe to call at any time. */
export function clearPrint(): void {
  const a = preparing, b = waiting;
  a?.stop();
  b?.clean();
}

const CANCEL = Symbol("print cancelled");

export async function printPages(doc: PdfDocument, pages: number[], rotation: Rotation,
  o: { onProgress(done: number, total: number): void; cancelled(): boolean }): Promise<"printed" | "cancelled" | "unavailable"> {
  clearPrint();
  if (pages.length === 0) return "cancelled";

  const urls: string[] = [];
  const undo: (() => void)[] = [];
  let task: PdfRenderTask | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let release!: () => void;
  const job: Job = {
    stopped: false,
    signal: new Promise<void>((r) => { release = r; }),
    stop() { job.stopped = true; release(); job.clean(); },
    clean() {
      const t = task; task = null;
      try { t?.cancel(); } catch { /* the task is finished or gone */ }
      clearTimeout(timer);
      for (const u of undo.splice(0)) u();
      for (const u of urls.splice(0)) URL.revokeObjectURL(u);
      if (preparing === job) preparing = null;
      if (waiting === job) waiting = null;
    },
  };
  preparing = job;

  const container = document.createElement("div");
  container.className = "print-root";
  document.body.append(container);
  document.body.setAttribute("data-printing", "");
  undo.push(() => { container.remove(); document.body.removeAttribute("data-printing"); });

  const check = () => { if (job.stopped || o.cancelled()) throw CANCEL; };
  /** Waits for `p`, but gives up with the cancel signal when the job is stopped from outside. */
  const wait = async <T>(p: Promise<T>): Promise<T> => {
    const r = await Promise.race([p, job.signal.then(() => CANCEL)]);
    if (r === CANCEL) throw CANCEL;
    return r as T;
  };

  try {
    const sizes: [number, number][] = [];
    o.onProgress(0, pages.length);
    for (let i = 0; i < pages.length; i++) {
      check();
      const page = await wait(doc.getPage(pages[i]));
      let canvas: HTMLCanvasElement | null = null;
      try {
        check();
        const viewport = page.getViewport({ scale: PRINT_DPI / 72, rotation: (page.rotate + rotation) % 360 });
        const out = outputScale(viewport.width, viewport.height, 1);
        const cv = document.createElement("canvas");
        canvas = cv;
        cv.width = Math.floor(viewport.width * out);
        cv.height = Math.floor(viewport.height * out);
        const ctx = cv.getContext("2d");
        if (!ctx) throw new Error("no 2d canvas context");
        task = page.render({ canvasContext: ctx, viewport, ...(out !== 1 ? { transform: [out, 0, 0, out, 0, 0] } : {}) });
        await wait(task.promise);
        task = null;
        check();
        const blob = await wait(new Promise<Blob | null>((res) => cv.toBlob(res, "image/png")));
        check();
        if (!blob) throw new Error("the page could not be turned into an image");
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const img = document.createElement("img");
        img.alt = "";
        const loaded = new Promise<void>((res, rej) => {
          img.addEventListener("load", () => res(), { once: true });
          img.addEventListener("error", () => rej(new Error("a page image failed to load")), { once: true });
        });
        img.src = url;
        const sheet = document.createElement("div");
        sheet.className = "print-page";
        sheet.append(img);
        container.append(sheet);
        await wait(loaded);
        check();
        sizes.push([viewport.width / (PRINT_DPI / 72), viewport.height / (PRINT_DPI / 72)]);
      } finally {
        if (canvas) { canvas.width = 0; canvas.height = 0; }
        try { page.cleanup(); } catch { /* the page is gone, or still shared */ }
      }
      o.onProgress(i + 1, pages.length);
    }

    const [w0, h0] = sizes[0];
    const alike = sizes.every(([w, h]) => Math.abs(w - w0) <= 0.5 && Math.abs(h - h0) <= 0.5);
    const style = document.createElement("style");
    style.textContent = `@page { ${alike ? `size: ${Math.round(w0 * 100) / 100}pt ${Math.round(h0 * 100) / 100}pt; ` : ""}margin: 0 }`;
    container.prepend(style);

    check();

    let before = false, after = false, open = false, wake: (() => void) | null = null;
    const onBefore = () => { before = open = true; wake?.(); };
    const onAfter = () => { if (!before) return; after = true; if (waiting === job) job.clean(); };
    window.addEventListener("beforeprint", onBefore);
    window.addEventListener("afterprint", onAfter);
    undo.push(() => { window.removeEventListener("beforeprint", onBefore); window.removeEventListener("afterprint", onAfter); });
    // On Linux the page hears of a print only once Print is pressed: until then, the page losing the focus says that the print
    // window is open. Back for a while without a print, it was cancelled, and the pages made for it go.
    if (navigator.userAgent.includes("X11")) {
      let back: ReturnType<typeof setTimeout> | undefined;
      const onBlur = () => { open = true; clearTimeout(back); wake?.(); };
      const onFocus = () => { if (open && !before) { clearTimeout(back); back = setTimeout(() => { if (!before && waiting === job) job.clean(); }, CANCELLED_MS); } };
      window.addEventListener("blur", onBlur);
      window.addEventListener("focus", onFocus);
      undo.push(() => { clearTimeout(back); window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); });
    }

    if (typeof window.print !== "function") { job.clean(); return "unavailable"; }
    try { window.print(); } catch { job.clean(); return "unavailable"; }
    if (!open) {
      await wait(new Promise<void>((res) => { wake = res; timer = setTimeout(res, PRINT_CHECK_MS); }));
      clearTimeout(timer);
      // Once the dialog is reading the pages, only being stopped from outside ends the job.
      if (open) { if (job.stopped) throw CANCEL; } else check();
    }
    if (!open) { job.clean(); return "unavailable"; }
    if (after) { job.clean(); return "printed"; }
    // The dialog may still be reading the pages: they stay until `afterprint`, `clearPrint()` or the next job.
    if (job.stopped) throw CANCEL;
    preparing = null;
    waiting = job;
    return "printed";
  } catch (e) {
    job.clean();
    if (e === CANCEL) return "cancelled";
    let stopped = job.stopped;
    try { stopped = stopped || o.cancelled(); } catch { /* the original failure is the one to report */ }
    if (stopped) return "cancelled";
    throw e;
  }
}
