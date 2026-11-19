// Layout editor, region discovery (docs/design/layout-editor/DESIGN.md § Regions). Finds the named regions
// (`data-mini-region`) and picks sensible `auto:` blocks with a stable structural selector, plus the text and media
// leaves the Ghost and Skeleton looks paint over. DOM only, no bridge: shared by the SDK and (later) injected pages.
import { REGION_ATTR, REGION_LABEL_ATTR, REGION_OFF, isRegionId, regionSelector } from "@mini/types/layoutEdit";
import type { Rect, RegionInfo, Sides } from "@mini/types/layoutEdit";

/** How an element's box is measured (frame/viewport coordinates). Injectable because test DOMs have no layout. */
export type Measure = (el: Element) => Rect;
export const measureClient: Measure = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

export interface Region {
  id: string;
  el: Element;
  auto: boolean;
  label: string;
  parent: Region | null;
}
export interface Discovery {
  regions: Region[];
  byId: Map<string, Region>;
  byEl: Map<Element, Region>;
  /** Elements with a direct, non-blank text node (Ghost fades them, Skeleton turns their text into bars). */
  textLeaves: Element[];
  /** Images, icons, canvases, video, frames: grey blocks in Skeleton. */
  media: Element[];
  /** Form fields: their value text is hidden in Skeleton. */
  fields: Element[];
  /** Blocks with a saturated background (dots, avatars, primary buttons): grey in Skeleton. */
  accents: Element[];
  /** True when a cap stopped the walk early (very large pages). */
  truncated: boolean;
}
export interface DiscoverOptions {
  measure?: Measure;
  /** Region ids hidden in the draft: kept even when the size filter would drop them, so they can be shown again. */
  hiddenIds?: Iterable<string>;
  maxElements?: number;
  maxAuto?: number;
  maxLeaves?: number;
}

/** Never regions, never walked. */
const SKIP = new Set(["script", "style", "link", "meta", "template", "noscript", "head", "title", "br", "wbr", "option", "optgroup", "source", "track", "param", "base", "datalist", "mini-layout-edit"]);
/** Painted as blocks; never descended into. */
const MEDIA = new Set(["img", "svg", "canvas", "video", "iframe", "object", "embed", "picture", "audio", "math"]);
const FIELDS = new Set(["input", "textarea", "select"]);
/** Replaced or control-like elements that are good regions even when their display is inline. */
const BLOCKY_INLINE = new Set(["img", "svg", "canvas", "video", "iframe", "input", "textarea", "select", "button", "object", "embed"]);
const TAG = /^[a-z][a-z0-9-]{0,40}$/;
const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,60}$/;
/**
 * Ids a framework or a counter made up (`f1`, `r12`, `:r3:`, `input-7`, `radix-42`, a hash): they change between loads, so a saved
 * `auto:` region anchored on one would stop matching. Such ids are skipped for the next stable anchor.
 */
const GENERATED_ID = /^(?:f|r|:r|id|el|input|radix)[-_:]?\d+:?$/i;
export const isStableId = (id: string) => ID.test(id) && !GENERATED_ID.test(id) && !/^(?=[^-_]*\d)[0-9a-f_-]{6,}$/i.test(id);
const MIN_BOX = 8;
const MAX_ACCENTS = 600;
const MAX_SELECTOR = 380;

const LABELS: Record<string, string> = {
  nav: "Navigation", header: "Header", footer: "Footer", main: "Main", aside: "Sidebar", section: "Section", article: "Article",
  ul: "List", ol: "List", li: "List item", dl: "List", form: "Form", button: "Button", a: "Link", p: "Paragraph", img: "Image",
  svg: "Icon", canvas: "Canvas", video: "Video", iframe: "Frame", input: "Field", textarea: "Text box", select: "Menu", table: "Table",
  tr: "Row", td: "Cell", th: "Cell", figure: "Figure", blockquote: "Quote", pre: "Code", label: "Label", fieldset: "Group", dialog: "Dialog",
  h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", h5: "Heading", h6: "Heading",
};
function autoLabel(el: Element): string {
  const tag = el.localName;
  const base = LABELS[tag] ?? "Block";
  if (el.id && isStableId(el.id)) return `${base} #${el.id}`;
  // The first class name, when it reads like a word (`.card`, not a generated hash), says which block this is.
  const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[A-Za-z][A-Za-z-]{1,30}$/.test(cls) && !/[A-Z].*[A-Z].*[A-Z]/.test(cls) ? `${base} .${cls}` : base;
}

function hasDirectText(el: Element): boolean {
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.nodeValue ?? "")) return true;
  return false;
}
const isFlexOrGrid = (display: string) => /flex|grid/.test(display);

/**
 * Structural selectors anchored on the nearest ancestor with a unique id (`#app>div:nth-of-type(2)>ul`), else on `body`. Only tag
 * names, `#id`, `:nth-of-type(n)` and `>`, so every id passes `isAutoRegion`.
 */
export function makeSelectorFor(doc: Document) {
  const idCount = new Map<string, number>();
  for (const e of Array.from(doc.querySelectorAll("[id]"))) idCount.set(e.id, (idCount.get(e.id) ?? 0) + 1);
  const memo = new Map<Element, string | null>();
  const sel = (el: Element): string | null => {
    const hit = memo.get(el);
    if (hit !== undefined) return hit;
    let out: string | null;
    if (el === doc.body) out = "body";
    else if (el.id && isStableId(el.id) && idCount.get(el.id) === 1) out = `#${el.id}`;
    else {
      const parent = el.parentElement;
      const tag = el.localName;
      if (!parent || !TAG.test(tag) || el === doc.documentElement) out = null;
      else {
        const ps = sel(parent);
        if (!ps) out = null;
        else {
          let n = 0, i = 0;
          for (let c = parent.firstElementChild; c; c = c.nextElementSibling) if (c.localName === tag) { n++; if (c === el) i = n; }
          out = `${ps}>${tag}${n > 1 ? `:nth-of-type(${i})` : ""}`;
          if (out.length > MAX_SELECTOR) out = null;
        }
      }
    }
    memo.set(el, out);
    return out;
  };
  return sel;
}

/** Does this `auto:` id resolve to exactly this element? */
export function resolvesTo(doc: Document, id: string, el: Element): boolean {
  try { const all = doc.querySelectorAll(regionSelector(id)); return all.length === 1 && all[0] === el; } catch { return false; }
}

/** Find the regions of a document. Bounded: a 5,000-node page stops at `maxElements` and says so. */
export function discoverRegions(doc: Document, opts: DiscoverOptions = {}): Discovery {
  const measure = opts.measure ?? measureClient;
  const maxElements = opts.maxElements ?? 6000;
  const maxAuto = opts.maxAuto ?? 1200;
  const maxLeaves = opts.maxLeaves ?? 4000;
  const hidden = new Set(opts.hiddenIds ?? []);
  const win = doc.defaultView;
  const out: Discovery = { regions: [], byId: new Map(), byEl: new Map(), textLeaves: [], media: [], fields: [], accents: [], truncated: false };
  const body = doc.body;
  if (!body || !win) return out;
  const selectorOf = makeSelectorFor(doc);
  let visited = 0, autos = 0;

  const add = (r: Region) => { out.regions.push(r); out.byId.set(r.id, r); out.byEl.set(r.el, r); };

  type Frame = { el: Element; parent: Region | null; parentBox: Rect | null; parentEl: Element };
  const stack: Frame[] = [];
  const pushKids = (el: Element, parent: Region | null, parentBox: Rect | null) => {
    const kids: Element[] = [];
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) kids.push(c);
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ el: kids[i]!, parent, parentBox, parentEl: el });
  };
  if (hasDirectText(body)) out.textLeaves.push(body);
  pushKids(body, null, null);

  while (stack.length) {
    const { el, parent, parentBox, parentEl } = stack.pop()!;
    if (++visited > maxElements) { out.truncated = true; break; }
    const tag = el.localName;
    if (SKIP.has(tag)) continue;
    const named = el.getAttribute(REGION_ATTR);
    if (named === REGION_OFF) continue;
    const cs = win.getComputedStyle(el);
    if (cs.display === "none") continue;
    const visible = cs.visibility !== "hidden" && cs.visibility !== "collapse";

    let region: Region | null = null;
    let box: Rect | null = null;
    if (named !== null && isRegionId(named) && !named.startsWith("auto:")) {
      if (!out.byId.has(named)) {
        region = { id: named, el, auto: false, label: el.getAttribute(REGION_LABEL_ATTR)?.slice(0, 80) || named, parent };
        add(region);
      }
    } else if (autos < maxAuto) {
      const blocky = !/^(inline|contents|)$/.test(cs.display) || BLOCKY_INLINE.has(tag);
      if (blocky) {
        const s = selectorOf(el);
        const id = s ? `auto:${s}` : null;
        if (id && isRegionId(id)) {
          box = measure(el);
          const big = box.w >= MIN_BOX && box.h >= MIN_BOX;
          // A lone child that exactly fills its parent region adds nothing: the parent stands for both.
          const wrapper = !!parentBox && parent?.el === parentEl && parentEl.childElementCount === 1 && !hasDirectText(parentEl)
            && Math.abs(box.x - parentBox.x) < 0.5 && Math.abs(box.y - parentBox.y) < 0.5 && Math.abs(box.w - parentBox.w) < 0.5 && Math.abs(box.h - parentBox.h) < 0.5;
          if ((big && visible && !wrapper) || hidden.has(id)) {
            if (resolvesTo(doc, id, el)) {
              region = { id, el, auto: true, label: autoLabel(el), parent };
              add(region);
              autos++;
            }
          }
        }
      }
    }

    // A hidden region is a placeholder while editing: nothing inside it is editable or painted.
    if (region && hidden.has(region.id)) continue;
    if (visible && out.accents.length < MAX_ACCENTS && isAccent(cs.backgroundColor)) out.accents.push(el);
    if (visible && out.textLeaves.length + out.media.length < maxLeaves) {
      if (MEDIA.has(tag)) out.media.push(el);
      else if (FIELDS.has(tag)) out.fields.push(el);
      else if (hasDirectText(el)) out.textLeaves.push(el);
    }
    if (MEDIA.has(tag) || FIELDS.has(tag)) continue;
    const nextParent = region ?? parent;
    pushKids(el, nextParent, region ? (box ?? measure(el)) : parentBox);
  }

  // Hidden regions the walk did not reach (a named region inside a hidden one, an `auto:` id from a different layout).
  for (const id of hidden) {
    if (out.byId.has(id) || !isRegionId(id)) continue;
    let el: Element | null = null;
    try { el = doc.querySelector(regionSelector(id)); } catch { el = null; }
    if (!el || el.closest(`[${REGION_ATTR}="${REGION_OFF}"]`)) continue;
    add({ id, el, auto: id.startsWith("auto:"), label: id.startsWith("auto:") ? autoLabel(el) : el.getAttribute(REGION_LABEL_ATTR)?.slice(0, 80) || id, parent: nearestRegion(out, el.parentElement) });
  }
  return out;
}

export type RGBA = [number, number, number, number];
/** `rgb()` / `rgba()` as computed styles give them; null for anything else. */
export function parseRgba(s: string | null | undefined): RGBA | null {
  const m = /^rgba?\(([^)]+)\)$/.exec((s ?? "").trim());
  if (!m) return null;
  const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v)));
  if (p.length < 3 || p.some((v) => !Number.isFinite(v))) return null;
  return [p[0]!, p[1]!, p[2]!, p.length > 3 ? p[3]! : 1];
}
/** How colourful a colour is (0 grey … 1 pure hue). */
export const chroma = (c: RGBA) => (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) / 255;
const isAccent = (bg: string) => { const c = parseRgba(bg); return !!c && c[3] >= 0.5 && chroma(c) > 0.2; };

/** The nearest discovered region at or above `el`. */
export function nearestRegion(d: Pick<Discovery, "byEl">, el: Element | null): Region | null {
  for (let e = el; e; e = e.parentElement) { const r = d.byEl.get(e); if (r) return r; }
  return null;
}

/** The breadcrumb keeps the innermost regions (the shell accepts at most 24). */
const PATH_MAX = 24;
const pxv = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0; };
const sidesOf = (cs: CSSStyleDeclaration, p: "padding" | "margin"): Sides => ({
  t: pxv(cs.getPropertyValue(`${p}-top`)), r: pxv(cs.getPropertyValue(`${p}-right`)), b: pxv(cs.getPropertyValue(`${p}-bottom`)), l: pxv(cs.getPropertyValue(`${p}-left`)),
});

/** The parent lays its children out with flex or grid (so `order` takes effect). */
export function parentIsFlexOrGrid(el: Element): boolean {
  const p = el.parentElement, win = el.ownerDocument.defaultView;
  return !!p && !!win && isFlexOrGrid(win.getComputedStyle(p).display);
}
/** The element itself is a flex or grid container (so `gap` takes effect). */
export function isContainer(el: Element): boolean {
  const win = el.ownerDocument.defaultView;
  return !!win && isFlexOrGrid(win.getComputedStyle(el).display);
}

/** Never hide the document, the body or the app's root (the way back must stay reachable). */
export function canHideElement(el: Element): boolean {
  const doc = el.ownerDocument, body = doc.body;
  if (el === doc.documentElement || el === body || el.contains(body)) return false;
  if (body && el.parentElement === body) {
    let n = 0;
    for (let c = body.firstElementChild; c; c = c.nextElementSibling) if (!SKIP.has(c.localName)) n++;
    if (n <= 1) return false;
  }
  return true;
}

/** What the inspector shows for a region. */
export function regionInfo(r: Region, owner: string, measure: Measure = measureClient): RegionInfo {
  const win = r.el.ownerDocument.defaultView!;
  const cs = win.getComputedStyle(r.el);
  const path: string[] = [];
  for (let p: Region | null = r; p && path.length < PATH_MAX; p = p.parent) path.unshift(p.label);
  const gap = pxv(cs.getPropertyValue("column-gap")) || pxv(cs.getPropertyValue("row-gap")) || pxv(cs.getPropertyValue("gap"));
  const weight = parseInt(cs.fontWeight, 10);
  return {
    id: r.id,
    label: r.label,
    owner,
    path,
    box: roundRect(measure(r.el)),
    padding: sidesOf(cs, "padding"),
    margin: sidesOf(cs, "margin"),
    gap,
    border: pxv(cs.getPropertyValue("border-top-width")),
    radius: pxv(cs.getPropertyValue("border-top-left-radius")),
    bold: (Number.isFinite(weight) ? weight : cs.fontWeight === "bold" ? 700 : 400) >= 600,
    reorderable: parentIsFlexOrGrid(r.el),
    gapable: isFlexOrGrid(cs.display),
    hideable: canHideElement(r.el),
    auto: r.auto,
  };
}
const roundRect = (b: Rect): Rect => ({ x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.w * 10) / 10, h: Math.round(b.h * 10) / 10 });
