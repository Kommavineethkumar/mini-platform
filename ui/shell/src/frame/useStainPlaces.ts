// Stain (Labs, off by default; round one hundred and sixteen, round one hundred and seven's gap): where the Agent had put a
// stained card's marked values into Mini. Mini's own card and the island's card ask the Agent once per card shown, as the
// person, with the same read-only `agent.stain.places.v1` the What Stain kept sheet asks (state/stainPlaces.ts
// `readStainPlaces`, which reads the Stain switch again first and follows renames and Trash). Only while `on` (the lab, and a
// card with marked values); a refusal, a failure or no places shows nothing. Reading decides nothing and changes nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { cardPlacesAsks, placesByValue, readStainPlaces, type MarkedValue, type PlacesAsk, type StainPlace } from "../state/stainPlaces";

/** A marked value → the notes and files the Agent put it in (at most three each). */
export type StainPlacesByValue = ReadonlyMap<string, readonly StainPlace[]>;

/**
 * The places of request `id`'s marked `values` while `on`, read at most once for that request (again only after `on` went
 * off and on). Undefined while there is nothing to show. `read` is the ask (the shell's own by default).
 */
export function useStainPlaces(id: string, values: readonly MarkedValue[], on: boolean, read: (asks: readonly PlacesAsk[]) => Promise<Map<string, StainPlace[]>> = readStainPlaces): StainPlacesByValue | undefined {
  const [places, setPlaces] = useState<StainPlacesByValue | undefined>();
  const latest = useRef(values);
  latest.current = values;
  const key = on && cardPlacesAsks(values).length ? id : "";
  useEffect(() => {
    setPlaces(undefined);
    if (!key) return;
    let live = true;
    const shown = latest.current;
    read(cardPlacesAsks(shown)).then(
      (got) => { if (live) { const by = placesByValue(got, shown); setPlaces(by.size ? by : undefined); } },
      () => { /* the Agent is away: nothing extra shows */ },
    );
    return () => { live = false; };
  }, [key]);
  return key ? places : undefined;
}
