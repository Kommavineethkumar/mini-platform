// A still, harmless copy of a part of a web page (Labs: Live cards for websites, docs/design/live-cards.md): how a card shows a part
// as the site draws it, with its own colours, type and layout, while the page itself runs in its own tab.
//
// The copy is data, never HTML: a tree of boxes and words, a list of styles from a fixed set of properties, and small pictures as
// data. The Browser's page script makes it, and a page can change anything that script touches, so `readPageCopy` checks every field
// before it is drawn (ui/kit/src/pageCopy.tsx builds the elements itself). Nothing in it can run, load, link, be typed in or be
// pressed, and it cannot reach outside its own box.

/** A box: its style (an index into `styles`), what is in it, and a picture when it is one. */
export interface CopyBox { s: number; c?: CopyNode[]; img?: string; svg?: CopyShape[]; vb?: string }
export type CopyNode = string | CopyBox;
/** One shape of a drawn icon. */
export interface CopyShape { t: (typeof SHAPES)[number]; a: Record<string, string> }
export interface PageCopy {
  /** The part's size on the page, in CSS px. */
  w: number;
  h: number;
  /** What the part stands on: the nearest painted colour behind it. */
  bg: string;
  styles: Record<string, string>[];
  root: CopyBox;
}

export const COPY_LIMITS = { nodes: 400, styles: 200, text: 6000, image: 120_000, images: 6, side: 4000, depth: 24 } as const;
export const SHAPES = ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "g"] as const;
export const SHAPE_ATTRS = ["d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points", "transform", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "clip-rule", "opacity"] as const;

/**
 * The properties a copy may carry, each with the value a plain box already has, which the page script leaves out. What a child
 * takes from its parent (`INHERITED`) is left out when it is the parent's.
 */
export const COPY_STYLES: Record<string, string> = {
  display: "inline", position: "static", top: "auto", right: "auto", bottom: "auto", left: "auto", width: "auto", height: "auto",
  "margin-top": "0px", "margin-right": "0px", "margin-bottom": "0px", "margin-left": "0px", "padding-top": "0px", "padding-right": "0px", "padding-bottom": "0px", "padding-left": "0px",
  "border-top-width": "0px", "border-right-width": "0px", "border-bottom-width": "0px", "border-left-width": "0px",
  "border-top-style": "none", "border-right-style": "none", "border-bottom-style": "none", "border-left-style": "none",
  "border-top-color": "", "border-right-color": "", "border-bottom-color": "", "border-left-color": "",
  "border-top-left-radius": "0px", "border-top-right-radius": "0px", "border-bottom-right-radius": "0px", "border-bottom-left-radius": "0px",
  "background-color": "rgba(0, 0, 0, 0)", "background-image": "none", "box-shadow": "none", opacity: "1", transform: "none", "z-index": "auto", visibility: "visible",
  "flex-direction": "row", "flex-wrap": "nowrap", "flex-grow": "0", "flex-shrink": "1", "flex-basis": "auto", order: "0",
  "align-items": "normal", "align-self": "auto", "align-content": "normal", "justify-content": "normal", "justify-items": "normal", "justify-self": "auto", "row-gap": "normal", "column-gap": "normal",
  "grid-template-columns": "none", "grid-template-rows": "none", "grid-column-start": "auto", "grid-column-end": "auto", "grid-row-start": "auto", "grid-row-end": "auto", "grid-auto-flow": "row",
  "overflow-x": "visible", "overflow-y": "visible", "text-overflow": "clip", "vertical-align": "baseline", "object-fit": "fill", "text-decoration-line": "none", "-webkit-line-clamp": "none", "-webkit-box-orient": "horizontal",
  color: "", "font-family": "", "font-size": "", "font-weight": "", "font-style": "", "line-height": "", "letter-spacing": "", "text-align": "", "text-transform": "", "white-space": "", "font-variant-numeric": "", "word-break": "", "overflow-wrap": "", direction: "", fill: "", stroke: "",
};
export const INHERITED: readonly string[] = ["color", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-align", "text-transform", "white-space", "font-variant-numeric", "word-break", "overflow-wrap", "direction", "fill", "stroke", "visibility"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const VALUE = /^[\w\s.,%()#"'/+*:-]{1,600}$/;
/** Functions a value may use. Anything that could load or run (`url`, `image-set`, `element`, `attr`, `var`) is not one of them. */
const CALLS = new Set(["rgb", "rgba", "hsl", "hsla", "oklch", "oklab", "lab", "lch", "color", "color-mix", "calc", "min", "max", "clamp", "linear-gradient", "radial-gradient", "conic-gradient", "repeating-linear-gradient", "repeating-radial-gradient", "matrix", "translate", "translatex", "translatey", "scale", "rotate", "repeat", "minmax", "fit-content", ""]);
export function copyValue(prop: string, v: unknown): string | null {
  if (typeof v !== "string" || !Object.hasOwn(COPY_STYLES, prop) || !VALUE.test(v)) return null;
  for (const m of v.matchAll(/([\w-]*)\s*\(/g)) if (!CALLS.has((m[1] ?? "").toLowerCase())) return null;
  // A fixed or sticky box would leave its place; the card's own box holds the rest in.
  if (prop === "position") return v === "relative" || v === "absolute" ? v : v === "fixed" || v === "sticky" ? "relative" : null;
  return v;
}
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const SHAPE_VALUE = /^[\w\s.,%()#+-]{1,4000}$/;
const COLOUR = /^(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([\w\s.,%/+-]{1,80}\)$|^#[0-9a-f]{3,8}$/i;
// Kept in words, dropped from data: control characters and the marks that turn text around.
const ODD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g; // eslint-disable-line no-control-regex

/** A copy as it may be drawn, or null when it is not one. Too much of it is cut off, not refused; anything odd is left out. */
export function readPageCopy(raw: unknown): PageCopy | null {
  if (!isObj(raw) || !Array.isArray(raw.styles)) return null;
  const size = (v: unknown): number => (typeof v === "number" && v > 0 && v <= COPY_LIMITS.side ? v : 0);
  const w = size(raw.w), h = size(raw.h);
  if (!w || !h) return null;
  const styles = raw.styles.slice(0, COPY_LIMITS.styles).map((s: unknown) => {
    const out: Record<string, string> = {};
    if (isObj(s)) for (const [k, v] of Object.entries(s)) { const ok = copyValue(k, v); if (ok !== null) out[k] = ok; }
    return out;
  });
  const left = { nodes: COPY_LIMITS.nodes as number, text: COPY_LIMITS.text as number, images: COPY_LIMITS.images as number };
  const shapes = (v: unknown, depth: number): CopyShape[] => (Array.isArray(v) && depth < 6 ? v.slice(0, 60) : []).flatMap((x: unknown): CopyShape[] => {
    const t = isObj(x) ? SHAPES.find((n) => n === x.t) : undefined;
    if (!isObj(x) || !t || !isObj(x.a)) return [];
    const a: Record<string, string> = {};
    for (const n of SHAPE_ATTRS) { const val = x.a[n]; if (typeof val === "string" && SHAPE_VALUE.test(val) && !/url/i.test(val)) a[n] = val; }
    return [{ t, a }];
  });
  const box = (v: unknown, depth: number): CopyBox | null => {
    if (!isObj(v) || depth > COPY_LIMITS.depth || left.nodes-- <= 0) return null;
    const out: CopyBox = { s: typeof v.s === "number" && Number.isInteger(v.s) && v.s >= 0 && v.s < styles.length ? v.s : -1 };
    if (typeof v.img === "string") {
      if (left.images > 0 && v.img.length <= COPY_LIMITS.image && PICTURE.test(v.img)) { left.images--; out.img = v.img; }
      return out;
    }
    if (Array.isArray(v.svg)) {
      const svg = shapes(v.svg, 0);
      if (svg.length && typeof v.vb === "string" && /^[\d\s.,-]{1,60}$/.test(v.vb)) { out.svg = svg; out.vb = v.vb; }
      return out;
    }
    const kids: CopyNode[] = [];
    for (const k of Array.isArray(v.c) ? v.c.slice(0, COPY_LIMITS.nodes) : []) {
      if (typeof k === "string") { const t = k.slice(0, Math.max(0, left.text)).replace(ODD, ""); left.text -= t.length; if (t) kids.push(t); }
      else { const b = box(k, depth + 1); if (b) kids.push(b); }
    }
    if (kids.length) out.c = kids;
    return out;
  };
  const root = box(raw.root, 0);
  return root && { w, h, bg: typeof raw.bg === "string" && COLOUR.test(raw.bg) ? raw.bg : "", styles, root };
}

/** Whether a copy says or shows anything at all. */
export function copyShows(b: CopyBox): boolean {
  return !!b.img || !!b.svg || (b.c ?? []).some((k) => (typeof k === "string" ? k.trim() !== "" : copyShows(k)));
}
