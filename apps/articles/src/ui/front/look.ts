// How New is laid out, as the person chose it, and where each post stands in it.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { Post, Site } from "../../core/types";
import { arrange, type Arranged, keyOfPost, type Look, LOOKS } from "./arrange";
import { openedOften, readOpened } from "./opened";

const KEY = "view:look";
/**
 * Until the person chooses, New is the list. It asks no site for anything but its posts; the other two fetch pictures as they are
 * scrolled to, and whether sites hear of that is the person's choice to make.
 */
export const FIRST_LOOK: Look = "list";

/** `now` is null until it is known, so that no other layout flashes by first. */
export function useLook(): { now: Look | null; choose: (l: Look) => void } {
  const [now, setNow] = useState<Look | null>(null);
  useEffect(() => {
    let live = true;
    // What is opened often is part of the front page, so it is here before the page is drawn.
    void Promise.all([Promise.resolve().then(() => mini.kv.get<unknown>(KEY)).catch(() => null), readOpened()])
      .then(([kept]) => { if (live) setNow((l) => l ?? LOOKS.find((x) => x === kept) ?? FIRST_LOOK); });
    return () => { live = false; };
  }, []);
  const choose = useCallback((l: Look) => {
    setNow(l);
    void Promise.resolve().then(() => mini.kv.set(KEY, l)).catch(() => { /* it holds for this visit */ });
  }, []);
  return { now, choose };
}

/**
 * Where the posts stand. It is worked out anew when posts come or go, or a day ends, and at nothing else: a post that is read, saved
 * or opened keeps its place, so the page a person comes back to is the page they left.
 */
export function useArranged(posts: readonly Post[], sites: readonly Site[], look: Look | null): Arranged | null {
  const which = look === null || look === "list" ? "" : [look, new Date().toDateString(), ...sites.map((s) => s.id), ...posts.map((p) => `${keyOfPost(p)}${p.watched?.length ? "+" : ""}`)].join("\n");
  return useMemo(() => (which && look ? arrange(posts, look, { sites, often: openedOften() }) : null), [which]);
}
