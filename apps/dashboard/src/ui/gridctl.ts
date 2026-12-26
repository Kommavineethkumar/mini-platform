// The grid's controller. Cards are absolutely positioned and moved with `transform`, so reordering and resizing animate on the
// compositor instead of re-flowing a CSS grid. Drag and keyboard changes preview live, then commit to the store once.
import { reducedMotion, arrive } from "@mini/kit";
import { cellWidth, cellsFor, columnsFor, insertIndexForCell, keyboardTarget, moveItem, packBand, rectOf, sizeForCells, stepSize, totalHeight, type Cell, type Cols, type Dir, type Metrics, type Rect } from "../core/grid";
import type { Instance, Size } from "../core/types";
import type { Store } from "../store";
import { bringForward } from "./Stack";
import { tabDrop, tileHeld } from "./ctx";

export const GAP = 14;
export const ROW_H = 150;
/** The room, with a line in it, between a project's own tiles and the rest. */
const BAND_GAP = 26;
/** A grid row at the text size in use: with larger text (Settings › General › Text size) the rows grow with it, so a tile's words are not cut. */
export function rowHeight(root: HTMLElement = document.documentElement): number {
  const s = Number.parseFloat(root.style.getPropertyValue("--text-scale"));
  return Math.round(ROW_H * Math.min(1.6, Math.max(1, Number.isFinite(s) ? s : 1)));
}
/** How long a tile that was just added, put back or looked up stays marked: the ring's --dur-loop in styles.css. */
export const SHOWN_MS = 1600;
/** What the day in one line takes in the greeting, at the common text size (ui/DayLine.tsx). */
const DAY_H = 58;
/** Narrower than any panel, wider than a scrollbar. */
const PANEL_MIN = 120;
const PHANTOM = "\u0000drop";
/** The Greeting is a hello and one box: across the grid it needs one row, not two, however narrow that is. */
const isLow = (i: Instance): boolean => i.ref.t === "builtin" && i.ref.id === "greeting";

/** Where a widget of `size` lands when its centre is under the point (px, py), relative to the grid's top-left corner. */
export function cellAtPoint(px: number, py: number, size: Size, m: Metrics): Cell {
  const cw = cellWidth(m);
  const { w, h } = cellsFor(size, m.cols);
  const col = Math.round(px / (cw + m.gap) - w / 2);
  const row = Math.round(py / (m.rowH + m.gap) - h / 2);
  return { col: Math.max(0, Math.min(m.cols - w, col)), row: Math.max(0, row) };
}

/** A drag that starts outside the grid (a catalog card). The caller decides what a drop does. */
export interface ExternalDrag {
  size: Size;
  /** False: the widget lists no Dashboard placement, the grid shows "not available here" and refuses the drop. */
  ok: boolean;
  /** The element under the pointer at the start; a copy of it follows the pointer. */
  source: HTMLElement;
  /** The Dashboard's sidebar edge: dropping there adds to Mini's sidebar (null when the widget cannot go there). */
  sidebarZone?: () => HTMLElement | null;
  onDrop(where: { t: "grid"; cell: Cell; cols: Cols; index: number } | { t: "sidebar" }): void;
  onCancel?(): void;
  /** Tells the page a drag is on (for the Esc key and the drop zones). */
  onState?(s: { over: "grid" | "sidebar" | null; ok: boolean } | null): void;
}

/** The tab of another dashboard under a point (ui/DashTabs.tsx): a tile dropped there goes to it. */
const tabAt = (x: number, y: number): HTMLElement | null => [...document.querySelectorAll<HTMLElement>("[data-drop-page]:not([aria-selected='true'])")].find((t) => { const r = t.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top - 4 && y <= r.bottom + 4; }) ?? null;

export class GridCtl {
  private box: HTMLElement | null = null;
  private scroller: HTMLElement | null = null;
  private els = new Map<string, HTMLElement>();
  private items: Instance[] = [];
  private editing = false;
  private width = 0;
  private cols: Cols = 4;
  private sizes = new Map<string, Size>();
  private rects = new Map<string, Rect>();
  private ro: ResizeObserver | null = null;
  private quiet = 0;
  private win = 0;
  private rowH = rowHeight();
  private scaleMo: MutationObserver | null = null;
  /** Tiles with nothing in them but the line that says so: they take one row (Grid.tsx). None while editing, where a tile shows its own size. */
  private rest: ReadonlySet<string> = new Set();
  setRest(rest: ReadonlySet<string>): void { this.rest = rest; }

  /** How many tiles, from the first, stand in a band of their own above the rest (ui/ProjectTiles.tsx). */
  private band = 0;
  setBand(n: number): void { this.band = n; }

  /** The greeting holds the day in one line too. */
  private day = false;
  setDay(on: boolean): void { this.day = on; }

  constructor(private store: Store) {}

  get columns(): Cols { return this.cols; }
  metrics(): Metrics { return { width: this.width || 800, cols: this.cols, gap: GAP, rowH: this.rowH }; }

  attach(box: HTMLElement) {
    this.box = box;
    this.scroller = box.closest<HTMLElement>(".scroll");
    this.width = box.clientWidth; this.win = window.innerWidth;
    this.cols = columnsFor(this.width);
    this.ro = new ResizeObserver(() => {
      const w = box.clientWidth;
      if (w === this.width) return;
      const win = window.innerWidth, beside = win === this.win && Math.abs(w - this.width) > PANEL_MIN;
      this.width = w; this.cols = columnsFor(w); this.win = win;
      // A window being dragged narrower should follow at once, not trail 280 ms behind. The widget catalog coming in beside the
      // grid, or leaving, is one step: the tiles glide to their new places.
      if (!beside || reducedMotion()) {
        box.classList.add("noanim"); window.clearTimeout(this.quiet);
        this.quiet = window.setTimeout(() => box.classList.remove("noanim"), 160);
      }
      this.layout();
    });
    this.ro.observe(box);
    this.rowH = rowHeight();
    this.scaleMo = new MutationObserver(() => { const h = rowHeight(); if (h !== this.rowH) { this.rowH = h; this.layout(); } });
    this.scaleMo.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  }
  detach() { this.ro?.disconnect(); this.ro = null; this.scaleMo?.disconnect(); this.scaleMo = null; this.box = null; }

  register(id: string, el: HTMLElement | null) { if (el) this.els.set(id, el); else this.els.delete(id); }

  update(items: Instance[], editing: boolean) {
    this.items = items; this.editing = editing;
    for (const id of [...this.rects.keys()]) if (!items.some((i) => i.id === id)) this.rects.delete(id);
    this.layout();
    const fid = this.store.focusId;
    // Outside edit mode a tile has no tabindex (a click on its blank space must not focus it and then ring the whole
    // tile at the next key press), so make it focusable just for this programmatic move.
    if (fid) { const el = this.els.get(fid); if (el && !el.hasAttribute("tabindex")) el.tabIndex = -1; el?.focus({ preventScroll: true }); this.store.focusId = null; }
    const show = this.store.showId;
    if (show) { this.store.showId = null; this.reveal(show); }
  }

  /**
   * Bring a tile into view and mark it for a moment, so the person sees which one it is. It scrolls to where the tile is going,
   * not to where it is on its way there. False when the tile is not on the grid (kept for another part of the day).
   */
  reveal(id: string): boolean {
    const r = this.rects.get(id), el = this.els.get(id), s = this.scroller, box = this.box;
    if (!r || !el || !s || !box) return false;
    const top = box.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop + r.y - GAP;
    const h = r.h + 2 * GAP, view = s.clientHeight;
    if (top < s.scrollTop || top + h > s.scrollTop + view) s.scrollTo?.({ top: Math.max(0, h > view ? top : top - (view - h) / 2), behavior: reducedMotion() ? "auto" : "smooth" });
    el.removeAttribute("data-shown"); void el.offsetWidth; el.setAttribute("data-shown", "");
    window.clearTimeout(this.shown.get(id));
    this.shown.set(id, window.setTimeout(() => { el.removeAttribute("data-shown"); this.shown.delete(id); }, SHOWN_MS));
    return true;
  }
  private shown = new Map<string, number>();

  /** One row is enough: nothing in it but a line. */
  private oneRow(i: Instance): boolean { return this.rest.has(i.id); }
  /** A tile a press brought back: it fades in where it stands. */
  arrive(id: string) { const el = this.els.get(id); if (el) arrive(el); }

  private sizeOf(i: Instance): Size { return this.sizes.get(i.id) ?? i.size; }

  /** Where everything goes for an order (ids) and size overrides. Writes transforms; `skip` is the card being dragged. */
  layout(order?: string[], skip?: string) {
    const box = this.box; if (!box) return;
    const by = new Map(this.items.map((i) => [i.id, i]));
    const ids = (order ?? this.items.map((i) => i.id)).filter((id) => by.has(id));
    const m = this.metrics();
    const list: Parameters<typeof packBand>[0] = ids.flatMap((id) => { const i = by.get(id); return i ? [{ id, size: this.sizeOf(i), low: isLow(i), rest: this.oneRow(i) }] : []; });
    if (this.phantom) list.splice(Math.min(this.phantom.index, list.length), 0, { id: PHANTOM, size: this.phantom.size });
    const { placed, rows, from } = packBand(list, this.cols, this.band);
    const lower = from ? BAND_GAP : 0;
    // The greeting fills its row, so what makes it taller moves every row below it down by as much.
    const tall = this.day ? placed.find((p) => { const i = by.get(p.id); return !!i && isLow(i) && this.sizeOf(i) === "xl"; }) : undefined;
    const more = tall ? Math.round((DAY_H * m.rowH) / ROW_H) : 0;
    for (const p of placed) {
      const r = rectOf(p, m);
      if (lower && p.row >= from) r.y += lower;
      if (tall && p === tall) r.h += more; else if (tall && p.row > tall.row) r.y += more;
      if (p.id === PHANTOM) { this.showSlot(r); continue; }
      this.rects.set(p.id, r);
      if (p.id === skip) continue;
      const el = this.els.get(p.id); if (!el) continue;
      const fresh = el.dataset.placed !== "1";
      if (fresh) el.style.transition = "none";
      el.style.width = `${Math.round(r.w * 100) / 100}px`;
      el.style.height = `${Math.round(r.h * 100) / 100}px`;
      el.style.transform = `translate3d(${Math.round(r.x * 100) / 100}px, ${Math.round(r.y * 100) / 100}px, 0)`;
      el.dataset.size = this.sizeOf(by.get(p.id)!);
      if (fresh) { void el.offsetWidth; el.style.transition = ""; el.dataset.placed = "1"; }
    }
    box.style.height = `${totalHeight(rows, m) + lower + more}px`;
    box.toggleAttribute("data-band", lower > 0);
    if (lower) box.style.setProperty("--band-y", `${totalHeight(from, m) + (GAP + BAND_GAP) / 2 + (tall && tall.row < from ? more : 0)}px`);
  }

  private rectList(order: string[]): Rect[] { return order.map((id) => this.rects.get(id)!); }

  // ---------------------------------------------------------------- the drop slot (the cells a dropped catalog card will take)
  private phantom: { size: Size; index: number } | null = null;
  private slot: HTMLElement | null = null;
  private showSlot(r: Rect) {
    if (!this.box) return;
    if (!this.slot) { this.slot = document.createElement("div"); this.slot.className = "drop-slot"; this.slot.setAttribute("aria-hidden", "true"); this.box.append(this.slot); }
    Object.assign(this.slot.style, { width: `${r.w}px`, height: `${r.h}px`, transform: `translate3d(${r.x}px, ${r.y}px, 0)` });
  }
  private hideSlot() { this.slot?.remove(); this.slot = null; }
  /** Show where a new widget would go (`index` in the order) and reflow the others; null clears it. */
  setPhantom(p: { size: Size; index: number } | null) {
    const same = p && this.phantom && p.size === this.phantom.size && p.index === this.phantom.index;
    if (same || (!p && !this.phantom)) return;
    this.phantom = p;
    if (!p) this.hideSlot();
    this.layout();
  }
  /** The order index a widget of `size` dropped with its centre at the client point would take, with the cell. */
  dropAt(clientX: number, clientY: number, size: Size): { cell: Cell; index: number } | null {
    if (!this.box) return null;
    const br = this.box.getBoundingClientRect();
    const px = clientX - br.left, py = clientY - br.top;
    const m = this.metrics();
    if (px < -24 || px > br.width + 24 || py < -24 || py > Math.max(br.height, m.rowH) + 2 * (m.rowH + m.gap)) return null;
    const cell = cellAtPoint(px, py, size, m);
    return { cell, index: insertIndexForCell(this.items.map((i) => ({ id: i.id, size: this.sizeOf(i), low: isLow(i), rest: this.oneRow(i) })), size, cell, this.cols) };
  }

  // ---------------------------------------------------------------- drag from the catalog
  private ext: { cancel(): void } | null = null;
  get externalDragging(): boolean { return !!this.ext; }
  beginExternal(e: PointerEvent, o: ExternalDrag) {
    if (e.button !== 0 || this.ext) return;
    const src = o.source;
    const r0 = src.getBoundingClientRect();
    const offX = e.clientX - r0.left, offY = e.clientY - r0.top;
    const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
    let ghost: HTMLElement | null = null, live = false;
    let last: { t: "grid"; cell: Cell; index: number } | { t: "sidebar" } | null = null;
    const state = (s: { over: "grid" | "sidebar" | null; ok: boolean } | null) => { o.onState?.(s); if (ghost) { ghost.dataset.over = s?.over ?? ""; ghost.dataset.ok = s && !s.ok && s.over === "grid" ? "no" : ""; } };
    const inside = (el: HTMLElement | null | undefined, x: number, y: number) => { if (!el) return false; const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      if (!live) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        live = true;
        ghost = src.cloneNode(true) as HTMLElement;
        ghost.classList.add("cat-ghost");
        ghost.removeAttribute("id");
        ghost.setAttribute("aria-hidden", "true");
        Object.assign(ghost.style, { width: `${r0.width}px`, height: `${r0.height}px` });
        document.body.append(ghost);
        this.box?.classList.add("is-dropping");
        try { src.setPointerCapture(pid); } catch { /* the pointer may already be gone */ }
      }
      ghost!.style.transform = `translate3d(${ev.clientX - offX}px, ${ev.clientY - offY}px, 0) rotate(-1.5deg)`;
      const zone = o.sidebarZone?.();
      if (inside(zone, ev.clientX, ev.clientY)) { last = { t: "sidebar" }; this.setPhantom(null); state({ over: "sidebar", ok: true }); return; }
      const at = this.dropAt(ev.clientX - offX + r0.width / 2, ev.clientY - offY + Math.min(r0.height / 2, 60), o.size);
      if (!at) { last = null; this.setPhantom(null); state({ over: null, ok: o.ok }); return; }
      if (!o.ok) { last = null; this.setPhantom(null); state({ over: "grid", ok: false }); return; }
      last = { t: "grid", cell: at.cell, index: at.index };
      this.setPhantom({ size: o.size, index: at.index });
      state({ over: "grid", ok: true });
      this.autoScroll(ev.clientY);
    };
    const finish = (drop: boolean) => {
      src.removeEventListener("pointermove", move); src.removeEventListener("pointerup", up); src.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      ghost?.remove(); ghost = null;
      this.box?.classList.remove("is-dropping");
      this.setPhantom(null);
      this.ext = null;
      state(null);
      if (drop && live && last) o.onDrop(last.t === "grid" ? { t: "grid", cell: last.cell, cols: this.cols, index: last.index } : last);
      else if (live) o.onCancel?.();
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === pid) finish(true); };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pid) finish(false); };
    // Esc cancels the drag only: it must not also leave edit mode.
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape" && live) { ev.preventDefault(); ev.stopImmediatePropagation(); finish(false); } };
    src.addEventListener("pointermove", move); src.addEventListener("pointerup", up); src.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    this.ext = { cancel: () => finish(false) };
  }

  // ---------------------------------------------------------------- pointer drag (reorder)
  beginDrag(e: PointerEvent, id: string) {
    if (!this.editing || e.button !== 0 || !this.box) return;
    const el = this.els.get(id); const r0 = this.rects.get(id);
    if (!el || !r0) return;
    const sx = e.clientX, sy = e.clientY, sTop = this.scroller?.scrollTop ?? 0;
    let order = this.items.map((i) => i.id), live = false, tag: HTMLElement | null = null;
    // Widget stacks: with Shift held, the tile under the pointer stays where it is, and a drop on it makes the two share its spot.
    let onto: string | null = null;
    const aim = (next: string | null) => {
      if (next === onto) return;
      if (onto) this.els.get(onto)?.removeAttribute("data-stack-target");
      onto = next;
      if (onto) this.els.get(onto)?.setAttribute("data-stack-target", "");
    };
    const stackable = (x: Instance | undefined) => !!x && !(x.ref.t === "builtin" && x.ref.id === "greeting");
    const pid = e.pointerId;
    // Over a tab the tile, which the page cuts off there, becomes a small label that says what a drop does.
    const overTab = (ev: PointerEvent): boolean => {
      const tab = tabAt(ev.clientX, ev.clientY), page = tab?.dataset.dropPage;
      const now = tabDrop.peek();
      if (!tab || !page) { if (now) tabDrop.value = null; tag?.remove(); tag = null; return false; }
      if (now?.page !== page || now.copy !== ev.altKey) tabDrop.value = { page, copy: ev.altKey };
      if (!tag) { tag = document.createElement("div"); tag.className = "dt-carry"; tag.setAttribute("aria-hidden", "true"); document.body.append(tag); }
      tag.textContent = `${ev.altKey ? "Copy" : "Move"} to ${this.store.pages.list.peek().find((p) => p.id === page)?.name ?? ""}`;
      tag.style.transform = `translate3d(${Math.min(ev.clientX + 12, window.innerWidth - tag.offsetWidth - 8)}px, ${ev.clientY + 14}px, 0)`;
      return true;
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy + ((this.scroller?.scrollTop ?? 0) - sTop);
      if (!live) {
        if (Math.hypot(dx, dy) < 5) return;
        live = tileHeld.value = true;
        el.classList.add("dragging"); this.box!.classList.add("is-dragging");
        try { el.setPointerCapture(pid); } catch { /* the pointer may already be gone */ }
      }
      el.style.transform = `translate3d(${r0.x + dx}px, ${r0.y + dy}px, 0) rotate(1.2deg) scale(1.015)`;
      if (overTab(ev)) { aim(null); order = this.items.map((i) => i.id); this.layout(order, id); return; }
      const br = this.box!.getBoundingClientRect();
      const px = ev.clientX - br.left, py = ev.clientY - br.top;
      if (ev.shiftKey && stackable(this.items.find((i) => i.id === id))) {
        const base = this.items.map((i) => i.id);
        if (order.some((x, i) => x !== base[i])) { order = base; this.layout(order, id); }
        const at = this.rectList(order).findIndex((r, i) => order[i] !== id && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
        aim(at >= 0 && stackable(this.items[at]) ? order[at] : null);
        this.autoScroll(ev.clientY);
        return;
      }
      aim(null);
      const cur = order.indexOf(id);
      const rects = this.rectList(order);
      let hit = -1;
      for (let i = 0; i < rects.length; i++) { const r = rects[i]; if (i !== cur && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) { hit = i; break; } }
      if (hit >= 0) { order = moveItem(order, cur, hit); this.layout(order, id); }
      this.autoScroll(ev.clientY);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const to = live && ev.type === "pointerup" ? tabDrop.peek() : null;
      cleanup();
      if (to) {
        el.classList.remove("dragging"); this.box?.classList.remove("is-dragging");
        this.layout();
        void this.store.send(id, to.page, to.copy, true);
      } else if (live) {
        el.classList.remove("dragging"); this.box?.classList.remove("is-dragging");
        const target = onto;
        aim(null);
        if (target) {
          const named = (x: string) => { const i = this.items.find((it) => it.id === x); return i ? this.store.titleOf(i) : "Widget"; };
          const mine = named(id), theirs = named(target);
          this.layout();
          if (this.store.stackWith(id, target)) { bringForward({ id }, this.store.doc.value?.items.find((i) => i.id === id)?.stack); this.store.did(`${mine} shares a spot with ${theirs}.`); }
          return;
        }
        const changed = order.some((x, i) => x !== this.items[i]?.id);
        if (changed) { this.store.focusId = document.activeElement === el ? id : null; this.store.reorder(order, id); this.store.did(`${this.store.titleOf(this.items.find((i) => i.id === id)!)}, moved to position ${order.indexOf(id) + 1} of ${order.length}.`); }
        else this.layout();
      }
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape" && live) { order = this.items.map((i) => i.id); aim(null); cleanup(); el.classList.remove("dragging"); this.box?.classList.remove("is-dragging"); this.layout(); } };
    const cleanup = () => { tileHeld.value = false; tabDrop.value = null; tag?.remove(); tag = null; el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); window.removeEventListener("keydown", key, true); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); window.addEventListener("keydown", key, true);
  }

  private autoScroll(clientY: number) {
    const s = this.scroller; if (!s) return;
    const r = s.getBoundingClientRect();
    if (clientY < r.top + 48) s.scrollTop -= 14; else if (clientY > r.bottom - 48) s.scrollTop += 14;
  }

  // ---------------------------------------------------------------- pointer resize
  beginResize(e: PointerEvent, id: string) {
    e.stopPropagation(); e.preventDefault();
    const inst = this.items.find((i) => i.id === id); const r0 = this.rects.get(id); const el = this.els.get(id);
    if (!inst || !r0 || !el) return;
    const handle = e.currentTarget as HTMLElement;
    const allowed = this.store.sizesOf(inst);
    const sx = e.clientX, sy = e.clientY, pid = e.pointerId;
    try { handle.setPointerCapture(pid); } catch { /* ignore */ }
    el.classList.add("resizing");
    const m = this.metrics(), cw = cellWidth(m);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const w = r0.w + (ev.clientX - sx), h = r0.h + (ev.clientY - sy);
      const next = sizeForCells((w + GAP) / (cw + GAP), (h + GAP) / (this.rowH + GAP), allowed, this.cols);
      if (next !== this.sizeOf(inst)) { this.sizes.set(id, next); this.layout(); }
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", end); handle.removeEventListener("pointercancel", end);
      el.classList.remove("resizing");
      const final = this.sizes.get(id); this.sizes.delete(id);
      if (final && final !== inst.size) { this.store.resize(id, final); this.store.did(`${this.store.titleOf(inst)}, size ${final.toUpperCase()}.`); } else this.layout();
    };
    handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
  }

  /** Remove a tile and keep the keyboard on the dashboard: on the tile that takes its place, or the one before. */
  remove(id: string): void {
    const at = this.items.findIndex((i) => i.id === id);
    const inst = this.items[at]; if (!inst) return;
    const title = this.store.titleOf(inst);
    this.store.focusId = (this.items[at + 1] ?? this.items[at - 1])?.id ?? null;
    this.store.remove(id);
    this.store.did(`${title} removed.`);
  }

  // ---------------------------------------------------------------- keyboard
  /** Arrows move the focused widget; Shift+arrows resize it; Delete removes it. Returns true when handled. */
  key(e: KeyboardEvent, id: string): boolean {
    const inst = this.items.find((i) => i.id === id); if (!inst || !this.editing) return false;
    const dir: Dir | null = e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : e.key === "ArrowUp" ? "up" : e.key === "ArrowDown" ? "down" : null;
    const title = this.store.titleOf(inst);
    if (dir) {
      e.preventDefault();
      if (e.shiftKey) {
        const next = stepSize(inst.size, dir === "right" || dir === "down" ? 1 : -1, this.store.sizesOf(inst));
        if (next === inst.size) { this.store.say(`${title} is already the ${dir === "right" || dir === "down" ? "largest" : "smallest"} size.`); return true; }
        this.store.focusId = id; this.store.resize(id, next); this.store.did(`${title}, size ${next.toUpperCase()}.`);
        return true;
      }
      const ids = this.items.map((i) => i.id);
      const from = ids.indexOf(id);
      const to = keyboardTarget(this.rectList(ids), from, dir, GAP);
      if (to === from) { this.store.say(`${title} can't move ${dir}.`); return true; }
      this.store.focusId = id; this.store.reorder(moveItem(ids, from, to), id); this.store.did(`${title}, moved to position ${to + 1} of ${ids.length}.`);
      return true;
    }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); this.remove(id); return true; }
    return false;
  }
}
