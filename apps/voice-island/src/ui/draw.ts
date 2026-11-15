// The island's canvases: calm matte bar surface, crisp neutral ink waveform ticks, and pure matte dark stage.
import { css, type Hues } from "./palette";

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

function fit(canvas: HTMLCanvasElement, w: number, h: number) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

/** The bar's backdrop: flat and quiet (no drifting neon aurora blobs), with a whisper-subtle activity bar when busy. */
export function drawAurora(canvas: HTMLCanvasElement, cssW: number, cssH: number, _hues: Hues, m: Mood, _orbX: number) {
  fit(canvas, cssW, cssH);
  const c = canvas.getContext("2d");
  if (!c) return;
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  if (m.busy > 0.01 && !m.still) {
    const seg = Math.max(24, w * 0.14);
    const x = (((m.t * 0.45) % 1.3) - 0.15) * w;
    c.fillStyle = m.dark ? `rgba(244,244,246,${0.18 * m.busy})` : `rgba(24,24,27,${0.12 * m.busy})`;
    c.fillRect(x, h - 1.5, seg, 1.5);
  }
}

/** The voice as a crisp neutral ink waveform across the bar, behind the words. `levels` is the recent input level, newest last. */
export function drawWave(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number, hues: Hues, m: Mood, levels: ArrayLike<number>, mode: "level" | "speaking" | "thinking" | "idle") {
  fit(canvas, cssW * dpr, cssH * dpr);
  const c = canvas.getContext("2d");
  if (!c || canvas.width < 4) return;
  const w = canvas.width, h = canvas.height;
  c.clearRect(0, 0, w, h);
  const step = 4.5 * dpr, bw = 1.75 * dpr;
  const n = Math.max(1, Math.floor(w / step));
  const ink = m.dark ? hues.a : ([0.14, 0.15, 0.18] as [number, number, number]);
  c.fillStyle = css(ink, (m.dark ? 0.24 : 0.18) * (1 - m.mute * 0.65));
  for (let i = 0; i < n; i++) {
    const f = i / Math.max(1, n - 1);
    const edge = Math.sin(Math.PI * f) ** 0.85;
    let a: number;
    if (mode === "level") a = levels[Math.max(0, levels.length - n + i)] ?? 0;
    else if (mode === "speaking") a = Math.min(1, 0.18 + 0.28 * Math.abs(Math.sin(i * 0.53 + m.t * 6.5) * Math.cos(i * 0.21 + m.t * 3.0)) + m.level * 0.45);
    else if (mode === "thinking") a = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(i * 0.35 - m.t * 3.8));
    else a = 0.04;
    const bh = Math.max(2 * dpr, a * h * 0.76) * (0.35 + 0.65 * edge);
    const x = i * step, y = (h - bh) / 2, r = bw / 2;
    c.beginPath(); if (c.roundRect) c.roundRect(x, y, bw, bh, r); else c.rect(x, y, bw, bh); c.fill();
  }
}

/** The stage's matte dark canvas: pure flat architectural charcoal with zero neon aurora blobs. */
export function drawNight(canvas: HTMLCanvasElement, cssW: number, cssH: number, _hues: Hues, _m: Mood, _orb: { x: number; y: number; d: number } | null, _energy: number) {
  const scale = 0.18;
  fit(canvas, cssW * scale, cssH * scale);
  const c = canvas.getContext("2d");
  if (!c) return;
  c.fillStyle = "rgb(12,12,14)";
  c.fillRect(0, 0, canvas.width, canvas.height);
}

/** A tiny static noise tile (data URL) kept for API compatibility. */
export function noiseTile(): string {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  if (!g) return "";
  const img = g.createImageData(64, 64);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}
