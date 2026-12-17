// The lit grid (Labs, `labsLantern`, off by default): the board's dot grid wakes where people are working. Around your
// pointer the dots brighten and swell a little, in the theme's accent, following it with a short lag and dimming again
// once it rests; around what each collaborator has selected, they light in that person's colour, so on a wide board you
// can see where everyone is busy without hunting for their cursor. It is light only: nothing on the board changes, it
// is never printed or exported, and it is drawn only where the grid is. Pure arithmetic here; the draw loop keeps the
// lanterns moving and the renderer lights the dots.

/** The Canvas app's own Labs switch (manifest setting `labsLantern`): only an explicit `true` turns it on. */
export const lanternLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsLantern === true;

/** How far your own light reaches, in screen pixels. */
export const LANTERN_REACH = 110;
/** While you carry a shape, your light reaches this much further, so you see the dots it can settle on. */
export const LANTERN_CARRY = 1.4;
/** How quickly a light catches up with where it is going: the time to close about two thirds of the gap. */
export const LANTERN_CHASE_MS = 70;
/** How long a light takes to come up, and to go down again. */
export const LANTERN_FADE_MS = 280;
/** Your light stays up this long after the pointer last moved, then dims: a board you are only reading goes quiet. */
export const LANTERN_IDLE_MS = 1600;
/** A collaborator's light: at most this strong (quieter than your own), and reaching this far past their selection. */
export const LANTERN_PEER_STRENGTH = 0.7;
export const LANTERN_PEER_MARGIN = 48;
/** The widest a collaborator's light grows, however much they have selected, in screen pixels. */
export const LANTERN_PEER_MAX = 280;
/** The most lights a frame draws: you and the nearest few collaborators. */
export const LANTERN_MAX = 9;

/** One light on the grid, in screen pixels: its centre, how far it reaches, its colour and how strong it is now (0..1). */
export interface Lantern { x: number; y: number; r: number; colour: string; strength: number }

/**
 * How much a dot `d` pixels from a light that reaches `r` is lit, 1 at the centre and 0 at the edge: a soft, round
 * pool rather than a disc with a rim.
 */
export function glow(d: number, r: number): number {
  if (!(r > 0) || !(d < r)) return 0;
  const k = 1 - (d / r) ** 2;
  return k * k;
}

/** `from` moved toward `to` over `dt` milliseconds, closing the gap smoothly; at `to` when the time is long or unknown. */
export function chase(from: number, to: number, dt: number): number {
  if (!(dt > 0) || !Number.isFinite(from)) return to;
  return to + (from - to) * Math.exp(-dt / LANTERN_CHASE_MS);
}

/** A light's strength stepped from `from` toward `on ? 1 : 0` over `dt` milliseconds, at an even pace. */
export function fadeToward(from: number, on: boolean, dt: number): number {
  const step = dt > 0 ? dt / LANTERN_FADE_MS : 1;
  return Math.min(1, Math.max(0, on ? from + step : from - step));
}
