// The island's cheap canvases: the aurora behind the bar, the waveform across it, the night behind the stage. All are drawn small
// (a few thousand pixels) and scaled up by CSS; they are soft gradients, so nothing is lost. Nothing here runs unless the scene's loop does.
import { css, mix, type Hues } from "./palette";

export interface Mood {
  /** Seconds (wall clock). */
  t: number;
  dark: boolean;
  /** Smoothed voice level 0..1. */
  level: number;
  /** 0..1: the microphone is off. */
  mute: number;
  /** 0..1: Mini is busy. */
  busy: number;
  /** Reduce Motion: no drift. */
  still: boolean;
}

function sizeTo(canvas: HTMLCanvasElement, w: number, h: number) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

function blob(c: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: ReturnType<typeof css>, edge: ReturnType<typeof css>) {
  c.save();
  c.translate(cx, cy);
  c.scale(rx / ry, 1);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, ry);
  g.addColorStop(0, color); g.addColorStop(1, edge);
  c.fillStyle = g;
  c.beginPath(); c.arc(0, 0, ry, 0, Math.PI * 2); c.fill();
  c.restore();
}

/** The bar's light: two big lights drifting slowly, and a third that sits at the orb and swells with the voice. */
export function drawAurora(canvas: HTMLCanvasElement, cssW: number, cssH: number, hues: Hues, m: Mood, orbX: number) {
  const scale = 0.3;
  sizeTo(canvas, cssW * scale, cssH * scale);
  const c = canvas.getContext("2d");
  if (!c) return;
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  const drift = m.still ? 0 : Math.sin((m.t / 11) * Math.PI * 2) * 0.1;
  const drift2 = m.still ? 0 : Math.sin(((m.t + 3) / 9) * Math.PI * 2) * 0.1;
  const dim = 1 - m.mute * 0.75;
  const o0 = (m.dark ? 0.8 : 0.34) * dim, o1 = (m.dark ? 0.7 : 0.3) * dim;
  blob(c, w * (0.3 + drift), h * 0.5, w * 0.3, h * 1.5, css(hues.b, o0), css(hues.b, 0));
  blob(c, w * (0.52 + drift2), h * 0.5, w * 0.28, h * 1.4, css(hues.a, o1), css(hues.a, 0));
  // the voice: wider and brighter as it speaks
  const v = Math.min(1, m.level) * (1 - m.mute);
  const white = mix(hues.a, [1, 1, 1], 0.2);
  const op = Math.min(1, 0.22 + v * 1.1) * (m.dark ? 1 : 0.55) * dim;
  blob(c, orbX * scale, h * 0.5, w * 0.12 * (1 + v * 0.9), h * 1.3, css(white, op), css(white, 0));
  if (m.busy > 0.01 && !m.still) {
    // thinking: a soft light sweeps across
    const x = (((m.t * 0.35) % 1.4) - 0.2) * w;
    blob(c, x, h * 0.5, w * 0.12, h * 1.4, css(hues.a, 0.22 * m.busy * (m.dark ? 1 : 0.6)), css(hues.a, 0));
  }
}

/** The voice as a waveform in the bar, between the words and the "Mic in use" chip (`waveSpan`). `levels` is the recent input level, newest last. */
export function drawWave(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number, hues: Hues, m: Mood, levels: ArrayLike<number>, mode: "level" | "speaking" | "thinking" | "idle") {
  sizeTo(canvas, cssW * dpr, cssH * dpr);
  const c = canvas.getContext("2d");
  if (!c || canvas.width < 4) return;
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  const step = 5 * dpr, bw = 2.2 * dpr;
  const n = Math.max(1, Math.floor(w / step));
  // A gradient across the voice's two lights (warm at the orb, violet at the far end), as the original stage's wave.
  const alpha = (m.dark ? 0.62 : 0.5) * (1 - m.mute * 0.7);
  const grad = c.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, css(hues.a, alpha));
  grad.addColorStop(0.55, css(mix(hues.a, hues.b, 0.55), alpha));
  grad.addColorStop(1, css(hues.b, alpha));
  c.fillStyle = grad;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const f = i / Math.max(1, n - 1);
    const edge = Math.sin(Math.PI * f) ** 0.8; // the ends fade to nothing
    let a: number;
    if (mode === "level") a = levels[Math.max(0, levels.length - n + i)] ?? 0;
    else if (mode === "speaking") a = Math.min(1, 0.22 + 0.32 * Math.abs(Math.sin(i * 0.53 + m.t * 7) * Math.cos(i * 0.21 + m.t * 3.1)) + m.level * 0.5);
    else if (mode === "thinking") a = 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(i * 0.35 - m.t * 4));
    else a = 0.06;
    const bh = Math.max(2 * dpr, a * h * 0.9) * (0.35 + 0.65 * edge);
    const x = i * step, y = (h - bh) / 2, r = bw / 2;
    if (c.roundRect) c.roundRect(x, y, bw, bh, r); else c.rect(x, y, bw, bh);
  }
  c.fill();
}

/** The stage's night: a deep navy with two faint lights drifting through it, and the orb's glow where the orb is. */
export function drawNight(canvas: HTMLCanvasElement, cssW: number, cssH: number, hues: Hues, m: Mood, orb: { x: number; y: number; d: number } | null, energy: number) {
  const scale = 0.18;
  sizeTo(canvas, cssW * scale, cssH * scale);
  const c = canvas.getContext("2d");
  if (!c) return;
  const w = canvas.width, h = canvas.height;
  c.fillStyle = "rgb(7,8,16)";
  c.fillRect(0, 0, w, h);
  const t = m.still ? 0 : m.t;
  const band = 0.5 + 0.5 * Math.sin(t * 0.12);
  const wash = mix(hues.b, hues.a, band);
  blob(c, w * (0.5 + 0.18 * Math.sin(t * 0.11)), h * (0.35 + 0.1 * Math.cos(t * 0.09)), w * 0.6, h * 0.7, css(wash, 0.16), css(wash, 0));
  blob(c, w * (0.5 - 0.22 * Math.cos(t * 0.1)), h * (0.7 + 0.08 * Math.sin(t * 0.13)), w * 0.45, h * 0.5, css(hues.b, 0.1), css(hues.b, 0));
  if (orb) {
    const glow = mix(hues.b, hues.a, 0.5 + 0.5 * Math.sin(t * 0.4));
    const a = (0.12 + energy * 0.42) * (1 - m.mute * 0.7);
    const r = (orb.d / 2) * 2.6 * scale;
    blob(c, orb.x * scale, orb.y * scale, r, r, css(glow, Math.min(0.6, a * 1.6)), css(glow, 0));
  }
}

/** A tiny static noise tile (data URL) so the night does not band. Made once. */
export function noiseTile(): string {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  if (!g) return "";
  const img = g.createImageData(96, 96);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}
