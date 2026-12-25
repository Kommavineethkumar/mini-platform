/**
 * Liquid Glass for apps (design 2026-11-21-liquid-glass §3, CONTRACT § 5): `mini.glass.track()` reports the app's
 * `[data-glass]` elements to the shell, which draws a real native glass panel under each one. The app keeps drawing
 * its own content on top; the element itself should be transparent (or tinted) where the glass is meant to show.
 *
 * Marking an element:
 * - `data-glass`: present to make it glass. `"clear"` asks for the more transparent variant, `"regular"` (or any
 *   other value, or empty) for the standard one.
 * - `data-glass-id`: a stable id (`[A-Za-z0-9][A-Za-z0-9._-]{0,47}`, unique in the app). Optional: one is assigned.
 * - `data-glass-radius`: corner radius in CSS px. Optional: the computed `border-top-left-radius` is used.
 * - `data-glass-depth`: the drop shadow, 0 (none), 1 or 2 (deepest). Optional: 0.
 * - `data-glass-group`: an id (same pattern as `data-glass-id`). Panels with the same group share one native glass
 *   container and blend into each other where they come close, the way neighbouring system glass does. Groups are
 *   per app: two apps' panels never merge. Optional: the panel stands alone.
 *
 * Panels draw in document order, later on top; the shell's own glass always draws above an app's.
 *
 * Nothing is sent unless the shell's Look is Liquid Glass (`data-material="liquid"` on the root, set from `init` and
 * `theme`); when it stops being, the app's panels are withdrawn. So `track()` is harmless in a browser tab, in Classic,
 * and outside the desktop host.
 */

/** One panel as sent in `glass.panels`: the element's rect in this frame's viewport, CSS pixels. */
export interface GlassPanel {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  /** Drop shadow, 0..=2. */
  depth: number;
  style?: "regular" | "clear";
  group?: string;
}

export interface MiniGlass {
  /**
   * Start reporting the `[data-glass]` elements under `root` (default: the whole document). The report follows
   * resizes, scrolling, transitions and elements coming and going, at most once per animation frame and only on change.
   * One tracker per app: calling `track` again replaces the previous one. Returns `stop`, which withdraws the panels.
   */
  track(root?: ParentNode): () => void;
  /** Measure again on the next frame, for a move no observer sees (a transform driven from script, a canvas). */
  refresh(): void;
}

/** The shell accepts at most this many panels from one frame (`glass.panels`). */
export const GLASS_MAX_PANELS = 32;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const MAX_COORD = 100_000;
const MAX_RADIUS = 1_000;
/** The deepest drop shadow, and the one an element gets when it does not say (none). */
const MAX_DEPTH = 2;
const DEFAULT_DEPTH = 0;
/** How long to keep measuring every frame after a transition or animation starts or ends, ms. */
const FOLLOW_MS = 450;

export interface GlassDeps {
  /** Post `{ panels }` to the shell. Dropped silently when the bridge is not up yet. */
  post(panels: GlassPanel[]): void;
  getDocument(): Document | undefined;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function samePanels(a: GlassPanel[], b: GlassPanel[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (!x || !y) return false;
    if (x.id !== y.id || x.x !== y.x || x.y !== y.y || x.w !== y.w || x.h !== y.h || x.radius !== y.radius || x.depth !== y.depth || x.style !== y.style || x.group !== y.group) return false;
  }
  return true;
}

function nodeHasGlass(nodes: ArrayLike<Node> | Iterable<Node> | undefined): boolean {
  if (!nodes) return false;
  for (const n of Array.from(nodes)) {
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    if (el.hasAttribute?.("data-glass") || el.querySelector?.("[data-glass]")) return true;
  }
  return false;
}

function measureGlassWithElements(doc: Document, root: ParentNode, autoId: (el: Element) => string): { panels: GlassPanel[]; elements: HTMLElement[] } {
  const win = doc.defaultView;
  const vw = win?.innerWidth ?? Infinity;
  const vh = win?.innerHeight ?? Infinity;
  const elements = Array.from(root.querySelectorAll<HTMLElement>("[data-glass]"));
  const out: GlassPanel[] = [];
  const seen = new Set<string>();
  for (const el of elements) {
    if (out.length >= GLASS_MAX_PANELS) break;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    // Wholly outside the viewport: the shell would clip it to nothing, so it would only take a slot.
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    const cs = win?.getComputedStyle(el);
    if (cs?.visibility === "hidden") continue;
    const given = el.dataset.glassId;
    let id = given && ID.test(given) && !seen.has(given) ? given : autoId(el);
    if (seen.has(id)) id = autoId(el);
    seen.add(id);
    const radius = Number(el.dataset.glassRadius ?? parseFloat(cs?.borderTopLeftRadius ?? "0"));
    const rawDepth = el.dataset.glassDepth?.trim();
    const depth = rawDepth ? Math.round(Number(rawDepth)) : NaN;
    const style = el.dataset.glass === "clear" ? "clear" : el.dataset.glass === "regular" ? "regular" : undefined;
    const group = el.dataset.glassGroup;
    out.push({
      id,
      x: clamp(r.left, -MAX_COORD, MAX_COORD),
      y: clamp(r.top, -MAX_COORD, MAX_COORD),
      w: Math.min(r.width, MAX_COORD),
      h: Math.min(r.height, MAX_COORD),
      radius: Number.isFinite(radius) ? clamp(radius, 0, MAX_RADIUS) : 0,
      depth: Number.isFinite(depth) ? clamp(depth, 0, MAX_DEPTH) : DEFAULT_DEPTH,
      ...(style ? { style } : {}),
      // An invalid group would make the shell drop the whole report: leave the panel on its own instead.
      ...(group && ID.test(group) ? { group } : {}),
    });
  }
  return { panels: out, elements };
}

/** Measure the `[data-glass]` elements under `root`, in document order, at most `GLASS_MAX_PANELS`. */
export function measureGlass(doc: Document, root: ParentNode, autoId: (el: Element) => string): GlassPanel[] {
  return measureGlassWithElements(doc, root, autoId).panels;
}

export function makeGlass(deps: GlassDeps): MiniGlass {
  let stopCurrent: (() => void) | null = null;
  let refreshCurrent: (() => void) | null = null;

  function track(root?: ParentNode): () => void {
    stopCurrent?.();
    const doc = deps.getDocument();
    const win = doc?.defaultView;
    if (!doc || !win) return () => {};
    const scope: ParentNode = root ?? doc;

    const ids = new WeakMap<Element, string>();
    let next = 1;
    const autoId = (el: Element) => {
      let id = ids.get(el);
      if (!id) { id = `g${next++}`; ids.set(el, id); }
      return id;
    };

    let last: GlassPanel[] = [];
    let raf = 0;
    let followUntil = 0;
    let stopped = false;
    const observed = new Set<Element>();
    const ro = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(() => schedule()) : null;
    const liquid = () => doc.documentElement?.dataset.material === "liquid";

    const send = (panels: GlassPanel[]) => {
      if (samePanels(panels, last)) return;
      last = panels;
      deps.post(panels);
    };

    const run = () => {
      raf = 0;
      if (stopped) return;
      if (!liquid()) { send([]); return; }
      const { panels, elements } = measureGlassWithElements(doc, scope, autoId);
      // Watch exactly the elements that are glass now, so a resize of one of them re-measures.
      const now = new Set<Element>(elements);
      for (const el of observed) if (!now.has(el)) { ro?.unobserve(el); observed.delete(el); }
      for (const el of now) if (!observed.has(el)) { ro?.observe(el); observed.add(el); }
      send(panels);
      if (performance.now() < followUntil) schedule();
    };
    function schedule() { if (!stopped && !raf) raf = win!.requestAnimationFrame(run); }
    const IGNORED_PROPS = new Set(["color", "background-color", "border-color", "fill", "stroke", "box-shadow", "outline-color", "text-decoration-color", "opacity"]);
    const follow = (e: Event) => {
      if (!liquid()) return;
      if ("propertyName" in e && IGNORED_PROPS.has((e as TransitionEvent).propertyName)) return;
      const t = e.target;
      if (t instanceof Element) {
        if (t.classList.contains("mini-spin") || t.classList.contains("mini-skel")) return;
        // Only transitions on a glass element itself or an ancestor containing one can move glass geometry.
        if (!t.hasAttribute("data-glass") && !t.querySelector("[data-glass]")) return;
      }
      followUntil = Math.max(followUntil, performance.now() + FOLLOW_MS);
      schedule();
    };

    const motion = ["transitionrun", "transitionend", "animationstart", "animationend"] as const;
    let active = false;
    const mo = typeof win.MutationObserver === "function"
      ? new win.MutationObserver((records) => {
          for (const r of records) {
            if (r.type === "attributes" || nodeHasGlass(r.addedNodes) || nodeHasGlass(r.removedNodes)) {
              schedule();
              return;
            }
          }
        })
      : null;
    const attach = () => {
      if (active || stopped) return;
      active = true;
      mo?.observe(doc.documentElement, {
        subtree: true, childList: true, attributes: true,
        attributeFilter: ["data-glass", "data-glass-id", "data-glass-radius", "data-glass-depth", "data-glass-group", "hidden"],
      });
      win.addEventListener("resize", schedule);
      win.addEventListener("scroll", schedule, { capture: true, passive: true });
      for (const ev of motion) doc.addEventListener(ev, follow, true);
      schedule();
    };
    const detach = () => {
      if (!active) return;
      active = false;
      mo?.disconnect();
      ro?.disconnect();
      observed.clear();
      win.removeEventListener("resize", schedule);
      win.removeEventListener("scroll", schedule, { capture: true });
      for (const ev of motion) doc.removeEventListener(ev, follow, true);
      send([]);
    };

    // Always watch only `data-material` on `<html>` (zero subtree cost in Classic mode); attach full glass tracking
    // only while Liquid Glass is actually active.
    const matObs = typeof win.MutationObserver === "function"
      ? new win.MutationObserver(() => { if (liquid()) attach(); else detach(); })
      : null;
    matObs?.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-material"] });
    if (liquid()) attach();

    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (raf) win.cancelAnimationFrame(raf);
      matObs?.disconnect();
      detach();
      if (last.length > 0) deps.post([]);
      if (stopCurrent === stop) { stopCurrent = null; refreshCurrent = null; }
    };
    stopCurrent = stop;
    refreshCurrent = () => { if (liquid()) { attach(); schedule(); } else detach(); };
    return stop;
  }

  return { track, refresh: () => refreshCurrent?.() };
}
