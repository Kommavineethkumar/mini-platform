// Pins as places, the spot marked on a small page (Labs `labs.gravity`; core/placeMarks.ts). While the shell says Gravity is on
// (gravity.ts), tell it how far down its page each kept spot is, each time that changes; once, with nothing, when the lab goes
// off. Memory only on both sides; nothing is stored or published in the sidebar entry, and nothing here acts on a page.
import { effect } from "@preact/signals";
import { GRAVITY_SPOTS, placeMarks } from "./core/placeMarks";
import type { Tab } from "./core/types";

export interface PlaceMarksDeps {
  /** The tab list (read inside an effect, so a change sends again). */
  tabs: () => readonly Tab[];
  /** Whether the shell said Gravity is on (read inside the effect too). */
  on: () => boolean;
  /** Post a message to the shell. */
  post: (msg: Record<string, unknown>) => void;
}

/** Keep the shell told where the kept spots are while the lab is on. Returns the stop function. */
export function watchPlaceMarks(d: PlaceMarksDeps): () => void {
  let last: string | null = null;
  return effect(() => {
    const on = d.on();
    const marks = on ? placeMarks(d.tabs()) : [];
    const sig = JSON.stringify(marks);
    // Nothing said yet while the lab is off; after that, only a change is said again.
    if (last === null ? !on : sig === last) return;
    last = sig;
    d.post({ type: GRAVITY_SPOTS, marks });
  });
}
