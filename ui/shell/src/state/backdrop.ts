// Theme backdrop (Labs, `labs.backdrop`, off by default): a theme pack's optional `backdrop` block, the moving background
// drawn behind onboarding. After a design post of fine glowing grain lit by a warm light, with a slow shadow passing over it,
// and particles that part around the mark in the middle.
//
// The block is data only, like the rest of a pack: a few names from fixed lists, numbers inside ranges, and plain hex colours.
// It never carries a script, a URL or an image, so a pack published through the portal to an organisation's joiners can set
// it without reaching anything. Every field is optional; what a pack leaves out is filled from its own palette, so a pack with
// no block still gets a backdrop in its colours. Leaf module: no store, no DOM.
import { parseColor } from "@mini/kit";
import type { PackMode } from "./themePack";

export const BACKDROP_PARTICLES = ["dust", "embers", "snow", "stars", "none"] as const;
export type BackdropParticles = (typeof BACKDROP_PARTICLES)[number];
/** How the particles move: drift on a slow current, swirl round the middle, rise like sparks, or fall like snow. */
export const BACKDROP_FLOWS = ["drift", "swirl", "rise", "fall"] as const;
export type BackdropFlow = (typeof BACKDROP_FLOWS)[number];
/** Where the light comes from. It moves a little around that place. */
export const BACKDROP_LIGHTS = ["top-left", "top-right", "bottom-left", "bottom-right", "center"] as const;
export type BackdropLight = (typeof BACKDROP_LIGHTS)[number];
/** What the particles move away from: the pointer and the card in the middle, or nothing. */
export const BACKDROP_REACTS = ["pointer", "none"] as const;
export type BackdropReact = (typeof BACKDROP_REACTS)[number];

/** A pack's backdrop as written: only what the pack gave. */
export interface PackBackdrop {
  particles?: BackdropParticles;
  /** 0 to 1: how many particles, as a share of the most Mini draws. */
  density?: number;
  /** 0 to 2: 0 holds them still, 1 is the default pace. */
  speed?: number;
  flow?: BackdropFlow;
  light?: BackdropLight;
  /** 0 to 1: how bright the light is. */
  glow?: number;
  /** 0 to 1: how dark the shadow that passes over is; 0 for none. */
  shade?: number;
  /** 0 to 1: film grain over everything. */
  grain?: number;
  react?: BackdropReact;
  /** The light's colour and the particles' colour, per mode. Each is optional and defaults from the palette. */
  colors?: Partial<Record<PackMode, BackdropColors>>;
}
export interface BackdropColors { glow?: string; particle?: string }

/** The most particles Mini draws, at any size and density. */
export const BACKDROP_MAX_PARTICLES = 2400;
/** Square CSS pixels of window per particle at density 1, before the cap. */
const AREA_PER_PARTICLE = 320;

const OPAQUE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUMBERS: Readonly<Record<string, readonly [number, number]>> = { density: [0, 1], speed: [0, 2], glow: [0, 1], shade: [0, 1], grain: [0, 1] };
const NAMES: Readonly<Record<string, readonly string[]>> = { particles: BACKDROP_PARTICLES, flow: BACKDROP_FLOWS, light: BACKDROP_LIGHTS, react: BACKDROP_REACTS };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Read `theme.backdrop`. Undefined is no block (null); anything unknown or out of range is an error, as for the rest of a pack. */
export function readBackdrop(raw: unknown, errors: string[]): PackBackdrop | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) { errors.push("theme.backdrop must be an object"); return null; }
  const out: PackBackdrop = {};
  const before = errors.length;
  for (const [k, v] of Object.entries(raw)) {
    if (k in NUMBERS) {
      const [lo, hi] = NUMBERS[k];
      if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) errors.push(`backdrop.${k} must be a number from ${lo} to ${hi}`);
      else (out as Record<string, unknown>)[k] = v;
    } else if (k in NAMES) {
      if (typeof v === "string" && NAMES[k].includes(v)) (out as Record<string, unknown>)[k] = v;
      else errors.push(`backdrop.${k} must be one of ${NAMES[k].join(", ")}`);
    } else if (k === "colors") {
      const c = readColors(v, errors);
      if (c) out.colors = c;
    } else errors.push(`backdrop.${k} is not part of a backdrop`);
  }
  return errors.length > before ? null : out;
}

function readColors(raw: unknown, errors: string[]): Partial<Record<PackMode, BackdropColors>> | null {
  if (!isObj(raw)) { errors.push("backdrop.colors must be an object"); return null; }
  const out: Partial<Record<PackMode, BackdropColors>> = {};
  for (const [mode, v] of Object.entries(raw)) {
    if (mode !== "light" && mode !== "dark") { errors.push(`backdrop.colors.${mode} is not a mode; give light and dark`); continue; }
    if (!isObj(v)) { errors.push(`backdrop.colors.${mode} must be an object`); continue; }
    const m: BackdropColors = {};
    for (const [k, c] of Object.entries(v)) {
      if (k !== "glow" && k !== "particle") { errors.push(`backdrop.colors.${mode}.${k} is not a backdrop colour; give glow or particle`); continue; }
      if (typeof c !== "string" || !OPAQUE.test(c)) { errors.push(`backdrop.colors.${mode}.${k} must be a hex colour with no transparency`); continue; }
      m[k] = c.toLowerCase();
    }
    out[mode] = m;
  }
  return out;
}

/** The block as a file writes it again (the same object, in a fixed key order). */
export function backdropFile(b: PackBackdrop): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ["particles", "density", "speed", "flow", "light", "glow", "shade", "grain", "react"] as const) if (b[k] !== undefined) out[k] = b[k];
  if (b.colors && Object.keys(b.colors).length) out.colors = b.colors;
  return out;
}

/** Everything the renderer needs, with no field left to guess. Colours are hex. */
export interface ResolvedBackdrop {
  particles: BackdropParticles; density: number; speed: number; flow: BackdropFlow; light: BackdropLight;
  glow: number; shade: number; grain: number; react: BackdropReact;
  ground: string; glowColor: string; particleColor: string; dark: boolean;
}
/** The palette a backdrop is drawn from: the pack's (or Mini's own, read from the page) for the mode in use. */
export interface BackdropPalette { ground: string; ink: string; accent: string | null }

/** The flow each kind of particle moves in when the pack does not say. */
const FLOW_FOR: Record<BackdropParticles, BackdropFlow> = { dust: "drift", embers: "rise", snow: "fall", stars: "drift", none: "drift" };

/** Fill a backdrop from its pack's palette. A pack with no block gets Mini's default: fine dust lit from the top right. */
export function resolveBackdrop(b: PackBackdrop | null, palette: BackdropPalette, mode: PackMode): ResolvedBackdrop {
  const g = b ?? {};
  const particles = g.particles ?? "dust";
  const own = g.colors?.[mode] ?? {};
  const glowColor = own.glow ?? palette.accent ?? palette.ink;
  return {
    particles, flow: g.flow ?? FLOW_FOR[particles], light: g.light ?? "top-right", react: g.react ?? "pointer",
    density: g.density ?? 0.5, speed: g.speed ?? 1, glow: g.glow ?? 0.6, shade: g.shade ?? 0.5, grain: g.grain ?? 0.25,
    ground: palette.ground, glowColor, particleColor: own.particle ?? mixHex(glowColor, palette.ink, 0.35), dark: mode === "dark",
  };
}

/** How many particles to draw on a `width` by `height` (CSS px) area. Never more than BACKDROP_MAX_PARTICLES; none for "none". */
export function particleCount(r: Pick<ResolvedBackdrop, "particles" | "density">, width: number, height: number): number {
  if (r.particles === "none" || r.density <= 0 || width <= 0 || height <= 0) return 0;
  const per = r.particles === "dust" ? AREA_PER_PARTICLE : r.particles === "stars" ? AREA_PER_PARTICLE * 4 : AREA_PER_PARTICLE * 6;
  return Math.min(BACKDROP_MAX_PARTICLES, Math.round((width * height * r.density) / per));
}

/**
 * The pack whose backdrop onboarding draws: the one the person chose; else, before they have chosen, the first installed pack
 * that brings a backdrop of its own (an organisation's theme, installed for its joiners through the portal); else none, which
 * is Mini's own default.
 */
export function backdropPack<P extends { backdrop: PackBackdrop | null }>(chosen: P | null, installed: readonly P[]): P | null {
  return chosen ?? installed.find((p) => p.backdrop !== null) ?? null;
}

// ---- colour helpers (hex in, hex out) --------------------------------------------------------------------------------

const toRgb = (h: string): [number, number, number] => {
  const c = parseColor(h);
  return c ? (c.rgb.map((n) => Math.round(n * 255)) as [number, number, number]) : [128, 128, 128];
};
/** `a` moved `t` of the way towards `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const x = toRgb(a), y = toRgb(b);
  return `#${x.map((n, i) => Math.round(n + (y[i] - n) * t).toString(16).padStart(2, "0")).join("")}`;
}
/** A hex colour as `r,g,b` for an rgba() the renderer writes. */
export const rgbOf = (h: string): string => toRgb(h).join(",");
/** A CSS colour as read from the page (hex or rgb()), as opaque hex; null when it is not a plain opaque colour. */
export function opaqueHex(css: string | null | undefined): string | null {
  const c = css ? parseColor(css) : null;
  if (!c || c.alpha < 1) return null;
  return `#${c.rgb.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
}
/** Mini's own colours (ui/kit/src/tokens.css), for when the page's cannot be read. */
export const MINI_PALETTE: Record<PackMode, BackdropPalette> = {
  light: { ground: "#fafafb", ink: "#111216", accent: "#007aff" }, // style-ok: fallback copy of tokens.css for the canvas, which cannot read var()
  dark: { ground: "#0c0c0e", ink: "#f5f5f7", accent: "#0a84ff" }, // style-ok: fallback copy of tokens.css for the canvas, which cannot read var()
};

/**
 * A backdrop `k` of the way (0 to 1) from `a` to `b`: colours and numbers move, names (particles, flow, light, react)
 * switch to `b`'s at once. Drawn while the theme changes, so the room changes colour instead of cutting to the next one.
 */
export function blendBackdrop(a: ResolvedBackdrop, b: ResolvedBackdrop, k: number): ResolvedBackdrop {
  const t = Math.max(0, Math.min(1, k));
  if (t >= 1) return b;
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    ...b,
    density: b.density, speed: n(a.speed, b.speed), glow: n(a.glow, b.glow), shade: n(a.shade, b.shade), grain: n(a.grain, b.grain),
    ground: mixHex(a.ground, b.ground, t), glowColor: mixHex(a.glowColor, b.glowColor, t), particleColor: mixHex(a.particleColor, b.particleColor, t),
    dark: t < 0.5 ? a.dark : b.dark,
  };
}
/** True when two filled backdrops would draw the same. */
export const sameBackdrop = (a: ResolvedBackdrop, b: ResolvedBackdrop): boolean => JSON.stringify(a) === JSON.stringify(b);
