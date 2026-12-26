// What every kind of diagram is drawn with: words set in lines of a known width, and arrows. There is no page to measure with
// (a file is made without one), so letters are counted by their usual width, a little on the wide side. Every colour is the ink
// of the page it stands on; the preview gives the parts Mini's own colours by their class (rich.css). Pure.
import { el, type El } from "../el";

export const FONT = 13, LINE = 17;
export interface Drawing { svg: El; w: number; h: number; /** The diagram in words, for a screen reader and wherever pictures don't go. */ says: string[]; /** "Flow chart". */ kind: string; /** Something of it that is not drawn. */ left?: string }

/** Room a letter takes, as a share of the type's size. */
const room = (c: string): number => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]|\p{Extended_Pictographic}/u.test(c) ? 1.05 : /[ijl.,:;'|!()[\]]/.test(c) ? 0.31 : /[ftrI \-/]/.test(c) ? 0.37 : /[mwMW@%]/.test(c) ? 0.88 : /[A-Z]/.test(c) ? 0.68 : 0.57);
export const wide = (s: string, size = FONT): number => { let w = 0; for (const c of s) w += room(c); return w * size; };

/** A label as written ("<br/>", "**bold**", quoted) as its lines, none wider than `most` where its words allow. */
export function linesOf(raw: string, most = 190): string[] {
  const text = raw.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/^`([\s\S]*)`$/, "$1").replace(/#(\w+);/g, (all, n: string) => (/^\d+$/.test(n) ? String.fromCodePoint(Math.min(0x10ffff, Number(n))) : { quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ", semi: ";", colon: ":" }[n] ?? all)).replace(/\*\*|__/g, "").replace(/<\/?(?:b|i|em|strong|u|small|sub|sup)>/gi, "");
  return text.split(/<br\s*\/?>|\\n|\n/i).flatMap((l) => {
    const out: string[] = [];
    let now = "";
    for (const word of l.trim().split(/\s+/)) {
      if (now && wide(`${now} ${word}`) > most) { out.push(now); now = ""; }
      now = now ? `${now} ${word}` : word;
      while (wide(now) > most * 1.25) { let n = now.length; while (n > 1 && wide(now.slice(0, n)) > most) n--; out.push(now.slice(0, n)); now = now.slice(n); }
    }
    return [...out, now];
  });
}
export const plainOf = (raw: string): string => linesOf(raw, Infinity).join(" ").trim();
export const widest = (lines: readonly string[], size = FONT): number => Math.max(0, ...lines.map((l) => wide(l, size)));

const n = (v: number): number => Math.round(v * 10) / 10;
/** Lines of words around the point `x`,`y`. */
export function words(lines: readonly string[], x: number, y: number, a: El["a"] = {}): El {
  const top = y - ((lines.length - 1) * LINE) / 2 + FONT * 0.35;
  return el("text", { "text-anchor": "middle", fill: "currentColor", "font-size": FONT, ...a }, ...lines.map((l, i) => el("tspan", { x: n(x), y: n(top + i * LINE) }, l)));
}
export const path = (d: string, a: El["a"] = {}): El => el("path", { d, fill: "none", stroke: "currentColor", ...a });
export const pt = (x: number, y: number): string => `${n(x)} ${n(y)}`;
export const rect = (x: number, y: number, w: number, h: number, a: El["a"] = {}): El => el("rect", { x: n(x), y: n(y), width: n(w), height: n(h), fill: "none", stroke: "currentColor", ...a });

export type Head = "arrow" | "open" | "dot" | "cross" | "none";
/** The end of a line at `x`,`y`, going the way `dx`,`dy` (one of the four sides). */
export function head(kind: Head, x: number, y: number, dx: number, dy: number): El[] {
  const at = (back: number, side: number) => pt(x - dx * back - dy * side, y - dy * back + dx * side);
  if (kind === "arrow") return [path(`M${at(0, 0)}L${at(8, 4.2)}L${at(6.4, 0)}L${at(8, -4.2)}Z`, { class: "dg-head", fill: "currentColor", "stroke-linejoin": "round" })];
  if (kind === "open") return [path(`M${at(7, 4.5)}L${at(0, 0)}L${at(7, -4.5)}`, { class: "dg-line" })];
  if (kind === "dot") return [el("circle", { cx: n(x - dx * 4), cy: n(y - dy * 4), r: 4, class: "dg-head", fill: "currentColor" })];
  if (kind === "cross") return [path(`M${at(9, 4)}L${at(1, -4)}M${at(9, -4)}L${at(1, 4)}`, { class: "dg-line", "stroke-width": 1.6 })];
  return [];
}
/** How far a line stops before its end's point. */
export const headRoom = (kind: Head): number => (kind === "arrow" ? 6 : kind === "dot" ? 8 : kind === "cross" ? 5 : 0);

export function sheet(kind: string, says: string[], w: number, h: number, parts: El[], left?: string): Drawing {
  const W = Math.ceil(w), H = Math.ceil(h), said = says.map((l) => l.replace(/([.?!:…])\.$/, "$1"));
  // Past this share of its size words are too small to read: a wide one scrolls instead.
  const svg = el("svg", { xmlns: "http://www.w3.org/2000/svg", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `${kind}. ${said.slice(0, 40).join(" ")}`, class: "dg", style: `max-width:100%;min-width:${Math.min(W, Math.round(W * 0.72))}px;height:auto`, "font-family": "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif", "stroke-width": 1.2 }, ...parts);
  return { svg, w: W, h: H, says: said, kind, ...(left ? { left } : {}) };
}
