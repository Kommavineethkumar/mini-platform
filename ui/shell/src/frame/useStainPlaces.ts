// Stain (Labs, off by default; round one hundred and sixteen, round one hundred and seven's gap): where the Agent had put a
// stained card's marked values into Mini. Mini's own card and the island's card ask the Agent once per card shown, as the
// person, with the same read-only `agent.stain.places.v1` the What Stain kept sheet asks (state/stainPlaces.ts
// `readStainPlaces`, which reads the Stain switch again first and follows renames and Trash). Only while `on` (the lab, and a
// card with marked values); a refusal, a failure or no places shows nothing. Reading decides nothing and changes nothing.
// Round one hundred and thirty-seven: with `again` (Mini's own card and Requests), when the view comes back while the places
// stay shown (the document visible again after hidden, or the window focused again), Notes' Trash is asked again for the notes
// shown, one call for them all, at most once every 5 seconds, and their marks follow; the keyboard stays where it is. With the
// lab off or a failed answer they stay as they are.
import { useEffect, useRef, useState } from "preact/hooks";
import { PLACES_AGAIN_MS, cardPlacesAsks, placesByValue, readStainPlaces, type MarkedValue, type PlacesAsk, type StainPlace } from "../state/stainPlaces";

/** A marked value → the notes and files the Agent put it in (at most three each). */
export type StainPlacesByValue = ReadonlyMap<string, readonly StainPlace[]>;

/** Round one hundred and thirty-seven: asks Notes' Trash again for places shown; undefined leaves them as they are. */
export type StainPlacesAgain = (shown: StainPlacesByValue) => Promise<StainPlacesByValue | undefined>;

/**
 * The places of request `id`'s marked `values` while `on`, read at most once for that request (again only after `on` went
 * off and on). Undefined while there is nothing to show. `read` is the ask (the shell's own by default). With `again`
 * (state/stainPlaces.ts `retrashStainPlaces`), the Trash marks are asked again when the view comes back (round one hundred
 * and thirty-seven).
 */
export function useStainPlaces(
  id: string, values: readonly MarkedValue[], on: boolean,
  read: (asks: readonly PlacesAsk[]) => Promise<Map<string, StainPlace[]>> = readStainPlaces, again?: StainPlacesAgain,
): StainPlacesByValue | undefined {
  const [places, setPlaces] = useState<StainPlacesByValue | undefined>();
  const latest = useRef(values);
  latest.current = values;
  const againNow = useRef(again);
  againNow.current = again;
  // What shows now, and when Notes' Trash was last asked for it (with the first read, or when the view came back).
  const shownNow = useRef<StainPlacesByValue | undefined>();
  const askedAt = useRef(0);
  const key = on && cardPlacesAsks(values).length ? id : "";
  useEffect(() => {
    setPlaces(undefined);
    shownNow.current = undefined;
    if (!key) return;
    let live = true;
    const shown = latest.current;
    askedAt.current = Date.now();
    read(cardPlacesAsks(shown)).then(
      (got) => {
        if (!live) return;
        const by = placesByValue(got, shown);
        shownNow.current = by.size ? by : undefined;
        setPlaces(shownNow.current);
      },
      () => { /* the Agent is away: nothing extra shows */ },
    );
    return () => { live = false; };
  }, [key]);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let asking = 0;
    const back = () => {
      const ask = againNow.current;
      const had = shownNow.current;
      if (!ask || !had || document.visibilityState === "hidden" || Date.now() - askedAt.current < PLACES_AGAIN_MS) return;
      askedAt.current = Date.now();
      const mine = ++asking;
      ask(had).then(
        (now) => { if (live && mine === asking && now && shownNow.current === had) { shownNow.current = now; setPlaces(now); } },
        () => { /* Notes is away: the marks stay as they are */ },
      );
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [key]);
  return key ? places : undefined;
}
