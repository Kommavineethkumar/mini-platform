// An object that is made for one piece of work, when none of the catalog's fits. It is a short list of shapes in the kit's own colours;
// light, shade and the shadow on the floor are added here, so that it looks like the catalog's objects. The picture is 180 by 92.
import { num } from "./amounts";
import { esc } from "./art";
import { CATALOG, type ValueSpec } from "./catalog";
import { C } from "./palette";

export const MADE_COLORS = {
  sun: C.sun, orange: C.orange, tom: C.tom, rose: C.rose, sky: C.sky, blue: C.blue, leaf: C.leaf, grape: C.grape, ink: C.ink, white: "#ffffff", silver: C.silverDark, cream: C.lit,
} as const;
export type MadeColor = keyof typeof MADE_COLORS;
export const MADE_FACES = ["blue", "sun", "leaf", "rose", "sky", "tom", "grape", "ink"] as const;
export type MadeFace = (typeof MADE_FACES)[number];
type Pt = [x: number, y: number];
export type MadeShape =
  | ["box", x: number, y: number, w: number, h: number, color: MadeColor, round?: number]
  | ["circle", x: number, y: number, r: number, color: MadeColor]
  | ["oval", x: number, y: number, rx: number, ry: number, color: MadeColor]
  | ["line", points: Pt[], color: MadeColor, width: number]
  | ["shape", points: Pt[], color: MadeColor]
  | ["word", x: number, y: number, size: number, color: MadeColor, text: string];
/** The one part that shows a real value: a box that fills from below (0 to 100), or shapes that light up one by one. Shapes are counted from 1. */
export type MadeMoves = { as: "fill"; shape: number; about: string } | { as: "count"; shapes: number[]; about: string };
export interface MadeObject {
  name: string;
  /** What it stands for. */
  for: string;
  /** The colour behind it. */
  face: MadeFace;
  shapes: MadeShape[];
  moves?: MadeMoves;
}
export const MADE = { board: 12, kit: 24, shapes: 16, points: 12, for: 80, about: 60, word: 6 } as const;

/** What each shape is made of, in the words that the guide and the check use. */
export const SHAPES: Readonly<Record<MadeShape[0], string>> = {
  box: "x, y, w, h, color, round (0 to 20, may be left out)", circle: "x, y, r, color", oval: "x, y, rx, ry, color",
  line: `points (2 to ${MADE.points}), color, width (2 to 10)`, shape: `points (3 to ${MADE.points}), color`, word: `x (its middle), y (its foot), size (10 to 30), color, text (up to ${MADE.word} characters)`,
};
/** Where the colour stands in each. */
export const COLOR_AT: Readonly<Record<string, number>> = { box: 5, circle: 4, oval: 5, line: 2, shape: 2, word: 4 };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const within = (v: unknown, least: number, most: number): v is number => typeof v === "number" && v >= least && v <= most;
const isPts = (v: unknown, least: number): boolean => Array.isArray(v) && v.length >= least && v.length <= MADE.points && v.every((p) => Array.isArray(p) && p.length === 2 && within(p[0], 0, 180) && within(p[1], 0, 92));
/** Words on one line: an agent reads these among its instructions, so nothing in them may start a new one. */
export const isLine = (v: unknown, most: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= most && !/[\p{Cc}\u2028\u2029]/u.test(v);
const NAME = /^[a-z][a-z-]{1,19}$/;
const choice = (words: readonly string[]): string => `Use one of: ${words.join(", ")}.`;

const FITS: Readonly<Record<string, (s: unknown[]) => boolean>> = {
  box: ([, x, y, w, h, , r]) => within(x, 0, 179) && within(y, 0, 91) && within(w, 1, 180 - x) && within(h, 1, 92 - y) && (r === undefined || within(r, 0, 20)),
  circle: ([, x, y, r]) => within(r, 1, 46) && within(x, r, 180 - r) && within(y, r, 92 - r),
  oval: ([, x, y, rx, ry]) => within(rx, 1, 90) && within(ry, 1, 46) && within(x, rx, 180 - rx) && within(y, ry, 92 - ry),
  line: ([, p, , w]) => isPts(p, 2) && within(w, 2, 10),
  shape: ([, p]) => isPts(p, 3),
  word: ([, x, y, size, , t]) => within(x, 0, 180) && within(y, 8, 92) && within(size, 10, 30) && typeof t === "string" && t.length > 0 && t.length <= MADE.word,
};
const LONGEST: Readonly<Record<string, number>> = { box: 7, circle: 5, oval: 6, line: 4, shape: 3, word: 6 };

/** Why a new object cannot have this name, or nothing. One that is kept already is not asked: a later Mini may bring a ready object of the same name, and then the made one goes on standing for itself. */
export const nameTaken = (name: unknown): string | undefined => (typeof name === "string" && Object.hasOwn(CATALOG, name) ? `The object "${name}" has the name of a ready object. Use that one, or choose another name.` : undefined);
/** What is wrong with one made object, in sentences an agent can act on. */
export function checkMade(o: unknown): string[] {
  if (!isObj(o)) return ['A made object must look like {"name": "kettle", "for": "...", "face": "sky", "shapes": []}.'];
  const out: string[] = [], where = `The object "${typeof o.name === "string" ? o.name.slice(0, 24) : "?"}"`, say = (s: string): void => { out.push(`${where} ${s}`); };
  if (typeof o.name !== "string" || !NAME.test(o.name)) say("needs a name of 2 to 20 small letters, with no spaces.");
  if (!isLine(o.for, MADE.for)) say(`needs "for": what it stands for, on one line of up to ${MADE.for} characters.`);
  if (!MADE_FACES.includes(o.face as MadeFace)) say(`has the face "${o.face}". ${choice(MADE_FACES)}`);
  for (const k of Object.keys(o)) if (!["name", "for", "face", "shapes", "moves"].includes(k)) say(`has "${k}", which isn't used here.`);
  const shapes = o.shapes;
  if (!Array.isArray(shapes) || shapes.length < 2 || shapes.length > MADE.shapes) { say(`needs 2 to ${MADE.shapes} shapes.`); return out; }
  shapes.forEach((s: unknown, i) => {
    const kind = Array.isArray(s) ? s[0] : undefined;
    if (!Array.isArray(s) || typeof kind !== "string" || !Object.hasOwn(SHAPES, kind)) { say(`shape ${i + 1} must be a list that starts with one of: ${Object.keys(SHAPES).join(", ")}.`); return; }
    const color = s[COLOR_AT[kind]];
    if (typeof color !== "string" || !Object.hasOwn(MADE_COLORS, color)) say(`shape ${i + 1} (${kind}) has the color "${color}". ${choice(Object.keys(MADE_COLORS))}`);
    if (s.length > LONGEST[kind] || !FITS[kind](s)) say(`shape ${i + 1} (${kind}) needs ${SHAPES[kind as MadeShape[0]]}, all inside 180 by 92.`);
  });
  const m = o.moves;
  if (m === undefined) return out;
  const one = (n: unknown): n is number => Number.isInteger(n) && within(n, 1, shapes.length);
  if (!isObj(m) || (m.as !== "fill" && m.as !== "count")) { say('has "moves" that is not {"as": "fill", "shape": 2, "about": "..."} or {"as": "count", "shapes": [2, 3], "about": "..."}.'); return out; }
  if (m.as === "fill" && !(one(m.shape) && Array.isArray(shapes[m.shape - 1]) && shapes[m.shape - 1][0] === "box")) say('fills, so "shape" must be the number of a box, counted from 1.');
  if (m.as === "count" && !(Array.isArray(m.shapes) && m.shapes.length >= 2 && m.shapes.every(one) && new Set(m.shapes).size === m.shapes.length)) say('counts, so "shapes" must be the numbers of the shapes that light up one by one, counted from 1.');
  if (!isLine(m.about, MADE.about)) say(`needs "about" in "moves": what the value means, on one line of up to ${MADE.about} characters.`);
  for (const k of Object.keys(m)) if (!["as", "about", m.as === "fill" ? "shape" : "shapes"].includes(k)) say(`has "${k}" in "moves", which isn't used here.`);
  return out;
}
/** Whether it can be drawn as it is. */
export const isMade = (o: unknown): o is MadeObject => checkMade(o).length === 0;
/** A list of them, with no name used twice. */
export function checkMades(list: unknown, most: number): string[] {
  if (!Array.isArray(list)) return ["The objects must be a list."];
  const out = list.length > most ? [`There are ${list.length} made objects. Keep it to ${most}.`] : [], names = list.map((o) => (isObj(o) ? o.name : undefined));
  for (const n of new Set(names.filter((n, i) => typeof n === "string" && names.indexOf(n) !== i))) out.push(`The object "${n}" is there twice.`);
  return [...out, ...list.slice(0, most).flatMap(checkMade)];
}

/** What a card may say beside the name of a made object. */
export const madeValues = (o: MadeObject): Record<string, ValueSpec> => (o.moves ? { value: { type: `0-${o.moves.as === "fill" ? 100 : o.moves.shapes.length}`, about: o.moves.about, required: false } } : {});

const n2 = (n: number): number => Number(n.toFixed(2));
const shade = ' fill="#000" opacity=".12"';
/** How far the shapes reach: left, right and foot. */
function reach(shapes: readonly MadeShape[]): [number, number, number] {
  const xs: number[] = [], ys: number[] = [];
  for (const s of shapes) {
    if (s[0] === "box") { xs.push(s[1], s[1] + s[3]); ys.push(s[2] + s[4]); }
    else if (s[0] === "circle") { xs.push(s[1] - s[3], s[1] + s[3]); ys.push(s[2] + s[3]); }
    else if (s[0] === "oval") { xs.push(s[1] - s[3], s[1] + s[3]); ys.push(s[2] + s[4]); }
    else if (s[0] !== "word") for (const [x, y] of s[1]) { xs.push(x); ys.push(y); }
  }
  return xs.length ? [Math.min(...xs), Math.max(...xs), Math.max(...ys)] : [50, 130, 84];
}

/** The picture of a made object that `isMade`, as SVG text in a box of 180 by 92, or 88 by 92 when `square`. */
export function drawMade(o: MadeObject, value?: unknown, square = false): string {
  const m = o.moves, [left, right, foot] = reach(o.shapes);
  const lit = !m ? 0 : m.as === "fill" ? num(value, 60, 0, 100) : num(value, Math.ceil(m.shapes.length / 2), 0, m.shapes.length);
  const way = (pts: readonly Pt[]): string => `M${pts.map((p) => p.join(" ")).join("L")}`;
  const out = [`<ellipse cx="${n2((left + right) / 2 + 5)}" cy="${n2(Math.min(88, foot))}" rx="${n2((right - left) / 2)}" ry="4.5" fill="#000" opacity=".18"/>`];
  o.shapes.forEach((s, i) => {
    const order = m?.as === "count" ? m.shapes.indexOf(i + 1) : -1, dim = order >= 0 && order >= lit ? ' opacity=".28"' : "", fill = ` fill="${MADE_COLORS[s[COLOR_AT[s[0]]] as MadeColor]}"`;
    if (s[0] === "box") {
      const [, x, y0, w, h0, color, round = 3] = s;
      let y = y0, h = h0, r = Math.min(round, w / 2, h / 2);
      if (m?.as === "fill" && m.shape === i + 1) {
        out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#000" opacity=".16"/>`);
        h = n2(h0 * Math.max(0.04, lit / 100)); y = n2(y0 + h0 - h); r = n2(Math.min(r, h / 2));
      }
      const side = n2(w * 0.3 - r), light = w > 9 && h > 7 && side >= 0 && color !== "ink";
      out.push(`<g${dim}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"${fill}/>${light ? `<path d="M${n2(x + w * 0.7)} ${y}h${side}a${r} ${r} 0 0 1 ${r} ${r}v${n2(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${-side}z"${shade}/>` : ""}</g>`);
    } else if (s[0] === "circle") {
      const [, x, y, r, color] = s;
      out.push(`<g${dim}><circle cx="${x}" cy="${y}" r="${r}"${fill}/>${r > 6 && color !== "ink" ? `<path d="M${x} ${n2(y - r)}a${r} ${r} 0 0 1 0 ${2 * r}q${n2(r * 0.7)} ${-r} 0 ${-2 * r}z"${shade}/>` : ""}</g>`);
    } else if (s[0] === "oval") out.push(`<ellipse cx="${s[1]}" cy="${s[2]}" rx="${s[3]}" ry="${s[4]}"${fill}${dim}/>`);
    else if (s[0] === "line") out.push(`<path d="${way(s[1])}" fill="none" stroke="${MADE_COLORS[s[2]]}" stroke-width="${s[3]}" stroke-linecap="round" stroke-linejoin="round"${dim}/>`);
    else if (s[0] === "shape") out.push(`<path d="${way(s[1])}z"${fill} stroke="${MADE_COLORS[s[2]]}" stroke-width="3" stroke-linejoin="round"${dim}/>`);
    else out.push(`<text x="${s[1]}" y="${s[2]}" text-anchor="middle" font-family="ui-monospace,monospace" font-weight="900" font-size="${s[3]}"${fill}${dim}>${esc(s[5])}</text>`);
  });
  if (!square) return out.join("");
  const z = Math.min(0.92, 78 / Math.max(1, right - left));
  return `<g transform="translate(${n2(44 - ((left + right) / 2) * z)} ${n2(46 - 54 * z)}) scale(${n2(z)})">${out.join("")}</g>`;
}

const SAID: Readonly<Record<string, MadeColor>> = { red: "tom", green: "leaf", purple: "grape", black: "ink", gray: "silver", grey: "silver", yellow: "sun", pink: "rose" };
/** Puts right what can mean only one thing in a list of made objects: colours by their common names, one object that is not in a list, long decimals. */
export function tidyMades(raw: unknown, said: (s: string) => void = () => {}): unknown {
  if (!isObj(raw) && !Array.isArray(raw)) return raw;
  const list = Array.isArray(raw) ? raw : typeof raw.name === "string" ? [raw] : Object.entries(raw).map(([name, o]) => (isObj(o) ? { name, ...o } : o));
  if (list !== raw) said("the made objects were put in a list");
  const color = (c: unknown): unknown => { const w = typeof c === "string" ? c.trim().toLowerCase() : c, now = typeof w === "string" && Object.hasOwn(SAID, w) ? SAID[w] : w; if (now !== c) said(`the color "${c}" was read as "${now}"`); return now; };
  const round = (v: unknown): unknown => (typeof v === "number" ? Number(v.toFixed(1)) : Array.isArray(v) ? v.map(round) : v);
  return list.map((o) => {
    if (!isObj(o)) return o;
    const next: Obj = { ...o };
    if (typeof o.name === "string") next.name = nameOf(o.name);
    if (o.moves === null) delete next.moves;
    const face = color(o.face);
    if (o.face !== undefined) next.face = face;
    if (Array.isArray(o.shapes)) next.shapes = o.shapes.map((s) => {
      if (!Array.isArray(s)) return s;
      const at = COLOR_AT[String(s[0])], shape = s.map(round);
      if (at !== undefined && shape[at] !== undefined) shape[at] = color(shape[at]);
      return shape;
    });
    return next;
  });
}
/** A name as it is written: small letters, with "-" for a space. */
export const nameOf = (name: string): string => name.trim().toLowerCase().replace(/[\s_]+/g, "-");

/** The names of the objects that the cards of a description show. */
export function shown(board: unknown): Set<unknown> {
  const b = isObj(board) ? board : {}, items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const cards = [b.decision, ...items(isObj(b.picture) ? b.picture.parts : undefined), ...items(isObj(b.checks) ? b.checks.items : undefined)];
  return new Set(cards.flatMap((c) => (isObj(c) && isObj(c.object) ? [c.object.is] : [])));
}
/** The description with the objects of `from` that its cards show and that it does not have yet. */
export function adopt<T extends object>(board: T, from: readonly MadeObject[] | undefined): T {
  if (!from?.length) return board;
  const names = shown(board), had = (board as { objects?: unknown }).objects, list: unknown[] = Array.isArray(had) ? had : [];
  const more = from.filter((o) => names.has(o.name) && !list.some((x) => isObj(x) && x.name === o.name));
  return more.length ? { ...board, objects: [...list, ...more] } : board;
}
