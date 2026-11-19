// The shell's own regions in its DOM (`data-mini-region="shell.*"`): finding, measuring, scoping, siblings, and the Skeleton's
// bars. Read-only on the DOM Preact owns; the only writes are the editor's own `data-mle-*` marks, which Preact never sets.
import { REGION_ATTR, REGION_LABEL_ATTR, areaCoverage, inScope, isShellRegion, type Rect, type RegionInfo, type Scope } from "@mini/types/layoutEdit";
import { TOPBAR_ACTION_PREFIX } from "../../state/layoutEdit";

export const UI_ATTR = "data-mle-ui";
const IN = "data-mle-in";
const PART = "data-mle-part";

export const boxOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const px = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n) : 0; };

/** The shell region element nearest to `el` (itself included), outside the editor's own UI. */
export function regionOf(el: Element | null): HTMLElement | null {
  if (!el || el.closest(`[${UI_ATTR}]`)) return null;
  const r = el.closest<HTMLElement>(`[${REGION_ATTR}]`);
  if (!r) return null;
  const id = r.getAttribute(REGION_ATTR) ?? "";
  return isShellRegion(id) ? r : null;
}
export const regionIdOf = (el: Element) => el.getAttribute(REGION_ATTR) ?? "";
export const parentRegion = (el: Element): HTMLElement | null => regionOf(el.parentElement);

/** Every shell region on screen (the editor's UI and zero-size boxes left out). */
export function shellRegions(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[${REGION_ATTR}^="shell."]`)].filter((el) => !el.closest(`[${UI_ATTR}]`) && isShellRegion(regionIdOf(el)));
}

/** Which pane (or chrome) a shell element belongs to, for a pane scope: the pane's item id, `shell.sidebar` or `shell.topband`. */
export function paneOf(el: Element): string | undefined {
  const p = el.closest<HTMLElement>(".pane[data-pane]");
  if (p?.dataset.pane) return p.dataset.pane;
  if (el.closest(".sidebar")) return "shell.sidebar";
  if (el.closest(".topband")) return "shell.topband";
  return undefined;
}
export function elInScope(el: Element, s: Scope): boolean {
  const b = boxOf(el);
  if (s.kind === "area" && (b.w <= 0 || b.h <= 0)) return false;
  return inScope(s, b, {}, paneOf(el));
}

/** A readable name: the label attribute, else the id's last part. */
export function labelOf(el: Element): string {
  const l = el.getAttribute(REGION_LABEL_ATTR);
  if (l) return l;
  const id = regionIdOf(el).slice(6);
  const last = id.split(".").pop() ?? id;
  return last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, " ");
}
export function chain(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let r: HTMLElement | null = el; r; r = parentRegion(r)) out.unshift(r);
  return out;
}

const isFlexOrGrid = (d: string) => d.includes("flex") || d.includes("grid");
/** Measure a shell region the way the inspector shows it. */
export function measure(el: HTMLElement): RegionInfo {
  const cs = getComputedStyle(el);
  const parent = el.parentElement ? getComputedStyle(el.parentElement) : null;
  const gap = isFlexOrGrid(cs.display) ? px(cs.rowGap === "normal" ? "0" : cs.rowGap) || px(cs.columnGap === "normal" ? "0" : cs.columnGap) : 0;
  return {
    id: regionIdOf(el), label: labelOf(el), owner: "Shell", path: chain(el).map(labelOf), box: boxOf(el),
    padding: { t: px(cs.paddingTop), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) },
    margin: { t: px(cs.marginTop), r: px(cs.marginRight), b: px(cs.marginBottom), l: px(cs.marginLeft) },
    gap, border: px(cs.borderTopWidth), radius: px(cs.borderTopLeftRadius), bold: parseInt(cs.fontWeight, 10) >= 600,
    reorderable: !!parent && isFlexOrGrid(parent.display) && siblingsOf(el).length >= 2, auto: false,
  };
}
export const isContainer = (el: HTMLElement) => isFlexOrGrid(getComputedStyle(el).display);

/** The region siblings `el` can be reordered among: its parent's direct region children with distinct ids, in visual order. */
export function siblingsOf(el: HTMLElement): HTMLElement[] {
  const p = el.parentElement;
  if (!p) return [];
  // Only when every child that takes part in the layout is a region of its own: `order` on some children alone would move the
  // untagged ones (spacers, lists, captions) ahead of every region given an order.
  const flow = [...p.children].filter((c): c is HTMLElement => {
    if (!(c instanceof HTMLElement)) return false;
    const cs = getComputedStyle(c);
    return cs.display !== "none" && cs.position !== "absolute" && cs.position !== "fixed" && !c.closest(`[${UI_ATTR}]`);
  });
  const kids = flow.filter((c) => isShellRegion(regionIdOf(c)) && !regionIdOf(c).startsWith(TOPBAR_ACTION_PREFIX));
  const ids = new Set(kids.map(regionIdOf));
  if (kids.length !== flow.length || ids.size !== kids.length) return [];
  const horiz = !getComputedStyle(p).flexDirection.startsWith("column") && getComputedStyle(p).display.includes("flex");
  return kids.sort((a, b) => { const x = boxOf(a), y = boxOf(b); return horiz ? x.x - y.x : y.y === x.y ? x.x - y.x : x.y - y.y; });
}
export function siblingAxis(el: HTMLElement): "x" | "y" {
  const p = el.parentElement;
  if (!p) return "y";
  const cs = getComputedStyle(p);
  return cs.display.includes("flex") && !cs.flexDirection.startsWith("column") ? "x" : "y";
}

/** Mark what is in the scope (`data-mle-in`) and what only touches an area (`data-mle-part`) for the Ghost/Skeleton CSS. */
export function markScope(s: Scope | null) {
  for (const el of document.querySelectorAll(`[${IN}],[${PART}]`)) { el.removeAttribute(IN); el.removeAttribute(PART); }
  if (!s) return;
  for (const el of shellRegions()) {
    if (!elInScope(el, s)) continue;
    el.setAttribute(IN, "");
    if (s.kind === "area" && !el.querySelector(`[${REGION_ATTR}^="shell."]`) && areaCoverage(s.rect, boxOf(el)) === "partial") el.setAttribute(PART, "");
  }
}

export interface Bar extends Rect { bold?: boolean; block?: boolean }
const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
};
/** The visible part of an element's content: its box cut by every ancestor that clips (scrolled lists, overflow: hidden). */
function clipOf(el: Element, cache: Map<Element, Rect | null>): Rect | null {
  if (cache.has(el)) return cache.get(el)!;
  const parent = el.parentElement;
  let clip: Rect | null = parent ? clipOf(parent, cache) : { x: -1e6, y: -1e6, w: 2e6, h: 2e6 };
  if (clip && el instanceof HTMLElement) {
    const cs = getComputedStyle(el);
    if (cs.overflowX !== "visible" || cs.overflowY !== "visible") clip = intersect(clip, boxOf(el));
  }
  cache.set(el, clip);
  return clip;
}
const BARS_MAX = 2500;
/** The Skeleton: a grey bar per run of text (its own width, thicker when bold) and a block per icon or image, inside the in-scope regions. */
export function skeletonBits(): Bar[] {
  const out: Bar[] = [];
  const clips = new Map<Element, Rect | null>();
  const push = (b: Bar, el: Element) => { const c = clipOf(el, clips); const v = c && intersect(c, b); if (v) out.push({ ...b, ...v }); };
  const roots = [...document.querySelectorAll<HTMLElement>(`[${IN}]`)].filter((el) => !el.parentElement?.closest(`[${IN}]`));
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (!n.nodeValue?.trim() || n.parentElement?.closest(`[${UI_ATTR}],.sr-only,[aria-hidden="true"] .sr-only`) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const range = document.createRange();
    while (walker.nextNode() && out.length < BARS_MAX) {
      const n = walker.currentNode;
      const parent = n.parentElement;
      if (!parent) continue;
      const cs = getComputedStyle(parent);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const fs = parseFloat(cs.fontSize) || 13;
      const bold = parseInt(cs.fontWeight, 10) >= 600;
      const bh = Math.max(4, fs * (bold ? 0.74 : fs >= 16 ? 0.62 : 0.52));
      range.selectNodeContents(n);
      for (const r of range.getClientRects?.() ?? []) {
        if (r.width < 1 || r.height < 1) continue;
        push({ x: r.left, y: r.top + (r.height - bh) / 2, w: r.width, h: bh, bold }, parent);
      }
    }
    for (const g of root.querySelectorAll("svg, img")) {
      if (out.length >= BARS_MAX || g.closest(`[${UI_ATTR}]`)) break;
      const b = boxOf(g);
      if (b.w >= 2 && b.h >= 2 && g.parentElement) push({ ...b, block: true }, g.parentElement);
    }
  }
  return out;
}
