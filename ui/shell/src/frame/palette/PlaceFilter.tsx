// The place typed in the launcher's field (typedPlace.ts), while it is on: its chip beside the field, and the ways on and off.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { Icon } from "@mini/kit";
import { appById } from "../../state/store";
import { onlyIn, placesNow, readPlace, type TypedPlace } from "./typedPlace";

/** On this device: the person has looked in one place before, so the foot stops mentioning it. */
export const PLACE_USED_KEY = "mini.palette.placeUsed";
const used = (): boolean => { try { return localStorage.getItem(PLACE_USED_KEY) !== null; } catch { return true; } };

const NONE: TypedPlace[] = [];

export function usePlaceFilter({ on, scope, actions, setScope, setQ }: {
  /** Off while something else says where to look: the Reel, the search of one workspace, a locked Mini. */
  on: boolean; scope: string; actions: readonly ActionInfo[]; setScope: (s: "all" | "apps" | "settings") => void; setQ: (q: string) => void;
}) {
  const [chosen, setPlace] = useState<TypedPlace | null>(null);
  // Taken off, it is not taken again from the same words: "in files changed" can be looked for as it is.
  const declined = useRef(false);
  const [known, setKnown] = useState(used);
  const byId = appById.value;
  const places = useMemo(() => (on ? placesNow(actions, (id) => byId.get(id)?.enabled === true) : NONE), [on, actions, byId]);
  // Another tab picked by hand, or the Reel coming on, ends it.
  const place = on && chosen && (chosen.scope ?? "all") === scope ? chosen : null;
  useEffect(() => { if (chosen && !place) setPlace(null); }, [chosen, place]);
  const take = (p: TypedPlace, rest: string) => {
    setPlace(p);
    setQ(rest);
    if (p.scope) setScope(p.scope);
    if (!known) { setKnown(true); try { localStorage.setItem(PLACE_USED_KEY, "1"); } catch { /* it is mentioned again next time */ } }
  };
  return {
    place,
    /** The place whose apps are asked; one with a tab of its own is that tab. */
    only: place?.kinds ? place : null,
    places: place || scope !== "all" ? NONE : places,
    /** Every place that can be looked in now, whatever is on. */
    here: places,
    known,
    take,
    /** Look everywhere again, for `left`: what is still in the field. */
    off: (left: string) => { declined.current = left !== ""; setPlace(null); if (place?.scope) setScope("all"); },
    /** Nothing of it is kept for the next time the floating launcher is shown. */
    reset: () => { declined.current = false; setPlace(null); },
    /** What was typed in the field: a place in front of it is taken out of it. */
    typed: (text: string, composing = false) => {
      if (!text) declined.current = false;
      const read = composing || declined.current || place || scope !== "all" ? null : readPlace(text, places);
      if (read) take(read.place, read.rest); else setQ(text);
    },
  };
}

export function PlaceChip({ place, onOff }: { place: TypedPlace; onOff: () => void }) {
  return (
    <span class="pal-seed pal-place" id="pal-place">
      <Icon name={place.icon} size={12} />
      <span class="pal-seed-text">{onlyIn(place)}</span>
      <button type="button" class="pal-seed-x" aria-label={`Search everywhere, not only in ${place.label}`} title={`Search everywhere, not only in ${place.label}`} onMouseDown={(e) => e.preventDefault()} onClick={onOff}><Icon name="x" size={12} /></button>
    </span>
  );
}
