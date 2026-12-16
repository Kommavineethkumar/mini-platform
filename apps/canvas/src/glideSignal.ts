// Align, Distribute and Tidy move the doc at once and let the picture glide the shapes there (useDrawLoop.ts). What sits
// over the board on screen (the colour bar) hears when a glide starts, so it can step aside until the shapes under it
// have arrived instead of waiting at their new place before they get there.

const listeners = new Set<(ms: number) => void>();

/** Run `f` with the glide's length whenever shapes start gliding; returns what stops it. */
export function onGlide(f: (ms: number) => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** Shapes have started gliding for `ms`: tell whoever listens. */
export function tellGlide(ms: number): void {
  for (const f of listeners) f(ms);
}
