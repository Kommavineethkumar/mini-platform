// Layout editor, edit mode inside one document (docs/design/layout-editor/DESIGN.md; look: mocks.html). Freezes the page, paints
// Ghost or Skeleton, draws the selection chrome in a shadow-root overlay and turns drags into region patches. Every change is
// applied to the draft stylesheet at once and reported; the shell stays authoritative (`layoutEdit.overrides` replaces the draft).
import { LIMITS, areaCoverage, frameScopeAllows, patchOverride, withRegion } from "@mini/types/layoutEdit";
import type { EditMode, FrameScope, LayoutEditFromApp, LayoutEditKey, Overrides, Rect } from "@mini/types/layoutEdit";
import { canHideElement, chroma, discoverRegions, isContainer, parseRgba, nearestRegion, parentIsFlexOrGrid, regionInfo } from "./layoutEditDiscover";
import type { Discovery, Measure, RGBA, Region } from "./layoutEditDiscover";
import { HOST_TAG, MARK_ATTRS, MEDIA_ATTR, MODE_ATTR, MODE_CSS, MODE_STYLE_ID, OVERLAY_CSS, TEXT_ATTR, FIELD_ATTR, editCss, makeSheet } from "./layoutEditCss";
import type { Sheet } from "./layoutEditCss";

export interface EditorDeps {
  doc: Document;
  send(msg: LayoutEditFromApp): void;
  owner(): string;
  measure: Measure;
  /** Writes the draft stylesheet (the runtime owns the `<style>` element). */
  writeCss(css: string): void;
  /** Act only on trusted (`isTrusted`) input events. */
  trustedOnly?: boolean;
  /** Turns a keydown into one of the shell's keys, or null. */
  keyOf(e: KeyboardEvent): LayoutEditKey | null;
}

type Coverage = "none" | "partial" | "full";
type Drag =
  | { kind: "pad" | "mar"; side: "t" | "r" | "b" | "l"; region: Region; start: number; value: number; x0: number; y0: number }
  | { kind: "gap"; axis: "x" | "y"; region: Region; start: number; value: number; x0: number; y0: number }
  | { kind: "w" | "h"; region: Region; start: number; value: number; x0: number; y0: number }
  | { kind: "move"; region: Region; sibs: Region[]; axis: "x" | "y"; index: number; x0: number; y0: number; x: number; y: number };

/** Events the frozen page never sees. The first set also loses its default action (navigation, focus, typing, toggles). */
const PREVENT = ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "dragstart", "drop", "submit", "keydown", "keypress", "beforeinput", "paste", "cut", "selectstart", "pointerdown"];
const SWALLOW = ["pointerup", "pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave", "pointercancel", "mousemove", "mouseover", "mouseout", "mouseenter", "mouseleave",
  "touchstart", "touchend", "touchmove", "touchcancel", "drag", "dragover", "dragenter", "dragleave", "dragend", "keyup", "input", "copy", "focusin", "focusout", "gotpointercapture", "lostpointercapture"];

const MAX_PAINT_TEXT = 3000;
const REDISCOVER_MS = 200;
const SELECTED_EVERY_MS = 80;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
};

const ICON_GRAB = `<svg viewBox="0 0 10 10" fill="currentColor"><circle cx="3" cy="2" r="1"/><circle cx="7" cy="2" r="1"/><circle cx="3" cy="5" r="1"/><circle cx="7" cy="5" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="7" cy="8" r="1"/></svg>`;
const ICON_HIDE = `<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M1 5s1.5-3 4-3 4 3 4 3-1.5 3-4 3-4-3-4-3z"/><path d="M1.5 8.5l7-7"/></svg>`;

export class EditSession {
  private d: EditorDeps;
  private win: Window;
  private mode: EditMode;
  private scope: FrameScope;
  private draft: Overrides;
  private disc!: Discovery;
  private cover = new Map<Region, Coverage>();
  private sel: Region[] = [];
  private hover: Region | null = null;
  private drag: Drag | null = null;
  private host: HTMLElement;
  private root: ShadowRoot;
  private canvas: HTMLCanvasElement;
  private layer: HTMLDivElement;
  private modeSheet: Sheet;
  private observer: MutationObserver | null = null;
  private raf = 0;
  private rediscoverTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSelectedAt = 0;
  private lastCount = -1;
  private focused: Element | null = null;
  private offs: (() => void)[] = [];
  private closed = false;

  constructor(deps: EditorDeps, mode: EditMode, scope: FrameScope, overrides: Overrides) {
    this.d = deps;
    const doc = deps.doc;
    this.win = doc.defaultView!;
    this.mode = mode; this.scope = scope; this.draft = overrides;

    // Hold the page still: whatever had focus lets go (and gets it back on exit), every input event stops here.
    this.focused = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    (this.focused as HTMLElement | null)?.blur?.();
    const capture = { capture: true, passive: false } as const;
    const onAny = (e: Event) => this.onEvent(e);
    for (const t of [...PREVENT, ...SWALLOW]) this.win.addEventListener(t, onAny, capture);
    this.offs.push(() => { for (const t of [...PREVENT, ...SWALLOW]) this.win.removeEventListener(t, onAny, capture); });
    const onScroll = () => { this.schedule(); if (this.scope.kind === "rect") this.queueRediscover(); };
    doc.addEventListener("scroll", onScroll, { capture: true, passive: true });
    this.win.addEventListener("resize", onScroll, { passive: true });
    const onBlur = () => this.endDrag(true);
    this.win.addEventListener("blur", onBlur);
    this.offs.push(() => { doc.removeEventListener("scroll", onScroll, { capture: true }); this.win.removeEventListener("resize", onScroll); this.win.removeEventListener("blur", onBlur); });

    // The look: one sheet in the app's head, keyed on `<html data-mini-le>` and marker attributes.
    this.modeSheet = makeSheet(doc, MODE_STYLE_ID);
    this.modeSheet.set(MODE_CSS);
    doc.documentElement.setAttribute(MODE_ATTR, mode);

    // The overlay: a custom element after <body> (so it never shifts an `auto:` selector), its chrome in a shadow root.
    this.host = doc.createElement(HOST_TAG);
    this.root = this.host.attachShadow({ mode: "open" });

    this.canvas = doc.createElement("canvas");
    this.layer = doc.createElement("div");
    this.layer.className = "layer";
    this.root.append(this.canvas, this.layer);
    doc.documentElement.appendChild(this.host);
    makeSheet(this.root, null).set(OVERLAY_CSS); // after connecting: a refused `<style>` is only detectable in the document

    this.d.writeCss(editCss(this.draft));
    this.rediscover();

    const MO = (this.win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
    if (MO && doc.body) {
      this.observer = new MO(() => this.queueRediscover());
      this.observer.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-mini-region", "data-mini-region-label", "class", "style", "hidden", "id"] });
    }
  }

  // ---------------------------------------------------------------- shell → session
  setMode(mode: EditMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.d.doc.documentElement.setAttribute(MODE_ATTR, mode);
    this.schedule();
  }
  setScope(scope: FrameScope) {
    this.scope = scope;
    this.rediscover();
    const before = this.sel.length;
    this.sel = this.sel.filter((r) => this.editable(r));
    if (this.hover && !this.editable(this.hover)) this.hover = null;
    if (before !== this.sel.length) this.sendSelected();
  }
  setOverrides(o: Overrides) {
    this.endDrag(false);
    const hiddenBefore = this.hiddenKey();
    this.draft = o;
    this.d.writeCss(editCss(o));
    if (hiddenBefore !== this.hiddenKey()) this.rediscover(); else this.redraw();
    this.sendSelected();
  }
  patch(id: string, patch: Record<string, unknown>) {
    // The way back must stay reachable: the document, the body and the app's root are never hidden, whoever asks.
    const r = this.disc.byId.get(id);
    if (patch.hidden === true && r && !this.canHide(r)) { const { hidden: _h, ...rest } = patch; patch = rest; }
    if (!Object.keys(patch).length) return;
    const hiddenBefore = this.hiddenKey();
    this.applyPatch(id, patch);
    if (hiddenBefore !== this.hiddenKey()) this.rediscover();
    if (this.sel[0]?.id === id) this.sendSelected();
  }
  select(id: string | null) {
    const r = id === null ? null : this.disc.byId.get(id) ?? null;
    this.sel = r && this.editable(r) ? [r] : [];
    this.redraw();
    this.sendSelected();
  }
  get overrides(): Overrides { return this.draft; }

  destroy() {
    if (this.closed) return;
    this.closed = true;
    this.drag = null;
    for (const off of this.offs.splice(0)) off();
    this.observer?.disconnect();
    if (this.raf) (this.win.cancelAnimationFrame ?? clearTimeout)(this.raf);
    if (this.rediscoverTimer) clearTimeout(this.rediscoverTimer);
    const doc = this.d.doc;
    this.clearMarks();
    doc.documentElement.removeAttribute(MODE_ATTR);
    this.modeSheet.remove();
    this.host.remove();
    const f = this.focused as HTMLElement | null;
    if (f && f.isConnected) try { f.focus({ preventScroll: true }); } catch { /* not focusable any more */ }
  }

  // ---------------------------------------------------------------- discovery and scope
  private hiddenKey() { return Object.keys(this.draft).filter((k) => this.draft[k]!.hidden).sort().join("\n"); }
  private queueRediscover() {
    if (this.closed || this.drag) return;
    if (this.rediscoverTimer) clearTimeout(this.rediscoverTimer);
    this.rediscoverTimer = setTimeout(() => { this.rediscoverTimer = null; if (!this.closed && !this.drag) this.rediscover(); }, REDISCOVER_MS);
  }
  private rediscover() {
    const hiddenIds = Object.keys(this.draft).filter((k) => this.draft[k]!.hidden);
    const disc = discoverRegions(this.d.doc, { measure: this.d.measure, hiddenIds });
    this.disc = disc;
    this.cover.clear();
    let count = 0;
    for (const r of disc.regions) { const c = this.coverage(r); this.cover.set(r, c); if (c !== "none") count++; }
    const remap = (r: Region | null) => (r ? disc.byEl.get(r.el) ?? disc.byId.get(r.id) ?? null : null);
    const sel = this.sel.map(remap).filter((r): r is Region => !!r && this.editable(r));
    const changed = sel.length !== this.sel.length || sel.some((r, i) => r.id !== this.sel[i]!.id);
    this.sel = sel;
    this.hover = remap(this.hover);
    this.mark();
    if (count !== this.lastCount) { this.lastCount = count; this.d.send({ type: "layoutEdit.regions", count }); }
    if (changed) this.sendSelected();
    this.redraw();
  }
  private coverage(r: Region): Coverage {
    const s = this.scope;
    if (s.kind === "all") return "full";
    if (s.kind === "none") return "none";
    const box = this.d.measure(r.el);
    return frameScopeAllows(s, box) ? areaCoverage(s.rect, box) : "none";
  }
  private editable(r: Region) { return (this.cover.get(r) ?? "none") !== "none"; }
  private leafInScope(el: Element) {
    const s = this.scope;
    return s.kind === "all" || (s.kind === "rect" && frameScopeAllows(s, this.d.measure(el)));
  }
  private clearMarks() {
    const doc = this.d.doc;
    for (const a of MARK_ATTRS) for (const el of Array.from(doc.querySelectorAll(`[${a}]`))) el.removeAttribute(a);
  }
  private mark() {
    this.clearMarks();
    if (this.scope.kind === "none") return;
    const set = (els: Element[], attr: string) => { for (const el of els) if (this.leafInScope(el)) el.setAttribute(attr, ""); };
    set(this.disc.textLeaves, TEXT_ATTR);
    set(this.disc.media, MEDIA_ATTR);
    set(this.disc.fields, FIELD_ATTR);
  }

  // ---------------------------------------------------------------- edits
  private applyPatch(id: string, patch: Record<string, unknown>) {
    this.draft = withRegion(this.draft, id, patchOverride(this.draft[id], patch));
    this.d.writeCss(editCss(this.draft));
    this.schedule();
  }
  /** Apply at once, then tell the shell (absolute values; `null` clears a key). */
  private change(id: string, patch: Record<string, unknown>) {
    const hiddenBefore = this.hiddenKey();
    this.applyPatch(id, patch);
    this.d.send({ type: "layoutEdit.change", id, patch });
    if (hiddenBefore !== this.hiddenKey()) this.rediscover(); else this.redraw();
  }
  private sendSelected() {
    const r = this.sel[this.sel.length - 1] ?? null;
    this.lastSelectedAt = Date.now();
    this.d.send({ type: "layoutEdit.selected", region: r && r.el.isConnected ? regionInfo(r, this.d.owner(), this.d.measure) : null });
  }
  canHide(r: Region): boolean { return canHideElement(r.el); }
  /** Reorderable siblings in their on-screen order, or null when one of them cannot take an `order`. */
  private siblings(r: Region): { sibs: Region[]; axis: "x" | "y" } | null {
    const p = r.el.parentElement;
    if (!p || !parentIsFlexOrGrid(r.el)) return null;
    const cs = this.win.getComputedStyle(p);
    const sibs: Region[] = [];
    for (let c = p.firstElementChild; c; c = c.nextElementSibling) {
      const ccs = this.win.getComputedStyle(c);
      if (ccs.display === "none" || ccs.position === "absolute" || ccs.position === "fixed") continue;
      const sr = this.disc.byEl.get(c);
      if (!sr) { const b = this.d.measure(c); if (b.w > 0 && b.h > 0) return null; continue; }
      sibs.push(sr);
    }
    if (sibs.length < 2 || sibs.length > LIMITS.order.max + 1) return null;
    let axis: "x" | "y";
    if (/grid/.test(cs.display)) {
      const a = this.d.measure(sibs[0]!.el), b = this.d.measure(sibs[1]!.el);
      axis = Math.abs(b.y - a.y) > Math.abs(b.x - a.x) ? "y" : "x";
    } else axis = /column/.test(cs.flexDirection) ? "y" : "x";
    const pos = (s: Region) => { const b = this.d.measure(s.el); return axis === "x" ? b.x + b.w / 2 : b.y + b.h / 2; };
    const order = (s: Region) => parseInt(this.win.getComputedStyle(s.el).order, 10) || 0;
    const idx = new Map(sibs.map((s, i) => [s, i]));
    sibs.sort((a, b) => pos(a) - pos(b) || order(a) - order(b) || idx.get(a)! - idx.get(b)!);
    return { sibs, axis };
  }

  // ---------------------------------------------------------------- events
  private overlayTarget(e: Event): HTMLElement | null {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const i = path.indexOf(this.host);
    if (i <= 0) return null;
    for (let k = 0; k < i; k++) { const n = path[k] as HTMLElement; if (n && n.dataset && n.dataset.kind) return n; }
    return null;
  }
  private regionAt(e: Event): Region | null {
    const t = (typeof e.composedPath === "function" ? e.composedPath()[0] : e.target) as Node | null;
    const el: Element | null = t && t.nodeType === 1 ? (t as Element) : (t?.parentElement ?? null);
    if (!el || el === this.host || this.host.contains(el)) return null;
    for (let r = nearestRegion(this.disc, el); r; r = r.parent) if (this.editable(r)) return r;
    return null;
  }

  private onEvent(e: Event) {
    if (this.closed) return;
    const t = e.type;
    // A synthetic event is still kept from the page, but never drives the editor.
    if (this.d.trustedOnly && !e.isTrusted) {
      if (PREVENT.includes(t) && e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (t === "keydown") this.onKey(e as KeyboardEvent);
    else if (t === "pointerdown") this.onDown(e as PointerEvent);
    else if (t === "pointermove") this.onMove(e as PointerEvent);
    else if (t === "pointerup") this.endDrag(true);
    else if (t === "pointercancel") this.endDrag(false);
    if (PREVENT.includes(t) && e.cancelable) e.preventDefault();
    e.stopImmediatePropagation();
  }
  private onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    const k = this.d.keyOf(e);
    if (k === "Escape") {
      if (this.drag) { this.endDrag(false); return; }
      // Esc walks up: the parent region, then nothing selected, then the shell's own Escape (leave edit mode).
      if (this.sel.length) {
        const p = this.sel[this.sel.length - 1]!.parent;
        this.sel = p && this.editable(p) ? [p] : [];
        this.redraw();
        this.sendSelected();
        return;
      }
    }
    if (k) this.d.send({ type: "layoutEdit.key", combo: k });
  }
  private onDown(e: PointerEvent) {
    if (e.button !== 0) return;
    const o = this.overlayTarget(e);
    if (o) { this.startOverlay(o, e); return; }
    // Anywhere else on the editor's own chrome (a tag's label, the restore pill's text): not a click on the page.
    if (typeof e.composedPath === "function" && e.composedPath().includes(this.host)) return;
    // Outside an area the page is dimmed and inert (DESIGN.md § What it is): a press there selects nothing, not the touching parent.
    const s = this.scope;
    const outside = s.kind === "rect" && !(e.clientX >= s.rect.x && e.clientX <= s.rect.x + s.rect.w && e.clientY >= s.rect.y && e.clientY <= s.rect.y + s.rect.h);
    const r = outside ? null : this.regionAt(e);
    if (!r) { if (this.sel.length) { this.sel = []; this.sendSelected(); this.redraw(); } return; }
    if (e.shiftKey && this.sel.length) {
      const i = this.sel.indexOf(r);
      this.sel = i >= 0 ? this.sel.filter((x) => x !== r) : [...this.sel, r];
    } else this.sel = [r];
    this.redraw();
    this.sendSelected();
  }
  private startOverlay(o: HTMLElement, e: PointerEvent) {
    const r = this.sel[this.sel.length - 1];
    const kind = o.dataset.kind!;
    if (kind === "show") {
      const target = this.disc.byId.get(o.dataset.id ?? "");
      if (target) { this.change(target.id, { hidden: null }); this.sel = [this.disc.byId.get(target.id) ?? target]; this.sendSelected(); }
      return;
    }
    if (!r) return;
    const info = regionInfo(r, this.d.owner(), this.d.measure);
    const base = { region: r, x0: e.clientX, y0: e.clientY };
    if (kind === "hide") { if (this.canHide(r)) { this.change(r.id, { hidden: true }); this.sendSelected(); } return; }
    if (kind === "pad" || kind === "mar") {
      const side = o.dataset.side as "t" | "r" | "b" | "l";
      const start = (kind === "pad" ? info.padding : info.margin)[side];
      this.drag = { kind, side, start, value: start, ...base };
    } else if (kind === "gap") {
      if (!isContainer(r.el)) return;
      this.drag = { kind, axis: o.dataset.axis === "y" ? "y" : "x", start: info.gap, value: info.gap, ...base };
    } else if (kind === "w" || kind === "h") {
      const cs = this.win.getComputedStyle(r.el);
      const extra = cs.boxSizing === "border-box" ? 0 : kind === "w"
        ? info.padding.l + info.padding.r + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
        : info.padding.t + info.padding.b + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      const start = Math.round((kind === "w" ? info.box.w : info.box.h) - extra);
      this.drag = { kind, start, value: start, ...base };
    } else if (kind === "grab") {
      const s = this.siblings(r);
      if (!s) return;
      this.drag = { kind: "move", sibs: s.sibs, axis: s.axis, index: s.sibs.indexOf(r), x: e.clientX, y: e.clientY, ...base };
    }
    this.redraw();
  }
  private onMove(e: PointerEvent) {
    const g = this.drag;
    if (!g) {
      const o = this.overlayTarget(e);
      const r = o ? this.hover : this.regionAt(e);
      if (r !== this.hover) { this.hover = r; this.schedule(); }
      return;
    }
    // The button came up outside the frame: finish there.
    if (e.buttons === 0 && e.pointerType === "mouse") { this.endDrag(true); return; }
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (g.kind === "move") { g.x = e.clientX; g.y = e.clientY; g.index = this.insertIndex(g); this.schedule(); return; }
    let v: number;
    if (g.kind === "pad") v = clamp(g.start + ({ t: dy, b: -dy, l: dx, r: -dx })[g.side], LIMITS.space.min, LIMITS.space.max);
    else if (g.kind === "mar") v = clamp(g.start + ({ t: -dy, b: dy, l: -dx, r: dx })[g.side], LIMITS.margin.min, LIMITS.margin.max);
    else if (g.kind === "gap") v = clamp(g.start + (g.axis === "x" ? dx : dy), LIMITS.gap.min, LIMITS.gap.max);
    else v = clamp(g.start + (g.kind === "w" ? dx : dy), LIMITS.size.min, LIMITS.size.max);
    if (v === g.value) return;
    g.value = v;
    this.applyPatch(g.region.id, this.dragPatch(g));
    if (Date.now() - this.lastSelectedAt >= SELECTED_EVERY_MS) this.sendSelected();
  }
  private dragPatch(g: Exclude<Drag, { kind: "move" }>): Record<string, unknown> {
    if (g.kind === "pad") return { padding: { [g.side]: g.value } };
    if (g.kind === "mar") return { margin: { [g.side]: g.value } };
    if (g.kind === "gap") return { gap: g.value };
    return g.kind === "w" ? { width: g.value } : { height: g.value };
  }
  private insertIndex(g: Extract<Drag, { kind: "move" }>): number {
    const p = g.axis === "x" ? g.x : g.y;
    let n = 0;
    for (const s of g.sibs) {
      if (s === g.region) continue;
      const b = this.d.measure(s.el);
      if ((g.axis === "x" ? b.x + b.w / 2 : b.y + b.h / 2) < p) n++;
    }
    return n;
  }
  /** Finish a drag: `commit` reports it, otherwise the draft goes back to where it was. */
  private endDrag(commit: boolean) {
    const g = this.drag;
    if (!g) return;
    this.drag = null;
    if (g.kind === "move") {
      if (commit) {
        const others = g.sibs.filter((s) => s !== g.region);
        const seq = [...others.slice(0, g.index), g.region, ...others.slice(g.index)];
        if (seq.some((s, i) => s !== g.sibs[i])) {
          // Every sibling gets its new place, reported as one change set (one undo step in the shell).
          const changes = seq.map((s, i) => ({ id: s.id, patch: { order: i } as Record<string, unknown> })).filter((c, i) => this.draft[c.id]?.order !== i);
          for (const c of changes) this.applyPatch(c.id, c.patch);
          if (changes.length) this.d.send({ type: "layoutEdit.changes", changes });
          this.sendSelected();
        }
      }
    } else if (g.value !== g.start) {
      if (commit) this.change(g.region.id, this.dragPatch(g));
      else this.applyPatch(g.region.id, this.dragPatch({ ...g, value: g.start }));
      this.sendSelected();
    }
    this.redraw();
  }

  // ---------------------------------------------------------------- drawing
  /** Draw now (a selection or a committed edit should not wait a frame), dropping a pending frame. */
  private redraw() {
    if (this.closed) return;
    if (this.raf) { (this.win.cancelAnimationFrame ?? clearTimeout)(this.raf); this.raf = 0; }
    this.draw();
  }
  private schedule() {
    if (this.raf || this.closed) return;
    const raf = this.win.requestAnimationFrame?.bind(this.win) ?? ((f: FrameRequestCallback) => setTimeout(() => f(0), 16) as unknown as number);
    this.raf = raf(() => { this.raf = 0; if (!this.closed) this.draw(); });
  }
  /** Draw now (tests and the first frame). */
  draw() {
    this.paint();
    this.buildLayer();
  }

  private paint() {
    const c = this.canvas;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = c.getContext("2d"); } catch { ctx = null; }
    if (!ctx) return;
    const w = this.win.innerWidth, h = this.win.innerHeight, dpr = this.win.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (this.scope.kind === "none") return;
    const view: Rect = { x: 0, y: 0, w, h };
    const skeleton = this.mode === "skeleton";
    const dark = this.win.matchMedia?.("(prefers-color-scheme: dark)").matches;

    // What a scroll container clips away is not painted.
    const clips = new Map<Element, Rect | null>();
    const clipOf = (el: Element | null): Rect | null => {
      if (!el || el === this.d.doc.documentElement) return view;
      if (clips.has(el)) return clips.get(el)!;
      const up = clipOf(el.parentElement);
      let out = up;
      if (up) {
        const cs = this.win.getComputedStyle(el);
        if (cs.overflowX !== "visible" || cs.overflowY !== "visible") out = intersect(up, this.d.measure(el));
      }
      clips.set(el, out);
      return out;
    };
    if (skeleton) this.paintSkeleton(ctx, clipOf);


    // Region hairlines: a faint blue line in Ghost, a grey one in Skeleton, dashed where an area only partly covers it.
    ctx.lineWidth = 1;
    for (const r of this.disc.regions) {
      const cov = this.cover.get(r);
      if (!cov || cov === "none" || this.draft[r.id]?.hidden) continue;
      const box = this.d.measure(r.el);
      const clip = clipOf(r.el.parentElement);
      if (!clip || !intersect(box, clip)) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(clip.x, clip.y, clip.w, clip.h); ctx.clip();
      const b = box;
      if (cov === "partial") { ctx.setLineDash([4, 3]); ctx.strokeStyle = dark ? "rgba(96,165,250,.6)" : "rgba(29,99,216,.6)"; }
      else { ctx.setLineDash([]); ctx.strokeStyle = skeleton ? (dark ? "rgba(255,255,255,.1)" : "rgba(0,0,0,.08)") : dark ? "rgba(96,165,250,.16)" : "rgba(29,99,216,.14)"; }
      ctx.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, Math.max(0, Math.round(b.w) - 1), Math.max(0, Math.round(b.h) - 1));
      ctx.restore();
    }
    ctx.setLineDash([]);
  }

  private paintSkeleton(ctx: CanvasRenderingContext2D, clipOf: (el: Element | null) => Rect | null) {
    // Skeleton: every line of text becomes a rounded bar of its own width (bold = thicker), media become grey blocks.
    // The glyphs are first covered with the colour behind them (colour emoji and `background-clip:text` ignore the text fill),
    // so no text stays readable, then a bar in the text's own colour (or a neutral grey when that colour is transparent).
    const backdrops = new Map<Element, RGBA>();
    const backdropOf = (el: Element | null): RGBA => {
      if (!el) return [255, 255, 255, 1];
      const hit = backdrops.get(el);
      if (hit) return hit;
      const c = parseRgba(this.win.getComputedStyle(el).backgroundColor);
      const under = c && c[3] >= 1 ? null : backdropOf(el.parentElement);
      const out: RGBA = !c || c[3] <= 0 ? under! : c[3] >= 1 ? c : over(c, under!);
      backdrops.set(el, out);
      return out;
    };
    // Colour accents (dots, avatars, primary buttons) become neutral blocks, as dark or light as what they sit on.
    for (const el of this.disc.accents) {
      if (!this.leafInScope(el)) continue;
      const clip = clipOf(el.parentElement);
      const b = clip && intersect(this.d.measure(el), clip);
      if (!b) continue;
      const under = backdropOf(el.parentElement);
      const grey = over(lum(under) > 0.5 ? [0, 0, 0, 0.13] : [255, 255, 255, 0.16], under);
      backdrops.set(el, grey);
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgb(${grey[0]},${grey[1]},${grey[2]})`;
      const radius = parseFloat(this.win.getComputedStyle(el).borderTopLeftRadius) || 0;
      // Half a pixel wider all round, so no coloured anti-aliased rim is left.
      roundRect(ctx, b.x - 0.5, b.y - 0.5, b.w + 1, b.h + 1, Math.min(radius + 0.5, (b.w + 1) / 2, (b.h + 1) / 2));
    }
    const range = this.d.doc.createRange();
    let painted = 0;
    for (const el of this.disc.textLeaves) {
      if (painted > MAX_PAINT_TEXT) break;
      if (!el.hasAttribute(TEXT_ATTR)) continue;
      const clip = clipOf(el);
      if (!clip) continue;
      const cs = this.win.getComputedStyle(el);
      const fs = parseFloat(cs.fontSize) || 14;
      const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600;
      const bh = Math.max(3, fs * (bold ? 0.74 : /^h[1-6]$/.test(el.localName) ? 0.62 : 0.52));
      const back = backdropOf(el);
      const ink = parseRgba(cs.color);
      const barColor = ink && ink[3] > 0.05 && chroma(ink) <= 0.2 && Math.abs(lum(ink) - lum(back)) > 0.3 ? `rgb(${ink[0]},${ink[1]},${ink[2]})` : lum(back) > 0.5 ? "#000" : "#fff";
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType !== 3 || !/\S/.test(n.nodeValue ?? "")) continue;
        range.selectNodeContents(n);
        for (const rr of Array.from(range.getClientRects())) {
          if (rr.width < 2) continue;
          const line = intersect({ x: rr.left, y: rr.top, w: rr.width, h: rr.height }, clip);
          if (!line) continue;
          painted++;
          ctx.globalAlpha = 1;
          ctx.fillStyle = `rgb(${back[0]},${back[1]},${back[2]})`;
          ctx.fillRect(line.x, line.y, line.w, line.h);
          const bar = intersect({ x: rr.left, y: rr.top + (rr.height - bh) / 2, w: rr.width, h: bh }, clip);
          if (!bar) continue;
          ctx.globalAlpha = 0.17;
          ctx.fillStyle = barColor;
          roundRect(ctx, bar.x, bar.y, bar.w, bar.h, Math.min(bh / 2, bar.w / 2));
        }
      }
    }
    for (const el of this.disc.media) {
      if (!el.hasAttribute(MEDIA_ATTR)) continue;
      const clip = clipOf(el.parentElement);
      const b = clip && intersect(this.d.measure(el), clip);
      if (!b) continue;
      ctx.fillStyle = (el.parentElement && this.win.getComputedStyle(el.parentElement).color) || "#000";
      ctx.globalAlpha = 0.12;
      roundRect(ctx, b.x, b.y, b.w, b.h, Math.min(4, b.w / 2, b.h / 2));
    }
    ctx.globalAlpha = 1;
  }

  private put(cls: string, b: Rect, extra?: (el: HTMLElement) => void): HTMLElement {
    const el = this.d.doc.createElement("div");
    el.className = cls;
    el.style.left = `${b.x}px`; el.style.top = `${b.y}px`;
    if (b.w >= 0) el.style.width = `${b.w}px`;
    if (b.h >= 0) el.style.height = `${b.h}px`;
    extra?.(el);
    this.layer.appendChild(el);
    return el;
  }
  private badge(parent: HTMLElement, n: number | string, lg = false) {
    const b = this.d.doc.createElement("span");
    b.className = lg ? "badge lg" : "badge";
    b.textContent = String(n);
    parent.appendChild(b);
  }

  private buildLayer() {
    const L = this.layer;
    L.textContent = "";
    if (this.scope.kind === "none") return;
    const doc = this.d.doc;
    const g = this.drag;
    const primary = this.sel[this.sel.length - 1] ?? null;

    // Hidden regions: a "Hidden · Show" pill on their placeholder.
    for (const r of this.disc.regions) {
      if (!this.draft[r.id]?.hidden || !this.editable(r)) continue;
      const b = this.d.measure(r.el);
      this.put("restore", { x: b.x + 6, y: b.y + b.h / 2, w: -1, h: -1 }, (el) => {
        const t = doc.createElement("span"); t.textContent = `${r.label} hidden`;
        const btn = doc.createElement("button"); btn.textContent = "Show"; btn.dataset.kind = "show"; btn.dataset.id = r.id;
        el.append(t, btn);
      });
    }

    if (this.hover && !this.sel.includes(this.hover) && !g) {
      const b = this.d.measure(this.hover.el);
      this.put("hover", b);
      if (this.mode === "ghost") this.padBands(this.hover, b, true);
    }
    for (const r of this.sel) if (r !== primary) this.put("sel", this.d.measure(r.el));
    if (!primary || !primary.el.isConnected) return;
    const b = this.d.measure(primary.el);
    const info = regionInfo(primary, this.d.owner(), this.d.measure);
    const hidden = !!this.draft[primary.id]?.hidden;
    this.put("sel", b);
    if (!hidden && this.sel.length === 1 && g?.kind !== "move") {
      // margin bands (outside the box)
      const m = info.margin;
      const mar: ["t" | "r" | "b" | "l", number, Rect][] = [
        ["t", m.t, { x: b.x, y: b.y - Math.max(m.t, 0), w: b.w, h: Math.abs(m.t) }],
        ["b", m.b, { x: b.x, y: b.y + b.h, w: b.w, h: Math.abs(m.b) }],
        ["l", m.l, { x: b.x - Math.max(m.l, 0), y: b.y, w: Math.abs(m.l), h: b.h }],
        ["r", m.r, { x: b.x + b.w, y: b.y, w: Math.abs(m.r), h: b.h }],
      ];
      for (const [side, n, band] of mar) {
        const hit = Math.max(band.w, 6), hitH = Math.max(band.h, 6);
        const rect = side === "t" || side === "b" ? { ...band, y: side === "t" ? band.y - (hitH - band.h) : band.y, h: hitH } : { ...band, x: side === "l" ? band.x - (hit - band.w) : band.x, w: hit };
        this.put(`mar ${side}${n ? "" : " zero"}${g && g.kind === "mar" && g.side === side ? " on" : ""}`, rect, (el) => { el.dataset.kind = "mar"; el.dataset.side = side; this.badge(el, n); });
      }
      this.padBands(primary, b, false, info);
      // gaps between the children of a flex/grid container
      if (isContainer(primary.el)) {
        const kids = Array.from(primary.el.children).filter((c) => { const cs = this.win.getComputedStyle(c); return cs.display !== "none" && cs.position !== "absolute" && cs.position !== "fixed"; }).map((c) => this.d.measure(c)).filter((r) => r.w > 0 && r.h > 0);
        for (let i = 0; i < kids.length - 1; i++) {
          const a = kids[i]!, c = kids[i + 1]!;
          let band: Rect | null = null, axis: "x" | "y" = "x";
          if (c.x >= a.x + a.w - 0.5) { const top = Math.max(a.y, c.y), bot = Math.min(a.y + a.h, c.y + c.h); band = { x: a.x + a.w, y: top, w: Math.max(c.x - a.x - a.w, 0), h: bot - top }; }
          else if (c.y >= a.y + a.h - 0.5) { axis = "y"; const l = Math.max(a.x, c.x), rr = Math.min(a.x + a.w, c.x + c.w); band = { x: l, y: a.y + a.h, w: rr - l, h: Math.max(c.y - a.y - a.h, 0) }; }
          if (!band || (axis === "x" ? band.h <= 0 : band.w <= 0)) continue;
          const gv = axis === "x" ? band.w : band.h, hit = Math.max(gv, 6);
          if (axis === "x") { band.x -= (hit - gv) / 2; band.w = hit; } else { band.y -= (hit - gv) / 2; band.h = hit; }
          const shown = g && g.kind === "gap" ? g.value : Math.round(gv);
          this.put(`gap ${axis}${gv < 1 ? " zero" : ""}${g && g.kind === "gap" ? " on" : ""}`, band, (el) => { el.dataset.kind = "gap"; el.dataset.axis = axis; this.badge(el, shown); });
        }
      }
      // edge handles (width, height)
      this.put(`hnd w${g && g.kind === "w" ? " on" : ""}`, { x: b.x + b.w - 3.5, y: b.y + b.h / 2 - 11, w: -1, h: -1 }, (el) => { el.dataset.kind = "w"; });
      this.put(`hnd h${g && g.kind === "h" ? " on" : ""}`, { x: b.x + b.w / 2 - 11, y: b.y + b.h - 3.5, w: -1, h: -1 }, (el) => { el.dataset.kind = "h"; });
      // size badge under the box (live while a size handle moves)
      const size = g && (g.kind === "w" || g.kind === "h") ? (g.kind === "w" ? `W ${g.value}` : `H ${g.value}`) : `${Math.round(b.w)} × ${Math.round(b.h)}`;
      this.put("badge lg", { x: b.x + b.w / 2, y: b.y + b.h + 8, w: -1, h: -1 }, (el) => { el.textContent = size; });
    }
    // name tag: grip (reorder) when the parent lays out with flex/grid, and hide
    const canMove = !hidden && info.reorderable && !!this.siblings(primary);
    const ty = b.y - 22 >= 0 ? b.y - 22 : b.y + 4;
    this.put("tag", { x: Math.max(0, b.x), y: ty, w: -1, h: -1 }, (el) => {
      if (canMove) { const s = doc.createElement("span"); s.className = "grab"; s.dataset.kind = "grab"; s.title = "Drag to reorder"; s.innerHTML = ICON_GRAB; el.appendChild(s); }
      const nm = doc.createElement("span"); nm.className = "nm"; nm.textContent = primary.label; el.appendChild(nm);
      if (!hidden && this.canHide(primary)) { const h = doc.createElement("span"); h.className = "hide"; h.dataset.kind = "hide"; h.title = "Hide"; h.innerHTML = ICON_HIDE; el.appendChild(h); }
    });

    // reorder: the dragged block follows the pointer, a line marks where it lands
    if (g && g.kind === "move") {
      const db = this.d.measure(g.region.el);
      this.put("ghostrow", { x: db.x + (g.x - g.x0), y: db.y + (g.y - g.y0), w: db.w, h: db.h });
      const others = g.sibs.filter((s) => s !== g.region).map((s) => this.d.measure(s.el));
      const before = others[g.index - 1], after = others[g.index];
      const ref = after ?? before!;
      if (ref) {
        if (g.axis === "y") {
          const y = before && after ? (before.y + before.h + after.y) / 2 : after ? after.y - 2 : before!.y + before!.h + 2;
          this.put("ins y", { x: ref.x, y: y - 1, w: ref.w, h: 2 });
        } else {
          const x = before && after ? (before.x + before.w + after.x) / 2 : after ? after.x - 2 : before!.x + before!.w + 2;
          this.put("ins x", { x: x - 1, y: ref.y, w: 2, h: ref.h });
        }
      }
    }
  }
  private padBands(r: Region, b: Rect, soft: boolean, info = regionInfo(r, this.d.owner(), this.d.measure)) {
    const p = info.padding, bw = info.border, g = this.drag;
    const ix = b.x + bw, iy = b.y + bw, iw = Math.max(0, b.w - 2 * bw), ih = Math.max(0, b.h - 2 * bw);
    const pad: ["t" | "r" | "b" | "l", number, Rect][] = [
      ["t", p.t, { x: ix, y: iy, w: iw, h: p.t }],
      ["b", p.b, { x: ix, y: iy + ih - p.b, w: iw, h: p.b }],
      ["l", p.l, { x: ix, y: iy + p.t, w: p.l, h: Math.max(0, ih - p.t - p.b) }],
      ["r", p.r, { x: ix + iw - p.r, y: iy + p.t, w: p.r, h: Math.max(0, ih - p.t - p.b) }],
    ];
    for (const [side, n, band] of pad) {
      if (soft) { if (n > 0) this.put("pad soft", band); continue; }
      if (b.w < 30 && (side === "l" || side === "r")) continue;
      // A zero padding still gets a thin grab strip on the inside edge.
      const rect = { ...band };
      if (side === "t" || side === "b") { if (rect.h < 6) { rect.h = 6; if (side === "b") rect.y = iy + ih - 6; } }
      else if (rect.w < 6) { rect.w = 6; if (side === "r") rect.x = ix + iw - 6; }
      const on = g && g.kind === "pad" && g.side === side;
      this.put(`pad ${side}${n ? "" : " zero"}${on ? " on" : ""}`, rect, (el) => { el.dataset.kind = "pad"; el.dataset.side = side; this.badge(el, n); });
    }
  }
}

const over = (top: RGBA, under: RGBA): RGBA => {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1].map((v, i) => (i < 3 ? Math.round(v) : v)) as RGBA;
};
const lum = (c: RGBA) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  const c = ctx as CanvasRenderingContext2D & { roundRect?: (x: number, y: number, w: number, h: number, r: number) => void };
  if (c.roundRect) c.roundRect(x, y, w, h, Math.max(0, r)); else ctx.rect(x, y, w, h);
  ctx.fill();
}
