// Paints the kit's SVG text on a 2D canvas. It reads the six shapes the kit writes and nothing else, so no markup from a board can do
// anything here. A card is read once and then painted from the list, as a board is painted many times a second.
import { esc } from "./art";
import { type Label, PILL } from "./labels";
import { CABLES, PAPER } from "./palette";
import type { Point } from "./route";
import { rightToLeft } from "./wrap";

type G = CanvasRenderingContext2D;
type PathClass = typeof Path2D;
type Draw = (g: G) => void;
const plain = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const numbers = (s: string): number[] => s.trim().split(/[\s,]+/).map(Number);

function moves(transform: string | undefined): Draw[] {
  return [...(transform ?? "").matchAll(/(\w+)\(([^)]*)\)/g)].flatMap(([, name, args]): Draw[] => {
    const [a, b, c] = numbers(args);
    if (name === "translate") return [(g) => g.translate(a, b ?? 0)];
    if (name === "scale") return [(g) => g.scale(a, b ?? a)];
    if (name === "rotate") return [(g) => { if (b !== undefined) g.translate(b, c); g.rotate((a * Math.PI) / 180); if (b !== undefined) g.translate(-b, -c); }];
    return [];
  });
}

/** Reads SVG text into a list of things to do to a canvas. */
export function readSvg(svg: string, P: PathClass = Path2D): Draw {
  const out: Draw[] = [];
  let depth = 0;
  for (const [, end, tag, raw, self, words] of svg.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>([^<]*)/g)) {
    if (end) { if (tag === "g" && depth > 0) { depth--; out.push((g) => g.restore()); } continue; }
    const a: Record<string, string | undefined> = Object.fromEntries([...raw.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const n = (k: string): number => Number(a[k] ?? 0), before = moves(a.transform), opacity = a.opacity === undefined ? 1 : Number(a.opacity);
    if (tag === "g") {
      const cut = a["data-cut"] ? new P() : undefined;
      if (cut) { const [x, y, w, h, r] = numbers(a["data-cut"] as string); cut.roundRect(x, y, w, h, r); }
      out.push((g) => { g.save(); for (const m of before) m(g); g.globalAlpha *= opacity; if (cut) g.clip(cut); });
      if (self) out.push((g) => g.restore()); else depth++;
      continue;
    }
    if (tag === "text") {
      const t = plain(words), font = `${a["font-weight"] ?? 400} ${a["font-size"] ?? 16}px ${plain(a["font-family"] ?? "sans-serif")}`, x = n("x"), y = n("y"), fill = a.fill ?? "#000";
      const align = a["text-anchor"] === "middle" ? "center" : a["text-anchor"] === "end" ? "end" : "start", direction = a.direction === "rtl" ? "rtl" : "ltr";
      out.push((g) => { g.save(); for (const m of before) m(g); g.globalAlpha *= opacity; g.font = font; g.direction = direction; g.textAlign = align; g.textBaseline = "alphabetic"; g.fillStyle = fill; g.fillText(t, x, y); g.restore(); });
      continue;
    }
    const p = tag === "path" ? new P(a.d ?? "") : new P();
    if (tag === "rect") p.roundRect(n("x"), n("y"), n("width"), n("height"), Math.max(0, Math.min(n("rx"), n("width") / 2, n("height") / 2)));
    else if (tag === "circle") p.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
    else if (tag === "ellipse") p.ellipse(n("cx"), n("cy"), n("rx"), n("ry"), 0, 0, Math.PI * 2);
    else if (tag !== "path") continue;
    const fill = a.fill ?? "#000", stroke = a.stroke, fillOpacity = Number(a["fill-opacity"] ?? 1), strokeOpacity = Number(a["stroke-opacity"] ?? 1), dash = a["stroke-dasharray"] ? numbers(a["stroke-dasharray"]) : [];
    out.push((g) => {
      g.save();
      for (const m of before) m(g);
      const alpha = g.globalAlpha * opacity;
      if (fill !== "none") { g.globalAlpha = alpha * fillOpacity; g.fillStyle = fill; g.fill(p); }
      if (stroke && stroke !== "none") {
        g.globalAlpha = alpha * strokeOpacity; g.strokeStyle = stroke; g.lineWidth = Number(a["stroke-width"] ?? 1);
        g.lineCap = (a["stroke-linecap"] ?? "butt") as CanvasLineCap; g.lineJoin = (a["stroke-linejoin"] ?? "miter") as CanvasLineJoin; g.setLineDash(dash); g.stroke(p);
      }
      g.restore();
    });
  }
  while (depth-- > 0) out.push((g) => g.restore());
  return (g) => { for (const d of out) d(g); };
}
export const paint = (g: G, svg: string, P?: PathClass): void => readSvg(svg, P)(g);

export type CableKind = keyof typeof CABLES;
export const isCable = (k: unknown): k is CableKind => typeof k === "string" && Object.hasOwn(CABLES, k);
/** The way a cable's arrow points at its end. */
const heading = (pts: readonly Point[]): number => { const [a, b] = pts.slice(-2); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
/** A thick cable with a line of light along it, and an arrow where it arrives. */
export function cableSvg(d: string, pts: readonly Point[], kind: CableKind, label?: Label, look: { font: string; dark?: boolean } = { font: "sans-serif" }): string {
  const colour = CABLES[kind], [x, y] = pts[pts.length - 1], theme = PAPER[look.dark ? "dark" : "light"];
  const words = label ? `<rect x="${label.x}" y="${label.y}" width="${label.w}" height="${label.h}" rx="${Math.min(11, label.h / 2)}" fill="${theme.paper}" stroke="${colour}" stroke-width="2"/>`
    + label.lines.map((l, i) => `<text x="${(label.x + label.w / 2).toFixed(1)}" y="${(label.y + PILL.top + PILL.size * 0.92 + i * PILL.line).toFixed(1)}" text-anchor="middle" font-family="${esc(look.font)}" font-size="${PILL.size}" font-weight="${PILL.weight}" fill="${theme.text}"${rightToLeft(l) ? ' direction="rtl"' : ""}>${esc(l)}</text>`).join("") : "";
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-dasharray=".1 11"/>`
    + `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((heading(pts) * 180) / Math.PI).toFixed(1)})"><path d="M-5-7L9 0L-5 7z" fill="${colour}" stroke="${colour}" stroke-width="5" stroke-linejoin="round"/></g>${words}`;
}
export { outlineSvg } from "./outlines";
