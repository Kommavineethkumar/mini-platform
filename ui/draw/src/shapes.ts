// The one door a drawing comes in by. A model writes shapes as SVG text; this reads them into a small tree of plain shapes and writes
// them out again from that tree. Nothing of the text itself is ever passed on: an element, an attribute or a value that is not on the
// lists below is dropped or refused, so a drawing cannot run a script, load anything, link anywhere or carry a style.
//
// Colours are tone names (`light`, `deep`…), never values: the palette of the drawing says what each is (tones.ts for an app's icon,
// pictures.ts for a picture inside an app), so a drawing always holds together and always follows light and dark.
// Pure: no DOM.

export interface Shape { tag: string; attrs: Readonly<Record<string, string>>; children: readonly Shape[] }
export type Read = { ok: true; shapes: Shape[]; bytes: number } | { ok: false; problems: string[] };

export const SHAPE_LIMITS = { bytes: 6000, shapes: 40, depth: 4, path: 1500 } as const;

const DRAWN = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const GRADIENTS = new Set(["linearGradient", "radialGradient"]);
const HOLDERS = new Set(["g", "defs", ...GRADIENTS]);
export const isDrawn = (s: Shape): boolean => DRAWN.has(s.tag);

const NUM = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?";
const NUMBER = new RegExp(`^${NUM}$`, "i");
const LENGTH = new RegExp(`^${NUM}%?$`, "i");
const NUMBERS = new RegExp(`^${NUM}(?:[\\s,]*${NUM})*$`, "i");
const PATH = /^[MmLlHhVvCcSsQqTtAaZz\d\s,.+\-eE]+$/;
const TRANSFORM = new RegExp(`^(?:\\s*(?:translate|rotate|scale)\\(\\s*${NUM}(?:[\\s,]+${NUM}){0,2}\\s*\\)[\\s,]*){1,4}$`, "i");
const LOCAL = /^url\(\s*['"]?#([\w-]{1,40})['"]?\s*\)$/;
const ID = /^[\w-]{1,40}$/;
const SHARE = /^(?:0|1|0?\.\d+|1\.0+|0\.0+)$/;

const GEOMETRY: Readonly<Record<string, readonly string[]>> = {
  rect: ["x", "y", "width", "height", "rx", "ry"], circle: ["cx", "cy", "r"], ellipse: ["cx", "cy", "rx", "ry"], line: ["x1", "y1", "x2", "y2"],
  linearGradient: ["x1", "y1", "x2", "y2"], radialGradient: ["cx", "cy", "r", "fx", "fy"], path: [], polyline: [], polygon: [], g: [], defs: [], stop: [],
};
/** Harmless things models add out of habit. Left out without a word. */
const HABITS = new Set(["xmlns", "xmlns:xlink", "viewBox", "width", "height", "version", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "clip-rule", "shape-rendering", "vector-effect", "role", "aria-hidden", "aria-label", "data-name", "id", "class", "focusable"]);

const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Every number in `text`, with at most two decimals. */
const short = (text: string): string => text.replace(new RegExp(NUM, "gi"), (n, at: number) => {
  const v = String(Math.round(Number(n) * 100) / 100);
  // `1-2` and `1.5.5` are two numbers with nothing between them: keep them apart once they are rewritten.
  return at > 0 && /[\d.]/.test(text[at - 1]) && !v.startsWith("-") ? ` ${v}` : v;
}).trim();

/** What is wrong with `text` as a drawing in `tones`, or its shapes. `paints` are ready-made fills beside the tones. */
export function readShapes(text: string, tones: readonly string[], paints: readonly string[] = []): Read {
  const problems: string[] = [];
  const say = (line: string) => { if (problems.length < 12 && !problems.includes(line)) problems.push(line); };
  const source = text.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<title>[^<]*<\/title>|<desc>[^<]*<\/desc>/g, "").trim();
  const bytes = source.length; // what is allowed below is plain ASCII, and Mini's worker has no TextEncoder
  if (bytes > SHAPE_LIMITS.bytes) return { ok: false, problems: [`It is ${bytes} bytes of shapes; the most is ${SHAPE_LIMITS.bytes}. Use fewer, simpler shapes.`] };
  const left = source.replace(TAG, "").trim();
  if (left) return { ok: false, problems: [`This is not a shape: "${left.slice(0, 40)}". Write only shape elements, each closed, with every value in quotes.`] };

  type Open = { tag: string; attrs: Record<string, string>; children: Shape[] };
  const root: Open = { tag: "g", attrs: {}, children: [] };
  const open: Open[] = [root];
  /** Closing tags of elements that were left out, or of a wrapping <svg>, whose contents are read as if it were not there. */
  const skipped: string[] = [];
  const ids = new Set<string>(), used = new Set<string>();
  let count = 0;

  for (const [, closing, raw, attributes, self] of source.matchAll(TAG)) {
    const tag = raw.replace(/^svg:/, "");
    if (closing) {
      if (skipped.at(-1) === tag) { skipped.pop(); continue; }
      if (open.length < 2 || open.at(-1)?.tag !== tag) { say(`</${tag}> closes nothing.`); continue; }
      const done = open.pop() as Open;
      open.at(-1)?.children.push(done);
      continue;
    }
    if (tag === "svg") { if (!self) skipped.push(tag); continue; }
    if (!DRAWN.has(tag) && !HOLDERS.has(tag) && tag !== "stop") {
      say(`<${tag.slice(0, 20)}> is not allowed. Use only g, path, rect, circle, ellipse, line, polyline, polygon and gradients.`);
      if (!self) skipped.push(tag);
      continue;
    }
    const parent = open.at(-1)?.tag ?? "g";
    if (tag === "stop" ? !GRADIENTS.has(parent) : GRADIENTS.has(parent)) say(`<${tag}> cannot be inside <${parent}>.`);
    if (DRAWN.has(tag) && ++count > SHAPE_LIMITS.shapes) say(`More than ${SHAPE_LIMITS.shapes} shapes. Use fewer, bigger ones.`);
    const attrs = readAttrs(tag, attributes, tones, paints, say, ids, used);
    const made: Open = { tag, attrs, children: [] };
    if (self) { open.at(-1)?.children.push(made); continue; }
    if (open.length > SHAPE_LIMITS.depth) say(`Groups are nested more than ${SHAPE_LIMITS.depth} deep.`);
    open.push(made);
  }
  if (open.length > 1) say(`<${open.at(-1)?.tag}> is not closed.`);
  for (const id of used) if (!ids.has(id)) say(`Something is filled with "#${id}", which no gradient defines.`);
  if (count === 0) say("There is no shape in it.");
  const shapes = root.children.map((s) => painted(s, false, false, say));
  return problems.length ? { ok: false, problems } : { ok: true, shapes, bytes };
}

/** A shape nobody gave a colour is black in SVG. One with only a stroke is meant to be a line, so it says `none`; one with neither is a mistake. */
function painted(s: Shape, fill: boolean, stroke: boolean, say: (line: string) => void): Shape {
  if (s.tag === "defs" || GRADIENTS.has(s.tag)) return s;
  const f = fill || s.attrs.fill !== undefined, k = stroke || (s.attrs.stroke !== undefined && s.attrs.stroke !== "none");
  if (s.children.length) return { ...s, children: s.children.map((c) => painted(c, f, k, say)) };
  if (!DRAWN.has(s.tag) || f) return s;
  if (!k) say(`A <${s.tag}> has no fill and no stroke. Give it a colour.`);
  return { ...s, attrs: { ...s.attrs, fill: "none" } };
}

function readAttrs(tag: string, text: string, tones: readonly string[], paints: readonly string[], say: (line: string) => void, ids: Set<string>, used: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  const geometry = GEOMETRY[tag] ?? [];
  const wrong = (name: string, value: string, want: string) => say(`${name}="${value.slice(0, 40)}" on <${tag}> is not ${want}.`);
  const colour = (name: string, value: string, more: readonly string[] = []) => {
    if (value === "none" || tones.includes(value) || more.includes(value)) { out[name] = value; return; }
    const local = LOCAL.exec(value);
    if (local && name !== "stop-color") { used.add(local[1]); out[name] = `url(#${local[1]})`; return; }
    wrong(name, value, `a colour of this drawing. Use one of ${[...tones, ...more].join(", ")} or none`);
  };
  for (const m of text.matchAll(ATTR)) {
    const name = m[1], value = (m[2] ?? m[3] ?? "").trim();
    if (geometry.includes(name)) { if (LENGTH.test(value)) out[name] = short(value); else wrong(name, value, "a number"); }
    else if (name === "d" && tag === "path") { if (value.length <= SHAPE_LIMITS.path && /^[Mm]/.test(value) && PATH.test(value)) out.d = value; else wrong("d", value, `a path of at most ${SHAPE_LIMITS.path} characters that starts with M`); }
    else if (name === "points" && (tag === "polyline" || tag === "polygon")) { if (NUMBERS.test(value)) out.points = short(value); else wrong(name, value, "a list of numbers"); }
    else if (name === "fill" || name === "stroke") colour(name, value, name === "fill" ? paints : []);
    else if (name === "stop-color" && tag === "stop") colour(name, value);
    else if (name === "offset" && tag === "stop") { if (LENGTH.test(value)) out.offset = value; else wrong(name, value, "a number"); }
    else if (name === "stroke-width") { if (NUMBER.test(value) && Number(value) >= 0) out[name] = short(value); else wrong(name, value, "a width"); }
    else if (name === "opacity" || name === "fill-opacity" || name === "stroke-opacity" || name === "stop-opacity") { if (SHARE.test(value)) out[name] = String(Number(value)); else wrong(name, value, "a number from 0 to 1"); }
    else if (name === "fill-rule") { if (value === "evenodd" || value === "nonzero") out[name] = value; }
    else if (name === "transform") { if (TRANSFORM.test(value)) out.transform = value.replace(/\s+/g, " "); else wrong(name, value, "made of translate, rotate and scale"); }
    else if (name === "gradientUnits" && GRADIENTS.has(tag)) { if (value === "userSpaceOnUse" || value === "objectBoundingBox") out[name] = value; }
    else if (name === "id" && GRADIENTS.has(tag)) {
      if (!ID.test(value)) wrong(name, value, "a plain name");
      else if (ids.has(value)) say(`The name "${value}" is used twice.`);
      else { ids.add(value); out.id = value; }
    } else if (!HABITS.has(name)) say(`${name.slice(0, 24)} is not allowed on <${tag}>.`);
  }
  if (GRADIENTS.has(tag) && !out.id) say(`A <${tag}> needs an id.`);
  return out;
}

const quoted = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * The shapes as SVG text. `paint` says what each tone is written as; `prefix` goes before every id, so two drawings on one page cannot
 * reach each other's gradients. Line ends and corners are always round, as Mini's own are.
 */
export function writeShapes(shapes: readonly Shape[], paint: (tone: string) => string, prefix = ""): string {
  const value = (name: string, v: string): string => {
    if (name === "id") return prefix + v;
    if (name !== "fill" && name !== "stroke" && name !== "stop-color") return v;
    const local = LOCAL.exec(v);
    return local ? `url(#${prefix}${local[1]})` : v === "none" ? v : paint(v);
  };
  const one = (s: Shape): string => {
    const attrs = Object.entries(s.attrs).map(([k, v]) => ` ${k}="${quoted(value(k, v))}"`).join("");
    const round = s.attrs.stroke && s.attrs.stroke !== "none" ? ' stroke-linecap="round" stroke-linejoin="round"' : "";
    return s.children.length ? `<${s.tag}${attrs}${round}>${s.children.map(one).join("")}</${s.tag}>` : `<${s.tag}${attrs}${round}/>`;
  };
  return shapes.map(one).join("");
}

/** Every shape of a drawing, holders included, outside in. */
export function* everyShape(shapes: readonly Shape[]): Generator<Shape> {
  for (const s of shapes) { yield s; yield* everyShape(s.children); }
}
