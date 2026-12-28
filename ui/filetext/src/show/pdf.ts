// The pages of a PDF, one under the other. Each is drawn when it comes near and let go when it is far, so a long file costs what a short
// one does. The parser is Mini's pdf.js in a worker of its own: a PDF made to never finish is ended after `TIME_MS`. Its words lie over
// each page to be selected and read out. Its links, forms and scripts do nothing here.
import { pdfjs as engine, workerSource } from "../pdf-engine";
import { PDF_OPTIONS, workerScript } from "../pdf";
import type { Stage } from "./index";

interface Viewport { width: number; height: number }
interface Page {
  getViewport(o: { scale: number }): Viewport;
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: Viewport; transform?: number[]; annotationMode?: number }): { promise: Promise<void>; cancel(): void };
  getTextContent(): Promise<{ items: { str?: unknown }[] }>;
  cleanup(): void;
}
interface Doc { numPages: number; getPage(n: number): Promise<Page> }
interface Task { promise: Promise<Doc>; destroy(): Promise<void>; onPassword?: (answer: (password: string) => void, reason: number) => void }
const pdfjs = engine as unknown as {
  PDFWorker: new (o: { port: Worker }) => { destroy(): void };
  getDocument(o: Record<string, unknown>): Task;
  TextLayer: new (o: { textContentSource: unknown; container: HTMLElement; viewport: Viewport }) => { render(): Promise<void>; cancel(): void };
};

const TIME_MS = 20_000;
/** Pages that are shown, and how many of them stay drawn. */
const PAGES = 500, KEPT = 8;
/** A canvas past this is refused by some screens. */
const PIXELS = 16_000_000, SIDE = 8192;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export const PDF_WORDS = {
  damaged: "This PDF is damaged, so it can't be shown.",
  slow: "This PDF takes too long to show here. Save it to open it in another app.",
  window: "This PDF can't be shown here. Save it to open it in another app.",
  page: "This page can't be shown.",
} as const;

export async function showPdf({ into, el, on, atEnd, ready }: Stage, bytes: Uint8Array, stop: (words: string) => void): Promise<void> {
  const url = URL.createObjectURL(new Blob([workerScript(workerSource)], { type: "text/javascript" }));
  atEnd(() => URL.revokeObjectURL(url));
  let port: Worker;
  // Never without a worker: on the page's own thread a hostile file would hold up the whole app.
  try { port = new Worker(url); } catch { return stop(PDF_WORDS.window); }
  atEnd(() => port.terminate());
  port.addEventListener("error", () => stop(PDF_WORDS.window), { once: true });

  /** What is waited for ends within `TIME_MS`, or the file is closed. */
  let timer: ReturnType<typeof setTimeout> | undefined;
  const calm = () => clearTimeout(timer);
  const hurry = () => { calm(); timer = setTimeout(() => stop(PDF_WORDS.slow), TIME_MS); };
  atEnd(calm);

  const worker = new pdfjs.PDFWorker({ port });
  const task = pdfjs.getDocument({ ...PDF_OPTIONS, disableFontFace: false, useSystemFonts: true, maxImageSize: 64_000_000, canvasMaxAreaInBytes: PIXELS * 4, data: bytes.slice(), worker });
  atEnd(() => { void task.destroy().catch(() => undefined); worker.destroy(); });
  let asked: HTMLElement | null = null;
  task.onPassword = (answer, reason) => {
    calm();
    if (!on()) return;
    ready();
    asked?.remove();
    const form = el("form", "ask") as HTMLFormElement, label = el("label", "", "This PDF asks for its password") as HTMLLabelElement;
    const input = el("input") as HTMLInputElement, open = el("button", "", "Open") as HTMLButtonElement, wrong = el("p", "", reason === 2 ? "That password is not right. Try again." : "");
    input.type = "password";
    input.autocomplete = "off";
    input.id = label.htmlFor = "password";
    wrong.setAttribute("role", "status");
    if (reason === 2) { wrong.id = "wrong"; input.setAttribute("aria-describedby", "wrong"); input.setAttribute("aria-invalid", "true"); }
    // The arrows move in what is typed, not to the file beside this one.
    form.addEventListener("keydown", (e) => { if (e.key !== "Escape") e.stopPropagation(); });
    form.addEventListener("submit", (e) => { e.preventDefault(); if (!input.value) return; open.disabled = true; hurry(); answer(input.value); });
    form.append(label, input, wrong, open);
    into.append(form);
    asked = form;
    input.focus();
  };
  hurry();
  let doc: Doc;
  try { doc = await task.promise; } catch { return stop(PDF_WORDS.damaged); }
  if (!on()) return;
  const first = await doc.getPage(1).catch(() => null);
  if (!on()) return;
  if (!first) return stop(PDF_WORDS.damaged);
  calm();
  if (asked) { (asked as HTMLElement).remove(); into.focus(); }

  const count = Math.min(doc.numPages, PAGES), sizes: (Viewport | null)[] = [sane(first.getViewport({ scale: 1 }))];
  const box = el("div", "doc pdf"), pages = Array.from({ length: count }, (_, i) => {
    const p = el("div", "sheet-page");
    p.setAttribute("role", "group");
    p.setAttribute("aria-label", `Page ${i + 1} of ${doc.numPages}`);
    return p;
  });
  box.append(...pages);
  if (doc.numPages > count) box.append(el("p", "end", `These are the first ${count} pages. Save the file to see them all.`));

  // ---- the bar: which page, and how large
  let zoom = 1;
  const bar = el("div", "bar"), where = el("span");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Pages and size");
  const press = (text: string, name: string, fn: () => void) => { const b = el("button", "", text) as HTMLButtonElement; b.type = "button"; b.setAttribute("aria-label", name); b.title = name; b.addEventListener("click", fn); bar.append(b); return b; };
  bar.append(where);
  const smaller = press("\u2212", "Smaller", () => size(-1)), whole = press("100%", "Fit to the window", () => size(0)), larger = press("+", "Larger", () => size(1));
  box.append(bar);
  ready();
  into.append(box);

  /** The width of a page at 100%: the room there is, and never so wide that its letters are huge. */
  let room = 0;
  const measure = () => { const s = getComputedStyle(box); room = Math.max(200, into.clientWidth - parseFloat(s.paddingLeft || "0") - parseFloat(s.paddingRight || "0")); };
  const scaleOf = (v: Viewport) => (Math.min(room, v.width * 1.6, 1000) / v.width) * zoom;
  const lay = (i: number) => { const v = sizes[i] ?? sizes[0], p = pages[i]; if (!v || !p) return; const s = scaleOf(v); p.style.width = `${Math.floor(v.width * s)}px`; p.style.height = `${Math.floor(v.height * s)}px`; };

  // ---- drawing
  interface Drawn { end(): void }
  const drawn = new Map<number, Drawn>(), near = new Set<number>(), broken = new Set<number>();
  let at = 0, busy = false, round = 0;
  const far = (a: number, b: number) => Math.abs(a - at) - Math.abs(b - at);
  const drop = (i: number) => { drawn.get(i)?.end(); drawn.delete(i); };
  const draw = async (i: number): Promise<void> => {
    const mine = round, holder = pages[i] as HTMLElement, live = () => on() && mine === round;
    let page: Page | undefined;
    const canvas = document.createElement("canvas"), words = el("div", "words");
    try {
      page = i === 0 ? first : await doc.getPage(i + 1);
      if (!live()) return;
      sizes[i] = sane(page.getViewport({ scale: 1 }));
      lay(i);
      const v = page.getViewport({ scale: scaleOf(sizes[i] as Viewport) });
      const sharp = Math.min(devicePixelRatio || 1, Math.sqrt(PIXELS / (v.width * v.height)), SIDE / v.width, SIDE / v.height);
      canvas.width = Math.max(1, Math.floor(v.width * sharp));
      canvas.height = Math.max(1, Math.floor(v.height * sharp));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("no canvas");
      const picture = page.render({ canvasContext: context, viewport: v, transform: [sharp, 0, 0, sharp, 0, 0], annotationMode: 2 });
      picture.promise.catch(() => undefined);
      drawn.set(i, { end: () => picture.cancel() });
      await picture.promise;
      if (!live()) return;
      const text = await page.getTextContent().catch(() => null);
      if (!live()) return;
      words.style.setProperty("--scale-factor", String(scaleOf(sizes[i] as Viewport)));
      const readable = Boolean(text?.items.some((t) => typeof t.str === "string" && t.str.trim()));
      canvas.setAttribute("role", "img");
      if (readable) canvas.setAttribute("aria-hidden", "true");
      else canvas.setAttribute("aria-label", `Page ${i + 1} is a picture, with no words to read out`);
      holder.replaceChildren(canvas, words);
      drawn.set(i, { end: () => { holder.replaceChildren(); canvas.width = canvas.height = 0; page?.cleanup(); } });
      if (readable) await new pdfjs.TextLayer({ textContentSource: text, container: words, viewport: v }).render();
    } catch {
      if (!live()) return;
      if (!canvas.isConnected) { broken.add(i); drawn.delete(i); holder.replaceChildren(el("p", "", PDF_WORDS.page)); }
    }
  };
  const next = () => {
    if (busy || !on()) return;
    const [i] = [...near].filter((n) => !drawn.has(n) && !broken.has(n)).sort(far);
    if (i === undefined) return;
    busy = true;
    hurry();
    void draw(i).finally(() => {
      calm();
      busy = false;
      for (const old of [...drawn.keys()].sort(far).slice(KEPT)) if (!near.has(old)) drop(old);
      next();
    });
  };
  const lookout = new IntersectionObserver((seen) => {
    for (const s of seen) { const i = pages.indexOf(s.target as HTMLElement); if (s.isIntersecting) near.add(i); else near.delete(i); }
    next();
  }, { root: into, rootMargin: "50% 0px" });
  atEnd(() => { lookout.disconnect(); for (const i of [...drawn.keys()]) drop(i); });

  const tell = () => {
    const middle = into.getBoundingClientRect().top + into.clientHeight / 3;
    // Halving: a file of 500 pages is asked for nine of them.
    let from = 0, to = count - 1;
    while (from < to) { const m = (from + to + 1) >> 1; if ((pages[m] as HTMLElement).getBoundingClientRect().top <= middle) from = m; else to = m - 1; }
    at = from;
    where.textContent = `Page ${at + 1} of ${doc.numPages}`;
  };
  into.addEventListener("scroll", tell, { passive: true });
  atEnd(() => into.removeEventListener("scroll", tell));

  /** Lays the pages out anew and keeps the place the person is at. */
  const again = () => {
    const page = pages[at] as HTMLElement, box1 = page.getBoundingClientRect(), top = into.getBoundingClientRect().top;
    const down = box1.height ? (top - box1.top) / box1.height : 0;
    round++;
    for (const i of [...drawn.keys()]) drop(i);
    measure();
    pages.forEach((_, i) => lay(i));
    const box2 = page.getBoundingClientRect();
    into.scrollTop += box2.top - top + down * box2.height;
    into.scrollLeft = (into.scrollWidth - into.clientWidth) / 2;
    // The arrows go to the file beside this one, but not while they move a page that is wider than the window.
    box.classList.toggle("whole", zoom > 1);
    whole.textContent = `${Math.round(zoom * 100)}%`;
    smaller.disabled = zoom === ZOOMS[0];
    larger.disabled = zoom === ZOOMS[ZOOMS.length - 1];
    tell();
    next();
  };
  const size = (by: number) => {
    const to = by ? ZOOMS[ZOOMS.indexOf(zoom) + by] : 1;
    if (to === undefined || to === zoom) return;
    zoom = to;
    again();
    if (smaller.disabled && by < 0) larger.focus();
    if (larger.disabled && by > 0) smaller.focus();
  };
  measure();
  pages.forEach((p, i) => { lay(i); lookout.observe(p); });
  tell();
  let width = into.clientWidth, soon: ReturnType<typeof setTimeout> | undefined;
  const watch = new ResizeObserver(() => { if (into.clientWidth === width) return; width = into.clientWidth; clearTimeout(soon); soon = setTimeout(() => { if (on()) again(); }, 150); });
  watch.observe(into);
  atEnd(() => { watch.disconnect(); clearTimeout(soon); });
}

/** A page of no size, or of a shape no paper has, is laid out as one that can be shown. */
function sane({ width, height }: Viewport): Viewport {
  const w = Number.isFinite(width) && width >= 1 ? width : 1, h = Number.isFinite(height) && height >= 1 ? height : 1;
  return { width: Math.max(w, h / 20), height: Math.max(h, w / 40) };
}
