// How a code looks: its colours, the shape of its squares and corners, a picture in the middle and words under it, and whether a
// phone can still read it. Pure: one drawing for the view, the worker, the SVG file and the PNG picture.
import { contrastRatio } from "@mini/kit/src/contrast";
import { encodeQr, functionModules, qrBlocks, type QrCode, type QrLevel } from "@mini/kit/src/qr";
import { problem } from "./problem";

export const SHAPES = ["square", "round", "dots"] as const;
export type Shape = (typeof SHAPES)[number];
export const CORNERS = ["square", "round", "circle"] as const;
export type Corners = (typeof CORNERS)[number];
/** Line drawings for the middle, on a square of 24. */
export const SIGNS = {
  wifi: ["M12 20h.01", "M2 8.82a15 15 0 0 1 20 0", "M5 12.859a10 10 0 0 1 14 0", "M8.5 16.429a5 5 0 0 1 7 0"],
  heart: ["M12 20.5C5 15.5 2.5 12 2.5 8.6A5 5 0 0 1 12 6.4a5 5 0 0 1 9.5 2.2c0 3.4-2.5 6.9-9.5 11.9z"],
  star: ["M12 2.8l2.85 5.9 6.4.9-4.65 4.5 1.12 6.4L12 17.45 6.28 20.5l1.12-6.4L2.75 9.6l6.4-.9z"],
  person: ["M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z", "M3.5 21a8.5 8.5 0 0 1 17 0"],
  phone: ["M7 2.5h10a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5z", "M11 18h2"],
  mail: ["M4 5h16a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 5z", "M3 6.5l9 6.5 9-6.5"],
  cup: ["M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z", "M17 10.5h1.5a2.5 2.5 0 0 1 0 5H17", "M8 3v2.5", "M12.5 3v2.5"],
  money: ["M6 4h12", "M6 8.5h12", "M6 13h3a4.5 4.5 0 0 0 0-9", "M6 13l8.5 7.5"],
} as const;
export type Sign = keyof typeof SIGNS;
export const SIGN_NAMES = Object.keys(SIGNS) as Sign[];

/** Everything left out is as a plain code has it: black squares on white. */
export interface Design {
  ink?: string; /** The colour the ink runs into, from the top left to the bottom right. */ inkEnd?: string; paper?: string;
  shape?: Shape; corners?: Corners; sign?: Sign; /** A small picture as a data address; it stands in place of the sign. */ picture?: string;
  /** Under the code, on a band. */ words?: string;
}
export const BLACK = "#000000", WHITE = "#ffffff"; // style-ok: the ink and paper of a printed code, not Mini's own colours
export const WORDS_MAX = 28;
/** A picture is made small before it is kept, so that a list of many codes stays quick. */
export const PICTURE_MAX = 32_000;

const COLOUR = /^#[\da-f]{6}$/i, PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z\d+/]+=*$/;
/** What came in as a design, checked and without what a plain code has anyway. Undefined when nothing is left. */
export function designOf(given: unknown): Design | undefined {
  if (given === undefined || given === null) return undefined;
  if (typeof given !== "object") throw problem("Give the design as its parts: ink, paper, shape, corners, sign and words.");
  const d = given as Record<string, unknown>, out: Design = {};
  for (const k of ["ink", "inkEnd", "paper"] as const) {
    const v = d[k];
    if (v === undefined || v === "") continue;
    if (typeof v !== "string" || !COLOUR.test(v)) throw problem(`Give ${k} as a colour with six figures, like #1d4ed8.`); // style-ok: an example for the person
    out[k] = v.toLowerCase();
  }
  if (out.inkEnd === (out.ink ?? BLACK)) delete out.inkEnd;
  if (out.ink === BLACK) delete out.ink;
  if (out.paper === WHITE) delete out.paper;
  if (d.shape !== undefined && !SHAPES.includes(d.shape as Shape)) throw problem(`Choose one of these shapes: ${SHAPES.join(", ")}.`);
  if (d.corners !== undefined && !CORNERS.includes(d.corners as Corners)) throw problem(`Choose one of these corners: ${CORNERS.join(", ")}.`);
  if (d.shape && d.shape !== "square") out.shape = d.shape as Shape;
  if (d.corners && d.corners !== "square") out.corners = d.corners as Corners;
  if (d.picture) {
    if (typeof d.picture !== "string" || !PICTURE.test(d.picture)) throw problem("The picture in the middle must be a PNG, JPEG or WebP picture.");
    if (d.picture.length > PICTURE_MAX) throw problem("That picture is too large for the middle of a code. Choose a smaller one.");
    out.picture = d.picture;
  } else if (d.sign !== undefined) {
    if (!SIGN_NAMES.includes(d.sign as Sign)) throw problem(`Choose one of these signs: ${SIGN_NAMES.join(", ")}.`);
    out.sign = d.sign as Sign;
  }
  const words = typeof d.words === "string" ? d.words.replace(/\s+/g, " ").trim() : "";
  if ([...words].length > WORDS_MAX) throw problem(`Keep the words under the code to ${WORDS_MAX} characters.`);
  if (words) out.words = words;
  return Object.keys(out).length ? out : undefined;
}

// ---------------------------------------------------------------- the code itself

/** The part of what a block bears that a picture may use up. The rest is for a scratch, a fold or a bad camera. */
const SPENT = 0.5;
const START = 0.14, WIDEST = 0.22;
/** From version 7 on there is a mark in the very middle that some scanners steer by, so nothing may stand on it. */
const MIDDLE_FREE = 6;
export interface Styled { qr: QrCode; /** Squares from side to side that the middle leaves free; 0 without a picture. */ hole: number }

/** Which stored codeword each square carries, or -1. */
function carriers(version: number): number[][] {
  const fixed = functionModules(version), size = fixed.length, out = fixed.map((row) => row.map(() => -1));
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step, row = out[y];
      if (row && !fixed[y]?.[x]) row[x] = i++ >> 3;
    }
  }
  return out;
}
const holes = new Map<string, number>();
/** The largest hole in the middle that leaves every block with room to spare; 0 when none is worth it. Worked out once: the code is drawn at every letter. */
export function holeFor(version: number, level: QrLevel): number {
  const known = holes.get(level + version) ?? largestHole(version, level);
  holes.set(level + version, known);
  return known;
}
function largestHole(version: number, level: QrLevel): number {
  const at = carriers(version), size = at.length, { blockOf, bears } = qrBlocks(version, level);
  let best = 0;
  for (let k = 3; k <= size * WIDEST; k += 2) {
    const from = (size - k) / 2, hit = new Set<number>(), spent = new Map<number, number>();
    for (let y = from; y < from + k; y++) for (let x = from; x < from + k; x++) hit.add(at[y]?.[x] ?? -1);
    for (const w of hit) { const b = blockOf[w]; if (b !== undefined) spent.set(b, (spent.get(b) ?? 0) + 1); }
    if (Math.max(0, ...spent.values()) > Math.floor(bears * SPENT)) break;
    best = k;
  }
  return best / size >= START ? best : 0;
}

const TOO_LONG = "There is too much in this code for a picture in the middle. Shorten it, or take the picture away.";
/** The squares for a text with this design. A picture asks for a code that bears more; colours and shapes get one that bears some more where it costs no size. */
export function styledQr(text: string, d: Design | undefined): Styled {
  if (!d) return { qr: encodeQr(text), hole: 0 };
  const codeAt = (level: QrLevel, minVersion?: number): QrCode | null => { try { return encodeQr(text, { level, minVersion }); } catch { return null; } };
  if (!d.sign && !d.picture) {
    const plain = codeAt("L") ?? encodeQr(text);
    for (const level of ["H", "Q", "M"] as const) { const q = codeAt(level); if (q && q.version <= plain.version + 1) return { qr: q, hole: 0 }; }
    return { qr: plain, hole: 0 };
  }
  let best: Styled | null = null, score = 0;
  for (const level of ["H", "Q", "M"] as const) {
    const least = codeAt(level)?.version;
    for (let v = least ?? 99; v <= Math.min(MIDDLE_FREE, (least ?? 0) + 2); v++) {
      const hole = holeFor(v, level), q = hole ? codeAt(level, v) : null;
      if (!q) continue;
      const s = Math.min(hole / q.size, 0.24) - 0.012 * v;
      if (!best || s > score) { best = { qr: q, hole }; score = s; }
    }
  }
  if (!best) throw problem(TOO_LONG, "invalid_input");
  return best;
}

// ---------------------------------------------------------------- can a phone read it?

export interface Reading { state: "good" | "weak" | "bad"; says: string }
const GOOD = 4.5, WEAK = 3;
export function readingOf(d: Design | undefined): Reading {
  const paper = d?.paper ?? WHITE, inks = [d?.ink ?? BLACK, ...(d?.inkEnd ? [d.inkEnd] : [])];
  const least = Math.min(...inks.map((i) => contrastRatio(i, paper)));
  if (inks.some((i) => contrastRatio(i, BLACK) > contrastRatio(paper, BLACK))) return { state: "bad", says: "The squares are lighter than the paper. Many phones cannot read that." };
  if (least < WEAK) return { state: "bad", says: "The two colours are too close. Phones may not find the squares." };
  if (least < GOOD) return { state: "weak", says: "Fine on a screen, but a printed one in poor light may not scan. Darker squares are safer." };
  return { state: "good", says: "Phones can read this." };
}
const mix = (hex: string, to: number, part: number): string => `#${[1, 3, 5].map((i) => Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * (1 - part) + to * part).toString(16).padStart(2, "0")).join("")}`;
/** The same colours, as much darker squares and lighter paper as a phone needs. */
export function mended(d: Design): Design | undefined {
  let { ink = BLACK, inkEnd, paper = WHITE } = d;
  if (contrastRatio(ink, BLACK) > contrastRatio(paper, BLACK)) { [ink, paper] = [paper, ink]; if (inkEnd) inkEnd = undefined; }
  for (let part = 0; part <= 1; part += 0.05) {
    // The squares darken first; paper that is dark itself has to give way too.
    const out = { ...d, ink: mix(ink, 0, part), inkEnd: inkEnd && mix(inkEnd, 0, part), paper: mix(paper, 255, Math.max(0, part - 0.3)) };
    if (readingOf(out).state === "good") return designOf(out);
  }
  return designOf({ ...d, ink: undefined, inkEnd: undefined, paper: undefined });
}

// ---------------------------------------------------------------- the drawing

/** What to paint, in the code's own squares, the first at the back. */
export type Part =
  | { d: string; fill: "ink" | "paper"; what?: "squares" }
  | { line: readonly string[]; x: number; y: number; scale: number; width: number }
  | { words: string; x: number; y: number; size: number }
  | { picture: string; x: number; y: number; size: number; round: number };
export interface Drawing { w: number; h: number; ink: string; inkEnd?: string; paper: string; parts: Part[]; sharp: boolean }

/** The quiet edge a phone needs to find a code, in its own squares. */
export const MARGIN = 4;
const EDGE = 1, BAND = 6.5;
const n = (v: number): string => String(Math.round(v * 1000) / 1000);
/** A box whose four corners are round by as much as each is given: top left, top right, bottom right, bottom left. */
function box(x: number, y: number, w: number, h: number, r: number | readonly [number, number, number, number]): string {
  const [a, b, c, e] = typeof r === "number" ? [r, r, r, r] : r, arc = (q: number, dx: number, dy: number) => (q ? `a${n(q)} ${n(q)} 0 0 1 ${n(dx)} ${n(dy)}` : "");
  return `M${n(x + a)} ${n(y)}H${n(x + w - b)}${arc(b, b, b)}V${n(y + h - c)}${arc(c, -c, c)}H${n(x + e)}${arc(e, -e, -e)}V${n(y + a)}${arc(a, a, -a)}Z`;
}
/** The same box drawn the other way round: a hole in one around it. */
function hollow(x: number, y: number, s: number, r: number): string {
  const arc = (dx: number, dy: number) => (r ? `a${n(r)} ${n(r)} 0 0 0 ${n(dx)} ${n(dy)}` : "");
  return `M${n(x + r)} ${n(y)}${arc(-r, r)}V${n(y + s - r)}${arc(r, r)}H${n(x + s - r)}${arc(r, -r)}V${n(y + r)}${arc(-r, -r)}Z`;
}
const finder = (x: number, y: number, c: Corners): string => {
  const [out, inside, eye] = { square: [0, 0, 0], round: [2.1, 1.2, 0.9], circle: [2.6, 1.6, 1] }[c] as [number, number, number];
  return box(x, y, 7, 7, out) + hollow(x + 1, y + 1, 5, inside) + box(x + 2, y + 2, 3, 3, eye);
};

export function drawingOf({ qr, hole }: Styled, d: Design = {}): Drawing {
  const { size, modules } = qr, shape = d.shape ?? "square", framed = !!d.words, off = MARGIN + (framed ? EDGE : 0), side = size + 2 * off, h = side + (framed ? BAND : 0);
  const from = (size - hole) / 2, corner = (x: number, y: number) => (x < 7 && (y < 7 || y >= size - 7)) || (x >= size - 7 && y < 7);
  const dark = (x: number, y: number) => modules[y]?.[x] === true && !corner(x, y) && !(hole && x >= from && x < from + hole && y >= from && y < from + hole);
  let squares = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!dark(x, y)) continue;
    const X = x + off, Y = y + off;
    if (shape === "dots") { squares += box(X + 0.05, Y + 0.05, 0.9, 0.9, 0.45); continue; }
    if (shape === "round") {
      const up = dark(x, y - 1), down = dark(x, y + 1), left = dark(x - 1, y), right = dark(x + 1, y), r = (a: boolean, b: boolean) => (a || b ? 0 : 0.5);
      squares += box(X, Y, 1, 1, [r(up, left), r(up, right), r(down, right), r(down, left)]);
      continue;
    }
    let w = 1;
    while (dark(x + w, y)) w++;
    squares += `M${X} ${Y}h${w}v1h-${w}z`; x += w - 1;
  }
  const corners = d.corners ?? "square", soft = shape !== "square" || corners !== "square";
  const eyes = finder(off, off, corners) + finder(off + size - 7, off, corners) + finder(off, off + size - 7, corners);
  const parts: Part[] = framed
    ? [{ d: box(0, 0, side, h, soft ? 3 : 0), fill: "ink" }, { d: box(EDGE, EDGE, side - 2 * EDGE, side - 2 * EDGE, soft ? 2.1 : 0), fill: "paper" }]
    : [{ d: box(0, 0, side, h, 0), fill: "paper" }];
  parts.push({ d: squares + eyes, fill: "ink", what: "squares" });
  if (hole && (d.picture || d.sign)) {
    const at = off + from + 0.5, s = hole - 1;
    if (d.picture) parts.push({ picture: d.picture, x: at, y: at, size: s, round: soft ? s * 0.18 : 0 });
    else if (d.sign) parts.push({ line: SIGNS[d.sign], x: at, y: at, scale: s / 24, width: 2.4 });
  }
  if (d.words) {
    // Wide letters take their whole height, most others about half of it.
    const wide = [...d.words].reduce((sum, c) => sum + (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{Extended_Pictographic}]/u.test(c) ? 1.05 : /[A-Z@%MWmw]/.test(c) ? 0.76 : 0.6), 0), size1 = Math.min(3.6, (side - 4) / Math.max(1, wide));
    parts.push({ words: d.words, x: side / 2, y: side + BAND / 2 - EDGE / 2 + size1 * 0.35, size: size1 });
  }
  return { w: side, h, ink: d.ink ?? BLACK, inkEnd: d.inkEnd, paper: d.paper ?? WHITE, parts, sharp: !soft };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const LETTERS = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";
/** The drawing as an SVG document of its own. */
export function drawingSvg(g: Drawing, title: string): string {
  const ink = g.inkEnd ? "url(#ink)" : g.ink;
  const body = g.parts.map((p) => {
    if ("d" in p) return `<path d="${p.d}" fill="${p.fill === "ink" ? ink : g.paper}"/>`;
    if ("line" in p) return `<g transform="translate(${n(p.x)} ${n(p.y)}) scale(${n(p.scale)})" fill="none" stroke="${g.ink}" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round">${p.line.map((d) => `<path d="${d}"/>`).join("")}</g>`;
    if ("words" in p) return `<text x="${n(p.x)}" y="${n(p.y)}" font-size="${n(p.size)}" font-weight="700" font-family="${LETTERS}" text-anchor="middle" fill="${g.paper}">${esc(p.words)}</text>`;
    return `<clipPath id="pic"><path d="${box(p.x, p.y, p.size, p.size, p.round)}"/></clipPath><image href="${p.picture}" x="${n(p.x)}" y="${n(p.y)}" width="${n(p.size)}" height="${n(p.size)}" clip-path="url(#pic)"/>`;
  }).join("");
  const run = g.inkEnd ? `<defs><linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${n(g.w)}" y2="${n(g.h)}"><stop stop-color="${g.ink}"/><stop offset="1" stop-color="${g.inkEnd}"/></linearGradient></defs>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(g.w)} ${n(g.h)}"${g.sharp ? ' shape-rendering="crispEdges"' : ""} role="img"><title>${esc(title)}</title>${run}${body}</svg>`;
}
export const pictureBox = box;
