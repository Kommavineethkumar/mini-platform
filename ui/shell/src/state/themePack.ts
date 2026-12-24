// Theme packs, tier 1 (ui/mock/THEME-FORMAT.md, ui/mock/TOKEN-MAP.md): a `theme.json` gives colours for the kit's existing
// tokens in light and in dark, one radius scale, and whether its ground is solid. Nothing in a pack is CSS or script: every
// value is checked by type here, the stylesheet is written by this module, and a pack that is hard to read is refused with
// the failing pair named.
//
// "Theme" already means light or dark in the shell (`themePref`), and a Look (state/looks.ts) is a set of existing settings.
// A pack is neither: it changes what the tokens are. It leaves three things to the person:
//   - the accent: a pack's accent is a default, used only while Settings › Appearance has the accent on System;
//   - Increase contrast: the kit's stronger greys win over the pack's `muted` and `faint`;
//   - Liquid Glass: a pack that says `"material": "any"` keeps its surfaces out of the way of the glass.
// Leaf module: it imports no store, so the store can import it.
import { computed, signal } from "@preact/signals";
import { FRAME_OPTIONS, PACK_FRAMES, frameOptionAttrs, frameOptionCss, parseFrameOptions, type FrameOptions, type PackFrame } from "./frameOptions";
export { PACK_FRAMES, type PackFrame };
import { blendOver, clampLightness, contrastRatio, oklabLightness, parseColor, relativeLuminance, type Rgb } from "@mini/kit";
import { ACCENTS } from "./appearance";
import { sanitizePackStyle } from "./packStyle";
import { accentTextBound } from "./accentText";
import { backdropFile, readBackdrop, type PackBackdrop } from "./backdrop";
import { readWelcome, type PackWelcome } from "./rehearse";
import { PACK_FINISHES, finishMark, tintTokens, type PackFinish } from "./finish";
import { LOOK_LIMITS, LOOK_SLOTS, compileLook, type Look, type LookSource, type LookTokens } from "@mini/sdk/theme-look";
import crafted from "../themes/crafted/theme.json";
import dial from "../themes/dial/theme.json";
import fullColour from "../themes/full-colour/theme.json";
import matte from "../themes/matte/theme.json";
import mist from "../themes/mist/theme.json";
import night from "../themes/night/theme.json";
import pearl from "../themes/pearl/theme.json";
import pencil from "../themes/pencil/theme.json";
import poster from "../themes/poster/theme.json";
import shapes from "../themes/shapes/theme.json";
import softLight from "../themes/soft-light/theme.json";
import spine from "../themes/spine/theme.json";
import tint from "../themes/tint/theme.json";

export type PackMode = "light" | "dark";
export type PackMaterial = "solid" | "any";
/** One mode's colours, as they are after reading: every surface is present (given or derived), `x` holds the pack's own. */
export interface PackPalette {
  ground: string; raised: string; raised2: string; desk: string; side: string; wash: string; field: string;
  ink: string; ink2: string; muted: string; faint: string;
  accent: string | null; onAccent: string | null;
  /** The thin line between things (may carry transparency), and the colour a find match is marked in with the text on it. */
  hair: string | null; find: string | null; onFind: string | null;
  x: Record<string, string>;
}
/**
 * Tier 2, first part: where the shell's own pieces sit, said in the choices Settings already offers. A pack names only the
 * ones it cares about. They are applied once, when a person chooses the pack (state/packLayout.ts), and stay theirs to change.
 */
export interface PackLayout { sidebar?: PackSidebar; density?: PackDensity; working?: PackWorking; narrow?: PackNarrow }
/**
 * Placements the classic shell once drew and frames now draw themselves. A saved pack may still name them, so the key is
 * accepted with any value (a refused pack would be dropped from the person's list), but it is not kept: the pack reads
 * without it and `packFile` writes it back without it.
 */
const RETIRED_LAYOUT: ReadonlySet<string> = new Set(["switcher", "lists", "field"]);
export const PACK_SIDEBARS = ["full", "rail", "hidden"] as const;
export type PackSidebar = (typeof PACK_SIDEBARS)[number];
/**
 * Where the shell shows that an app is working, beside the activity pill in the top band (which stays, as it also carries
 * "needs you" and the way to the activity list). `pill` adds nothing; `dot` and `mark` sit on the app's button in the
 * rail; `banner` is a line along the top edge of the app's pane. Drawn by the shell (sidebar.css).
 */
export const PACK_WORKINGS = ["pill", "dot", "banner", "mark"] as const;
export type PackWorking = (typeof PACK_WORKINGS)[number];
/**
 * What the sidebar becomes in a window under 800 px. `drawer` is Mini's own rule: it hides and slides over from the side.
 * `sheet` hides it the same way and brings it up from the bottom edge. `strip` keeps the rail on screen as a bar along
 * the bottom. A person's own "hide the sidebar" still wins over all three.
 */
export const PACK_NARROWS = ["drawer", "sheet", "strip"] as const;
export type PackNarrow = (typeof PACK_NARROWS)[number];
export const PACK_DENSITIES = ["comfortable", "compact"] as const;
export type PackDensity = (typeof PACK_DENSITIES)[number];
/**
 * How a pack arrives when the Theme wipe lab sweeps it in (state/themeWipe.ts), all optional: which side the new look
 * comes from (`point` opens a circle from where you clicked, or the middle), the line's colour as one of the pack's own
 * tokens, and the handle on the line. Only words and token names, never a colour or CSS, so it cannot carry anything in.
 */
export const WIPE_FROMS = ["right", "left", "top", "bottom", "point"] as const;
export type WipeFrom = (typeof WIPE_FROMS)[number];
export const WIPE_HANDLES = ["square", "round", "none"] as const;
export type WipeHandle = (typeof WIPE_HANDLES)[number];
/** Tokens every pack has, that a wipe's line can be drawn in; a pack's own `x-` tokens are allowed when both modes give them. */
export const WIPE_LINE_TOKENS = ["ink", "muted", "faint", "accent"] as const;
export interface PackWipe { from?: WipeFrom; line?: string; handle?: WipeHandle }
export interface ThemePack { id: string; name: string; /** 2 when the file says `"format": 2` (theme format 2: `scales` and `components`); 1 otherwise. */ format: 1 | 2; /** The file's `scales` and `components` as written, already checked; absent for a format 1 pack and for a format 2 file that has neither. */ look?: PackLookSource; /** How surfaces are lit and drawn (state/finish.ts); absent for Mini's own flat drawing. Format 2 only. */ finish?: PackFinish; material: PackMaterial; radius: number; layout: PackLayout; /** How the Theme wipe brings this pack in; absent when the pack says nothing. */ wipe?: PackWipe; /** The frame the shell is drawn in ("classic" is Mini's own) and that frame's options, defaults filled in. */ frame: PackFrame; options: FrameOptions; /** The pack’s own stylesheet as written (tier 3), already checked; "" for none. */ style: string; /** The moving background behind onboarding (state/backdrop.ts), as the pack gave it; null for none (Mini fills one from the palette). */ backdrop: PackBackdrop | null; /** The getting-started list (Rehearsal lab, state/rehearse.ts): its title and which of Mini's steps it holds; absent when the pack says nothing. */ welcome?: PackWelcome; light: PackPalette; dark: PackPalette }
/** The colours a finish draws with, which its theme gives for the home page and an app's page gets in the app's own colour. */
const FINISH_TOKENS = ["x-app", "x-app-deep", "x-band"] as const;
/** What a format 2 theme file says about how controls look (spec 1.3, 1.4), before it is compiled for a mode. */
export type PackLookSource = Pick<LookSource, "scales" | "components">;
export type PackResult = { ok: true; pack: ThemePack } | { ok: false; errors: string[] };

export const PACK_ID = /^[a-z][a-z0-9-]{1,30}$/;
export const PACK_NAME_MAX = 40;
export const PACK_RADIUS_MAX = 1.5;
/** A pack's own tokens: `x-lamp` becomes `--x-lamp`. At most this many per mode. */
export const PACK_OWN = /^x-[a-z][a-z0-9-]{0,30}$/;
export const PACK_OWN_MAX = 24;
/** Text a person reads (4.5:1) and marks they only need to find (3:1), as the kit's own contrast tests ask. */
export const PACK_TEXT_MIN = 4.5;
export const PACK_MARK_MIN = 3;
/** A themed field's edge against the surface around it: a hairline that can be seen, not a mark (the kit's own card hairline draws at about 1.14:1). */
export const PACK_EDGE_MIN = 1.1;

/** The washes the kit lays over a fill on hover and press (--hover, --sel, --press in ui/kit/src/tokens.css): their alpha, over white in dark and black in light. */
export const KIT_WASHES: Record<PackMode, { rgb: Rgb; hover: number; sel: number; press: number }> = {
  light: { rgb: [0, 0, 0], hover: 0.035, sel: 0.06, press: 0.065 },
  dark: { rgb: [1, 1, 1], hover: 0.045, sel: 0.085, press: 0.075 },
};

const REQUIRED = ["ground", "raised", "ink", "muted", "faint"] as const;
const OPTIONAL = ["raised2", "desk", "side", "wash", "field", "accent", "on-accent", "hair", "find", "on-find"] as const;
const KNOWN = new Set<string>([...REQUIRED, ...OPTIONAL]);
// Only plain hex: it cannot carry a `url()`, a `var()` or a closing brace into the stylesheet.
const OPAQUE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const WITH_ALPHA = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** The kit's radii in px (ui/kit/src/tokens.css), which a pack's one `radius` number scales. */
const RADII: readonly (readonly [string, number])[] = [["xs", 4], ["sm", 6], ["md", 8], ["lg", 10], ["xl", 12], ["2xl", 14], ["3xl", 16]];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const rgbOf = (hex: string): Rgb => { const c = parseColor(hex); if (!c) throw new Error(`${hex} is not a colour`); return c.rgb; };
const hex = (c: Rgb): string => `#${c.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`; // the kit's channels run 0 to 1
/** `a` moved `t` of the way towards `b`. */
const mix = (a: string, b: string, t: number): string => hex(blendOver(rgbOf(b), t, rgbOf(a)));

function readPalette(raw: unknown, mode: PackMode, errors: string[]): PackPalette | null {
  if (!isObj(raw)) { errors.push(`tokens.${mode} is missing`); return null; }
  const before = errors.length;
  const given: Record<string, string> = {};
  const x: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const own = PACK_OWN.test(k);
    if (!own && !KNOWN.has(k)) { errors.push(`tokens.${mode}.${k} is not a token a pack can set`); continue; }
    const alpha = own || k === "hair";
    if (typeof v !== "string" || !(alpha ? WITH_ALPHA : OPAQUE).test(v)) { errors.push(`tokens.${mode}.${k} must be a hex colour${alpha ? "" : " with no transparency"}`); continue; }
    if (own) x[k] = v.toLowerCase(); else given[k] = v.toLowerCase();
  }
  for (const k of REQUIRED) if (!(k in raw)) errors.push(`tokens.${mode}.${k} is missing`);
  if (Object.keys(x).length > PACK_OWN_MAX) errors.push(`tokens.${mode} has more than ${PACK_OWN_MAX} tokens of its own`);
  if (("accent" in given) !== ("on-accent" in given)) errors.push(`tokens.${mode} must give accent and on-accent together`);
  if (("find" in given) !== ("on-find" in given)) errors.push(`tokens.${mode} must give find and on-find together`);
  if (errors.length > before) return null;
  const { ground, raised, ink, muted, faint } = given as Record<(typeof REQUIRED)[number], string>;
  return {
    ground, raised, ink, muted, faint,
    raised2: given.raised2 ?? mix(raised, ink, 0.03),
    desk: given.desk ?? mix(ground, ink, 0.08),
    side: given.side ?? mix(ground, ink, 0.04),
    wash: given.wash ?? mix(ground, ink, 0.04),
    field: given.field ?? raised,
    ink2: mix(ink, ground, 0.08),
    accent: given.accent ?? null, onAccent: given["on-accent"] ?? null,
    hair: given.hair ?? null, find: given.find ?? null, onFind: given["on-find"] ?? null,
    x,
  };
}

/** Every pair a person has to read, checked on every surface it can sit on. */
export function checkContrast(p: PackPalette, mode: PackMode, errors: string[]): void {
  const surfaces: (keyof PackPalette)[] = ["ground", "raised", "raised2", "desk", "side", "wash", "field"];
  const need = (fg: string, fgName: string, bg: string, bgName: string, min: number) => {
    const r = contrastRatio(fg, bg);
    if (r < min) errors.push(`${mode}: ${fgName} ${fg} on ${bgName} ${bg} is ${r.toFixed(2)}:1, and it needs ${min}:1`);
  };
  const dark = relativeLuminance(rgbOf(p.ground)) < relativeLuminance(rgbOf(p.ink));
  if (dark !== (mode === "dark")) errors.push(`${mode}: the ground must be ${mode === "dark" ? "darker" : "lighter"} than the ink`);
  for (const s of surfaces) {
    const bg = p[s] as string;
    need(p.ink, "ink", bg, s, PACK_TEXT_MIN);
    need(p.ink2, "ink2", bg, s, PACK_TEXT_MIN);
    need(p.muted, "muted", bg, s, PACK_TEXT_MIN);
    need(p.faint, "faint", bg, s, PACK_MARK_MIN);
  }
  if (p.accent && p.onAccent) {
    need(p.onAccent, "on-accent", p.accent, "accent", PACK_TEXT_MIN);
    need(p.accent, "accent", p.ground, "ground", PACK_MARK_MIN);
    need(p.accent, "accent", p.raised, "raised", PACK_MARK_MIN);
  }
  if (p.find && p.onFind) need(p.onFind, "on-find", p.find, "find", PACK_TEXT_MIN);
}

const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const longHex = (h: string): string => { const x = h.toLowerCase(); return /^#[0-9a-f]{3}$/.test(x) ? `#${x[1]}${x[1]}${x[2]}${x[2]}${x[3]}${x[3]}` : x; };
const hasOwn = (o: object, k: string): boolean => Object.hasOwn(o, k);

/** The theme's own tokens for one mode, as `compileLook` reads them: long hex only (the palette keeps the three-digit forms). */
function lookTokens(p: PackPalette): Record<string, string> {
  const t: Record<string, string> = {};
  for (const s of SURFACES) t[s] = longHex(p[s]);
  for (const k of ["ink", "ink2", "muted", "faint"] as const) t[k] = longHex(p[k]);
  if (p.accent && p.onAccent) { t.accent = longHex(p.accent); t["on-accent"] = longHex(p.onAccent); }
  if (p.hair) t.hair = longHex(p.hair);
  if (p.find && p.onFind) { t.find = longHex(p.find); t["on-find"] = longHex(p.onFind); }
  for (const [k, v] of Object.entries(p.x)) t[k] = longHex(v);
  return t;
}

/** The look of a pack for one mode as an app hears it (target "app"); empty for a pack with no components. `accent` is the person's, or the pack's when omitted. */
export function packLook(pack: ThemePack, mode: PackMode, accent?: string): Look {
  const p = pack[mode];
  const a = accent ?? p.accent ?? undefined;
  const look = compileLook(pack.look, lookTokens(p), { target: "app", accent: a === undefined ? undefined : longHex(a) });
  if (pack.finish) look.m.push(finishMark(pack.finish));
  return look;
}

/** The value written for one slot of a look source, or undefined. Own properties only: a name from the file never reaches `Object.prototype`. */
function slotAt(look: PackLookSource, c: string, s: string, k: string): unknown {
  const comps = look.components;
  if (!comps || !hasOwn(comps, c)) return undefined;
  const states = comps[c] as Record<string, Record<string, unknown>>;
  if (!hasOwn(states, s)) return undefined;
  const slots = states[s] as Record<string, unknown>;
  return hasOwn(slots, k) ? slots[k] : undefined;
}

/** Spec 1.4 to 1.6 for one mode: compile the look (errors are the SDK's own texts), then the contrast rules C1 to C4. */
function checkLook(look: PackLookSource, p: PackPalette, mode: PackMode, errors: string[]): void {
  const tokens = lookTokens(p);
  const accent = tokens.accent;
  const compile = (a: string | undefined): Look | null => {
    try { return compileLook(look, tokens as LookTokens, { target: "app", accent: a }); }
    catch (e) { errors.push((e instanceof Error ? e.message : String(e)).replace("tokens.<mode>", `tokens.${mode}`)); return null; }
  };
  const own = compile(accent);
  if (!own || look.components === undefined) return;
  const need = (fg: string, fgName: string, bg: string, bgName: string, min: number) => {
    const r = contrastRatio(fg, bg);
    if (r < min) errors.push(`${mode}: ${fgName} ${fg} on ${bgName} ${bg} is ${r.toFixed(2)}:1, and it needs ${min}:1`);
  };
  // C1 and C4: a slot fill is an eighth surface. One that uses the accent must hold for the two extreme accents.
  const fills = LOOK_SLOTS.filter((s) => s.kind === "fill" && s.variable !== null && slotAt(look, s.component, s.state, s.slot) !== undefined);
  const onAccent = (v: unknown) => typeof v === "string" && /^\$accent(?:@\d+)?$/.test(v);
  const extremes = fills.some((s) => onAccent(slotAt(look, s.component, s.state, s.slot))) ? ["0", "f"].map((d) => compile(`#${d.repeat(6)}`)) : [];
  for (const s of fills) {
    const label = `${s.component}.${s.state}.${s.slot}`;
    const v = s.variable as string;
    const accentFill = onAccent(slotAt(look, s.component, s.state, s.slot));
    const looks = accentFill ? extremes : [own];
    for (const l of looks) {
      if (!l || !hasOwn(l.c, v)) continue;
      const bg = l.c[v] as string;
      for (const g of ["ink", "ink2", "muted", "faint"] as const) need(tokens[g] as string, g, bg, label, g === "faint" && accentFill ? PACK_MARK_MIN : PACK_TEXT_MIN);
    }
  }
  // C2: an ink against the fill it sits on.
  const pair = (inkVar: string, ink: string, fillVar: string, fallback: string, fallbackName: string, label: string, min: number) => {
    if (!hasOwn(own.c, inkVar)) return;
    const hasFill = hasOwn(own.c, fillVar);
    need(own.c[inkVar] as string, ink, hasFill ? (own.c[fillVar] as string) : fallback, hasFill ? label : fallbackName, min);
  };
  pair("row-sel-ink-c", "row.selected.ink", "row-sel-c", tokens.ground as string, "ground", "row.selected.fill", PACK_TEXT_MIN);
  pair("chip-glyph-c", "chip.rest.glyph", "chip-c", tokens.raised as string, "raised", "chip.rest.fill", PACK_MARK_MIN);
  // C5: the kit lays its own washes over a fill while it is hovered or pressed, so the texts and marks drawn on it must hold on
  // the composite too, not only at rest. A pack cannot set these washes (they are not tokens a pack can name), so they are the kit's
  // own: --sel, --press and --hover in ui/kit/src/tokens.css, white in dark and black in light. Chip: hover is --sel, press is --press
  // over --sel (parts/chip.css); the selected tab: hover is --hover over its fill (shell styles.css). Faint is not drawn on either.
  const wash = KIT_WASHES[mode];
  const over = (base: string, layers: readonly number[]): string => layers.reduce((under, a) => hex(blendOver(wash.rgb, a, rgbOf(under))), base);
  const washed: readonly { component: string; state: string; fillVar: string; glyphVar: string | null; states: readonly (readonly [string, readonly number[]])[] }[] = [
    { component: "chip", state: "rest", fillVar: "chip-c", glyphVar: "chip-glyph-c", states: [["hovered", [wash.sel]], ["pressed", [wash.sel, wash.press]]] },
    { component: "tab", state: "selected", fillVar: "tab-sel-c", glyphVar: null, states: [["hovered", [wash.hover]]] },
  ];
  for (const w of washed) {
    const given = slotAt(look, w.component, w.state, "fill");
    if (given === undefined) continue;
    const accentFill = onAccent(given);
    for (const l of accentFill ? extremes : [own]) {
      if (!l || !hasOwn(l.c, w.fillVar)) continue;
      for (const [state, layers] of w.states) {
        const bg = over(l.c[w.fillVar] as string, layers);
        const bgName = `${w.component}.${w.state}.fill while ${state}`;
        for (const g of ["ink", "ink2", "muted"] as const) need(tokens[g] as string, g, bg, bgName, PACK_TEXT_MIN);
        if (w.glyphVar !== null && hasOwn(l.c, w.glyphVar)) need(l.c[w.glyphVar] as string, "chip.rest.glyph", bg, bgName, PACK_MARK_MIN);
      }
    }
  }
  // C3: the field keeps an edge: an unblurred ring of 1px or more that, drawn on each surface, stands apart from it by a
  // hairline's weight (PACK_EDGE_MIN). It may be see-through, like the hairline on a card. The 3:1 ring is the kit's own,
  // and it returns under Increase contrast, where every look variable is reset (`lookCss`). A popover keeps one too: it floats
  // over whatever is behind it, so a fill and a soft shadow alone would let a menu dissolve into the page.
  const usesAccent = (l: { color: string }) => /^\$(?:on-)?accent(?:@\d+)?$/.test(l.color);
  /** A layer's colour as it is written out: the token's value, with the layer's own `@` transparency when it has one. */
  const drawn = (l: { color: string }): string | null => {
    const m = LOOK_LIMITS.tokenRef.exec(l.color);
    if (m === null || m[1] === undefined || !hasOwn(tokens, m[1])) return null;
    const value = tokens[m[1]] as string;
    return m[2] === undefined ? value : alphaHex(value, Number(m[2]) / 100);
  };
  for (const [component, state] of [["field", "rest"], ["field", "hover"], ["popover", "rest"]] as const) {
    const ev = slotAt(look, component, state, "elevation");
    if (ev === undefined) continue;
    const at = `components.${component}.${state}.elevation`;
    const layers = typeof ev === "string" && ev.startsWith("$") && look.scales?.shadows && hasOwn(look.scales.shadows, ev.slice(1)) ? look.scales.shadows[ev.slice(1)] ?? [] : [];
    const rings = layers.filter((l) => l.inset !== true && (l.blur ?? 0) === 0 && (l.spread ?? 0) >= 1);
    const ring = rings.find((l) => !usesAccent(l) && drawn(l) !== null);
    if (!ring) { errors.push(rings.some(usesAccent) ? `${at} the edge layer cannot use $accent or $on-accent` : `${at} needs an edge layer: not inset, blur 0, spread 1 or more`); continue; }
    const edge = drawn(ring) as string;
    for (const s of SURFACES) { const bg = tokens[s] as string; need(hex(drawnOn(edge, rgbOf(bg))), `the edge of ${at}`, bg, s, PACK_EDGE_MIN); }
  }
}

/** Read a `theme.json`. Anything unknown is an error, not ignored: a pack that is accepted does all it says. */
export function parseThemePack(raw: unknown): PackResult {
  const errors: string[] = [];
  if (!isObj(raw) || raw.kind !== "pack" || !isObj(raw.theme)) return { ok: false, errors: ['a theme file is { "kind": "pack", "theme": { … } }'] };
  const t = raw.theme;
  for (const k of Object.keys(t)) if (!["id", "name", "material", "radius", "layout", "frame", "frameOptions", "style", "backdrop", "tokens", "wipe", "welcome", "format", "scales", "components", "finish"].includes(k)) errors.push(`theme.${k} is not part of a theme file`);
  const layout = readLayout(t.layout, errors);
  let frame: PackFrame = "classic";
  let options: FrameOptions = {};
  if (t.frame !== undefined && !(PACK_FRAMES as readonly unknown[]).includes(t.frame)) errors.push(`theme.frame ${JSON.stringify(t.frame)} is not a frame this Mini has`);
  else {
    frame = (t.frame ?? "classic") as PackFrame;
    const o = parseFrameOptions(frame, t.frameOptions);
    if (o.ok) options = o.options; else errors.push(...o.errors);
  }
  const id = typeof t.id === "string" && PACK_ID.test(t.id) ? t.id : null;
  const style = t.style === undefined ? "" : t.style;
  if (style !== "") { const r = sanitizePackStyle(style, styleScope(id ?? "x")); if (!r.ok) errors.push(...r.errors.map((e) => `style: ${e}`)); }
  if (!id) errors.push("theme.id must be lower-case letters, digits and hyphens, starting with a letter");
  const name = typeof t.name === "string" ? t.name.trim() : "";
  if (!name || name.length > PACK_NAME_MAX) errors.push(`theme.name must be 1 to ${PACK_NAME_MAX} characters`);
  const material = t.material === undefined ? "solid" : t.material;
  if (material !== "solid" && material !== "any") errors.push('theme.material must be "solid" or "any"');
  const format = t.format === undefined ? 1 : t.format;
  if (format !== 1 && format !== 2) errors.push("theme.format must be 1 or 2");
  else if (format === 1) {
    if (t.scales !== undefined) errors.push('theme.scales needs "format": 2');
    if (t.components !== undefined) errors.push('theme.components needs "format": 2');
    if (t.finish !== undefined) errors.push('theme.finish needs "format": 2');
  } else if (material === "any") errors.push('theme.material must be "solid" in a format 2 theme');
  const look: PackLookSource = {};
  if (format === 2) {
    if (t.scales !== undefined) { if (isObj(t.scales)) look.scales = t.scales as LookSource["scales"]; else errors.push("theme.scales must be an object"); }
    if (t.components !== undefined) { if (isObj(t.components)) look.components = t.components as LookSource["components"]; else errors.push("theme.components must be an object"); }
  }
  const finish = format === 2 && (PACK_FINISHES as readonly unknown[]).includes(t.finish) ? (t.finish as PackFinish) : undefined;
  if (format === 2 && t.finish !== undefined && !finish) errors.push(`theme.finish must be one of ${PACK_FINISHES.join(", ")}`);
  const radius = t.radius === undefined ? 1 : t.radius;
  if (typeof radius !== "number" || !Number.isFinite(radius) || radius < 0 || radius > PACK_RADIUS_MAX) errors.push(`theme.radius must be a number from 0 to ${PACK_RADIUS_MAX}`);
  const backdrop = readBackdrop(t.backdrop, errors);
  const tokens = isObj(t.tokens) ? t.tokens : {};
  for (const k of Object.keys(tokens)) if (k !== "light" && k !== "dark") errors.push(`tokens.${k} is not a mode; give light and dark`);
  const light = readPalette(tokens.light, "light", errors);
  const dark = readPalette(tokens.dark, "dark", errors);
  if (light) checkContrast(light, "light", errors);
  if (dark) checkContrast(dark, "dark", errors);
  // A finish draws with the theme's own colour where no app is in front, so the theme has to name it.
  if (finish) for (const [mode, p] of [["light", light], ["dark", dark]] as const) for (const k of FINISH_TOKENS) if (p && !hasOwn(p.x, k)) errors.push(`theme.finish needs tokens.${mode}.${k}`);
  const hasLook = look.scales !== undefined || look.components !== undefined;
  if (hasLook && light && dark && errors.length === 0) {
    const found: string[] = [];
    checkLook(look, light, "light", found);
    checkLook(look, dark, "dark", found);
    errors.push(...new Set(found));
  }
  const wipe = readWipe(t.wipe, light, dark, errors);
  const welcome = readWelcome(t.welcome, errors);
  if (errors.length || !id || !light || !dark) return { ok: false, errors };
  return { ok: true, pack: { id, name, format: format as 1 | 2, ...(hasLook ? { look } : {}), ...(finish ? { finish } : {}), material: material as PackMaterial, radius: radius as number, layout, ...(wipe ? { wipe } : {}), ...(welcome ? { welcome } : {}), frame, options, style: style as string, backdrop, light, dark } };
}

function readWipe(raw: unknown, light: PackPalette | null, dark: PackPalette | null, errors: string[]): PackWipe | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) { errors.push("theme.wipe must be an object"); return null; }
  const out: PackWipe = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "from") { if ((WIPE_FROMS as readonly unknown[]).includes(v)) out.from = v as WipeFrom; else errors.push(`wipe.from must be one of ${WIPE_FROMS.join(", ")}`); }
    else if (k === "handle") { if ((WIPE_HANDLES as readonly unknown[]).includes(v)) out.handle = v as WipeHandle; else errors.push(`wipe.handle must be one of ${WIPE_HANDLES.join(", ")}`); }
    else if (k === "line") {
      const own = typeof v === "string" && PACK_OWN.test(v);
      if ((WIPE_LINE_TOKENS as readonly unknown[]).includes(v)) out.line = v as string;
      else if (own && (!light || v in light.x) && (!dark || v in dark.x)) out.line = v;
      else errors.push(own ? `wipe.line ${v} must be one of the pack's own tokens in both light and dark` : `wipe.line must be ${WIPE_LINE_TOKENS.join(", ")} or one of the pack's own x- tokens`);
    }
    else errors.push(`wipe.${k} is not part of a wipe`);
  }
  return Object.keys(out).length ? out : null;
}

function readLayout(raw: unknown, errors: string[]): PackLayout {
  if (raw === undefined) return {};
  if (!isObj(raw)) { errors.push("theme.layout must be an object"); return {}; }
  const out: PackLayout = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "sidebar") { if ((PACK_SIDEBARS as readonly unknown[]).includes(v)) out.sidebar = v as PackSidebar; else errors.push(`layout.sidebar must be one of ${PACK_SIDEBARS.join(", ")}`); }
    else if (k === "density") { if ((PACK_DENSITIES as readonly unknown[]).includes(v)) out.density = v as PackDensity; else errors.push(`layout.density must be one of ${PACK_DENSITIES.join(", ")}`); }
    else if (k === "working") { if ((PACK_WORKINGS as readonly unknown[]).includes(v)) out.working = v as PackWorking; else errors.push(`layout.working must be one of ${PACK_WORKINGS.join(", ")}`); }
    else if (k === "narrow") { if ((PACK_NARROWS as readonly unknown[]).includes(v)) out.narrow = v as PackNarrow; else errors.push(`layout.narrow must be one of ${PACK_NARROWS.join(", ")}`); }
    else if (RETIRED_LAYOUT.has(k)) continue;
    else errors.push(`layout.${k} is not a part a pack can place`);
  }
  return out;
}

/** True only while this pack is on: the scope its own stylesheet is rebuilt under. */
const styleScope = (id: string) => `:root[data-theme-pack="${id}"]`;

const decl = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `--${k}:${v}`).join(";");

const radii = (pack: ThemePack): Record<string, string> =>
  Object.fromEntries(RADII.map(([k, px]) => [`r-${k}`, `${Math.round(px * pack.radius * 100) / 100}px`]));
const surfaces = (p: PackPalette): Record<string, string> =>
  ({ ground: p.ground, raised: p.raised, raised2: p.raised2, desk: p.desk, side: p.side, wash: p.wash, field: p.field });
/** The kit's own strengths (ui/kit/src/tokens.css) for the translucent tints that sit over a surface, per mode. */
const OVERLAY_ALPHA: Record<PackMode, Record<string, number>> = {
  light: { sel: 0.06, "sel-strong": 0.08, "sel-strong-line": 0.11, hover: 0.035, press: 0.065, fill: 0.035, fill2: 0.055, "focus-line": 0.14 },
  dark: { sel: 0.085, "sel-strong": 0.115, "sel-strong-line": 0.135, hover: 0.045, press: 0.075, fill: 0.045, fill2: 0.075, "focus-line": 0.2 },
};
/** The two stronger hairlines. Increase contrast has its own values for these, so they are kept apart from the tints above. */
const HAIR_ALPHA: Record<PackMode, Record<string, number>> = { light: { hair2: 0.16, hair3: 0.24 }, dark: { hair2: 0.145, hair3: 0.21 } };
const inInk = (p: PackPalette, alphas: Record<string, number>): Record<string, string> =>
  Object.fromEntries(Object.entries(alphas).map(([k, a]) => [k, alphaHex(p.ink, a)]));
/**
 * What the kit draws over a surface (selection, hover, press, fills, the focus line) in the pack's own ink, so a warm or
 * tinted pack is not washed with the kit's grey. The pack never has to give them; none of them is read as text.
 */
const overlays = (p: PackPalette, mode: PackMode): Record<string, string> => inInk(p, OVERLAY_ALPHA[mode]);
/** The field, field-border and input-ring hairlines in the pack's ink; absent under Increase contrast, which has stronger ones. */
const hairlines = (p: PackPalette, mode: PackMode): Record<string, string> => inInk(p, HAIR_ALPHA[mode]);
/**
 * The solid surfaces a popover, a pill and a sheet sit on. The kit's own are fixed whites and greys, so under a pack they
 * were a different colour from the pack's raised surface; the opaque fallbacks of the translucent materials read them too,
 * and the materials' own tint is mixed from the same surface (`matBase`).
 * In dark a popover and a pill sit one step above the raised surface so they still lift.
 */
const floating = (p: PackPalette, mode: PackMode): Record<string, string> =>
  ({ pop: mode === "dark" ? p.raised2 : p.raised, pill: mode === "dark" ? p.raised2 : p.raised, sheet: p.raised, ...matBase(p, mode) });
/**
 * The colour the three translucent materials (--mat-thin, --mat-regular, --mat-chrome) are mixed from: the popover's solid
 * surface, as space-separated 0-255 channels. Only this token is set, never the tints: the kit's reduced-transparency and
 * Increase-contrast fallbacks set the tints themselves and must keep out-ranking a pack, which a pack rule on the tints would not.
 */
const matBase = (p: PackPalette, mode: PackMode): Record<string, string> =>
  ({ "mat-rgb": rgbOf(mode === "dark" ? p.raised2 : p.raised).map((n) => Math.round(n * 255)).join(" ") });
/** How light or dark the accent is drawn when it is text on this pack's surfaces (kit `--accent-text`; state/accentText.ts). */
const accentBound = (p: PackPalette, mode: PackMode): Record<string, string> =>
  ({ [mode === "light" ? "accent-text-max" : "accent-text-min"]: String(accentTextBound(mode, Object.values(surfaces(p)), p.accent)) });

/** The kit's Increase contrast greys and how strong its hairline is there (tokens.css `[data-contrast="more"]`; themePack.test.ts keeps them equal). */
export const KIT_CONTRAST_MORE = { light: { muted: "#3d3f48", faint: "#5a5c67", hair: 0.22 }, dark: { muted: "#c4c6ce", faint: "#a3a5ae", hair: 0.2 } } as const; // style-ok: the kit's own values, which a pack is measured against
const alphaHex = (opaque: string, a: number): string => { const c = parseColor(opaque); return c ? `${hex(c.rgb)}${Math.round(a * 255).toString(16).padStart(2, "0")}` : opaque; };
/** A colour that may carry transparency, as it is drawn on an opaque one. */
const drawnOn = (c: string, bg: Rgb): Rgb => { const p = parseColor(c); return p ? blendOver(p.rgb, p.alpha, bg) : bg; };
/**
 * A pack under Increase contrast, in the shell. The two greys are whichever reads better on the pack's own surfaces, the
 * kit's stronger ones or the pack's own (Poster's and Tint's are already past the kit's, and must not step back). A pack that
 * draws its own hairline gets it at the kit's strength, in the pack's ink, unless its own is stronger still. A pack with no
 * hairline of its own gets none here either: the kit's applies.
 */
export function packContrastMore(p: PackPalette, mode: PackMode): Record<string, string> {
  const surf = surfaceRgbs(p);
  const worst = (c: string) => Math.min(...surf.map((s) => contrastRatio(c, s)));
  const kit = KIT_CONTRAST_MORE[mode];
  const out: Record<string, string> = { muted: worst(p.muted) > worst(kit.muted) ? p.muted : kit.muted, faint: worst(p.faint) > worst(kit.faint) ? p.faint : kit.faint };
  if (p.hair) {
    const strong = alphaHex(p.ink, kit.hair);
    const line = (c: string) => Math.min(...surf.map((s) => contrastRatio(drawnOn(c, s), s)));
    out.hair = line(p.hair) > line(strong) ? p.hair : strong;
  }
  return out;
}

/**
 * A pack's tokens for one app frame (the `pack` message, CONTRACT § 5), under the same three rules as the stylesheet below:
 * the surfaces are left out under Liquid Glass unless the pack is solid, the two greys are left out under Increase contrast,
 * and the accent is not here at all (it travels in the `accent` message, see `packAccent`).
 */
export function packTokens(pack: ThemePack, mode: PackMode, opts: { liquid: boolean; contrastMore: boolean }): Record<string, string> {
  const p = pack[mode];
  return {
    ...radii(pack),
    ...(opts.liquid && pack.material === "any" ? {} : { ...surfaces(p), ...floating(p, mode) }),
    ink: p.ink, ink2: p.ink2, ...accentBound(p, mode), ...overlays(p, mode), ...(opts.contrastMore ? {} : hairlines(p, mode)),
    ...(p.hair && !opts.contrastMore ? { hair: p.hair } : {}),
    ...(opts.contrastMore ? ownStrongerGreys(p, mode) : { muted: p.muted, faint: p.faint }),
    ...p.x,
  };
}
/** Under Increase contrast an app frame keeps the kit's stronger greys; a pack's own grey is sent only where it is stronger still. */
function ownStrongerGreys(p: PackPalette, mode: PackMode): Record<string, string> {
  const more = packContrastMore(p, mode);
  return { ...(more.muted === p.muted ? { muted: p.muted } : {}), ...(more.faint === p.faint ? { faint: p.faint } : {}) };
}

/** A pack's accent for one mode, in the shape of the `accent` message, or null when the pack names none. */
export function packAccent(pack: ThemePack, mode: PackMode): { accent: string; onAccent: string } | null {
  const p = pack[mode];
  return p.accent && p.onAccent ? { accent: p.accent, onAccent: p.onAccent } : null;
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/**
 * Text on this accent the way tokens.css works it out (--on-accent on --accent-fill): white ink on the accent deepened in
 * linear light to luminance .175 when white needs it; black ink on the accent as it is only when it is light (over .5).
 */
export function accentTextPair(c: Rgb): { onAccent: string; fill: string } {
  const y = relativeLuminance(c);
  if (y > 0.5) return { onAccent: "#000000", fill: hex(c) }; // style-ok: black ink on a light accent
  const k = Math.min(1, 0.175 / Math.max(y, 0.0001));
  return { onAccent: "#ffffff", fill: hex(c.map((n) => Math.min(1, Math.max(0, gam(lin(n) * k)))) as unknown as Rgb) }; // style-ok: white ink
}
/**
 * An accent moved just far enough in OKLab lightness (hue and chroma kept; lighter on dark, darker on light) to keep 3:1 on
 * every one of these surfaces, or null when it already does.
 */
function liftAccent(given: Rgb, surf: readonly Rgb[], mode: PackMode): Rgb | null {
  const worst = (a: Rgb) => Math.min(...surf.map((s) => contrastRatio(a, s)));
  if (worst(given) >= PACK_MARK_MIN) return null;
  let L = oklabLightness(given), lifted = given;
  const step = mode === "dark" ? 0.005 : -0.005;
  while (worst(lifted) < PACK_MARK_MIN + 0.05 && L > 0.05 && L < 0.98) {
    L += step;
    lifted = clampLightness(given, mode === "dark" ? { min: L } : { max: L });
  }
  return lifted;
}
const surfaceRgbs = (p: PackPalette): Rgb[] => Object.values(surfaces(p)).map((c) => parseColor(c)?.rgb).filter((c): c is Rgb => !!c);

/**
 * The picker's accents (appearance.ts) are chosen against Classic's surfaces; a pack whose own surfaces sit closer to them
 * (Pencil, Matte and Tint's raised in dark, D-33) would leave a selected tab, a toggle or a focus ring under 3:1. Such an
 * accent is moved (liftAccent) just far enough, and text on it is white or black by contrast. Accents that pass are left
 * exactly as they are. `own` is the pack's own accent, held to the same 3:1 on all of its surfaces, not only ground and raised.
 */
export function packAccentLifts(p: PackPalette, mode: PackMode): { id: string; accent: string; onAccent: string }[] {
  const surf = surfaceRgbs(p);
  const out: { id: string; accent: string; onAccent: string }[] = [];
  const picks: [string, string][] = ACCENTS.filter((a) => a[mode]).map((a) => [a.id, a[mode]]);
  if (p.accent) picks.push(["own", p.accent]);
  for (const [id, c] of picks) {
    const given = parseColor(c)?.rgb;
    const lifted = given ? liftAccent(given, surf, mode) : null;
    if (lifted) out.push({ id, accent: hex(lifted), onAccent: accentTextPair(lifted).onAccent });
  }
  return out;
}

/**
 * The system accent cannot be listed ahead (macOS hands over whichever colour the person chose), so it is bounded instead: the
 * kit draws it at an OKLab lightness capped at --accent-mark-max on light and floored at --accent-mark-min on dark
 * (tokens.css), and this is the loosest bound that keeps the system blue at 3:1 on the pack's surfaces (macOS's other
 * accents sit at or past its lightness, so the same bound carries them). Returns null when the system blue needs no bound here (nothing is written; the kit leaves it alone).
 */
export function systemAccentBound(p: PackPalette, mode: PackMode): number | null {
  const surf = surfaceRgbs(p);
  const blue = rgbOf(mode === "light" ? "#007aff" : "#0a84ff"); // style-ok: the system blues the bound is measured on
  if (!liftAccent(blue, surf, mode)) return null;
  let bound = mode === "light" ? 0.7 : 0.4;
  const step = mode === "light" ? -0.01 : 0.01;
  const holds = (b: number) => [blue].every((c) => Math.min(...surf.map((s) => contrastRatio(clampLightness(c, mode === "light" ? { max: b } : { min: b }), s))) >= PACK_MARK_MIN + 0.02);
  while (!holds(bound) && bound > 0.2 && bound < 0.95) bound = Math.round((bound + step) * 100) / 100;
  return bound;
}

/**
 * The stylesheet for a pack. Every rule is keyed on `data-theme-pack` on the root, so it does nothing until the pack is on,
 * and each rule out-ranks the kit's own (`:root`, `.dark`) without `!important`.
 */
export function themePackCss(pack: ThemePack): string {
  const on = `[data-theme-pack="${pack.id}"]`;
  const glass = pack.material === "any" ? ':not([data-material="liquid"])' : "";
  const rules: string[] = [];
  rules.push(`:root${on}{${decl({ ...radii(pack), ...frameOptionCss(pack.options, FRAME_OPTIONS[pack.frame]) })}}`);
  for (const mode of ["light", "dark"] as const) {
    const p = pack[mode];
    const root = mode === "dark" ? `:root.dark${on}` : `:root:not(.dark)${on}`;
    rules.push(`${root}${glass}{${decl({ ...surfaces(p), ...floating(p, mode) })}}`);
    const extra: Record<string, string> = {};
    if (p.hair) extra.hair = p.hair;
    if (p.find && p.onFind) { extra.find = p.find; extra["on-find"] = p.onFind; }
    rules.push(`${root}{${decl({ ink: p.ink, ink2: p.ink2, ...accentBound(p, mode), ...overlays(p, mode), ...extra, ...p.x })}}`);
    // Pack hairlines apply under no-preference only; `less` and `custom` fall back to the kit's own greys (a deliberate narrow rule).
    rules.push(`@media (prefers-contrast: no-preference){${root}:not([data-contrast="more"]){${decl(hairlines(p, mode))}}}`);
    rules.push(`${root}:not([data-contrast="more"]){${decl({ muted: p.muted, faint: p.faint })}}`);
    // Increase contrast, chosen in Mini or asked for by the system: CSS cannot put a media query and a selector in one list,
    // so the rule is written twice. The second carries the :not() so it out-ranks the greys just above while the system asks.
    const more = decl(packContrastMore(p, mode));
    rules.push(`${root}[data-contrast="more"]{${more}}`);
    rules.push(`@media (prefers-contrast: more){${root}:not([data-contrast="more"]){${more}}}`);
    // A pack's own accent and ink are a pair checked together (4.5:1), so the fill behind text is that accent as it is.
    if (p.accent && p.onAccent) rules.push(`${root}:not([data-accent]){${decl({ "sys-accent": p.accent, "on-accent": p.onAccent, "accent-fill": p.accent })}}`);
    for (const l of packAccentLifts(p, mode)) {
      // A picked accent moved for this pack's surfaces takes the kit's ink and text fill (white on a deepened fill, tokens.css).
      if (l.id === "own") {
        // The pack's own ink stays while it still reads on the moved accent; otherwise the kit's rule (white on a deepened fill).
        const moved = rgbOf(l.accent), ownInk = p.onAccent, declared = ownInk ? parseColor(ownInk)?.rgb : undefined;
        const pair = ownInk && declared && contrastRatio(declared, moved) >= PACK_TEXT_MIN ? { onAccent: ownInk, fill: l.accent } : accentTextPair(moved);
        rules.push(`${root}:not([data-accent]){${decl({ "sys-accent": l.accent, "focus-ring": l.accent, "on-accent": pair.onAccent, "accent-fill": pair.fill })}}`);
      }
      else rules.push(`${root}[data-accent="${l.id}"]{${decl({ "sys-accent": l.accent, "focus-ring": l.accent })}}`);
    }
    const sys = systemAccentBound(p, mode);
    if (sys !== null) rules.push(`${root}{${decl({ [mode === "light" ? "accent-mark-max" : "accent-mark-min"]: String(sys) })}}`);
  }
  rules.push(...lookCss(pack, on));
  // The pack’s own rules last, rebuilt from part names (state/packStyle.ts). Checked when the pack was read; a pack whose
  // text no longer passes (the dialect narrowed since it was saved) keeps its colours and loses its rules.
  const own = pack.style ? sanitizePackStyle(pack.style, styleScope(pack.id)) : null;
  if (own?.ok) rules.push(own.css);
  return rules.join("\n");
}

/**
 * The look's variables (spec 5.3): a rule per mode with no `:not()`, then one shared reset that sets every name to `initial` for
 * Increase contrast (chosen in Mini, then asked for by the system), so `var(--c-x, <literal>)` falls to the kit's own drawing.
 * The reset rules have the base rules' specificity (0,3,0) and come after them, which is why they win. A pack with no look adds nothing.
 */
function lookCss(pack: ThemePack, on: string): string[] {
  const vars = (mode: PackMode) => compileLook(pack.look, lookTokens(pack[mode]), { target: "css" }).c;
  const light = vars("light"), dark = vars("dark");
  const names = [...new Set([...Object.keys(light), ...Object.keys(dark)])];
  if (names.length === 0) return [];
  const set = (c: Record<string, string>) => names.filter((n) => hasOwn(c, n)).map((n) => `--c-${n}:${c[n]}`).join(";");
  const reset = names.map((n) => `--c-${n}:initial`).join(";");
  return [
    `:root:not(.dark)${on}{${set(light)}}`,
    `:root.dark${on}{${set(dark)}}`,
    `:root${on}[data-contrast="more"]{${reset}}`,
    `@media (prefers-contrast: more){:root${on}:not([data-contrast="more"]){${reset}}}`,
  ];
}

/** The value of `data-look` for a pack: its marks joined by a space, "" for variables with no mark, null for no look at all. Marks do not depend on the mode. */
function lookMark(pack: ThemePack): string | null {
  const l = packLook(pack, "light");
  return l.m.length === 0 && Object.keys(l.c).length === 0 ? null : l.m.join(" ");
}

export const PACK_STYLE_ID = "mini-theme-pack";
/** The attributes a pack puts on the root, besides its `data-fo-*` options: every path that takes a pack off or remembers one uses this list. */
export const ROOT_MARKS: readonly string[] = ["data-theme-pack", "data-pack-working", "data-pack-narrow", "data-frame", "data-look"];

/** The `data-fo-*` attributes applyThemePack last wrote to the root. */
let frameMarks: string[] = [];

/** Put a pack on the page, or take it off with `null`. */
export function applyThemePack(pack: ThemePack | null, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  const root = doc?.documentElement;
  if (!doc || !root || typeof root.setAttribute !== "function" || typeof doc.getElementById !== "function") return; // a stubbed DOM (node tests, workers): nothing to mark
  let style = doc.getElementById(PACK_STYLE_ID);
  const wrote = frameMarks; // the data-fo-* marks the last call set, so a later call takes exactly those off
  if (!pack) { style?.remove(); for (const a of [...ROOT_MARKS, "data-pack-switcher", "data-pack-lists", ...wrote]) root.removeAttribute(a); frameMarks = []; if (root.attributes) for (const { name } of Array.from(root.attributes)) if (name.startsWith("data-fo-")) root.removeAttribute(name); forgetBoot(PACK_BOOT_LS, PACK_BOOT_V2_LS); return; }
  if (!style) { style = doc.createElement("style"); style.id = PACK_STYLE_ID; doc.head.appendChild(style); }
  frameMarks = paintPack(pack, root, style, wrote);
  rememberBoot(pack, root, style);
}

/**
 * localStorage key of the last format 1 pack drawn: its sheet and marks, for index.html to put on the page before the first paint.
 * A shell from before format 2 reads exactly this key (it paints `{ id, css, attrs }` when `id` is the chosen pack's id, before
 * it finds out it cannot read a format 2 pack and falls back), so nothing of a format 2 pack may ever be written here.
 */
export const PACK_BOOT_LS = "mini.packBoot";
/** The same memory for a format 2 pack, under a key no earlier shell reads, so a rollback never paints its colours (spec 5.4). */
export const PACK_BOOT_V2_LS = "mini.packBoot.v2";
function forgetBoot(...keys: string[]): void {
  for (const k of keys) { try { localStorage.removeItem(k); } catch { /* private mode */ } }
}
/**
 * Keep the pack just drawn for the next launch: under `mini.packBoot.v2` when it is format 2, under `mini.packBoot` when it is
 * format 1. The other key is cleared, so a copy a build from before the split wrote for a format 2 pack (that key, the pack's
 * id, its sheet) is gone after the first launch of this one, and an old copy of a format 1 pack does not outlive its choice.
 */
function rememberBoot(pack: ThemePack, root: HTMLElement, style: HTMLElement): void {
  if (typeof root.getAttribute !== "function") return; // a stubbed DOM
  const attrs: Record<string, string> = {};
  for (const a of [...ROOT_MARKS, ...frameMarks]) { const v = root.getAttribute(a); if (v !== null) attrs[a] = v; }
  const [keep, drop] = pack.format === 2 ? [PACK_BOOT_V2_LS, PACK_BOOT_LS] : [PACK_BOOT_LS, PACK_BOOT_V2_LS];
  forgetBoot(drop);
  try { localStorage.setItem(keep, JSON.stringify({ id: pack.id, css: style.textContent ?? "", attrs })); } catch { /* private mode: the first frame is Classic */ }
}

/**
 * Everything a pack writes: its stylesheet into `style`, its marks onto `root`. `wrote` is the `data-fo-*` names the last call
 * set, which this one takes off when the pack no longer carries them; the names it set now are returned. applyThemePack (the
 * page) and applyPreview (a preview page, state/packPreview.ts) both call it, so a preview cannot draw a pack differently.
 */
export function paintPack(pack: ThemePack, root: HTMLElement, style: HTMLElement, wrote: readonly string[]): string[] {
  style.textContent = themePackCss(pack);
  root.setAttribute("data-theme-pack", pack.id);
  // The placements the classic shell draws itself (sidebar.css) read these marks. Each is left off for the value that is Mini's
  // own drawing ("pill", "drawer"), so the plain shell carries no mark; and both are left off under any other frame, which
  // draws its own chrome and stage.
  const classic = pack.frame === "classic";
  const mark = (attr: string, value: string | undefined, plain: string) => {
    if (classic && value && value !== plain) root.setAttribute(attr, value);
    else root.removeAttribute(attr);
  };
  mark("data-pack-working", pack.layout.working, "pill");
  mark("data-pack-narrow", pack.layout.narrow, "drawer");
  root.setAttribute("data-frame", pack.frame);
  const look = lookMark(pack);
  if (look === null) root.removeAttribute("data-look");
  else root.setAttribute("data-look", look);
  const marks = frameOptionAttrs(pack.options, FRAME_OPTIONS[pack.frame]);
  for (const a of wrote) if (!(a in marks)) root.removeAttribute(a);
  // A mark the page was loaded with (index.html writes the pack's marks before the bundle runs) is not in `wrote`.
  if (root.attributes) for (const { name } of Array.from(root.attributes)) if (name.startsWith("data-fo-") && !(name in marks)) root.removeAttribute(name);
  for (const [a, v] of Object.entries(marks)) root.setAttribute(a, v);
  return Object.keys(marks);
}

function builtin(raw: unknown, file: string): ThemePack {
  const r = parseThemePack(raw);
  if (!r.ok) throw new Error(`${file}: ${r.errors.join("; ")}`);
  return r.pack;
}
const BUILTIN_FILES: readonly (readonly [raw: unknown, file: string])[] = [
  [night, "themes/night/theme.json"],
  [shapes, "themes/shapes/theme.json"],
  [spine, "themes/spine/theme.json"],
  [pearl, "themes/pearl/theme.json"],
  [dial, "themes/dial/theme.json"],
  [pencil, "themes/pencil/theme.json"],
  [poster, "themes/poster/theme.json"],
  [matte, "themes/matte/theme.json"],
  [tint, "themes/tint/theme.json"],
  [mist, "themes/mist/theme.json"],
  [softLight, "themes/soft-light/theme.json"],
  [crafted, "themes/crafted/theme.json"],
  [fullColour, "themes/full-colour/theme.json"],
];
/**
 * The packs that ship with Mini, in the order the picker lists them. A file that fails its checks stops the build's tests.
 *
 * Each one is checked when it is first read, not when this module loads: a check is some sixty contrast computations,
 * and a window with no pack chosen (the default) never reads one. It is an ordinary array to its readers; its entries
 * are getters that keep their pack.
 */
export const BUILTIN_PACKS: readonly ThemePack[] = (() => {
  const packs: ThemePack[] = [];
  BUILTIN_FILES.forEach(([raw, file], i) => {
    let pack: ThemePack | undefined;
    Object.defineProperty(packs, i, { enumerable: true, get: () => (pack ??= builtin(raw, file)) });
  });
  return packs;
})();
/** The ids of the packs that ship with Mini, read from their files without checking them. */
const BUILTIN_IDS: ReadonlySet<unknown> = new Set(BUILTIN_FILES.map(([raw]) => (raw as { theme?: { id?: unknown } }).theme?.id));
const isBuiltinId = (id: string): boolean => BUILTIN_IDS.has(id);

/** A pack as a `theme.json` again: what Export writes, and how a person's own packs are kept. Reading it back gives the same pack. */
export function packFile(pack: ThemePack): { kind: "pack"; theme: Record<string, unknown> } {
  const mode = (p: PackPalette): Record<string, string> => ({
    ground: p.ground, raised: p.raised, raised2: p.raised2, desk: p.desk, side: p.side, wash: p.wash, field: p.field,
    ink: p.ink, muted: p.muted, faint: p.faint,
    ...(p.accent && p.onAccent ? { accent: p.accent, "on-accent": p.onAccent } : {}),
    ...(p.hair ? { hair: p.hair } : {}),
    ...(p.find && p.onFind ? { find: p.find, "on-find": p.onFind } : {}),
    ...p.x,
  });
  return { kind: "pack", theme: { id: pack.id, name: pack.name, material: pack.material, ...(pack.format === 2 ? { format: 2, ...(pack.look?.scales ? { scales: pack.look.scales } : {}), ...(pack.look?.components ? { components: pack.look.components } : {}), ...(pack.finish ? { finish: pack.finish } : {}) } : {}), radius: pack.radius, ...(Object.keys(pack.layout).length ? { layout: pack.layout } : {}), ...(pack.frame !== "classic" ? { frame: pack.frame } : {}), ...(Object.keys(pack.options).length ? { frameOptions: pack.options } : {}), ...(pack.style ? { style: pack.style } : {}), ...(pack.backdrop ? { backdrop: backdropFile(pack.backdrop) } : {}), ...(pack.wipe ? { wipe: pack.wipe } : {}), ...(pack.welcome ? { welcome: pack.welcome } : {}), tokens: { light: mode(pack.light), dark: mode(pack.dark) } } };
}

/** Kept on this device only for now: the host has no core setting for it yet. */
export const PACK_LS = "mini.themePack";
/** A person's own packs, as theme files. Each is checked again on every read, so a file edited by hand cannot skip the checks. */
export const USER_PACKS_LS = "mini.themePacks";
export const USER_PACKS_MAX = 24;

/** Format 2 packs are kept apart from `USER_PACKS_LS`. A shell from before format 2 refuses such a file whole, and its next add or drop rewrites its own key without what it refused; a key it never reads cannot be rewritten by it, so rolling back and returning keeps the person's themes. */
export const USER_PACKS_V2_LS = "mini.themePacks.v2";

function readUserPackKey(key: string, only2: boolean): ThemePack[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(v)) return [];
    const out: ThemePack[] = [];
    for (const raw of v.slice(0, USER_PACKS_MAX)) {
      const r = parseThemePack(raw);
      if (r.ok && (!only2 || r.pack.format === 2) && !isBuiltinId(r.pack.id) && !out.some((p) => p.id === r.pack.id)) out.push(r.pack);
    }
    return out;
  } catch { return []; }
}
/**
 * Both keys. A format 2 pack still in `USER_PACKS_LS` (written before they had a key of their own) is read, and moves at the next save; the same id in both keys is the one in `USER_PACKS_V2_LS`.
 * Each key is capped on its own and the two together are not: an older shell can fill its key while the format 2 key already holds packs, and cutting the joined list would drop those from the next save. `addUserPack` still refuses an add at the cap, so a longer list cannot grow.
 */
function readUserPacks(): ThemePack[] {
  const byId = new Map<string, ThemePack>();
  for (const p of readUserPackKey(USER_PACKS_LS, false)) byId.set(p.id, p);
  for (const p of readUserPackKey(USER_PACKS_V2_LS, true)) byId.set(p.id, p);
  return [...byId.values()];
}
/** The packs a person has added on this device. */
export const userPacks = signal<readonly ThemePack[]>(readUserPacks());
/** What the shell needs of an installed app to read a theme pack out of it. */
export interface PackSource { id: string; enabled?: boolean; manifest: { pack?: { type?: string; theme?: unknown } } }
/**
 * The theme packs among the installed apps: a package of kind pack whose `pack.type` is `theme` carries the theme
 * block in its manifest (`pack.theme`, data only), so it is read with the same checks as a file. A package that is
 * switched off, fails a check, or reuses the id of a built-in or of an earlier package is left out.
 */
export function readInstalledPacks(apps: readonly PackSource[]): ThemePack[] {
  const out: ThemePack[] = [];
  for (const a of apps) {
    if (a.enabled === false || a.manifest.pack?.type !== "theme") continue;
    const r = parseThemePack({ kind: "pack", theme: a.manifest.pack.theme });
    if (r.ok && !isBuiltinId(r.pack.id) && !out.some((p) => p.id === r.pack.id)) out.push(r.pack);
  }
  return out;
}
/** Kept on this device so the chosen pack is drawn at start, before the host has answered with the installed apps. */
export const INSTALLED_PACKS_LS = "mini.themePacks.installed";
function readInstalledCache(): ThemePack[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(INSTALLED_PACKS_LS) ?? "[]");
    return Array.isArray(v) ? readInstalledPacks(v.map((theme, i) => ({ id: String(i), manifest: { pack: { type: "theme", theme: (theme as { theme?: unknown })?.theme } } }))) : [];
  } catch { return []; }
}
/** The packs that came as installed packages (Library, kind Pack). Set by the store each time the installed apps are read. */
export const installedPacks = signal<readonly ThemePack[]>(readInstalledCache());
export function setInstalledPacks(apps: readonly PackSource[]): void {
  const next = readInstalledPacks(apps);
  installedPacks.value = next;
  try { localStorage.setItem(INSTALLED_PACKS_LS, JSON.stringify(next.map(packFile))); } catch { /* private mode: read again at the next start */ }
  // The chosen pack was not known when the window started (nothing kept on this device yet): it is drawn now.
  if (themePackPref.peek() === null) { const chosen = readChoice(); if (chosen) themePackPref.value = chosen; }
}
/** Every pack the picker lists: the built-ins, the installed packages, then the person's own (which win an id they share). */
export const allPacks = computed<readonly ThemePack[]>(() => [
  ...BUILTIN_PACKS,
  ...installedPacks.value.filter((p) => !userPacks.value.some((u) => u.id === p.id)),
  ...userPacks.value,
]);
/** The pack with this id. No pack chosen (`null`) is answered without reading the list, so the built-ins stay unchecked. */
export const packById = (id: string | null): ThemePack | null => (id === null ? null : allPacks.value.find((p) => p.id === id) ?? null);
export const isUserPack = (id: string | null): boolean => userPacks.value.some((p) => p.id === id);

function readChoice(): string | null {
  try { const v: unknown = JSON.parse(localStorage.getItem(PACK_LS) ?? "null"); return typeof v === "string" && packById(v) ? v : null; } catch { return null; }
}
/** The chosen pack's id, or null for Mini's own colours. */
export const themePackPref = signal<string | null>(readChoice());
/** The chosen pack's rule for a narrow window (`layout.narrow`), or null for Mini's own. */
export const packNarrowRule = computed<PackNarrow | null>(() => {
  const id = themePackPref.value;
  return (id ? allPacks.value.find((p) => p.id === id)?.layout.narrow : undefined) ?? null;
});
/** The chosen pack's frame; "classic" (Mini's own drawing) with no pack. A choice naming a pack that was refused is no choice. */
export const packFrame = computed<PackFrame>(() => {
  const id = themePackPref.value;
  return (id ? allPacks.value.find((p) => p.id === id)?.frame : undefined) ?? "classic";
});

/** The chosen pack's finish, or null for a pack with none and for no pack. */
export const packFinish = computed<PackFinish | null>(() => packById(themePackPref.value)?.finish ?? null);
/** The front app's colour on the root, over the theme's own (`tokens.<mode>.x-app` and the two beside it); taken off again with no app in front or no finish. */
export function paintFrontTint(pack: ThemePack | null, mode: PackMode, appId: string | null, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  const style = doc?.documentElement?.style;
  if (!style || typeof style.setProperty !== "function") return; // a stubbed DOM
  const own = pack?.finish && appId ? tintTokens(pack[mode], mode, appId) : null;
  for (const k of FINISH_TOKENS) if (own) style.setProperty(`--${k}`, own[k] as string); else if (style.getPropertyValue(`--${k}`)) style.removeProperty(`--${k}`);
}

function saveUserPacks(next: readonly ThemePack[]): void {
  userPacks.value = next;
  const two = next.filter((p) => p.format === 2);
  try {
    // The key an older shell does not read goes first: if the second write fails, a format 2 pack is still stored.
    if (two.length) localStorage.setItem(USER_PACKS_V2_LS, JSON.stringify(two.map(packFile))); else localStorage.removeItem(USER_PACKS_V2_LS);
    localStorage.setItem(USER_PACKS_LS, JSON.stringify(next.filter((p) => p.format !== 2).map(packFile)));
  } catch { /* private mode: kept for this window only */ }
}

/**
 * A mod: a theme file that says `"extends": "night"` and gives only what it changes. The pack it names (one that ships
 * with Mini, or one already added) is written out as a file and the mod's fields are laid over it: `tokens.light`,
 * `tokens.dark`, `layout` and `backdrop` name by name, every other field whole. What comes out is an ordinary theme file with no
 * `extends`, so it goes through every check, and a later change to the pack it came from does not reach it. The
 * surfaces the first pack left Mini to work out are fixed values by then: a mod that moves `ground` gives the others too.
 */
export function extendPack(raw: unknown): { ok: true; file: unknown } | { ok: false; errors: string[] } {
  if (!isObj(raw) || !isObj(raw.theme) || raw.theme.extends === undefined) return { ok: true, file: raw };
  const { extends: from, ...given } = raw.theme;
  const base = typeof from === "string" ? packById(from) : null;
  if (!base) return { ok: false, errors: [`theme.extends must name a pack you have: ${allPacks.value.map((p) => p.id).join(", ")}`] };
  if (given.id === base.id) return { ok: false, errors: [`theme.id must differ from the pack it extends ("${base.id}")`] };
  const b = packFile(base).theme;
  const over = (a: unknown, c: unknown): unknown => (c === undefined ? a : isObj(a) && isObj(c) ? { ...a, ...c } : c);
  const bt = isObj(b.tokens) ? b.tokens : {};
  const gt = given.tokens;
  const tokens = gt === undefined ? bt : isObj(gt) ? { ...gt, light: over(bt.light, gt.light), dark: over(bt.dark, gt.dark) } : gt;
  // A backdrop is laid over field by field too (state/backdrop.ts); its colours, mode by mode.
  const bb = isObj(b.backdrop) ? b.backdrop : undefined, gb = given.backdrop;
  const backdrop = isObj(bb) && isObj(gb) ? { ...bb, ...gb, ...(isObj(bb.colors) && isObj(gb.colors) ? { colors: { ...bb.colors, ...gb.colors } } : {}) } : over(bb, gb);
  // `scales` merge by kind and name, `components` by component, state and slot; the child wins. New objects are built, never written into.
  const scales = merge(b.scales, given.scales, 2), components = merge(b.components, given.components, 3);
  return { ok: true, file: { kind: raw.kind, theme: { ...b, ...given, layout: over(b.layout, given.layout), ...(backdrop === undefined ? {} : { backdrop }), ...(scales === undefined ? {} : { scales }), ...(components === undefined ? {} : { components }), tokens } } };
}

/** `a` with `c` laid over it, `levels` deep, by own keys only; whatever is not an object on both sides is replaced by `c`. Neither input is changed. */
function merge(a: unknown, c: unknown, levels: number): unknown {
  if (c === undefined) return a;
  if (levels === 0 || !isObj(a) || !isObj(c)) return c;
  const out = new Map<string, unknown>(Object.entries(a));
  for (const [k, v] of Object.entries(c)) out.set(k, out.has(k) ? merge(out.get(k), v, levels - 1) : v);
  return Object.fromEntries(out);
}

/**
 * Add a person's own pack from a theme file. It passes the same checks as a built-in. A file with the id of a pack already
 * added replaces that pack; the id of a built-in is refused, so a mod is always its own entry.
 */
export function addUserPack(file: unknown): PackResult {
  const ext = extendPack(file);
  if (!ext.ok) return ext;
  const raw = ext.file;
  const r = parseThemePack(raw);
  if (!r.ok) return r;
  if (isBuiltinId(r.pack.id)) return { ok: false, errors: [`theme.id "${r.pack.id}" is a pack that ships with Mini; give your pack another id`] };
  const rest = userPacks.value.filter((p) => p.id !== r.pack.id);
  if (rest.length >= USER_PACKS_MAX) return { ok: false, errors: [`you can keep ${USER_PACKS_MAX} packs of your own; take one out first`] };
  saveUserPacks([...rest, r.pack]);
  return r;
}

/** Take out one of a person's own packs. If it was the one in use, Mini goes back to its own colours. */
export function dropUserPack(id: string): boolean {
  if (!isUserPack(id)) return false;
  if (themePackPref.value === id) setThemePack(null);
  saveUserPacks(userPacks.value.filter((p) => p.id !== id));
  return true;
}

/** For tests: read the person's packs and the choice from storage again. */
export function reloadThemePacksForTests(): void { userPacks.value = readUserPacks(); installedPacks.value = readInstalledCache(); themePackPref.value = readChoice(); }

/** Choose a pack, or `null` for none. An id that is not a pack changes nothing. */
export function setThemePack(id: string | null): boolean {
  if (id !== null && !packById(id)) return false;
  themePackPref.value = id;
  try { if (id === null) localStorage.removeItem(PACK_LS); else localStorage.setItem(PACK_LS, JSON.stringify(id)); } catch { /* private mode */ }
  return true;
}
