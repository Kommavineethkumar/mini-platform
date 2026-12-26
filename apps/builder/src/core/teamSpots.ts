// The comments on a teammate's app, where they are in the app (docs/design/builder-team-apps.md): a numbered mark on each part that
// someone wrote about, with the same number beside the comment; and what a teammate who is trying it now has selected, with their name. `bootSpots` is serialised into the preview document by `buildAppDoc`.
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
 * being selected (`point`) the marks let every press through. `people` rings what others have selected, under their name, for as long as they
 * have; `reach` brings a part into view; `reword` puts other words in the place of a part's own, until it is told otherwise. They are for the pointer only: the list of comments has the same for the keyboard.
 */
export function bootSpots(win: Window, cfg: { channel: string; max: number }) {
  const doc = win.document;
  const SIZE = 20;
  let paths: string[] = [];
  let people: { path: string; name: string; colour: string; on: string }[] = [];
  let through = false;
  let wording: { path: string; was: string; to: string } | null = null;
  let changed: { node: Node; had: string; set: string } | null = null;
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
  /** What there is to see of a part, or null while the part is not to be seen: hidden, or scrolled out of the box it is in. */
  const seen = (el: Element): { left: number; top: number; right: number; bottom: number } | null => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    let left = 0, top = 0, right = win.innerWidth, bottom = win.innerHeight;
    for (let up = el.parentElement; up && up !== doc.body && up !== doc.documentElement; up = up.parentElement) {
      if (win.getComputedStyle(up).overflow === "visible") continue;
      const b = up.getBoundingClientRect();
      left = Math.max(left, b.left); top = Math.max(top, b.top); right = Math.min(right, b.right); bottom = Math.min(bottom, b.bottom);
    }
    if (r.right <= left || r.left >= right || r.bottom <= top || r.top >= bottom) return null;
    return { left: Math.max(r.left, left), top: Math.max(r.top, top), right: Math.min(r.right, right), bottom: Math.min(r.bottom, bottom) };
  };
  /** Where a part ends for the eye: a heading's box reaches on past its last word, up to whatever stands beside it. */
  const endOf = (el: Element, right: number): number => {
    const look = win.getComputedStyle(el);
    if (!/^(rgba\(0, 0, 0, 0\)|transparent|)$/.test(look.backgroundColor) || Number.parseFloat(look.borderRightWidth) > 0 || !/^(none|)$/.test(look.boxShadow)) return right;
    const inside = doc.createRange();
    inside.selectNodeContents(el);
    const r = inside.getBoundingClientRect?.();
    return r && r.width > 0 ? Math.min(right, r.right + SIZE / 2) : right;
  };
  const draw = () => {
    due = 0;
    if (!layer?.isConnected) {
      if (!paths.length && !people.length) return;
      layer = box("position:fixed;inset:0;pointer-events:none;z-index:2147483646;"); // style-ok: drawn inside the sandboxed app, under the pointer's own layer
      doc.documentElement.append(layer);
    }
    const marks: HTMLElement[] = [];
    paths.forEach((path, i) => {
      const el = find(path), at = el && seen(el);
      if (!at) return;
      const x = Math.max(2, Math.min(endOf(el, at.right) - SIZE / 2, win.innerWidth - SIZE - 2)), y = Math.max(2, Math.min(at.top - SIZE / 2, win.innerHeight - SIZE - 2));
      const d = box(`position:fixed;left:${x}px;top:${y}px;width:${SIZE}px;height:${SIZE}px;border-radius:50% 50% 50% 3px;background:var(--accent,#4f6bed);color:var(--on-accent,#fff);box-shadow:0 0 0 2px var(--page,#fff);font:700 11px/${SIZE}px system-ui,sans-serif;text-align:center;cursor:pointer;user-select:none;pointer-events:${through ? "none" : "auto"};`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but its own
      d.setAttribute("data-spot", String(i + 1));
      d.textContent = String(i + 1);
      marks.push(d);
    });
    for (const p of people) {
      const el = find(p.path), at = el && seen(el);
      if (!at) continue;
      const left = Math.max(2, at.left - 3), top = Math.max(2, at.top - 3), right = Math.min(win.innerWidth - 2, at.right + 3), bottom = Math.min(win.innerHeight - 2, at.bottom + 3);
      const ring = box(`position:fixed;box-sizing:border-box;left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px;border:2px dashed ${p.colour};border-radius:6px;pointer-events:none;`); // style-ok: drawn inside the sandboxed app, in the colour that this person has all over Mini
      // The name stands above the part, or below it where there is no room, and never past the right edge.
      const name = box(`position:fixed;${left < win.innerWidth / 2 ? `left:${left}px` : `right:${win.innerWidth - right}px`};top:${top > 22 ? top - 20 : bottom + 2}px;max-width:160px;height:18px;padding:0 6px;border-radius:4px;background:${p.colour};color:${p.on};font:600 11px/18px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;`); // style-ok: as above
      name.setAttribute("data-person", "");
      name.textContent = p.name;
      marks.push(ring, name);
    }
    layer.replaceChildren(...marks);
  };
  const reword = () => {
    // Its own words come back first, where the app has not written others by now.
    if (changed && (!wording || !changed.node.isConnected)) { if (changed.node.nodeValue === changed.set) changed.node.nodeValue = changed.had; changed = null; }
    if (!wording) return;
    if (changed && changed.node.nodeValue !== changed.set) changed = null;
    if (!changed) {
      const el = find(wording.path), walk = el && doc.createTreeWalker(el, 4);
      for (let n = walk?.nextNode(); n; n = walk?.nextNode()) {
        const had = n.nodeValue || "";
        if (had.replace(/\s+/g, " ").trim() === wording.was) { changed = { node: n, had, set: had }; break; }
      }
    }
    if (!changed) return;
    const lead = /^\s*/.exec(changed.had) || [""], trail = /\s*$/.exec(changed.had) || [""], set = lead[0] + wording.to + trail[0];
    if (changed.node.nodeValue === set) return;
    changed.set = set;
    changed.node.nodeValue = set;
  };
  const again = () => {
    if (wording) reword();
    if ((paths.length || people.length) && !due) due = win.setTimeout(draw, 60);
  };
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
    } else if (d.type === "people" && Array.isArray(d.people)) {
      people = d.people.slice(0, 12);
      if (people.length) watch();
      draw();
    } else if (d.type === "reword") {
      const next = typeof d.path === "string" && typeof d.was === "string" && typeof d.to === "string" ? { path: d.path, was: d.was, to: d.to } : null;
      // Another part: this one's own words come back first.
      if (wording && next && (wording.path !== next.path || wording.was !== next.was)) { wording = null; reword(); }
      wording = next;
      reword();
      if (wording) watch();
    } else if (d.type === "reach" && typeof d.path === "string") {
      const el = find(d.path), at = el && seen(el), r = el?.getBoundingClientRect();
      if (el && r && (!at || at.bottom - at.top < Math.min(r.height, 40))) el.scrollIntoView({ block: "center", inline: "nearest" });
    }
  });
}
