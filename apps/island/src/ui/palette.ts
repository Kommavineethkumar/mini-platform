// The voice's two lights (the original island's `hues`): warm orange and violet. Everything that glows uses them.
export type RGB = [number, number, number];
export interface Hues { a: RGB; b: RGB }
export const HUES: Hues = { a: [0.99, 0.62, 0.24], b: [0.42, 0.3, 0.96] };

export const css = (c: RGB, alpha = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${alpha})`;
export const mix = (x: RGB, y: RGB, t: number): RGB => [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t];

/** The stage's clock: wall time, so the orb, the bar and the night agree on where their light is. */
export const wallTime = () => (Date.now() / 1000) % 3600;
