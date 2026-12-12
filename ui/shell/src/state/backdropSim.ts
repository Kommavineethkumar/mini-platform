// Theme backdrop (Labs, `labs.backdrop`): the particles' motion and the drawing of one frame, apart from any DOM so the
// tests can step them. The shape is set by a pack's `backdrop` block once filled (state/backdrop.ts, ResolvedBackdrop):
// a light that wanders a little round its corner, a soft shadow that passes slowly across, fine particles lit by the light
// and dimmed by the shadow, and a film grain over it all. Particles move away from the pointer and part round the card in
// the middle, the way the grain in the design post parts round its logomark.
import { rgbOf, type BackdropFlow, type BackdropLight, type ResolvedBackdrop } from "./backdrop";

export interface Field { n: number; x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array; phase: Float32Array }
/** A rectangle in the backdrop's own CSS pixels. */
export interface Rect { x: number; y: number; w: number; h: number }
export interface StepInput {
  /** Seconds since the last step (capped by the caller) and since the start. */
  dt: number; t: number;
  w: number; h: number; flow: BackdropFlow; speed: number; stars: boolean;
  pointer: { x: number; y: number } | null; avoid: readonly Rect[];
}

/** How near the pointer moves particles away, and how far out a card's edge pushes them. In CSS px. */
export const POINTER_REACH = 120;
export const AVOID_MARGIN = 22;
/** The pace particles drift at, in CSS px a second at speed 1. */
const PACE = 16;

export function seedField(n: number, w: number, h: number, rnd: () => number = Math.random): Field {
  const f: Field = { n, x: new Float32Array(n), y: new Float32Array(n), vx: new Float32Array(n), vy: new Float32Array(n), phase: new Float32Array(n) };
  for (let i = 0; i < n; i++) { f.x[i] = rnd() * w; f.y[i] = rnd() * h; f.phase[i] = rnd(); }
  return f;
}

/** The velocity a particle is drawn towards at `(x, y)`, in CSS px a second at speed 1. */
function target(flow: BackdropFlow, x: number, y: number, t: number, p: number, w: number, h: number): [number, number] {
  switch (flow) {
    case "rise": return [Math.sin(t * 0.8 + p * 6.28) * 8, -(PACE + p * 22)];
    case "fall": return [Math.sin(t * 0.5 + p * 6.28) * 10, PACE * 0.8 + p * 14];
    case "swirl": {
      const dx = x - w / 2, dy = y - h / 2;
      const d = Math.hypot(dx, dy) || 1;
      const breathe = Math.sin(t * 0.3 + p * 6.28) * 4;
      return [(-dy / d) * PACE * 1.4 + (dx / d) * breathe, (dx / d) * PACE * 1.4 + (dy / d) * breathe];
    }
    default: {
      const a = Math.sin(x * 0.004 + t * 0.15 + p * 2) * Math.PI + Math.cos(y * 0.005 - t * 0.1);
      return [Math.cos(a) * PACE, Math.sin(a) * PACE];
    }
  }
}

/** Move every particle one step. Particles leaving one edge come back at the other. */
export function stepField(f: Field, s: StepInput): void {
  const { dt, t, w, h, speed, pointer, avoid } = s;
  if (w <= 0 || h <= 0) return;
  const ease = Math.min(1, dt * 2);
  const pace = s.stars ? speed * 0.2 : speed;
  const reach2 = POINTER_REACH * POINTER_REACH;
  for (let i = 0; i < f.n; i++) {
    let x = f.x[i], y = f.y[i];
    const [tx, ty] = target(s.flow, x, y, t, f.phase[i], w, h);
    let vx = f.vx[i] + (tx * pace - f.vx[i]) * ease;
    let vy = f.vy[i] + (ty * pace - f.vy[i]) * ease;
    if (pointer) {
      const dx = x - pointer.x, dy = y - pointer.y, d2 = dx * dx + dy * dy;
      if (d2 < reach2 && d2 > 0.01) {
        const d = Math.sqrt(d2), k = (1 - d / POINTER_REACH) ** 2 * 900 * dt;
        vx += (dx / d) * k; vy += (dy / d) * k;
      }
    }
    for (const r of avoid) {
      const l = r.x - AVOID_MARGIN, tp = r.y - AVOID_MARGIN, rt = r.x + r.w + AVOID_MARGIN, bt = r.y + r.h + AVOID_MARGIN;
      if (x <= l || x >= rt || y <= tp || y >= bt) continue;
      // Inside the card's margin: pushed out through the nearest edge, harder the deeper it is.
      const out = [x - l, rt - x, y - tp, bt - y];
      const m = Math.min(...out), push = 600 * dt + m * 4 * dt;
      if (m === out[0]) vx -= push; else if (m === out[1]) vx += push; else if (m === out[2]) vy -= push; else vy += push;
    }
    // A step never moves a particle further than a fifth of the smaller side, so a slow frame cannot fling it.
    const cap = Math.min(w, h) * 0.2;
    x += Math.max(-cap, Math.min(cap, vx * dt));
    y += Math.max(-cap, Math.min(cap, vy * dt));
    f.x[i] = ((x % w) + w) % w;
    f.y[i] = ((y % h) + h) % h;
    f.vx[i] = vx; f.vy[i] = vy;
  }
}

const ANCHOR: Record<BackdropLight, readonly [number, number]> = {
  "top-left": [0.18, 0.12], "top-right": [0.82, 0.12], "bottom-left": [0.18, 0.88], "bottom-right": [0.82, 0.88], center: [0.5, 0.42],
};
/** Where the light is at time `t`: it wanders a little round its anchor. */
export function lightAt(light: BackdropLight, w: number, h: number, t: number): { x: number; y: number; r: number } {
  const [ax, ay] = ANCHOR[light], m = Math.min(w, h) * 0.08;
  return { x: ax * w + Math.cos(t * 0.11) * m, y: ay * h + Math.sin(t * 0.13) * m, r: Math.max(w, h) * 0.8 };
}
/** Where the passing shadow is at time `t`. */
export function shadeAt(w: number, h: number, t: number): { x: number; y: number; r: number } {
  return { x: w * (0.5 + 0.42 * Math.sin(t * 0.05)), y: h * (0.55 + 0.28 * Math.cos(t * 0.07)), r: Math.min(w, h) * 0.6 };
}

/** How bright a particle at `(x, y)` is, 0 to 1: lit by the light, dimmed by the shadow. Stars also twinkle. */
export function brightness(r: Pick<ResolvedBackdrop, "glow" | "shade" | "particles">, x: number, y: number, light: { x: number; y: number; r: number }, shade: { x: number; y: number; r: number }, t: number, phase: number): number {
  const lit = r.glow * Math.max(0, 1 - Math.hypot(x - light.x, y - light.y) / light.r);
  const dim = r.shade * Math.max(0, 1 - Math.hypot(x - shade.x, y - shade.y) / shade.r);
  let a = (0.18 + 0.82 * lit) * (1 - 0.85 * dim);
  if (r.particles === "stars") a *= 0.55 + 0.45 * Math.sin(t * 1.7 + phase * 40);
  if (r.particles === "embers") a = Math.min(1, a * 1.4) * (0.7 + 0.3 * Math.sin(t * 6 + phase * 30));
  return Math.max(0, Math.min(1, a));
}

/** Particles are drawn in this many brightness steps, one fill colour each, so a frame sets the style eight times, not thousands. */
export const LEVELS = 8;

/** The part of a 2D context this draws with (a real canvas, or a stub in the tests). */
export type Ctx2D = Pick<CanvasRenderingContext2D, "fillRect" | "beginPath" | "rect" | "arc" | "moveTo" | "fill" | "createRadialGradient" | "drawImage"> & {
  fillStyle: string | CanvasGradient | CanvasPattern; globalAlpha: number; globalCompositeOperation: GlobalCompositeOperation;
};

/** Draw one frame at time `t` on a `w` by `h` (CSS px) area whose transform is already set to CSS px. */
export function drawFrame(ctx: Ctx2D, f: Field, r: ResolvedBackdrop, w: number, h: number, t: number, grain?: { tile: CanvasImageSource; size: number }): void {
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = r.ground;
  ctx.fillRect(0, 0, w, h);
  const light = lightAt(r.light, w, h, t), shade = shadeAt(w, h, t);
  const glow = rgbOf(r.glowColor);
  const g = ctx.createRadialGradient(light.x, light.y, 0, light.x, light.y, light.r);
  g.addColorStop(0, `rgba(${glow},${(r.glow * (r.dark ? 0.5 : 0.32)).toFixed(3)})`); // style-ok: canvas colours built from the pack palette
  g.addColorStop(1, `rgba(${glow},0)`); // style-ok: canvas colours built from the pack palette
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  if (r.shade > 0) {
    const s = ctx.createRadialGradient(shade.x, shade.y, 0, shade.x, shade.y, shade.r);
    const tone = "0,0,0";
    s.addColorStop(0, `rgba(${tone},${(r.shade * (r.dark ? 0.6 : 0.12)).toFixed(3)})`); // style-ok: canvas colours built from the pack palette
    s.addColorStop(1, `rgba(${tone},0)`); // style-ok: canvas colours built from the pack palette
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, w, h);
  }
  if (f.n > 0) {
    const dot = rgbOf(r.particleColor);
    const size = r.particles === "dust" ? 1 : r.particles === "stars" ? 1.4 : r.particles === "embers" ? 1.8 : 2.4;
    const round = r.particles === "snow" || r.particles === "embers";
    const buckets: number[][] = Array.from({ length: LEVELS }, () => []);
    for (let i = 0; i < f.n; i++) {
      const b = Math.round(brightness(r, f.x[i], f.y[i], light, shade, t, f.phase[i]) * (LEVELS - 1));
      if (b > 0) buckets[b].push(i);
    }
    for (let b = 1; b < LEVELS; b++) {
      const list = buckets[b];
      if (!list.length) continue;
      ctx.fillStyle = `rgba(${dot},${(b / (LEVELS - 1)).toFixed(3)})`; // style-ok: canvas colours built from the pack palette
      ctx.beginPath();
      for (const i of list) {
        const s = round ? size * (0.6 + f.phase[i] * 0.8) : size;
        if (round) { ctx.moveTo(f.x[i] + s, f.y[i]); ctx.arc(f.x[i], f.y[i], s, 0, Math.PI * 2); }
        else ctx.rect(f.x[i], f.y[i], s, s);
      }
      ctx.fill();
    }
  }
  if (grain && r.grain > 0) {
    // The grain tile moves to a new place every frame, so it reads as film grain and not as a fixed texture.
    ctx.globalAlpha = r.grain * (r.dark ? 0.22 : 0.16);
    ctx.globalCompositeOperation = r.dark ? "screen" : "multiply";
    const ox = -Math.floor(((t * 977) % 1) * grain.size), oy = -Math.floor(((t * 613) % 1) * grain.size);
    for (let y = oy; y < h; y += grain.size) for (let x = ox; x < w; x += grain.size) ctx.drawImage(grain.tile, x, y);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
}

/** The animation loop's clock and the document's state, passed in so the tests can drive them. */
export interface LoopHost {
  raf(cb: (now: number) => void): number;
  caf(id: number): void;
  /** True while nobody can see the backdrop (the window or the page is hidden). */
  hidden(): boolean;
  /** True while motion should be reduced. */
  reduced(): boolean;
}
/**
 * Runs `frame` once per animation frame while the backdrop is seen and motion is allowed. Hidden: no frames at all.
 * Reduced motion: one still frame and no loop. `wake()` is called when either may have changed.
 */
export class BackdropLoop {
  private id: number | null = null;
  private last: number | null = null;
  private t = 0;
  constructor(private host: LoopHost, private frame: (t: number, dt: number) => void) {}
  get running(): boolean { return this.id !== null; }
  /** Seconds of motion drawn so far. */
  get time(): number { return this.t; }
  wake(): void {
    if (this.host.hidden()) { this.stop(); return; }
    if (this.host.reduced()) { this.stop(); this.frame(this.t, 0); return; }
    if (this.id === null) { this.last = null; this.id = this.host.raf(this.tick); }
  }
  stop(): void { if (this.id !== null) this.host.caf(this.id); this.id = null; }
  /** Draw the current state again without moving it (after a resize). */
  redraw(): void { this.frame(this.t, 0); }
  private tick = (now: number): void => {
    this.id = null;
    if (this.host.hidden() || this.host.reduced()) { this.wake(); return; }
    const dt = this.last === null ? 0 : Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.t += dt;
    this.frame(this.t, dt);
    this.id = this.host.raf(this.tick);
  };
}

/**
 * A ripple outward from `(cx, cy)`: every particle gets a push away from it, strongest near it. Played once when the theme
 * changes, so the new look arrives as a wave through the room.
 */
export function scatter(f: Field, cx: number, cy: number, strength = 260): void {
  for (let i = 0; i < f.n; i++) {
    const dx = f.x[i] - cx, dy = f.y[i] - cy, d = Math.hypot(dx, dy) || 1;
    const k = strength * (0.35 + 0.65 * Math.exp(-d / 260));
    f.vx[i] += (dx / d) * k; f.vy[i] += (dy / d) * k;
  }
}
