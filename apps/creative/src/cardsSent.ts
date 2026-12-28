// Cards sent from another app reach the board of the session the person chose (arrivals.ts, AddToSession.tsx): once, when the board
// can take them, into the lane they chose, as the person's own cards and as one step to take back. The first few then land one after
// another, and the first has the keyboard.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel } from "@mini/kit";
import { addedNotice, unseenCards, type NewCard } from "./arrivals";
import { laneOf, type Entry, type Item, type Kind, type Lane } from "./model";
import type { CardSources } from "./SourceChip";

/** Cards on their way to one session. `n` is new for each send, so the same cards sent twice are two sends. */
export interface CardsSent { n: number; from: string; lane: string; cards: readonly NewCard[] }
export const CANNOT_ADD = "You can only look at this session, so the cards were not added.";
/** How many cards land one after another; the rest are there with the last of them. */
export const LAND_MAX = 8;
/** Longer than what opens over the lanes takes to settle. */
const SETTLE_MS = 600;

export function useCardsSent(o: {
  sent: CardsSent | undefined;
  /** The board has loaded and says who may write on it. */
  ready: boolean; readonly: boolean; kind: Kind;
  /** The lanes on the board (laneItems.ts). */
  lanes: readonly Lane[];
  entries: readonly Entry<Item>[];
  sources: CardSources;
  lanesRef: RefObject<HTMLElement>;
  /** Shows the lane on a narrow window. */
  show: (lane: string) => void;
  /** Adds them as one step; the ids of the new cards. */
  add: (lane: string, cards: readonly NewCard[], said: string) => string[];
  tell: (text: string, ok: boolean) => void;
  done: () => void;
}): void {
  const taken = useRef(0), landing = useRef<string[]>([]);
  useEffect(() => {
    const { sent, ready, sources } = o;
    if (!sent || taken.current === sent.n || !ready || !sources.ready) return;
    taken.current = sent.n;
    o.done();
    if (o.readonly) { o.tell(CANNOT_ADD, false); return; }
    // The session may have started as another kind, or lost that lane, meanwhile: the cards then go where a new card starts.
    const lane = laneOf(sent, o.kind, o.lanes);
    const fresh = unseenCards(sent.cards, o.entries.flatMap((e) => (e.value.t === "card" ? [{ text: e.value.text, source: sources.of(e.id, e.value), record: e.value.record }] : [])));
    const text = addedNotice(fresh.length, sent.cards.length - fresh.length, sent.from, lane.title);
    if (!fresh.length) { o.tell(text, true); return; }
    o.show(lane.id);
    landing.current = o.add(lane.id, fresh, text);
  });
  // Before the first paint of the new cards, so none is seen in place and then plays its entrance.
  useLayoutEffect(() => {
    const box = o.lanesRef.current, ids = landing.current, first = ids[0];
    if (!box || first === undefined) return;
    const cards = new Map([...box.querySelectorAll<HTMLElement>("[data-card]")].map((c) => [c.dataset.card ?? "", c]));
    const top = cards.get(first);
    if (!top || top.closest("[hidden]")) return;
    landing.current = [];
    if (motionLevel() === "full") {
      ids.forEach((id, i) => {
        const el = cards.get(id);
        if (!el || i === 0) return;
        el.dataset.land = "";
        el.style.setProperty("--land-i", String(Math.min(i, LAND_MAX - 1)));
      });
    }
    // As many of them in sight as the lane has room for, from the first. They stay so while the notice, and the search a longer
    // board gets, open over the lanes and take room from them, unless the person has moved on.
    const last = cards.get(ids[ids.length - 1] ?? first);
    const bring = () => { last?.scrollIntoView?.({ block: "nearest" }); top.scrollIntoView?.({ block: "nearest" }); };
    bring();
    top.focus({ preventScroll: true });
    if (typeof ResizeObserver === "undefined" || !top.parentElement) return;
    const lane = new ResizeObserver(() => { if (document.activeElement === top) bring(); });
    lane.observe(top.parentElement);
    setTimeout(() => lane.disconnect(), SETTLE_MS);
  });
}
