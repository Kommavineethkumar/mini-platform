// The comments on a teammate's app, where they are in the app (docs/design/builder-team-apps.md): a numbered mark on each part that
// someone wrote about, with the same number beside the comment. `bootSpots` is serialised into the preview document by `buildAppDoc`.
import type { TeamComment } from "./teamApps";

/** More marks than this would hide the app. */
export const MAX_SPOTS = 30;

/** One part of the app with open comments, and its number. */
export interface Spot { n: number; path: string; ids: string[] }

/** The parts of version `version` that open comments are about, in the order in which people wrote. Two comments on one part share its number.
 *  A comment on another version is left out: what stands at that place now may be something else. */
export function spotsOf(comments: readonly TeamComment[], version: string): Spot[] {
  const spots: Spot[] = [];
  for (const c of comments) {
    if (c.done || c.to || !c.part || c.version !== version) continue;
    const path = c.part.path, had = spots.find((s) => s.path === path);
    if (had) had.ids.push(c.id); else if (spots.length < MAX_SPOTS) spots.push({ n: spots.length + 1, path, ids: [c.id] });
  }
  return spots;
}

/** Reads a `spot` message from the frame: which mark was pressed. */
export function readSpot(data: Record<string, unknown>, spots: readonly Spot[]): Spot | null {
  return data.type === "spot" ? spots.find((s) => s.n === data.n) ?? null : null;
}

/**
 * Runs inside the preview frame, from its source text, so it closes over nothing. `spots` (paths, numbered from 1) draws the marks and
 * keeps them on their parts while the app moves; a press on one posts `spot` with its number and never reaches the app. While a part is
 * being selected (`point`) the marks let every press through. They are for the pointer only: the list of comments has the same for the keyboard.
 */
export function bootSpots(win: Window, cfg: { channel: string; max: number }) {
  const doc = win.document;
  const SIZE = 20;
  let paths: string[] = [];
  let through = false;
  let layer: HTMLElement | null = null;
  let due = 0;
  let watching = false;
  const box = (style: string) => {
    const d = doc.createElement("div");
    d.setAttribute("data-mini-point", "");
    d.setAttribute("aria-hidden", "true");
    d.style.cssText = style;
    return d;
  };
  const find = (path: string): Element | null => { try { return doc.querySelector(path); } catch { return null; } };
  /** The corner of the part that a mark sits on, or null while the part is not to be seen: hidden, or scrolled out of the box it is in. */
  const corner = (el: Element): { x: number; y: number } | null => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    let left = 0, top = 0, right = win.innerWidth, bottom = win.innerHeight;
    for (let up = el.parentElement; up && up !== doc.body && up !== doc.documentElement; up = up.parentElement) {
      if (win.getComputedStyle(up).overflow === "visible") continue;
      const b = up.getBoundingClientRect();
      left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom);
    }
    if (r.right <= left || r.left >= right || r.bottom <= top || r.top >= bottom) return null;
    return { x: Math.min(r.right, right), y: Math.max(r.top, top) };
  };
  const draw = () => {
    due = 0;
    if (!layer?.isConnected) {
      if (!paths.length) return;
      layer = box("position:fixed;inset:0;pointer-events:none;z-index:2147483646;"); // style-ok: drawn inside the sandboxed app, under the pointer's own layer
      doc.documentElement.append(layer);
    }
    const marks: HTMLElement[] = [];
    paths.forEach((path, i) => {
      const el = find(path), at = el && corner(el);
      if (!at) return;
      const x = Math.max(2, Math.min(at.x - SIZE / 2, win.innerWidth - SIZE - 2)), y = Math.max(2, Math.min(at.y - SIZE / 2, win.innerHeight - SIZE - 2));
      const d = box(`position:fixed;left:${x}px;top:${y}px;width:${SIZE}px;height:${SIZE}px;border-radius:50% 50% 50% 3px;background:var(--accent,#4f6bed);color:var(--on-accent,#fff);box-shadow:0 0 0 2px var(--page,#fff);font:700 11px/${SIZE}px system-ui,sans-serif;text-align:center;cursor:pointer;user-select:none;pointer-events:${through ? "none" : "auto"};`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but its own
      d.setAttribute("data-spot", String(i + 1));
      d.textContent = String(i + 1);
      marks.push(d);
    });
    layer.replaceChildren(...marks);
  };
  const again = () => { if (paths.length && !due) due = win.setTimeout(draw, 60); };
  const watch = () => {
    if (watching) return;
    watching = true;
    win.addEventListener("scroll", again, true);
    win.addEventListener("resize", again);
    win.addEventListener("transitionend", again, true);
    new MutationObserver(again).observe(doc.body, { childList: true, subtree: true, attributes: true, characterData: true });
  };
  for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"]) {
    win.addEventListener(t, (e) => {
      const n = e.target instanceof Element ? e.target.getAttribute("data-spot") : null;
      if (!n || e.target instanceof Element && e.target.parentElement !== layer) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (t !== "click") return;
      try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify({ type: "spot", n: Number(n) }) }, "*"); } catch { /* detached */ }
    }, true);
  }
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
    if (d.type === "point") { through = d.on === true; if (paths.length) draw(); }
    else if (d.type === "spots" && Array.isArray(d.paths)) {
      paths = d.paths.filter((p: unknown) => typeof p === "string").slice(0, cfg.max);
      if (paths.length) watch();
      draw();
    }
  });
}
