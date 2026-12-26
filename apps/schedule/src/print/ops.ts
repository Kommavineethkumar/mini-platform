// A page as a short list of shapes and words, so that one layout is what the preview shows, what the printer gets (as SVG, sharp at any
// size) and what a picture holds (painted on a canvas). Pure but for `paint`, which draws on a canvas it is given. Sizes are points.

/** Ink on paper: black on white whatever theme Mini is in, so none of its own tokens belong here. */
export const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif";

export type Weight = 400 | 550 | 650 | 700;
export type Op =
  | { k: "rect"; x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; sw?: number; dash?: boolean }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; sw?: number }
  | { k: "text"; x: number; y: number; s: string; size: number; weight?: Weight; fill: string; at?: "start" | "middle" | "end" };

export interface Sheet { w: number; h: number; ops: Op[] }
/** How wide some words are, in points. */
export type Measure = (s: string, size: number, weight: Weight) => number;

/** Without a canvas (a test, an engine that has none) the width is estimated. */
export const roughly: Measure = (s, size, weight) => [...s].length * size * (weight > 550 ? 0.56 : 0.53);

export function canvasMeasure(): Measure {
  try {
    const g = document.createElement("canvas").getContext("2d");
    if (!g) return roughly;
    const known = new Map<string, number>();
    return (s, size, weight) => {
      const key = `${size}/${weight}/${s}`, had = known.get(key);
      if (had !== undefined) return had;
      g.font = `${weight} ${size}px ${FONT}`;
      const w = g.measureText(s).width;
      known.set(key, w);
      return w;
    };
  } catch { return roughly; }
}

const letters = (s: string): string[] => typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s];

/** The words as far as they fit, with … where they were cut; "" when not even that has room. */
export function fitted(s: string, width: number, size: number, weight: Weight, measure: Measure): string {
  if (measure(s, size, weight) <= width) return s;
  const parts = letters(s);
  let [lo, hi] = [0, parts.length];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(`${parts.slice(0, mid).join("").trimEnd()}…`, size, weight) <= width) lo = mid; else hi = mid - 1;
  }
  return lo === 0 ? "" : `${parts.slice(0, lo).join("").trimEnd()}…`;
}

/** The words on at most `lines` lines, the last one cut with …. */
export function wrap(s: string, width: number, lines: number, size: number, weight: Weight, measure: Measure): string[] {
  const words = s.replace(/\s+/g, " ").trim().split(" ").filter(Boolean), out: string[] = [];
  let i = 0;
  while (i < words.length && out.length < lines) {
    if (out.length === lines - 1) { const last = fitted(words.slice(i).join(" "), width, size, weight, measure); if (last) out.push(last); break; }
    let line = words[i] ?? "", n = 1;
    if (measure(line, size, weight) > width) {
      // "Sessi / on" reads worse than "Sess…". Scripts without spaces have no words to keep whole.
      if (/^[\u0020-\u024F]+$/.test(line)) { const cut = fitted(line, width, size, weight, measure); if (cut) out.push(cut); break; }
      const parts = letters(line);
      let k = parts.length;
      while (k > 1 && measure(parts.slice(0, k).join(""), size, weight) > width) k--;
      out.push(parts.slice(0, k).join(""));
      if (k < parts.length) words[i] = parts.slice(k).join(""); else i++;
      continue;
    }
    while (i + n < words.length && measure(`${line} ${words[i + n]}`, size, weight) <= width) line += ` ${words[i + n++]}`;
    out.push(line);
    i += n;
  }
  return out;
}

const n = (x: number): string => String(Math.round(x * 100) / 100);
/** Titles are other people's words: nothing in them may become part of the page, and a character XML does not allow would spoil all of it. */
const safe = (s: string): string => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
  .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

export function svgOf(sheet: Sheet, title: string): string {
  const parts = sheet.ops.map((o) => {
    if (o.k === "line") return `<line x1="${n(o.x1)}" y1="${n(o.y1)}" x2="${n(o.x2)}" y2="${n(o.y2)}" stroke="${o.stroke}" stroke-width="${n(o.sw ?? 0.6)}"/>`;
    if (o.k === "rect") return `<rect x="${n(o.x)}" y="${n(o.y)}" width="${n(Math.max(0, o.w))}" height="${n(Math.max(0, o.h))}"${o.r ? ` rx="${n(o.r)}"` : ""} fill="${o.fill ?? "none"}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="${n(o.sw ?? 0.6)}"` : ""}${o.dash ? ' stroke-dasharray="2.5 2"' : ""}/>`;
    return `<text x="${n(o.x)}" y="${n(o.y)}" font-size="${n(o.size)}"${o.weight && o.weight !== 400 ? ` font-weight="${o.weight}"` : ""} fill="${o.fill}"${o.at && o.at !== "start" ? ` text-anchor="${o.at}"` : ""}>${safe(o.s)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(sheet.w)} ${n(sheet.h)}" width="${n(sheet.w)}" height="${n(sheet.h)}" font-family="${FONT}" role="img" aria-label="${safe(title)}">${parts.join("")}</svg>`;
}

/** Pixels for each point: sharp when it is looked at closely, and never past what engines can paint. */
export const pictureScale = (sheet: Sheet, most = 12_000): number => Math.min(3, most / Math.max(sheet.w, sheet.h, 1));

export function paint(g: CanvasRenderingContext2D, sheet: Sheet, scale: number): void {
  g.setTransform(scale, 0, 0, scale, 0, 0);
  for (const o of sheet.ops) {
    if (o.k === "line") {
      g.strokeStyle = o.stroke; g.lineWidth = o.sw ?? 0.6;
      g.beginPath(); g.moveTo(o.x1, o.y1); g.lineTo(o.x2, o.y2); g.stroke();
    } else if (o.k === "rect") {
      const w = Math.max(0, o.w), h = Math.max(0, o.h), r = Math.min(o.r ?? 0, w / 2, h / 2);
      g.beginPath();
      if (r > 0 && typeof g.roundRect === "function") g.roundRect(o.x, o.y, w, h, r); else g.rect(o.x, o.y, w, h);
      if (o.fill) { g.fillStyle = o.fill; g.fill(); }
      if (o.stroke) { g.strokeStyle = o.stroke; g.lineWidth = o.sw ?? 0.6; g.setLineDash(o.dash ? [2.5, 2] : []); g.stroke(); g.setLineDash([]); }
    } else {
      g.font = `${o.weight ?? 400} ${o.size}px ${FONT}`; g.fillStyle = o.fill; g.textBaseline = "alphabetic";
      // "start" would follow the direction of the page around it, which the layout has not asked about.
      g.textAlign = o.at === "middle" ? "center" : o.at === "end" ? "right" : "left";
      g.fillText(o.s, o.x, o.y);
    }
  }
}

/** The page as a PNG. Rejects when this engine cannot make one. */
export function pngOf(sheet: Sheet): Promise<Blob> {
  return new Promise((done, fail) => {
    const scale = pictureScale(sheet), c = document.createElement("canvas");
    c.width = Math.round(sheet.w * scale); c.height = Math.round(sheet.h * scale);
    const g = c.getContext("2d");
    if (!g) { fail(new Error("no 2D canvas")); return; }
    paint(g, sheet, scale);
    c.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png");
  });
}
