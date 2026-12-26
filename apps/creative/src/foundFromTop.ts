// Looking for a card shows the first ones that match. Each lane keeps the place it is scrolled to, so in a long lane the
// matches began above what was in sight, and the first card found was not the first card seen. While something is looked
// for, every lane starts at its top; when the search is over, each goes back to where it was read. "Most votes first" also
// starts at the top: the cards it brings there are the reason for the press.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** `asked`: what is looked for, or null for nothing. `byVotes`: whether the lanes go by votes. */
export function useFoundFromTop(lanes: RefObject<HTMLElement>, asked: string | null, byVotes: boolean): void {
  // Read as people scroll: once the search has drawn fewer cards, a long lane's place is cut to what is left.
  const before = useRef(new WeakMap<HTMLElement, number>()).current;
  const was = useRef(byVotes);
  useLayoutEffect(() => {
    if (was.current === byVotes) return;
    was.current = byVotes;
    if (byVotes) for (const ul of lanes.current?.querySelectorAll<HTMLElement>(".lane > ul") ?? []) { ul.scrollTop = 0; before.set(ul, 0); }
  }, [byVotes]);
  const kept = useRef<Map<HTMLElement, number> | null>(null);
  useLayoutEffect(() => {
    const box = lanes.current;
    if (!box) return;
    if (asked === null) {
      for (const [ul, top] of kept.current ?? []) ul.scrollTop = top;
      kept.current = null;
      return;
    }
    const lists = [...box.querySelectorAll<HTMLElement>(".lane > ul")];
    kept.current ??= new Map(lists.map((ul) => [ul, before.get(ul) ?? ul.scrollTop]));
    for (const ul of lists) ul.scrollTop = 0;
  }, [asked]);
  useLayoutEffect(() => {
    const box = lanes.current;
    if (!box) return;
    const onScroll = (e: Event) => { const ul = e.target as HTMLElement; if (!kept.current && ul.matches?.(".lane > ul")) before.set(ul, ul.scrollTop); };
    box.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => box.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
}
