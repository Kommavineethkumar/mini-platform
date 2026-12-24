// The SHELL-region editor: the shell's own chrome while editing. Clicks on chrome are frozen (capture-phase listeners; the frames
// keep their own events, their runtime draws the in-app overlay), a click inside the scope selects a region, and the overlay shows
// the selection with px badges, hatched padding and margin bands, draggable gaps and edges, the reorder insertion line and the
// placeholders of hidden regions. Ghost and Skeleton are CSS keyed off marks on the regions in the scope (shellRegions.ts), plus the
// Skeleton's bars drawn here. Only the editor's own `data-mle-*` marks and its layer touch the DOM.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { LIMITS, patchOverride, regionSelector, type Rect, type RegionOverride } from "@mini/types/layoutEdit";
import {
  KEEP_ATTR, TOPBAR_ACTION_PREFIX, lockedKeys, draft, editMode, framesEditing, hooks, patchRegion, patchRegions, phase, preview, scope, selection,
  setSelectionScopeCheck, shellOverrides, topbarEdit,
} from "../../state/layoutEdit";
import { announce } from "../../state/announce";
import { strip } from "../../state/topbarActions";
import { EdIcon } from "./icons";
import { type Bar, UI_ATTR, boxOf, elInScope, isContainer, labelOf, markScope, measure, parentRegion, regionIdOf, regionOf, siblingAxis, siblingsOf, skeletonBits } from "./shellRegions";

/** The shell element of the selection (the inspector reads it too). */
export const selectedEl = signal<HTMLElement | null>(null);

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const R = Math.round;

/** Select a shell region (and drop an app's selection, which lives in its frame). */
export function selectShell(el: HTMLElement | null) {
  const cur = selection.peek();
  if (cur?.owner === "app") hooks.select(cur.itemId, null);
  selectedEl.value = el;
  if (!el) { selection.value = null; return; }
  const app = el.getAttribute("data-mini-topbar-app"), action = el.getAttribute("data-mini-topbar-action");
  selection.value = { owner: "shell", region: measure(el), ...(app && action ? { topbar: { appId: app, actionId: action } } : {}) };
}

/** Move a shell region one place among its siblings (`order` overrides on each, one undo step), or a top-bar action through its model. */
export function moveShell(el: HTMLElement, delta: -1 | 1): boolean {
  const app = el.getAttribute("data-mini-topbar-app"), action = el.getAttribute("data-mini-topbar-action");
  if (app && action) {
    const all = strip.peek()?.appId === app ? strip.peek()!.model.all : [];
    const i = all.findIndex((a) => a.id === action);
    if (i < 0 || i + delta < 0 || i + delta >= all.length) return false;
    topbarEdit(app, action, { to: i + delta });
    return true;
  }
  const sibs = siblingsOf(el);
  const i = sibs.indexOf(el);
  if (i < 0 || i + delta < 0 || i + delta >= sibs.length) return false;
  const seq = sibs.slice();
  seq.splice(i, 1);
  seq.splice(i + delta, 0, el);
  writeOrder(seq);
  return true;
}
function writeOrder(seq: HTMLElement[]) {
  patchRegions({ owner: "shell" }, seq.slice(0, LIMITS.order.max).map((s, i) => ({ id: regionIdOf(s), patch: { order: i } })));
}

/** Re-render on anything that can move a region: resize, scroll, the shell's DOM, the draft (rAF-throttled). */
function useTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf = 0;
    const bump = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setN((x) => x + 1); }); };
    window.addEventListener("resize", bump);
    document.addEventListener("scroll", bump, true);
    const shell = document.querySelector(".shell");
    const mo = typeof MutationObserver !== "undefined" ? new MutationObserver((recs) => { if (recs.some((r) => !(r.target instanceof Element ? r.target : r.target.parentElement)?.closest(`[${UI_ATTR}]`))) bump(); }) : null;
    if (shell) mo?.observe(shell, { childList: true, subtree: true, characterData: true });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", bump); document.removeEventListener("scroll", bump, true); mo?.disconnect(); };
  }, []);
  void shellOverrides.value; void scope.value;
  return n;
}

type Drag =
  | { kind: "w" | "h"; x: number; y: number; base: number }
  | { kind: "pad" | "mar"; side: "t" | "r" | "b" | "l"; x: number; y: number; base: number }
  | { kind: "gap"; axis: "x" | "y"; x: number; y: number; base: number }
  | { kind: "move"; x: number; y: number; ins?: Rect; ghost?: Rect; to?: number };

function patchFor(d: Drag, dx: number, dy: number): Record<string, unknown> | null {
  switch (d.kind) {
    case "w": return { width: clamp(R(d.base + dx), LIMITS.size.min, LIMITS.size.max) };
    case "h": return { height: clamp(R(d.base + dy), LIMITS.size.min, LIMITS.size.max) };
    case "gap": return { gap: clamp(R(d.base + (d.axis === "x" ? dx : dy)), 0, LIMITS.gap.max) };
    case "pad": { const v = d.base + ({ t: dy, b: -dy, l: dx, r: -dx })[d.side]; return { padding: { [d.side]: clamp(R(v), 0, LIMITS.space.max) } }; }
    case "mar": { const v = d.base + ({ t: -dy, b: dy, l: -dx, r: dx })[d.side]; return { margin: { [d.side]: clamp(R(v), LIMITS.margin.min, LIMITS.margin.max) } }; }
    default: return null;
  }
}

export function ShellEditor() {
  const tick = useTick();
  const ph = phase.value;
  const s = scope.value;
  const editing = framesEditing.value;
  const mode = editMode.value;
  const [hover, setHover] = useState<HTMLElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  // Ghost / Skeleton: the root's mode and the in-scope marks (only while editing; the scope bar shows the app as it is).
  useEffect(() => {
    const root = document.documentElement;
    if (ph === "editing") { root.setAttribute("data-mle-mode", mode); markScope(s); }
    else { root.removeAttribute("data-mle-mode"); markScope(null); }
  });
  useEffect(() => () => { document.documentElement.removeAttribute("data-mle-mode"); markScope(null); }, []);

  // The selection must stay inside the scope (a new scope drops it).
  useEffect(() => {
    setSelectionScopeCheck(() => { const el = selectedEl.peek(); return !el || elInScope(el, scope.peek()); });
    hooks.selectParent = () => {
      const el = selectedEl.peek();
      const p = el ? parentRegion(el) : null;
      if (p && elInScope(p, scope.peek())) { selectShell(p); return true; }
      return false;
    };
    return () => { hooks.selectParent = () => false; };
  }, []);
  useEffect(() => { if (selection.value?.owner !== "shell") selectedEl.value = null; }, [selection.value]);

  // Frozen chrome: capture every press outside the editor's UI. Inside the scope while editing, a press selects.
  useEffect(() => {
    const allowed = (t: EventTarget | null) => t instanceof Element && !!t.closest(`[${UI_ATTR}], [${KEEP_ATTR}], .mini-toasts, .mini-dialog, [role="dialog"]`);
    // The chrome only: the palette, the launcher and dialogs also render inside `.shell` and keep working while editing.
    const inChrome = (t: EventTarget | null) => t instanceof Element && !!t.closest(".sidebar, .topband, .main, .sb-edge") && !(t instanceof HTMLIFrameElement);
    const stop = (e: Event) => { if (allowed(e.target) || !inChrome(e.target)) return; e.preventDefault(); e.stopPropagation(); };
    const down = (e: PointerEvent) => {
      if (allowed(e.target) || !inChrome(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      if (phase.peek() !== "editing") return;
      const r = regionOf(e.target as Element);
      selectShell(r && elInScope(r, scope.peek()) ? r : null);
      // The press is prevented, so focus would stay on the inspector button pressed last, where Delete and Enter are that
      // button's: let the editor's keys reach the new selection.
      const a = document.activeElement;
      if (a instanceof HTMLElement && a.closest(`[${UI_ATTR}]`)) a.blur();
    };
    const move = (e: PointerEvent) => {
      if (phase.peek() !== "editing" || dragRef.current) return;
      const r = allowed(e.target) ? null : regionOf(e.target as Element);
      setHover(r && elInScope(r, scope.peek()) ? r : null);
    };
    // The keyboard's press: the frozen control it is on does nothing, and while editing its region is selected.
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || allowed(e.target) || !inChrome(e.target)) return;
      e.preventDefault();
      if (phase.peek() !== "editing") return;
      e.stopPropagation(); // a row's own Space would pick it up to move it
      if (e.repeat) return;
      const r = regionOf(e.target as Element);
      if (!r || !elInScope(r, scope.peek())) return;
      selectShell(r);
      announce(`Selected ${labelOf(r)}. Its settings are in the Inspector.`);
    };
    const evs = ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu"] as const;
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("keydown", key, true);
    for (const ev of evs) document.addEventListener(ev, stop, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("keydown", key, true);
      for (const ev of evs) document.removeEventListener(ev, stop, true);
    };
  }, []);

  const el = selectedEl.value && selectedEl.value.isConnected ? selectedEl.value
    : selection.value?.owner === "shell" ? document.querySelector<HTMLElement>(regionSelector(selection.value.region.id)) : null;

  const startDrag = (d: Drag, e: PointerEvent) => {
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    const id = regionIdOf(el);
    const sx = e.clientX, sy = e.clientY;
    let last: Record<string, unknown> | null = null;
    setDrag(d);
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (d.kind === "move") {
        const sibs = siblingsOf(el).filter((x) => x !== el);
        const r = boxOf(el), axis = siblingAxis(el);
        const cx = r.x + r.w / 2 + dx, cy = r.y + r.h / 2 + dy;
        let to = sibs.length;
        for (let i = 0; i < sibs.length; i++) { const b = boxOf(sibs[i]!); if (axis === "x" ? cx < b.x + b.w / 2 : cy < b.y + b.h / 2) { to = i; break; } }
        const ref = sibs[to] ? boxOf(sibs[to]!) : sibs.length ? boxOf(sibs[sibs.length - 1]!) : r;
        const ins = axis === "x" ? { x: (sibs[to] ? ref.x - 3 : ref.x + ref.w + 2) - 1, y: r.y, w: 2, h: r.h } : { x: r.x, y: (sibs[to] ? ref.y - 1.5 : ref.y + ref.h + 1) - 1, w: r.w, h: 2 };
        setDrag({ ...d, ins, ghost: { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }, to });
        return;
      }
      last = patchFor(d, dx, dy);
      if (last) preview.value = { id, ov: patchOverride(draft.peek()?.store.shell[id], last) as RegionOverride | null };
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const cur = dragRef.current;
      preview.value = null;
      setDrag(null);
      if (d.kind === "move") {
        if (cur?.kind === "move" && cur.to !== undefined) {
          const sibs = siblingsOf(el).filter((x) => x !== el);
          sibs.splice(cur.to, 0, el);
          if (sibs.map(regionIdOf).join() !== siblingsOf(el).map(regionIdOf).join()) writeOrder(sibs);
        }
      } else if (last) patchRegion({ owner: "shell" }, id, last);
      selectShell(el);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const bars: Bar[] = editing && ph === "editing" && mode === "skeleton" ? skeletonBits() : [];
  void tick;
  const hidden = ph === "editing" ? Object.entries(draft.value?.store.shell ?? {}).filter(([, o]) => o.hidden).flatMap(([id]) => {
    try { return [...document.querySelectorAll<HTMLElement>(regionSelector(id))].filter((x) => elInScope(x, s)).map((x) => ({ id, el: x })); } catch { return []; }
  }) : [];

  return (
    <>
      {bars.length > 0 && <div class="mle-sk" data-mle-ui="" aria-hidden="true">{bars.map((b, i) => <i key={i} class={b.block ? "b" : undefined} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} />)}</div>}
      <div class="mle-layer" data-mle-ui="" aria-hidden={ph !== "editing" ? "true" : undefined}>
        {hidden.map(({ id, el: hx }) => {
          const r = boxOf(hx);
          return (
            <div key={`h-${id}-${r.x}-${r.y}`} class="ed-restore" style={{ left: r.x + 8, top: r.y + r.h / 2 }}>
              <EdIcon name="eyeoff" size={12} />Hidden · {hx.getAttribute("data-mini-region-label") ?? id.slice(6)}
              <button type="button" onClick={(e) => { e.stopPropagation(); patchRegion({ owner: "shell" }, id, { hidden: undefined }); selectShell(hx); }}>Restore</button>
            </div>
          );
        })}
        {ph === "editing" && hover && hover !== el && !drag && <HoverBox el={hover} />}
        {ph === "editing" && el && <Selected el={el} drag={drag} onStart={startDrag} />}
      </div>
    </>
  );
}

function HoverBox({ el }: { el: HTMLElement }) {
  const r = boxOf(el);
  return (
    <>
      <div class="ed-hover" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
      <div class="ed-tag soft" style={{ left: r.x, top: Math.max(2, r.y - 20) }}>{el.getAttribute("data-mini-region-label") ?? regionIdOf(el).slice(6)}</div>
    </>
  );
}

const T = 6;
function Selected({ el, drag, onStart }: { el: HTMLElement; drag: Drag | null; onStart: (d: Drag, e: PointerEvent) => void }) {
  const v = measure(el);
  const r = v.box;
  const id = v.id;
  const sr = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  const topbar = id.startsWith(TOPBAR_ACTION_PREFIX);
  const sized = !lockedKeys(id).includes("width") && !topbar && !el.matches(`[${KEEP_ATTR}]`);
  const noMargin = lockedKeys(id).includes("margin");
  const canMove = !topbar && siblingsOf(el).length >= 2;
  const part = el.hasAttribute("data-mle-part");
  const on = (k: string, side?: string) => drag && drag.kind === k && (!side || ("side" in drag && drag.side === side)) ? " on" : "";
  const p = v.padding, m = v.margin;
  const mar: [("t" | "r" | "b" | "l"), number, Rect][] = [["t", m.t, { x: r.x, y: r.y - m.t, w: r.w, h: m.t }], ["b", m.b, { x: r.x, y: r.y + r.h, w: r.w, h: m.b }], ["l", m.l, { x: r.x - m.l, y: r.y, w: m.l, h: r.h }], ["r", m.r, { x: r.x + r.w, y: r.y, w: m.r, h: r.h }]];
  const pad: [("t" | "r" | "b" | "l"), number, Rect][] = [["t", p.t, { x: r.x, y: r.y, w: r.w, h: Math.max(p.t, T) }], ["b", p.b, { x: r.x, y: r.y + r.h - Math.max(p.b, T), w: r.w, h: Math.max(p.b, T) }], ["l", p.l, { x: r.x, y: r.y, w: Math.max(p.l, T), h: r.h }], ["r", p.r, { x: r.x + r.w - Math.max(p.r, T), y: r.y, w: Math.max(p.r, T), h: r.h }]];
  const gaps: { band: Rect; axis: "x" | "y"; g: number }[] = [];
  if (!topbar && isContainer(el)) {
    const kids = [...el.children].filter((c) => { const cs = getComputedStyle(c); return cs.position !== "absolute" && cs.position !== "fixed" && c.getBoundingClientRect().width > 0; }).map(boxOf);
    for (let i = 0; i < kids.length - 1; i++) {
      const a = kids[i]!, b = kids[i + 1]!;
      let band: Rect | null = null, axis: "x" | "y" = "x";
      if (b.x >= a.x + a.w - 0.5) { const top = Math.max(a.y, b.y), bot = Math.min(a.y + a.h, b.y + b.h); band = { x: a.x + a.w, y: top, w: Math.max(b.x - a.x - a.w, 0), h: bot - top }; }
      else if (b.y >= a.y + a.h - 0.5) { axis = "y"; const l = Math.max(a.x, b.x), rr = Math.min(a.x + a.w, b.x + b.w); band = { x: l, y: a.y + a.h, w: rr - l, h: Math.max(b.y - a.y - a.h, 0) }; }
      if (!band || (axis === "x" ? band.h <= 0 : band.w <= 0)) continue;
      const g = axis === "x" ? band.w : band.h, hit = Math.max(g, 6);
      if (axis === "x") { band.x -= (hit - g) / 2; band.w = hit; } else { band.y -= (hit - g) / 2; band.h = hit; }
      gaps.push({ band, axis, g });
    }
  }
  const ty = r.y - 22 < 2 ? r.y + 4 : r.y - 22;
  const by = r.y + r.h + 12 > window.innerHeight - 4 ? r.y + r.h - 12 : r.y + r.h + 11;
  const box = (b: Rect) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
  return (
    <>
      {[r.x, r.x + r.w].map((x) => <div key={`gx${x}`} class="ed-guide" style={box({ x, y: sr.y, w: 1, h: sr.h })} />)}
      {[r.y, r.y + r.h].map((y) => <div key={`gy${y}`} class="ed-guide" style={box({ x: sr.x, y, w: sr.w, h: 1 })} />)}
      {!topbar && !noMargin && mar.filter(([, n]) => n > 0).map(([sd, n, b]) => (
        <div key={`m${sd}`} class={`ed-mar ${sd}${on("mar", sd)}`} style={box(b)} onPointerDown={(e) => onStart({ kind: "mar", side: sd, x: e.clientX, y: e.clientY, base: n }, e as unknown as PointerEvent)}><span class="ed-badge">{n}</span></div>
      ))}
      <div class="ed-sel" style={box(r)} />
      {!topbar && pad.filter(([sd]) => !(r.w < 30 && (sd === "l" || sd === "r"))).map(([sd, n, b]) => (
        <div key={`p${sd}`} class={`ed-pad ${sd}${n ? "" : " zero"}${on("pad", sd)}`} style={box(b)} onPointerDown={(e) => onStart({ kind: "pad", side: sd, x: e.clientX, y: e.clientY, base: n }, e as unknown as PointerEvent)}><span class="ed-badge">{n}</span></div>
      ))}
      {gaps.map(({ band, axis, g }, i) => (
        <div key={`g${i}`} class={`ed-gap ${axis}${g < 1 ? " zero" : ""}${on("gap")}`} style={box(band)} onPointerDown={(e) => onStart({ kind: "gap", axis, x: e.clientX, y: e.clientY, base: v.gap }, e as unknown as PointerEvent)}><span class="ed-badge">{R(g)}</span></div>
      ))}
      {sized && <div class={`ed-hnd w${on("w")}`} style={{ left: r.x + r.w - 3.5, top: r.y + r.h / 2 - 11 }} onPointerDown={(e) => onStart({ kind: "w", x: e.clientX, y: e.clientY, base: r.w }, e as unknown as PointerEvent)} />}
      {sized && <div class={`ed-hnd h${on("h")}`} style={{ left: r.x + r.w / 2 - 11, top: r.y + r.h - 3.5 }} onPointerDown={(e) => onStart({ kind: "h", x: e.clientX, y: e.clientY, base: r.h }, e as unknown as PointerEvent)} />}
      {part && <div class="ed-part" style={{ left: r.x + r.w - 4, top: r.y + 4 }}>Partly in area</div>}
      <div class="ed-tag" style={{ left: r.x, top: ty, paddingLeft: canMove ? undefined : 6 }}>
        {canMove && (
          <button type="button" class="grab" title="Drag to reorder (or use Up and Down in the inspector)" aria-label={`Reorder ${v.label}`}
            onPointerDown={(e) => onStart({ kind: "move", x: e.clientX, y: e.clientY }, e as unknown as PointerEvent)}
            onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); moveShell(el, -1); } else if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); moveShell(el, 1); } }}>
            <EdIcon name="grip" size={12} />
          </button>
        )}
        {v.label}
      </div>
      <div class="ed-badge lg" style={{ left: r.x + r.w / 2, top: by }}>{R(r.w)} × {R(r.h)}</div>
      {drag?.kind === "w" && <div class="ed-badge lg" style={{ left: r.x + r.w + 18, top: r.y + r.h / 2 }}>{R(r.w)}</div>}
      {drag?.kind === "h" && <div class="ed-badge lg" style={{ left: r.x + r.w / 2 + 34, top: r.y + r.h + 1 }}>{R(r.h)}</div>}
      {drag?.kind === "move" && drag.ins && <div class="ed-ins" style={box(drag.ins)} />}
      {drag?.kind === "move" && drag.ghost && <div class="ed-ghostrow" style={box(drag.ghost)} />}
    </>
  );
}
