// An app's own drawn icon: one to five layers, back to front, on Mini's 64 by 64 canvas, in the tones of one hue (and, for one small
// touch, of a second). What is kept with the app is the drawing in words (`IconArt`); every SVG is written from it by code
// (shapes.ts), so nothing a model wrote is ever used as it came. The rules are those of developer/app-icons.md.
// Pure: no DOM.
import { everyShape, isDrawn, readShapes, type Shape, writeShapes } from "./shapes";
import { rasterise, type Pixels, blank, place } from "./raster";
import { contrastOf, rgbOf, TONES, type Tone, tonesOf, usableHue } from "./tones";

export const ROLES = ["back", "body", "detail", "accent"] as const;
export type Role = (typeof ROLES)[number];
export interface IconLayer { role: Role; shapes: string }
/** A drawn icon as it is kept with the app. */
export interface IconArt { hue: number; hue2?: number; layers: readonly IconLayer[] }

export const ICON_LAYERS_MAX = 5;
export const ICON_SIZE = 64;
/** The grounds Mini shows an icon on (tools/app-icons/ramp.mjs measures against the same two). */
export const GROUNDS = { light: "#ECECF0", dark: "#1C1C1E" } as const; // style-ok: what a drawing is measured against, not Builder's look

/** Tones of the second hue, for one small touch. */
const SECOND = TONES.filter((t) => t !== "white").map((t) => `${t}2`);
/** Ready-made lighting: a face lit from the top left, as every one of Mini's icons is, in the first hue or the second. */
const LIT = { lit: ["light", "mid", "strong"], "lit-deep": ["strong", "deep", "deep"], lit2: ["light2", "mid2", "strong2"] } as const;
const NAMES: readonly string[] = [...TONES, ...SECOND];

const isLit = (s: string): s is keyof typeof LIT => Object.hasOwn(LIT, s);
const litDef = (name: keyof typeof LIT): Shape => ({
  tag: "linearGradient", attrs: { id: name, gradientUnits: "userSpaceOnUse", x1: "22", y1: "5", x2: "38", y2: "58" },
  children: LIT[name].map((tone, i) => ({ tag: "stop", attrs: { offset: ["0", "0.53", "1"][i], "stop-color": tone }, children: [] })),
});
/** The shapes with every ready-made lighting swapped for a gradient of their own. */
function lighted(shapes: readonly Shape[]): Shape[] {
  const used = new Set<keyof typeof LIT>();
  const swap = (s: Shape): Shape => {
    const fill = s.attrs.fill ?? "", lit = isLit(fill);
    if (lit) used.add(fill);
    return { ...s, attrs: lit ? { ...s.attrs, fill: `url(#${fill})` } : s.attrs, children: s.children.map(swap) };
  };
  const all = shapes.map(swap);
  return used.size ? [{ tag: "defs", attrs: {}, children: [...used].map(litDef) }, ...all] : all;
}

/** What each tone is in this icon. */
export function iconColours(art: Pick<IconArt, "hue" | "hue2">): (tone: string) => string {
  const one = tonesOf(art.hue), two = tonesOf(art.hue2 ?? art.hue);
  return (tone) => (tone.endsWith("2") ? two[tone.slice(0, -1) as Tone] : one[tone as Tone]) ?? one.mid;
}

export type IconRead = { ok: true; art: IconArt; shapes: Shape[][] } | { ok: false; problems: string[] };

/** Reads a drawing that a model wrote or that was stored. The kept text is always the one this wrote itself. */
export function readIcon(raw: unknown): IconRead {
  const r = (raw && typeof raw === "object" ? raw : {}) as { hue?: unknown; hue2?: unknown; layers?: unknown };
  const problems: string[] = [], shapes: Shape[][] = [], layers: IconLayer[] = [];
  if (typeof r.hue !== "number" || !Number.isFinite(r.hue)) problems.push("HUE must be a number from 0 to 359.");
  const given = Array.isArray(r.layers) ? r.layers : [];
  if (given.length < 2 || given.length > ICON_LAYERS_MAX) problems.push(`It has ${given.length} layers. An icon has 2 to ${ICON_LAYERS_MAX}, back to front.`);
  given.slice(0, ICON_LAYERS_MAX).forEach((l: unknown, i) => {
    const { role, shapes: text } = (l && typeof l === "object" ? l : {}) as { role?: unknown; shapes?: unknown };
    const known = ROLES.find((x) => x === role);
    if (!known) { problems.push(`Layer ${i + 1} must be one of ${ROLES.join(", ")}.`); return; }
    const read = readShapes(typeof text === "string" ? text : "", NAMES, Object.keys(LIT));
    if (!read.ok) { problems.push(...read.problems.map((p) => `Layer ${i + 1} (${known}): ${p}`)); return; }
    if (new Set([...everyShape(read.shapes)].flatMap((s) => (s.attrs.id ? [s.attrs.id] : []))).has("lit")) { problems.push(`Layer ${i + 1} (${known}): the name "lit" is taken by the ready-made lighting.`); return; }
    shapes.push(lighted(read.shapes));
    layers.push({ role: known, shapes: writeShapes(read.shapes, (t) => t) });
  });
  if (given.length && !problems.length && !layers.some((l) => l.role === "body")) problems.push("One layer must be the body: the main shape.");
  if (problems.length) return { ok: false, problems: problems.slice(0, 12) };
  const hue = usableHue(r.hue as number), hue2 = typeof r.hue2 === "number" && Number.isFinite(r.hue2) ? usableHue(r.hue2) : undefined;
  return { ok: true, art: { hue, ...(hue2 !== undefined ? { hue2 } : {}), layers }, shapes };
}

const ROOT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}">`;
/** The icon as Mini takes it: the flat file every list uses, and one file for each layer, which the launcher moves apart. */
export function iconFiles(art: IconArt): { flat: string; layers: { path: string; svg: string }[] } | undefined {
  const read = readIcon(art);
  if (!read.ok) return undefined;
  const colour = iconColours(read.art);
  const bodies = read.shapes.map((s, i) => writeShapes(s, colour, `l${i + 1}-`));
  return {
    flat: `${ROOT}\n${bodies.map((b) => `<g>${b}</g>`).join("\n")}\n</svg>\n`,
    layers: read.art.layers.map((l, i) => ({ path: `icon/${i + 1}-${l.role}${read.art.layers.slice(0, i).some((x) => x.role === l.role) ? "2" : ""}.svg`, svg: `${ROOT}\n${bodies[i]}\n</svg>\n` })),
  };
}

// ---- looking at it -------------------------------------------------------------------------------

const at = (p: Pixels, i: number) => [p.data[i * 4], p.data[i * 4 + 1], p.data[i * 4 + 2]] as const;
const LOOK = 48;

/**
 * What is wrong with the drawing as a picture, in sentences a model can act on: measured on the pixels, at the size of a launcher tile
 * and at the size of a list row, on Mini's light and dark grounds. Mini's own icons pass every one of these (a test holds them to it).
 */
export function iconFaults(shapes: readonly Shape[][], art: IconArt): string[] {
  const colour = iconColours(art), out: string[] = [], unit = ICON_SIZE / LOOK, size = [ICON_SIZE, ICON_SIZE] as const;
  const alone = shapes.map((s) => rasterise(s, size, LOOK, colour));
  const name = (i: number) => `layer ${i + 1} (${art.layers[i].role})`;
  let x0 = LOOK, y0 = LOOK, x1 = -1, y1 = -1, drawn = 0, edge = 0;
  const top = new Int8Array(LOOK * LOOK).fill(-1);
  for (let i = 0; i < LOOK * LOOK; i++) {
    for (let l = alone.length - 1; l >= 0 && top[i] < 0; l--) if (alone[l].data[i * 4 + 3] > 127) top[i] = l;
    if (top[i] < 0) continue;
    const x = i % LOOK, y = (i - x) / LOOK;
    drawn++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    if (x === 0 || y === 0 || x === LOOK - 1 || y === LOOK - 1) edge++;
  }
  if (!drawn) return ["Nothing shows: every shape is outside the 64 by 64 canvas or see-through."];
  const w = (x1 - x0 + 1) * unit, h = (y1 - y0 + 1) * unit, cx = (x0 + x1 + 1) * unit / 2, cy = (y0 + y1 + 1) * unit / 2;
  if (edge > 8) out.push("It is cut off at the edge of the canvas. Keep every shape between 4 and 60.");
  if (Math.max(w, h) < 44) out.push(`It is small: ${Math.round(w)} by ${Math.round(h)} of 64. Make it fill 4 to 60 in at least one direction.`);
  if (Math.abs(cx - 32) > 5 || Math.abs(cy - 32) > 5) out.push(`It sits off centre, around (${Math.round(cx)}, ${Math.round(cy)}). Centre it on (32, 32).`);
  if (drawn / (LOOK * LOOK) > 0.86) out.push("It is a full square. Draw the thing itself, not a tile behind it: Mini adds the tile.");
  if (drawn / (LOOK * LOOK) < 0.16) out.push("It is thin and light, and will not show in a list. Use big filled shapes, and strokes 6 wide.");

  alone.forEach((p, l) => {
    let own = 0, seen = 0, clash = 0, beside = 0;
    for (let i = 0; i < LOOK * LOOK; i++) {
      if (p.data[i * 4 + 3] <= 127) continue;
      own++;
      if (top[i] !== l) continue;
      seen++;
      // What this layer lies on: the next one down that shows here.
      for (let b = l - 1; b >= 0; b--) if (alone[b].data[i * 4 + 3] > 127) { beside++; if (contrastOf(at(p, i), at(alone[b], i)) < 1.12) clash++; break; }
    }
    if (!own) out.push(`Nothing of ${name(l)} shows on the canvas.`);
    else if (seen / own < 0.12) out.push(`${name(l)} is almost wholly covered by what is in front of it. Move it out or leave it out.`);
    else if (beside > 12 && clash / beside > 0.6 && (art.layers[l].role === "detail" || art.layers[l].role === "accent")) out.push(`${name(l)} hardly shows on what is behind it. Use deep or white on a lit body, and light on a deep one.`);
  });

  for (const [mode, ground] of Object.entries(GROUNDS)) {
    const g = rgbOf(ground);
    let good = 0;
    for (let i = 0; i < LOOK * LOOK; i++) if (top[i] >= 0 && contrastOf(at(alone[top[i]], i), g) >= 1.22) good++;
    if (good / drawn < 0.12) out.push(`On Mini's ${mode} ground most of it fades into the background. Use ${mode === "light" ? "more strong and deep" : "more light and mid"}.`);
  }
  // A stroke in the shape's own fill only rounds its corners: it is no line to lose.
  const thin = [...everyShape(shapes.flat())].some((s) => isDrawn(s) && s.attrs.stroke && s.attrs.stroke !== "none" && s.attrs.stroke !== s.attrs.fill && Number(s.attrs["stroke-width"] ?? 1) < 3.5);
  if (thin) out.push("Some strokes are thinner than 4 and vanish in a list. Make them 5 to 7 wide.");
  if (!shapes.flat().some((s) => [...everyShape([s])].some((x) => x.tag.endsWith("Gradient")))) out.push('Nothing is lit. Fill the body with "lit".');
  return out;
}

/** The drawing as Mini shows it: a launcher tile, a small tile and a list row, on light above dark. For a person's or a model's eyes. */
export function iconSheet(shapes: readonly Shape[][], art: IconArt): Pixels {
  const colour = iconColours(art), all = shapes.flatMap((s, i) => renamed(s, `s${i}-`)), size = [ICON_SIZE, ICON_SIZE] as const;
  const sheet = blank(336, 368, GROUNDS.light);
  place(sheet, blank(336, 184, GROUNDS.dark), 0, 184);
  Object.values(GROUNDS).forEach((ground, i) => {
    const y = i * 184;
    for (const [w, x, dy] of [[160, 12, 12], [64, 196, 24], [32, 284, 40], [16, 292, 112]] as const) place(sheet, rasterise(all, size, w, colour, ground), x, y + dy);
  });
  return sheet;
}
/** Shapes with their gradient names made their own, so that layers can be drawn together. */
function renamed(shapes: readonly Shape[], prefix: string): Shape[] {
  const local = (v: string) => v.replace(/^url\(#(.+)\)$/, `url(#${prefix}$1)`);
  return shapes.map((s) => ({ ...s, attrs: Object.fromEntries(Object.entries(s.attrs).map(([k, v]) => [k, k === "id" ? prefix + v : local(v)])), children: renamed(s.children, prefix) }));
}
