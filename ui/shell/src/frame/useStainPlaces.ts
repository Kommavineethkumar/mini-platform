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
// Round one hundred and sixty-seven (round one hundred and sixty-four's gap): an answer asked again that went through and gives
// none of the values any places takes the last places of those that showed some away (`keepShownOrder` alone leaves them), so
// the card's and Requests' rows show as a first open with none does and the island's count goes; `laidAgain`. A failure, a
// refusal or an odd answer (`undefined`) still leaves them, and an older answer is still dropped.
// Round one hundred and seventy-nine (round one hundred and seventy-six's gap "a word from the Agent when a place is
// forgotten"): with `again`, a Forget that went through (the Agent's memory sheet's `stain.forgot`, heard by Mini's window, or
// a Forget or Undo in What Stain kept: state/stainKeptAsk.ts `onStainForgot`) asks the Agent's places again at once, the same
// `rereadStainPlaces` ask, without waiting for the view to come back or for the 5 seconds; a burst asks once
// (`PLACES_FORGOT_MS`). While the view is hidden it asks nothing, and the next time the view comes back it asks even within the
// 5 seconds. The word carries nothing, and the answer is laid as any answer asked again (`laidAgain`).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { onStainForgot } from "../state/stainKeptAsk";
import { PLACES_AGAIN_MS, cardPlacesAsks, keepShownOrder, placesByValue, readStainPlaces, type MarkedValue, type PlacesAsk, type StainPlace } from "../state/stainPlaces";

/** Round one hundred and seventy-nine: how long a card or request gathers Forget words before it asks again (one ask a burst). */
export const PLACES_FORGOT_MS = 100;

/** A marked value → the notes and files the Agent put it in (at most three each). */
export type StainPlacesByValue = ReadonlyMap<string, readonly StainPlace[]>;

/**
 * Round one hundred and forty-three: asks the Agent's places again for a card or request still shown, as `readStainPlaces`
 * does (state/stainPlaces.ts `rereadStainPlaces`); undefined leaves the places shown as they are.
 */
export type StainPlacesAgain = (asks: readonly PlacesAsk[]) => Promise<Map<string, StainPlace[]> | undefined>;

/**
 * Round one hundred and sixty-seven: the places asked again (`next`, as `placesByValue` gives them) laid over those `shown`, as
 * `keepShownOrder` does, except that an answer with no places at all takes away what showed: an empty map where places showed
 * (so the card keeps its status line and Requests its list), else `shown` as it is. Pure.
 */
export function laidAgain(shown: StainPlacesByValue | undefined, next: ReadonlyMap<string, readonly StainPlace[]>): StainPlacesByValue | undefined {
  if (next.size) return keepShownOrder(shown, next);
  return shown?.size ? new Map<string, readonly StainPlace[]>() : shown;
}

/**
 * The places of request `id`'s marked `values` while `on`, read once for that request as it shows (again only after `on`
 * went off and on). Undefined while there is nothing to show. `read` is the ask (the shell's own by default). With `again`
 * (state/stainPlaces.ts `rereadStainPlaces`), the Agent's places are asked again when the view comes back, at most once
 * every 5 seconds (rounds one hundred and thirty-seven and one hundred and forty-three), and at once after a Forget that went
 * through (round one hundred and seventy-nine); the object returned changes only when what shows changes.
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
    // Round one hundred and seventy-nine: a Forget heard while the view was hidden is owed an ask when it comes back.
    let owed = false;
    const askAgain = () => {
      const ask = againNow.current;
      if (!ask) return;
      owed = false;
      askedAt.current = Date.now();
      const now = latest.current;
      const n = ++asks.current;
      ask(cardPlacesAsks(now)).then(
        (got) => { if (got) show(n, laidAgain(shownNow.current, placesByValue(got, now))); },
        () => { /* the Agent or Notes is away: the places stay as they are */ },
      );
    };
    const back = () => {
      if (!againNow.current || document.visibilityState === "hidden") return;
      if (!owed && Date.now() - askedAt.current < PLACES_AGAIN_MS) return;
      askAgain();
    };
    let gather: ReturnType<typeof setTimeout> | undefined;
    const forgot = () => {
      if (!againNow.current) return;
      if (gather !== undefined) clearTimeout(gather);
      gather = setTimeout(() => {
        gather = undefined;
        if (!live) return;
        if (document.visibilityState === "hidden") { owed = true; return; }
        askAgain();
      }, PLACES_FORGOT_MS);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    const stopForgot = onStainForgot(forgot);
    return () => {
      live = false;
      if (gather !== undefined) clearTimeout(gather);
      stopForgot();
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
