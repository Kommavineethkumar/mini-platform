// What the cards on Home hear from the Portal. A card reads when Home comes up, at most every few minutes, and at once when something
// it shows has changed (`taps`). Home is away while an app or another place is in front, which is when most of it changes, so what a card
// missed there is told to it when it is back: somebody who invites a teammate in the Portal finds on Home that they have joined.
import { useEffect } from "preact/hooks";
import type { MiniEvent } from "@mini/types";
import { eventTaps } from "../state/store";

export type HomeTap = (ev: MiniEvent) => void;

/** The latest of each kind of news, the oldest first. A board that is being tidied sends the same one many times. */
const news = new Map<string, { ev: MiniEvent; n: number }>();
const KEPT = 100;
let n = 0;
/** What the cards tell one event from another by. */
const kindOf = (ev: MiniEvent): string => JSON.stringify([ev.type, ev.account, ev.orgId, ev.target, ev.scope, ev.scopes, ev.action, ev.projectId]);
eventTaps.add((ev) => {
  if (!ev.type.startsWith("portal.")) return;
  const kind = kindOf(ev);
  news.delete(kind); news.set(kind, { ev, n: ++n });
  if (news.size > KEPT) news.delete(news.keys().next().value ?? "");
});

/** How much each card had heard when it was last up in a place. A card that was never up there has nothing to catch up on: it reads. */
const upTo = new Map<HomeTap, Map<string, number>>();

/** `taps` hear every event while the card is up in `place`, and first what came since it was last up there. Constant functions. */
export function useHomeTaps(place: string | null, ...taps: HomeTap[]): void {
  useEffect(() => {
    const at = place ?? "";
    for (const tap of taps) {
      const had = upTo.get(tap)?.get(at);
      if (had !== undefined) for (const it of [...news.values()]) if (it.n > had) tap(it.ev);
      eventTaps.add(tap);
    }
    return () => { for (const tap of taps) { eventTaps.delete(tap); if (!upTo.has(tap)) upTo.set(tap, new Map()); upTo.get(tap)?.set(at, n); } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);
}
