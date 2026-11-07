// The grid's controller. Cards are absolutely positioned and moved with `transform`, so reordering and resizing animate on the
// compositor instead of re-flowing a CSS grid. Drag and keyboard changes preview live, then commit to the store once.
import { cellWidth, columnsFor, keyboardTarget, moveItem, pack, rectOf, sizeForCells, stepSize, totalHeight, type Cols, type Dir, type Metrics, type Rect } from "../core/grid";
import type { Instance, Size } from "../core/types";
import type { Store } from "../store";

export const GAP = 14;
export const ROW_H = 120;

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

  constructor(private store: Store) {}

  get columns(): Cols { return this.cols; }
  metrics(): Metrics { return { width: this.width || 800, cols: this.cols, gap: GAP, rowH: ROW_H }; }

  attach(box: HTMLElement) {
    this.box = box;
    this.scroller = box.closest<HTMLElement>(".scroll");
    this.width = box.clientWidth;
    this.cols = columnsFor(this.width);
    this.ro = new ResizeObserver(() => {
      const w = box.clientWidth;
      if (w === this.width) return;
      this.width = w; this.cols = columnsFor(w);
      // A window being dragged narrower should follow at once, not trail 280 ms behind.
      box.classList.add("noanim"); window.clearTimeout(this.quiet);
      this.quiet = window.setTimeout(() => box.classList.remove("noanim"), 160);
      this.layout();
    });
    this.ro.observe(box);
  }
  detach() { this.ro?.disconnect(); this.ro = null; this.box = null; }

  register(id: string, el: HTMLElement | null) { if (el) this.els.set(id, el); else this.els.delete(id); }

  update(items: Instance[], editing: boolean) {
    this.items = items; this.editing = editing;
    for (const id of [...this.rects.keys()]) if (!items.some((i) => i.id === id)) this.rects.delete(id);
    this.layout();
    const fid = this.store.focusId;
    if (fid) { this.els.get(fid)?.focus({ preventScroll: true }); this.store.focusId = null; }
  }

  private sizeOf(i: Instance): Size { return this.sizes.get(i.id) ?? i.size; }

  /** Where everything goes for an order (ids) and size overrides. Writes transforms; `skip` is the card being dragged. */
  layout(order?: string[], skip?: string) {
    const box = this.box; if (!box) return;
    const by = new Map(this.items.map((i) => [i.id, i]));
    const ids = (order ?? this.items.map((i) => i.id)).filter((id) => by.has(id));
    const m = this.metrics();
    const { placed, rows } = pack(ids.map((id) => ({ id, size: this.sizeOf(by.get(id)!) })), this.cols);
    for (const p of placed) {
      const r = rectOf(p, m);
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
    box.style.height = `${totalHeight(rows, m)}px`;
  }

  private rectList(order: string[]): Rect[] { return order.map((id) => this.rects.get(id)!); }

  // ---------------------------------------------------------------- pointer drag (reorder)
  beginDrag(e: PointerEvent, id: string) {
    if (!this.editing || e.button !== 0 || !this.box) return;
    const el = this.els.get(id); const r0 = this.rects.get(id);
    if (!el || !r0) return;
    const sx = e.clientX, sy = e.clientY, sTop = this.scroller?.scrollTop ?? 0;
    let order = this.items.map((i) => i.id), live = false;
    const pid = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy + ((this.scroller?.scrollTop ?? 0) - sTop);
      if (!live) {
        if (Math.hypot(dx, dy) < 5) return;
        live = true;
        el.classList.add("dragging"); this.box!.classList.add("is-dragging");
        try { el.setPointerCapture(pid); } catch { /* the pointer may already be gone */ }
      }
      el.style.transform = `translate3d(${r0.x + dx}px, ${r0.y + dy}px, 0) rotate(1.2deg) scale(1.015)`;
      const br = this.box!.getBoundingClientRect();
      const px = ev.clientX - br.left, py = ev.clientY - br.top;
      const cur = order.indexOf(id);
      const rects = this.rectList(order);
      let hit = -1;
      for (let i = 0; i < rects.length; i++) { const r = rects[i]; if (i !== cur && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) { hit = i; break; } }
      if (hit >= 0) { order = moveItem(order, cur, hit); this.layout(order, id); }
      this.autoScroll(ev.clientY);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      cleanup();
      if (live) {
        el.classList.remove("dragging"); this.box?.classList.remove("is-dragging");
        const changed = order.some((x, i) => x !== this.items[i]?.id);
        if (changed) { this.store.focusId = document.activeElement === el ? id : null; this.store.reorder(order); this.store.say(`${this.store.titleOf(this.items.find((i) => i.id === id)!)}, moved to position ${order.indexOf(id) + 1} of ${order.length}.`); }
        else this.layout();
      }
    };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape" && live) { order = this.items.map((i) => i.id); cleanup(); el.classList.remove("dragging"); this.box?.classList.remove("is-dragging"); this.layout(); } };
    const cleanup = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); window.removeEventListener("keydown", key, true); };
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
      const next = sizeForCells((w + GAP) / (cw + GAP), (h + GAP) / (ROW_H + GAP), allowed, this.cols);
      if (next !== this.sizeOf(inst)) { this.sizes.set(id, next); this.layout(); }
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", end); handle.removeEventListener("pointercancel", end);
      el.classList.remove("resizing");
      const final = this.sizes.get(id); this.sizes.delete(id);
      if (final && final !== inst.size) { this.store.resize(id, final); this.store.say(`${this.store.titleOf(inst)}, size ${final.toUpperCase()}.`); } else this.layout();
    };
    handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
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
        this.store.focusId = id; this.store.resize(id, next); this.store.say(`${title}, size ${next.toUpperCase()}.`);
        return true;
      }
      const ids = this.items.map((i) => i.id);
      const from = ids.indexOf(id);
      const to = keyboardTarget(this.rectList(ids), from, dir, GAP);
      if (to === from) { this.store.say(`${title} can't move ${dir}.`); return true; }
      this.store.focusId = id; this.store.reorder(moveItem(ids, from, to)); this.store.say(`${title}, moved to position ${to + 1} of ${ids.length}.`);
      return true;
    }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); this.store.remove(id); this.store.say(`${title} removed.`); return true; }
    return false;
  }
}
