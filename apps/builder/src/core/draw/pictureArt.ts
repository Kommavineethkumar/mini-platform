// The pictures inside an app: what an empty screen shows (`art-empty`), and any other the page asks for by name. They are kept in the
// page itself as one block of <symbol>s at the end of <body>, written by code, and shown wherever the page says
// `<svg class="art"><use href="#art-empty"></use></svg>`, in its markup or from its script. Colours are the app's own variables, so a
// picture follows light and dark, the app's accent and the person's theme without being drawn twice.
//
// Trust: the block is never believed. `applyArt` reads the shapes back through shapes.ts and writes the block again, on every run of the
// sanitiser, so what an edit put in it by hand is either plain shapes or gone.
// Pure: no DOM.
import { rasterise, type Pixels, blank, place } from "./raster";
import { everyShape, readShapes, type Shape, writeShapes } from "./shapes";
import { contrastOf, rgbOf } from "./tones";

export const ART_VIEW = [240, 160] as const;
/** What a picture may be painted with, and how each is made from the app's own colours (kit.ts: --accent, --card, --text…). */
const MIXES = {
  soft: ["accent", 14, "card"], light: ["accent", 34, "card"], mid: ["accent", 68, "card"], accent: ["accent", 100, "card"], deep: ["accent", 58, "black"],
  paper: ["card", 100, "card"], line: ["text", 16, "card"], ink: ["text", 82, "card"],
} as const;
export type ArtTone = keyof typeof MIXES;
export const ART_TONES = Object.keys(MIXES) as readonly ArtTone[];
const paintOf = (tone: string): string => {
  const [a, share, b] = MIXES[tone as ArtTone] ?? MIXES.mid;
  return share === 100 ? `var(--${a})` : `color-mix(in srgb,var(--${a}) ${share}%,${b === "black" ? b : `var(--${b})`})`;
};

/** The three colours of an app that its pictures are made from, in one theme. */
export interface ArtColours { accent: string; card: string; text: string }
/** Mini's own surfaces, which a built app stands on (tokens.css; app-look.test.ts uses the same). */
export const ART_SURFACES = { light: { card: "#ffffff", text: "#18181b" }, dark: { card: "#18181b", text: "#f4f4f5" } } as const; // style-ok: what a drawing is measured against, not Builder's look
export function artColour(c: ArtColours): (tone: string) => string {
  return (tone) => {
    const [a, share, b] = MIXES[tone as ArtTone] ?? MIXES.mid, x = rgbOf(c[a]), y = b === "black" ? [0, 0, 0] : rgbOf(c[b]);
    return `#${x.map((v, i) => Math.round((v * share + y[i] * (100 - share)) / 100).toString(16).padStart(2, "0")).join("")}`;
  };
}

export interface Art { id: string; shapes: string }
/** At most this many pictures in one app. */
export const ART_MAX = 4;
export const EMPTY_ART = "art-empty";
const ART_ID = /^art-[a-z][a-z0-9-]{0,30}$/;

/** What a page with no picture of its own shows: a card waiting in front of two others. Mini's, so an app never has a hole in it. */
export const FALLBACK_ART =
  '<ellipse cx="132" cy="84" rx="92" ry="60" fill="soft"/><g transform="rotate(-8 92 82)"><rect x="54" y="42" width="84" height="76" rx="12" fill="light"/></g><g transform="rotate(6 146 82)"><rect x="104" y="36" width="84" height="80" rx="12" fill="mid"/></g><rect x="72" y="50" width="96" height="84" rx="14" fill="paper" stroke="line" stroke-width="2"/><circle cx="96" cy="76" r="9" fill="accent"/><rect x="114" y="70" width="38" height="6" rx="3" fill="line"/><rect x="114" y="81" width="24" height="6" rx="3" fill="line"/><rect x="87" y="102" width="66" height="6" rx="3" fill="line"/><rect x="87" y="114" width="44" height="6" rx="3" fill="line"/>';

export const readArt = (text: string) => readShapes(text, ART_TONES);

// ---- in the page ---------------------------------------------------------------------------------

export const ART_ATTR = "data-mini-art";
const BLOCK_RE = /[ \t]*<svg\b[^>]*\bdata-mini-art\b[^>]*>([\s\S]*?)<\/svg\s*>\n?/gi;
const SYMBOL_RE = /<symbol\b[^>]*\bid="(art-[a-z0-9-]+)"[^>]*>([\s\S]*?)<\/symbol>/gi;
/** `href="#art-empty"`, in markup, in a template string or in a quoted one with its quotes escaped. */
const WANTS_RE = /href\s*=\s*\\?["']#(art-[a-z][a-z0-9-]{0,30})\\?["']/g;
const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const MASK = "\uE001";

/** `html` changed by `edit` with its scripts set aside, so nothing inside a script is ever taken for markup. */
function outsideScripts(html: string, edit: (markup: string) => string): string {
  const kept: string[] = [];
  const masked = html.replaceAll(MASK, "").replace(SCRIPT_RE, (s) => `${MASK}${kept.push(s) - 1}${MASK}`);
  return edit(masked).replace(new RegExp(`${MASK}(\\d+)${MASK}`, "g"), (_, i: string) => kept[Number(i)] ?? "");
}

/** The page without its block of pictures: what a model is shown and what its edits are applied to. */
export const withoutArt = (html: string): string => (html.includes(ART_ATTR) ? outsideScripts(html, (m) => m.replace(BLOCK_RE, "")) : html);

/** The names of the pictures the page shows, in its markup or in its script. */
export const artWanted = (html: string): string[] => [...new Set([...withoutArt(html).matchAll(WANTS_RE)].map((m) => m[1]))].slice(0, ART_MAX);

/** The pictures the page holds, each in the words it was drawn in. */
export function artIn(html: string): Art[] {
  const out: Art[] = [];
  if (html.includes(ART_ATTR)) for (const block of html.replace(SCRIPT_RE, "").matchAll(BLOCK_RE)) for (const [, id, body] of block[1].matchAll(SYMBOL_RE)) if (!out.some((a) => a.id === id)) out.push({ id, shapes: toTones(body, id) });
  return out;
}
/** The words a written symbol was made from: each colour back to its tone, each name without its prefix. */
function toTones(body: string, id: string): string {
  let out = body.replaceAll(`url(#${id}-`, "url(#").replaceAll(`id="${id}-`, 'id="');
  for (const tone of ART_TONES) out = out.replaceAll(`"${paintOf(tone)}"`, `"${tone}"`);
  return out;
}

/**
 * The page with its pictures: each one it shows, from `made` first, then what it already had, then Mini's own. Pictures nobody shows are
 * left out, and a page that shows none has no block. Doing it twice changes nothing.
 */
export function applyArt(html: string, made: readonly Art[] = []): string {
  const wanted = artWanted(html);
  if (!wanted.length) return withoutArt(html);
  const had = artIn(html);
  const symbols = wanted.map((id) => {
    const shapes = [...made, ...had].filter((a) => a.id === id && ART_ID.test(a.id)).map((a) => readArt(a.shapes)).find((r) => r.ok) ?? readArt(FALLBACK_ART);
    return shapes.ok ? `<symbol id="${id}" viewBox="0 0 ${ART_VIEW[0]} ${ART_VIEW[1]}">${writeShapes(shapes.shapes, paintOf, `${id}-`)}</symbol>` : "";
  });
  // Not `hidden` and not `display:none`: a gradient in an element that is not drawn paints nothing.
  const block = `<svg ${ART_ATTR} aria-hidden="true" width="0" height="0" style="position:absolute">${symbols.join("")}</svg>\n`;
  return outsideScripts(html, (m) => {
    const bare = m.replace(BLOCK_RE, ""), end = [...bare.matchAll(/[ \t]*<\/(?:body|html)\s*>/gi)][0]?.index ?? bare.length;
    return bare.slice(0, end) + (end > 0 && bare[end - 1] !== "\n" ? "\n" : "") + block + bare.slice(end);
  });
}

// ---- looking at it -------------------------------------------------------------------------------

const LOOK_W = 120;
/** What is wrong with a picture, measured on its pixels in light and in dark. */
export function artFaults(shapes: readonly Shape[], accent: { light: string; dark: string }): string[] {
  const out: string[] = [], count = [...everyShape(shapes)].filter((s) => !["g", "defs", "stop"].includes(s.tag) && !s.tag.endsWith("Gradient")).length;
  if (count < 5) out.push(`It has ${count} shapes: a sign, not a scene. Give the main object some detail and add a companion or two.`);
  for (const mode of ["light", "dark"] as const) {
    const c = { accent: accent[mode], ...ART_SURFACES[mode] }, p = rasterise(shapes, ART_VIEW, LOOK_W, artColour(c), c.card), ground = rgbOf(c.card);
    let x0 = p.w, x1 = -1, y0 = p.h, y1 = -1, seen = 0, clear = 0, edge = 0;
    for (let i = 0; i < p.w * p.h; i++) {
      const px = [p.data[i * 4], p.data[i * 4 + 1], p.data[i * 4 + 2]], k = contrastOf(px, ground);
      if (k < 1.04) continue;
      const x = i % p.w, y = (i - x) / p.w;
      seen++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (k >= 1.9) clear++;
      if (x === 0 || y === 0 || x === p.w - 1 || y === p.h - 1) edge++;
    }
    const k = ART_VIEW[0] / LOOK_W, w = (x1 - x0 + 1) * k, h = (y1 - y0 + 1) * k, cx = ((x0 + x1 + 1) * k) / 2;
    if (!seen) return ["Nothing shows on the canvas, which is 240 wide and 160 high."];
    if (edge > 6) out.push("It is cut off at the edge. Keep everything between x 20 and 220 and between y 14 and 146.");
    if (w < 110 && h < 90) out.push(`It is small: about ${Math.round(w)} by ${Math.round(h)} of 240 by 160. Make the main object larger.`);
    if (Math.abs(cx - 120) > 22) out.push(`It sits to one side, around x ${Math.round(cx)}. Centre the scene on x 120.`);
    if (seen / (p.w * p.h) > 0.9) out.push("It fills the whole canvas like a box. Leave air around the scene.");
    if (clear / (p.w * p.h) < 0.05) out.push(`In ${mode} it is too faint to notice. Put accent, mid or deep on the main object.`);
  }
  return [...new Set(out)];
}
/** The picture on the app's card, light beside dark, at the size a screen shows it and larger. */
export function artSheet(shapes: readonly Shape[], accent: { light: string; dark: string }): Pixels {
  const sheet = blank(704, 260, ART_SURFACES.light.card);
  (["light", "dark"] as const).forEach((mode, i) => {
    const c = { accent: accent[mode], ...ART_SURFACES[mode] };
    if (i) place(sheet, blank(352, 260, c.card), 352, 0);
    place(sheet, rasterise(shapes, ART_VIEW, 320, artColour(c), c.card), i * 352 + 16, 22);
  });
  return sheet;
}
