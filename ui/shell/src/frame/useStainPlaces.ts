// Stain (Labs, off by default; round one hundred and sixteen, round one hundred and seven's gap): where the Agent had put a
// stained card's marked values into Mini. Mini's own card and the island's card ask the Agent once per card shown, as the
// person, with the same read-only `agent.stain.places.v1` the What Stain kept sheet asks (state/stainPlaces.ts
// `readStainPlaces`, which reads the Stain switch again first and follows renames and Trash). Only while `on` (the lab, and a
// card with marked values); a refusal, a failure or no places shows nothing. Reading decides nothing and changes nothing.
// Round one hundred and thirty-seven: with `again` (Mini's own card and Requests), when the view comes back while the places
// stay shown (the document visible again after hidden, or the window focused again), Notes' Trash is asked again for the notes
// shown, one call for them all, at most once every 5 seconds, and their marks follow; the keyboard stays where it is. With the
// lab off or a failed answer they stay as they are.
// Round one hundred and forty-three (round one hundred and thirty-seven's gap): with `again`, the view coming back asks the
// Agent's places again instead (state/stainPlaces.ts `rereadStainPlaces`: one `agent.stain.places.v1` call for the card or
// request, then the same Trash check on its answer), within the same 5 seconds, so a note or file the run wrote while the card
// was up shows. A place already shown keeps its place and a new one comes after (`keepShownOrder`); an answer older than one
// already shown is dropped (the first read's too). With the lab off or a failed answer the places stay as they are. Where a
// place goes while the keyboard is on its Open, `useOpenFocusKept` puts it on the row's first Open, or on the list.
// Round one hundred and forty-six: the island's card passes `again` too, so its count follows the same asks again.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PLACES_AGAIN_MS, cardPlacesAsks, keepShownOrder, placesByValue, readStainPlaces, type MarkedValue, type PlacesAsk, type StainPlace } from "../state/stainPlaces";

/** A marked value → the notes and files the Agent put it in (at most three each). */
export type StainPlacesByValue = ReadonlyMap<string, readonly StainPlace[]>;

/**
 * Round one hundred and forty-three: asks the Agent's places again for a card or request still shown, as `readStainPlaces`
 * does (state/stainPlaces.ts `rereadStainPlaces`); undefined leaves the places shown as they are.
 */
export type StainPlacesAgain = (asks: readonly PlacesAsk[]) => Promise<Map<string, StainPlace[]> | undefined>;

/**
 * The places of request `id`'s marked `values` while `on`, read once for that request as it shows (again only after `on`
 * went off and on). Undefined while there is nothing to show. `read` is the ask (the shell's own by default). With `again`
 * (state/stainPlaces.ts `rereadStainPlaces`), the Agent's places are asked again when the view comes back, at most once
 * every 5 seconds (rounds one hundred and thirty-seven and one hundred and forty-three); the object returned changes only
 * when what shows changes.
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
  // What shows now; when the places were last asked (the first read, or when the view came back); the latest ask, and the
  // ask whose answer shows (an answer from an earlier ask than that is dropped).
  const shownNow = useRef<StainPlacesByValue | undefined>();
  const askedAt = useRef(0);
  const asks = useRef(0);
  const showing = useRef(0);
  const key = on && cardPlacesAsks(values).length ? id : "";
  useEffect(() => {
    setPlaces(undefined);
    shownNow.current = undefined;
    showing.current = ++asks.current;
    if (!key) return;
    let live = true;
    const shown = latest.current;
    const mine = ++asks.current;
    askedAt.current = Date.now();
    // Shows what an answer says, unless an answer to a later ask already shows; only a change draws again.
    const show = (ask: number, by: StainPlacesByValue | undefined) => {
      if (!live || ask < showing.current) return;
      showing.current = ask;
      if (by === shownNow.current) return;
      shownNow.current = by;
      setPlaces(by);
    };
    read(cardPlacesAsks(shown)).then(
      (got) => show(mine, keepShownOrder(shownNow.current, placesByValue(got, shown))),
      () => { /* the Agent is away: nothing extra shows */ },
    );
    const back = () => {
      const ask = againNow.current;
      if (!ask || document.visibilityState === "hidden" || Date.now() - askedAt.current < PLACES_AGAIN_MS) return;
      askedAt.current = Date.now();
      const now = latest.current;
      const n = ++asks.current;
      ask(cardPlacesAsks(now)).then(
        (got) => { if (got) show(n, keepShownOrder(shownNow.current, placesByValue(got, now))); },
        () => { /* the Agent or Notes is away: the places stay as they are */ },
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

/**
 * Round one hundred and forty-three: where the places asked again take away the Open the keyboard was on, the keyboard goes
 * to the first Open left in the same row (its `li`), or else to the list itself (it takes focus from script only,
 * `tabIndex={-1}`), so it never falls out of the card or the page. An Open that stays keeps it. `open` selects the Opens;
 * call it before any early return, with the places shown. Round one hundred and forty-nine: `rowOf` selects the row an Open
 * belongs to (an `li` by default; the What Stain kept sheet passes its line of Opens).
 */
export function useOpenFocusKept(list: { readonly current: HTMLElement | null }, open: string, places: unknown, rowOf = "li"): void {
  // Read as each render starts, so before new places replace the buttons.
  const before = useRef<{ el: HTMLElement; row: HTMLElement | null } | undefined>();
  const a = typeof document === "undefined" ? null : document.activeElement;
  before.current = a instanceof HTMLElement && a.matches(open) && list.current?.contains(a)
    ? { el: a, row: a.closest<HTMLElement>(rowOf) }
    : undefined;
  useLayoutEffect(() => {
    const was = before.current;
    const now = document.activeElement;
    if (!was || (now && now !== document.body && now !== was.el)) return;
    if (was.el.isConnected) { if (now !== was.el) was.el.focus(); return; }
    const row = was.row?.isConnected ? was.row.querySelector<HTMLElement>(open) : null;
    (row ?? list.current)?.focus();
  }, [places]);
}
