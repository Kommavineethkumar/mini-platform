// The board's one moment line (PlayMore.tsx PlayMoments), shared by the features that celebrate: a way to put a timed
// moment on it (one that no change to the board starts, like the clock going past midnight), and a way to hear when a
// moment shows (so a decoration can answer it). Nothing is stored; it is this window only.
import type { Moment } from "./play";

type Listener = (m: Moment) => void;
const pushed = new Set<Listener>();
const shown = new Set<Listener>();

/** Put `m` on the moment line now. It still shows once per visit, by its id. Does nothing when no line is on the board. */
export function pushMoment(m: Moment): void {
  for (const f of [...pushed]) f(m);
}
/** The moment line listens for pushed moments. */
export function onPushed(f: Listener): () => void {
  pushed.add(f);
  return () => { pushed.delete(f); };
}
/** The moment line says it is showing `m`. */
export function tellShown(m: Moment): void {
  for (const f of [...shown]) f(m);
}
/** Hear each moment as the line shows it. */
export function onShown(f: Listener): () => void {
  shown.add(f);
  return () => { shown.delete(f); };
}
