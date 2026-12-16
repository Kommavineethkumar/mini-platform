// The sidebar's Pages panel: one small picture per page, drawn through the shared render queue below every page job
// (`THUMB_PRIORITY` and up, nearest the current page first). Every item has the same box, sized from page 1, so the list
// never shifts as pictures arrive. Only items near the list's visible part are drawn, and at most `MAX_THUMBS` pictures
// are kept. The list is a listbox with one tab stop; its keys never reach the page shortcuts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Rotation } from "../core";
import type { PdfDocument, PdfRenderTask } from "../pdf";
import { THUMB_PRIORITY, type RenderJob, type RenderQueue } from "./renderQueue";

/** Every item's width in CSS px. */
export const THUMB_W = 120;
/** The most pictures held at once. */
export const MAX_THUMBS = 40;
export const CELL_MIN = 60;
export const CELL_MAX = 240;
/** An item's height while page 1's shape is unknown, or when it cannot be read. */
export const CELL_DEFAULT = 170;
/** A picture's backing store is its CSS size times the device pixel ratio, capped here. */
const MAX_THUMB_DPR = 2;

/** An item's box height: page 1's shape at `THUMB_W` wide, clamped; `CELL_DEFAULT` without a usable page 1. */
export function cellHeight(page1: { w: number; h: number } | null): number {
  if (!page1 || !Number.isFinite(page1.w) || !Number.isFinite(page1.h) || page1.w <= 0 || page1.h <= 0) return CELL_DEFAULT;
  return Math.min(CELL_MAX, Math.max(CELL_MIN, (THUMB_W * page1.h) / page1.w));
}

export type ThumbKey = { focus: number } | { pick: number } | null;

/** What a key does on the focused item `at` of `pages`: move the focus (one column, no wrapping), pick, or nothing. */
export function thumbKey(key: string, at: number, pages: number): ThumbKey {
  switch (key) {
    case "ArrowDown": return { focus: Math.min(at + 1, pages) };
    case "ArrowUp": return { focus: Math.max(at - 1, 1) };
    case "Home": return { focus: 1 };
    case "End": return { focus: pages };
    case "Enter":
    case " ": return { pick: at };
    default: return null;
  }
}

/** Which held pictures to give back so at most `cap` remain: furthest from `current` first (the earlier page of two as
 *  far), never a near one, so fewer go when only near ones are left. */
export function toRelease(held: Iterable<number>, near: ReadonlySet<number>, current: number, cap = MAX_THUMBS): number[] {
  const all = [...held];
  const over = all.length - cap;
  if (over <= 0) return [];
  const far = all.filter((n) => !near.has(n));
  far.sort((a, b) => Math.abs(b - current) - Math.abs(a - current) || a - b);
  return far.slice(0, over);
}

export interface ThumbnailsProps {
  doc: PdfDocument;
  pages: number;
  current: number;
  labels: string[] | null;
  rotation: Rotation;
  queue: RenderQueue;
  gen: number;
  onPick(page: number): void;
}

const keyOf = (n: number) => `thumb:${n}`;
const isCancellation = (e: unknown): boolean => (e as { name?: string } | null)?.name === "RenderingCancelledException";

/** Item `el`'s top and bottom in the list's scrolled content. */
function spanOf(list: HTMLElement, el: HTMLElement): { top: number; bottom: number } {
  const top = el.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientTop + list.scrollTop;
  return { top, bottom: top + el.offsetHeight };
}

/** Moves the list by the least that shows `el` whole. Set directly: no smooth scrolling, no other scroller moved. */
function reveal(list: HTMLElement, el: HTMLElement): void {
  const { top, bottom } = spanOf(list, el);
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

/** Scrolls the list so `el` is centred, or as near as the scroll range allows. */
function centre(list: HTMLElement, el: HTMLElement): void {
  const { top, bottom } = spanOf(list, el);
  list.scrollTop = Math.max(0, (top + bottom - list.clientHeight) / 2);
}

interface Busy { job: RenderJob; started: boolean; stop(): void }

interface ShelfInit {
  doc: PdfDocument;
  rotation: Rotation;
  cellH: number;
  queue: RenderQueue;
  itemOf(n: number): HTMLElement | null;
  /** The items the observer reports near; shared with the component and live. */
  near: ReadonlySet<number>;
  current(): number;
}

/** The pictures of one document generation at one rotation and cell: what is held, waiting, drawing or failed. Disposing
 *  it cancels its jobs and gives back its pictures, so nothing it drew can appear afterwards. */
class Shelf {
  private readonly held = new Map<number, HTMLCanvasElement>();
  private readonly failed = new Set<number>();
  private readonly busy = new Map<number, Busy>();
  private disposed = false;

  constructor(private readonly o: ShelfInit) {}

  private priorityOf(n: number): number {
    return THUMB_PRIORITY + Math.abs(n - this.o.current());
  }

  /** Item n is near: ask for its picture unless it has one, is being drawn, or could not be drawn. */
  want(n: number): void {
    if (this.disposed || this.held.has(n) || this.failed.has(n) || this.busy.has(n)) return;
    const { doc, rotation, cellH, queue, itemOf } = this.o;
    let cancelled = false;
    let task: PdfRenderTask | undefined;
    /** The canvas being drawn, until it is shown. */
    let drawing: HTMLCanvasElement | undefined;
    const drop = () => {
      if (!drawing) return;
      drawing.width = 0; drawing.height = 0;
      drawing = undefined;
    };
    const busy: Busy = {
      started: false,
      stop: () => { cancelled = true; task?.cancel(); drop(); },
      job: {
        key: keyOf(n),
        priority: this.priorityOf(n),
        cancel: () => busy.stop(),
        run: async () => {
          busy.started = true;
          if (cancelled) return;
          try {
            const page = await doc.getPage(n);
            if (cancelled) return;
            const turn = (page.rotate + rotation) % 360;
            const one = page.getViewport({ scale: 1, rotation: turn });
            // Fitted inside the box: full width unless the page is taller in shape than the box.
            const tall = one.height * THUMB_W > cellH * one.width * (1 + 1e-9);
            const viewport = page.getViewport({ scale: tall ? cellH / one.height : THUMB_W / one.width, rotation: turn });
            const dpr = window.devicePixelRatio;
            const out = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, MAX_THUMB_DPR);
            const canvas = document.createElement("canvas");
            drawing = canvas;
            canvas.width = Math.max(1, Math.round(viewport.width * out));
            canvas.height = Math.max(1, Math.round(viewport.height * out));
            canvas.style.width = `${viewport.width}px`;
            canvas.style.height = `${viewport.height}px`;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("no 2d canvas context");
            task = page.render({ canvasContext: ctx, viewport, ...(out !== 1 ? { transform: [out, 0, 0, out, 0, 0] } : {}) });
            await task.promise;
            if (cancelled) return;
            const box = itemOf(n)?.querySelector(".thumb-box");
            if (!box) return;
            box.append(canvas);
            drawing = undefined;
            this.held.set(n, canvas);
            this.trim();
          } catch (e) {
            if (cancelled || isCancellation(e)) return;
            // Shown as its empty box; not asked for again until the generation or rotation changes.
            this.failed.add(n);
            console.warn(`reader: thumbnail ${n} failed`, e);
          } finally {
            drop();
            if (this.busy.get(n) === busy) this.busy.delete(n);
          }
        },
      },
    };
    this.busy.set(n, busy);
    queue.request(busy.job);
  }

  /** Item n is no longer near: a job that has not started is cancelled, and pictures over the cap may now go. */
  leave(n: number): void {
    const busy = this.busy.get(n);
    if (busy && !busy.started) {
      this.busy.delete(n);
      this.o.queue.cancel(keyOf(n));
      busy.stop();
    }
    this.trim();
  }

  /** The current page moved: waiting jobs are asked for again at their new priority. */
  reprioritise(): void {
    for (const [n, busy] of this.busy) {
      if (busy.started) continue;
      const priority = this.priorityOf(n);
      if (busy.job.priority === priority) continue;
      busy.job.priority = priority;
      this.o.queue.request(busy.job);
    }
  }

  private trim(): void {
    for (const n of toRelease(this.held.keys(), this.o.near, this.o.current())) this.release(n);
  }

  private release(n: number): void {
    const canvas = this.held.get(n);
    if (!canvas) return;
    this.held.delete(n);
    canvas.width = 0; canvas.height = 0;
    canvas.remove();
  }

  dispose(): void {
    this.disposed = true;
    for (const [n, busy] of this.busy) {
      this.o.queue.cancel(keyOf(n));
      busy.stop();
    }
    this.busy.clear();
    for (const n of [...this.held.keys()]) this.release(n);
    this.failed.clear();
  }
}

/** Page 1's cell height, tagged with what it was read for. */
interface Cell { doc: PdfDocument; gen: number; rotation: Rotation; h: number }

export function Thumbnails(p: ThumbnailsProps) {
  const { doc, pages, current, labels, rotation, queue, gen, onPick } = p;
  const listRef = useRef<HTMLUListElement>(null);
  const itemEls = useRef<Map<number, HTMLElement>>(new Map());
  const itemOf = (n: number) => itemEls.current.get(n) ?? listRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`) ?? null;
  const [near] = useState(() => new Set<number>());
  const shelf = useRef<Shelf | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  /** The item holding the tab stop: the current page, until the keys move the focus, and again for a new document. */
  const [stop, setStop] = useState(current);
  useEffect(() => {
    const n = currentRef.current;
    setStop(n);
    const list = listRef.current;
    // When an option survives the document change, its old focus must not make Enter pick that page in the new PDF.
    if (!list?.contains(list.ownerDocument.activeElement)) return;
    const el = itemOf(n);
    if (!el) return;
    el.focus({ preventScroll: true });
    reveal(list, el);
  }, [doc, gen]);
  const tabStop = stop >= 1 && stop <= pages ? stop : current;
  const [cell, setCell] = useState<Cell | null>(null);
  const ready = !!cell && cell.doc === doc && cell.gen === gen && cell.rotation === rotation;
  const cellH = ready ? cell.h : CELL_DEFAULT;

  // Page 1's shape at this rotation sizes every item.
  useEffect(() => {
    let live = true;
    void (async () => {
      let h = CELL_DEFAULT;
      try {
        const page = await doc.getPage(1);
        const v = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
        h = cellHeight({ w: v.width, h: v.height });
      } catch {
        // an unreadable page 1 leaves the default box
      }
      if (live) setCell({ doc, gen, rotation, h });
    })();
    return () => { live = false; };
  }, [doc, gen, rotation]);

  // Index every page's <li> element into a Map so lookups avoid querySelector('[data-page="..."]').
  useLayoutEffect(() => {
    const map = itemEls.current;
    map.clear();
    const list = listRef.current;
    if (!list) return;
    for (let el = list.firstElementChild as HTMLElement | null; el; el = el.nextElementSibling as HTMLElement | null) {
      const n = Number(el.dataset.page);
      if (n) map.set(n, el);
    }
    return () => { map.clear(); };
  }, [pages]);

  // One shelf per document generation, rotation and box. A change drops every picture and job of the last one; drawing
  // starts only once the box is known, for whatever is near by then.
  useEffect(() => {
    const list = listRef.current;
    if (!ready || !list) return;
    const s = new Shelf({ doc, rotation, cellH, queue, itemOf, near, current: () => currentRef.current });
    shelf.current = s;
    for (const n of near) s.want(n);
    return () => {
      if (shelf.current === s) shelf.current = null;
      s.dispose();
    };
  }, [ready, doc, gen, rotation, cellH, queue, near]);

  // One observer on the list's own scroll container, with a margin of one container height, says which items are near.
  // Without the observer nothing is drawn: the list keeps its numbered boxes and still picks pages.
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number((e.target as HTMLElement).dataset.page);
        if (e.isIntersecting) { near.add(n); shelf.current?.want(n); }
        else { near.delete(n); shelf.current?.leave(n); }
      }
    }, { root: list, rootMargin: "100% 0px" });
    for (const el of itemEls.current.values()) io.observe(el);
    return () => { io.disconnect(); near.clear(); };
  }, [pages, near]);

  // A late box size must not scroll a keyboard-focused item out of view.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const focused = list.ownerDocument.activeElement;
    if (focused instanceof HTMLElement && focused.parentElement === list && focused.getAttribute("role") === "option") {
      reveal(list, focused);
    } else {
      const selected = itemOf(currentRef.current);
      if (selected) centre(list, selected);
    }
  }, [cellH]);

  // A new current page: waiting jobs move in the queue. The tab stop and scroll follow only while focus is outside the list,
  // so reading the PDF does not scroll a different, keyboard-focused thumbnail out of view.
  const opened = useRef(false);
  useEffect(() => {
    shelf.current?.reprioritise();
    const list = listRef.current;
    if (!list) return;
    const focused = list.contains(list.ownerDocument.activeElement);
    if (!focused) setStop(current);
    if (!opened.current) { opened.current = true; return; }
    if (focused) return;
    const el = itemOf(current);
    if (el) reveal(list, el);
  }, [current]);

  const focusOn = (n: number) => {
    const list = listRef.current;
    const el = list && itemOf(n);
    if (!list || !el) return;
    setStop(n);
    el.focus({ preventScroll: true });
    reveal(list, el);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Modified keys and input-method composition belong to someone else (Shift alone is not a modifier here).
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return;
    const at = Number((e.target as HTMLElement).closest?.("[data-page]")?.getAttribute("data-page")) || tabStop;
    const action = thumbKey(e.key, at, pages);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if ("pick" in action) onPick(action.pick);
    else focusOn(action.focus);
  };

  const items = [];
  for (let n = 1; n <= pages; n++) {
    const label = labels?.[n - 1] ?? String(n);
    items.push(
      <li key={n} role="option" class={n === current ? "thumb cur" : "thumb"} data-page={n} aria-label={`Page ${label}`}
        aria-selected={n === current} tabIndex={n === tabStop ? 0 : -1} onClick={() => onPick(n)} onFocus={() => setStop(n)}>
        <div class="thumb-box" style={{ height: `${cellH}px` }} />
        <span class="thumb-label">{label}</span>
      </li>,
    );
  }
  const onFocusOut = (e: FocusEvent) => {
    const next = e.relatedTarget;
    if (next instanceof Node && listRef.current?.contains(next)) return;
    // Only retain exploratory keyboard focus while inside the list. Re-entry starts at the page still being read.
    setStop(currentRef.current);
  };
  return <ul ref={listRef} class="thumbs" role="listbox" aria-label="Pages" onKeyDown={onKeyDown} onFocusOut={onFocusOut}>{items}</ul>;
}
