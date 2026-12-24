// The bar's field before the bar is here. The first Ctrl+K of a session can beat the bar's own code (a chunk main.tsx fetches
// when the window is idle), and until it lands the keyboard was still in the app: the first letters of a search were typed
// into a note, or lost. This field takes the keyboard at once, keeps what is typed as the bar's seed, and remembers what had
// focus, so the bar opens on those words and closing it goes back to the same place.
import { useLayoutEffect, useRef } from "preact/hooks";
import { lassoSelection, type LassoSelection } from "../../state/lasso";
import { paletteOpen, paletteSeed } from "../../state/store";
import { focusOrigin, returnFocus } from "../focusReturn";

let origin: HTMLElement | null = null;
let picked: LassoSelection | null = null;

/** What had focus when the bar was asked for: noted by the early field when the bar's code was still on its way, else now. */
export const barOrigin = (): HTMLElement | null => (origin?.isConnected ? origin : focusOrigin());
/** The bar is here and has read `barOrigin`: forget it. */
export function forgetBarOrigin(): void { origin = null; picked = null; }
/** What was selected in an app when the bar was asked for. An app may report its selection gone once this field has the keyboard. */
export const barPicked = (): LassoSelection | null => picked ?? lassoSelection.peek();

export function PaletteEarly() {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    origin = focusOrigin();
    picked = lassoSelection.peek();
    field.current?.focus({ preventScroll: true });
    // Closed again before the bar came: the keyboard goes back. Otherwise the bar takes over from here.
    return () => { if (!paletteOpen.peek()) { returnFocus(origin); forgetBarOrigin(); } };
  }, []);
  return (
    <input ref={field} class="sr-only" aria-label="Search is opening" defaultValue={paletteSeed.peek()} autocomplete="off" spellcheck={false}
      onInput={(e) => { paletteSeed.value = e.currentTarget.value; }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); paletteSeed.value = ""; paletteOpen.value = false; } }} />
  );
}
