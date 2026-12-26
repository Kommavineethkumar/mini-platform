// How a card of code is drawn: a file, a folder, the packages from outside, or some lines of a file. The card is a rectangle with one
// more field, `code`, and its words are the shape's own `text`: the first line its name, the next what is said of it, and for lines, the
// code after an empty line. So a person can edit it as any shape, and a build that does not know the field shows the same words.
// One drawing, as SVG text, serves the board and the exports (@mini/boardkit/paint reads it onto a canvas).
import { readSvg } from "@mini/boardkit/paint";
import { isBox, type BoxShape, type Shape } from "../model";
import type { Palette } from "../render";

export const CODE_AS = ["file", "folder", "outside", "lines"] as const;
export interface CodeFace {
  as: (typeof CODE_AS)[number];
  /** The file the map was asked for. */
  main?: true;
  /** What became of it since the map was drawn. */
  now?: "new" | "gone" | "left";
}
/** The `code` of a shape as it may be drawn, or undefined. Someone else's app may have written it. */
export function codeOf(s: Shape | undefined): CodeFace | undefined {
  if (!isBox(s) || s.kind !== "rect") return undefined;
  const c = s.code as Partial<CodeFace> | null | undefined;
  return c && typeof c === "object" && CODE_AS.some((as) => as === c.as) ? (c as CodeFace) : undefined;
}

type Width = (text: string, px: number, weight: number, mono: boolean) => number;
export const HEAD = { x: 14, name: 14, sub: 12 } as const;
/** The code on a card: its size, the height of a line, and where the first stands. */
export const CODE = { size: 12, line: 18, top: 62, foot: 14 } as const;
const MONO = "\"Google Sans Code\", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function cut(text: string, room: number, width: (t: string) => number): string {
  if (width(text) <= room) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (width(`${text.slice(0, mid)}…`) <= room) lo = mid; else hi = mid - 1; }
  return `${text.slice(0, lo).trimEnd()}…`;
}
/** What a card says, from its words. */
export function partsOf(text: string): { name: string; sub: string; code: string[] } {
  const [name = "", sub = "", ...rest] = text.split("\n");
  if (rest[0] === "") rest.shift();
  return { name, sub, code: rest };
}
const COMMENT = /^\s*(\/\/|#(?![!\w]*\[)|\/?\*|<!--|--\s)/;

/** The card as SVG text, its corner at 0, 0. */
export function codeSvg(s: Pick<BoxShape, "w" | "h" | "fill" | "stroke" | "text">, face: CodeFace, pal: Palette, width: Width, said = ""): string {
  const { w, h } = s, { name, sub, code } = partsOf(s.text ?? ""), wash = pal.fills[s.fill].fill, line = pal.fills[s.stroke].stroke, r = face.as === "outside" ? h / 2 : 9, font = esc(pal.font), mono = esc(pal.mono || MONO), room = w - HEAD.x * 2;
  const words = (t: string, x: number, y: number, px: number, fill: string, weight = 400, fixed = false) => `<text x="${x}" y="${y}" font-family="${fixed ? mono : font}" font-size="${px}" font-weight="${weight}" fill="${fill}"${fixed ? " xml:space=\"preserve\"" : ""}>${esc(t)}</text>`;
  const plainW = (px: number, weight: number, fixed = false) => (t: string) => width(t, px, weight, fixed);
  const old = face.now === "gone" || face.now === "left";
  const out = [`<rect x="0" y="0" width="${w}" height="${h}" rx="${r}" fill="${pal.ground}"/>`];
  if (s.fill !== "none") out.push(`<rect x="0" y="0" width="${w}" height="${h}" rx="${r}" fill="${wash}"/>`);
  if (s.stroke !== "none") out.push(`<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${r - 0.5}" fill="none" stroke="${line}" stroke-width="${face.main ? 2 : 1}"${face.main ? "" : ` stroke-opacity="0.6"`}${face.as === "outside" || old ? ` stroke-dasharray="4 3"` : ""}/>`);
  if (face.as === "outside") return `${out.join("")}${words(cut(name, room, plainW(HEAD.sub, 400)), HEAD.x, h / 2 + 4, HEAD.sub, pal.muted)}`;
  // What became of it stands at the right of the name, in words.
  const mark = face.now === "gone" ? "Gone" : face.now === "left" ? "Not joined now" : face.now === "new" ? "New" : said, markW = mark ? width(mark, 11, 600, false) + 14 : 0;
  const alone = !sub && !code.length, y = alone ? h / 2 + 5 : face.as === "lines" ? 25 : h / 2 - 5;
  out.push(words(cut(name, room - markW, plainW(HEAD.name, 600)), HEAD.x, y, HEAD.name, old ? pal.muted : pal.ink, 600));
  if (mark) out.push(`<rect x="${w - HEAD.x - markW + 6}" y="${y - 13}" width="${markW}" height="17" rx="8.5" fill="none" stroke="${face.now === "new" ? pal.accent : pal.muted}" stroke-opacity="0.7"/>`, words(mark, w - HEAD.x - markW + 13, y - 0.5, 11, face.now === "new" ? pal.ink : pal.muted, 600));
  if (sub) out.push(words(cut(sub, room, plainW(HEAD.sub, 400)), HEAD.x, y + 18, HEAD.sub, pal.muted));
  if (code.length) {
    out.push(`<rect x="0" y="${CODE.top - 9}" width="${w}" height="1" fill="${s.stroke === "none" ? pal.muted : line}" fill-opacity="0.25"/>`);
    const fit = Math.max(1, Math.floor((h - CODE.top - CODE.foot + 4) / CODE.line)), all = code.length <= fit, shown = all ? code : code.slice(0, Math.max(0, fit - 1));
    shown.forEach((t, i) => { if (t.trim()) out.push(words(cut(t.replace(/\t/g, "  "), room, plainW(CODE.size, 400, true)), HEAD.x, CODE.top + 13 + i * CODE.line, CODE.size, COMMENT.test(t) ? pal.muted : pal.ink, 400, true)); });
    if (!all) out.push(words(`${code.length - shown.length} more lines`, HEAD.x, CODE.top + 13 + shown.length * CODE.line, HEAD.sub, pal.muted));
  }
  return out.join("");
}

const made = new WeakMap<object, { key: string; paint: (g: CanvasRenderingContext2D) => void }>();
/** Draws the card with its corner at the context's origin. False where this browser can't, and then the plain rectangle is drawn. */
export function drawCode(g: CanvasRenderingContext2D, s: BoxShape, face: CodeFace, pal: Palette, zoom: number, said = ""): boolean {
  if (typeof Path2D === "undefined" || s.w < 40 || s.h < 20) return false;
  const words = zoom >= 0.22, key = [s.w, s.h, s.fill, s.stroke, s.text, said, words, pal.dark, pal.font, pal.ink, face.now, face.main].join("|"), at = s.code as object;
  let m = made.get(at);
  if (m?.key !== key) {
    const width: Width = (t, px, weight, mono) => { g.font = `${weight} ${px}px ${mono ? pal.mono || MONO : pal.font}`; return g.measureText(t).width; };
    const svg = codeSvg(s, face, pal, width, said);
    m = { key, paint: readSvg(words ? svg : svg.replace(/<text[^>]*>[^<]*<\/text>/g, "")) };
    made.set(at, m);
  }
  m.paint(g);
  return true;
}
/** The same for an exported picture. */
export const codeMarkup = (s: BoxShape, face: CodeFace, pal: Palette, width: (text: string, px: number) => number): string =>
  codeSvg(s, face, pal, (t, px, weight, mono) => (mono ? t.length * px * 0.6 : width(t, px) * (weight >= 600 ? 1.06 : 1)));
