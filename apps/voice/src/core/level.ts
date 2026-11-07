// Input level maths for the meter. Pure functions over the analyser's byte samples.

/** Root-mean-square of unsigned 8-bit time-domain samples (128 is silence), 0..1. */
export function rms(samples: ArrayLike<number>): number {
  const n = samples.length;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = (samples[i]! - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

/** Speech sits well below full scale: stretch the RMS so normal talking fills most of the meter. */
export function toMeter(level: number): number {
  return Math.max(0, Math.min(1, Math.sqrt(level) * 1.35));
}

/** Rise quickly, fall slowly, so the bars read as a level and not as noise. */
export function smooth(prev: number, next: number, rise = 0.6, fall = 0.18): number {
  return prev + (next - prev) * (next > prev ? rise : fall);
}

/** Below this raw RMS for the whole recording nothing was said (a muted or unplugged microphone). */
export const SILENCE_RMS = 0.006;
export const MIN_SPEECH_MS = 400;
export const MAX_RECORD_MS = 120_000;
