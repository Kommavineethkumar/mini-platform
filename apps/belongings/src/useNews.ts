// Tells at once what a teammate did that is for me, while Belongings runs behind another app. In front, the list itself shows it.
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import type { Entry, Me } from "./equipment";
import { newsOf, newsText } from "./news";

/** `live`: what is in `entries` is what the Portal has. `place`: the workspace or project they are of; undefined without one. */
export function useNews(place: string | undefined, live: boolean, entries: readonly Entry[], me: Me, today: string, team: string): void {
  const inFront = useRef(true), seen = useRef<{ place: string; entries: readonly Entry[] } | null>(null);
  useEffect(() => mini.onActive((active) => { inFront.current = active; }), []);
  useEffect(() => {
    if (!place) return;
    const was = seen.current?.place === place ? seen.current.entries : null;
    // Before the Portal has answered this is what the device kept: what differs from it afterwards is new.
    if (!live) { if (!was && entries.length) seen.current = { place, entries }; return; }
    seen.current = { place, entries };
    if (!was || inFront.current || mini.settings?.tellAtOnce === false) return;
    const news = newsOf(was, entries, me, today), [first] = news;
    if (first) mini.notify.toast({ text: newsText(news, team), action: "Open", view: { viewId: "main", params: { shared: first.key } }, deliver: true }).catch(() => { /* the list still says it */ });
  }, [place, live, entries]);
}
