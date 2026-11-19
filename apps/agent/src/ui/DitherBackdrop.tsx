// The Agent's artwork: sunlight falling through a forest canopy behind the chat, and the small ocean orb on the hero
// card. Both are ordered-dithered (8×8 Bayer) onto a small palette and painted once: the backdrop again only when the
// pane changes size, so an idle view costs nothing. Where a 2D canvas is not available the CSS gradients behind the
// canvases (agent.css, `.ag-dither` and `.hero-orb`) stand in.
import { useEffect, useRef } from "preact/hooks";

/**
 * `hero`: the full artwork behind a new chat. `thread`: the same forest behind an open chat, clear at the canopy, the
 * sunbeam's entry, the lit undergrowth and the margins, and a quiet dithered presence behind the reading lane.
 */
export type DitherVariant = "hero" | "thread";

/** One art pixel covers this many CSS pixels; the canvas is scaled up with `image-rendering: pixelated`. */
export const DITHER_CELL = 2;

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** Shadow to sunlit haze, in two ramps of the same length: grey-green moss, and the yellower olive of lit leaves. Both end in the cream of the beam. */
const MOSS = ["#050704", "#0b1008", "#131b0d", "#1b2612", "#283419", "#384722", "#4d5d2e", "#647341", "#7f8b5b", "#9ba47a", "#b7bc98", "#d0cfb4", "#e6e1cb"].map(rgb);
const OLIVE = ["#050704", "#0a1005", "#121c07", "#1c2c0a", "#2a400d", "#3b5711", "#4f7016", "#66881e", "#809f33", "#9db356", "#bac684", "#d3d3ae", "#e6e1cb"].map(rgb);
const TOP = MOSS.length - 1;

/** The 8×8 Bayer matrix as thresholds in (0, 1). */
export const BAYER8: readonly number[] = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map((n) => (n + 0.5) / 64);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (t: number) => t * t * (3 - 2 * t);
const smoothstep = (a: number, b: number, v: number) => ease(clamp01((v - a) / (b - a)));

/** A repeatable pseudo-random value in [0, 1) for a lattice point: the picture is the same on every paint. */
function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const tx = ease(x - xi), ty = ease(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** Value noise summed over octaves, back in [0, 1]. */
function fbm(x: number, y: number, octaves: number): number {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y);
    norm += amp;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.7;
    amp *= 0.5;
  }
  return sum / norm;
}

// The light falls down and to the left; everything streaks along this direction.
const FALL_X = -0.62, FALL_Y = 0.785;
const blob = (nx: number, ny: number, cx: number, cy: number, rx: number, ry: number) => Math.exp(-(((nx - cx) / rx) ** 2 + ((ny - cy) / ry) ** 2));

/** The scene at one point: the final brightness and warmth, and the light sources behind them (each in 0..1). */
export interface ForestLight {
  /** Brightness. */
  lum: number;
  /** How far the colour leans from grey-green moss to sunlit olive. */
  warm: number;
  /** The diagonal sunbeam, strongest where it enters at the top. */
  beam: number;
  /** The bright sky the beam falls from, upper right. */
  sky: number;
  /** The lit undergrowth, bottom left. */
  glow: number;
}

/**
 * The scene at a point (`nx`, `ny` in 0..1; `aspect` is width / height so the beam keeps its angle at any size). Pure.
 */
export function forestLight(nx: number, ny: number, aspect: number): ForestLight {
  const x = nx * aspect;
  const along = x * FALL_X + ny * FALL_Y;
  const across = x * FALL_Y - ny * FALL_X;
  // Long thin streaks (fine across the fall, slow along it), a finer grain, and round dapples of canopy shade.
  const streak = fbm(across * 9, along * 0.8, 4);
  const grain = noise(across * 37 + 40, along * 1.9 + 3);
  const canopy = fbm(x * 2.4 + 11, ny * 2.4 + 5, 3);
  // The beam enters at the top edge, right of centre, and fades as it falls; the sky it comes from is brightest there.
  const entry = 0.66 * aspect;
  const band = Math.exp(-(((across - entry * FALL_Y) / 0.4) ** 2));
  const beam = band * Math.exp(-Math.max(0, along - entry * FALL_X) * 1.5);
  const sky = blob(nx, ny, 0.74, -0.06, 0.46, 0.3);
  const glow = blob(nx, ny, 0.04, 1.02, 0.52, 0.44); // lit undergrowth, bottom left
  // Soft shade at the edges, leaving enough canopy light behind the smoked-glass card for the blur to tint it.
  const shade = 0.05 * blob(nx, ny, 0.5, 0.52, 0.4, 0.26) + 0.14 * blob(nx, ny, 0.1, 0.46, 0.3, 0.2) + 0.18 * blob(nx, ny, 0.97, 0.66, 0.34, 0.3);
  const lit = 0.3 + 0.7 * streak;
  const lum = 0.15 + 0.62 * beam * lit + 0.5 * sky * lit + 0.4 * glow * lit + 0.42 * (streak - 0.5) + 0.12 * (grain - 0.5) + 0.14 * (canopy - 0.5) - shade;
  return { lum: clamp01(lum), warm: clamp01(glow * 1.15 + 0.3 * (canopy - 0.5) + 0.12 - (beam + sky) * 0.55), beam, sky, glow };
}

/** A thread holds the scene slightly below the hero, and lifts the midtones under the beam and the sky by up to this. */
const THREAD_SCALE = 0.9;
const THREAD_LIFT = 0.12;

/**
 * The brightness a thread paints at a point: the scene held a touch below the hero's (so the lit tones never glare
 * beside text) with the midtones lifted where the beam and the sky fall, so the streaks still step across the ramp
 * instead of sinking into its two darkest colours. Pure.
 */
export function threadTone({ lum, beam, sky }: Pick<ForestLight, "lum" | "beam" | "sky">): number {
  const mid = 4 * lum * (1 - lum); // 1 at mid-grey, 0 at either end: the lift never washes out shadows or highlights
  return clamp01(lum * THREAD_SCALE + THREAD_LIFT * clamp01(beam + sky) * mid);
}

/** Opacity of a thread's backdrop behind the reading lane, and where the artwork is meant to be seen. */
export const THREAD_ALPHA_LANE = 0.26;
export const THREAD_ALPHA_OPEN = 0.84;

/**
 * How much of the artwork a thread shows at a point (`nx`, `ny` in 0..1), from `THREAD_ALPHA_LANE` behind the reading
 * lane to `THREAD_ALPHA_OPEN` across the upper canopy, the sunbeam's entry (upper right), the lit undergrowth (bottom
 * left) and the margins. Every region is a smooth ramp, so the mask itself never draws an edge. Pure.
 */
export function threadAlpha(nx: number, ny: number): number {
  const canopy = smoothstep(0.42, 0.24, ny);
  const margins = smoothstep(0.18, 0.32, Math.abs(nx - 0.5));
  const entry = blob(nx, ny, 0.74, 0.02, 0.3, 0.3);
  const undergrowth = blob(nx, ny, 0.05, 1, 0.36, 0.3);
  const open = Math.max(canopy, margins, entry, undergrowth);
  return THREAD_ALPHA_LANE + (THREAD_ALPHA_OPEN - THREAD_ALPHA_LANE) * open;
}

/**
 * Fill `px` (RGBA, `cols` × `rows`) with the dithered scene. Each pixel takes one of two neighbouring palette colours,
 * chosen by the Bayer threshold at its position, so every step between tones is a visible pattern. Pure.
 */
export function paintDither(px: Uint8ClampedArray, cols: number, rows: number, variant: DitherVariant): void {
  const aspect = cols / rows;
  const thread = variant === "thread";
  for (let y = 0, o = 0; y < rows; y++) {
    const ny = (y + 0.5) / rows;
    for (let x = 0; x < cols; x++, o += 4) {
      const nx = (x + 0.5) / cols;
      const light = forestLight(nx, ny, aspect);
      const level = (thread ? threadTone(light) : light.lum) * TOP;
      const floor = Math.floor(level);
      const step = Math.min(TOP, floor + (level - floor > BAYER8[((y & 7) << 3) | (x & 7)] ? 1 : 0));
      // The same matrix, shifted, decides the ramp: the two never line up into bands.
      const c = (light.warm > BAYER8[(((y + 3) & 7) << 3) | ((x + 5) & 7)] ? OLIVE : MOSS)[step];
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
      // Behind a thread the forest frames the conversation; the text itself sits on cushions (agent.css, `.ag-art-thread`).
      px[o + 3] = thread ? Math.round(255 * threadAlpha(nx, ny)) : 255;
    }
  }
}

/** How long the pane's size must hold still before the backdrop is painted again. */
const RESIZE_SETTLE_MS = 120;

export function DitherBackdrop({ variant }: { variant: DitherVariant }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      // no canvas here: the CSS gradient stays
    }
    if (!ctx) return;
    const pen = ctx;
    let painted = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const paint = () => {
      const cols = Math.ceil(host.clientWidth / DITHER_CELL), rows = Math.ceil(host.clientHeight / DITHER_CELL);
      if (!cols || !rows || painted === `${cols}x${rows}`) return;
      painted = `${cols}x${rows}`;
      canvas.width = cols;
      canvas.height = rows;
      const image = pen.createImageData(cols, rows);
      paintDither(image.data, cols, rows, variant);
      pen.putImageData(image, 0, 0);
    };
    paint();
    if (typeof ResizeObserver === "undefined") return;
    // A resize repaints once the size has settled (the canvas stretches until then); nothing else ever wakes this up.
    const sizes = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(paint, RESIZE_SETTLE_MS);
    });
    sizes.observe(host);
    return () => {
      sizes.disconnect();
      clearTimeout(timer);
    };
  }, [variant]);
  return <div class={`ag-dither ${variant}`} aria-hidden="true" data-mini-region="off"><canvas ref={ref} /></div>;
}

// ---------------------------------------------------------------- the hero orb

/** The orb is this many art pixels across; its canvas is drawn at `.hero-orb`'s size. */
export const ORB_SIZE = 30;

/** Deep ocean to the white of a breaking crest. */
const OCEAN = ["#020b16", "#04182b", "#062a47", "#0a3f66", "#115a87", "#1c78a8", "#3996c2", "#69b5d6", "#a3d3e6", "#d6edf4", "#f6fcfd"].map(rgb);

/**
 * Fill `px` (RGBA, `size` × `size`) with the orb: a sphere lit from the upper left, icy crests rolling across its top
 * and deep water below, dithered like the backdrop. Outside the sphere stays transparent. Pure.
 */
export function paintOrb(px: Uint8ClampedArray, size: number): void {
  const top = OCEAN.length - 1;
  for (let y = 0, o = 0; y < size; y++) {
    const v = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++, o += 4) {
      const u = ((x + 0.5) / size) * 2 - 1;
      const r2 = u * u + v * v;
      if (r2 > 1) {
        px[o + 3] = 0;
        continue;
      }
      const z = Math.sqrt(1 - r2);
      // Lambert light from the upper left, then the water: crests where the swell peaks, thinning towards the bottom.
      const light = clamp01(-0.42 * u - 0.62 * v + 0.66 * z);
      const swell = fbm(u * 2.6 + 4.2, v * 5.2 + u * 1.4 + 1.7, 3);
      const crest = smoothstep(0.46, 0.7, swell) * smoothstep(0.62, -0.5, v);
      const depth = smoothstep(-0.75, 0.85, v);
      const lum = clamp01(0.5 - 0.44 * depth + 0.34 * (light - 0.45) + 0.46 * crest + 0.2 * (swell - 0.5)) * (0.5 + 0.5 * Math.sqrt(z));
      const level = lum * top;
      const floor = Math.floor(level);
      const c = OCEAN[Math.min(top, floor + (level - floor > BAYER8[((y & 7) << 3) | (x & 7)] ? 1 : 0))];
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
      px[o + 3] = 255;
    }
  }
}

/** The agent's mark on the hero card. Without a 2D canvas the CSS gradient of `.hero-orb` is what shows. */
export function HeroOrb() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      // no canvas here: the CSS gradient stays
    }
    if (!ctx) return;
    const image = ctx.createImageData(ORB_SIZE, ORB_SIZE);
    paintOrb(image.data, ORB_SIZE);
    ctx.putImageData(image, 0, 0);
  }, []);
  return <span class="hero-orb" aria-hidden="true"><canvas ref={ref} width={ORB_SIZE} height={ORB_SIZE} /></span>;
}
