// A search or a filter in Activity looks through the whole log, not only the events the page has read so far. The page reads the
// log 60 events at a time as the person scrolls; with a search that matched none of them there was nothing to scroll, so it said
// "No events match" with 90 days of log unread. Here the older events are read in larger steps while a filter is on, and only
// the ones that match are kept. They are held apart from the page's own events, which stay one unbroken run from the newest.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { applyFilter, boundsOf, type Filter } from "./logic";

const READ = 500;
/** One look goes on until this many more match, or the log ends. */
const ENOUGH = 60;
/** After the last key typed, so a word being typed does not read the log once for each letter. */
const SETTLE_MS = 250;

export interface Older { found: readonly ActivityEvent[]; looking: boolean; more: boolean; failed: boolean; next: () => Promise<void> }

/** What the host can leave out itself, beside the time and the app: only a host that says it can (`sifts`) is asked to. */
function sifted(f: Filter): { actor?: string; result?: string; kind?: string } {
  const actor = ({ you: "user", agent: "agent,external", "mini-agent": "agent", app: "app", system: "system" } as Record<string, string>)[f.actor] ?? (f.actor.startsWith("ext:") ? "external" : undefined);
  const rest = f.show === "denied" ? { result: "denied" } : f.show === "failed" ? { result: "error" } : f.show === "changes" ? { result: "ok", kind: "action.invoke" } : f.show === "decisions" ? { kind: "request.decided" } : {};
  return { actor, ...rest };
}

interface Look { key: string; found: ActivityEvent[]; at: { at: number; id: string }; done: boolean; looking: boolean; failed: boolean }

/**
 * `key` names the filter, or is "" while none is on or the page already holds the whole log. `oldest`: the oldest event the
 * page holds, where the look starts. `have`: how many of the page's own events match; with enough of them the look waits for
 * the person to reach the end of the list (`next`). `sifts`: the host takes who and how it ended too, so only what matches is read.
 */
export function useOlderMatches(key: string, filter: Filter, oldest: ActivityEvent | undefined, have: number, sifts = false): Older {
  const look = useRef<Look | null>(null);
  const [, draw] = useState(0);
  const live = useRef({ filter, oldest });
  live.current = { filter, oldest };

  const go = async (l: Look): Promise<void> => {
    if (l.looking || l.done) return;
    l.looking = true; l.failed = false;
    draw((n) => n + 1);
    const { filter: f } = live.current;
    const want = l.found.length + ENOUGH;
    try {
      while (!l.done && l.found.length < want) {
        const read = await api.activity({ before: l.at.at, beforeId: l.at.id || undefined, since: boundsOf(f).since, app: f.app || undefined, ...(sifts ? sifted(f) : {}), limit: READ });
        if (look.current !== l) return; // another search took over
        const last = read[read.length - 1];
        const hits = applyFilter(read, f);
        l.found = [...l.found, ...hits];
        if (last) l.at = last;
        l.done = read.length < READ;
        if (hits.length) draw((n) => n + 1);
      }
    } catch { l.failed = true; }
    if (look.current !== l) return;
    l.looking = false;
    draw((n) => n + 1);
  };
  const start = (): Look | null => {
    const oldest = live.current.oldest;
    if (!key || !oldest) return null;
    // One day long ago: what lies between it and the page's own events is never read.
    const { until } = boundsOf(live.current.filter);
    const at = until !== undefined && until <= oldest.at ? { at: until, id: "" } : oldest;
    if (look.current?.key !== key) look.current = { key, found: [], at, done: false, looking: false, failed: false };
    return look.current;
  };

  const few = have < ENOUGH;
  useEffect(() => {
    if (!key || !few) return;
    const t = setTimeout(() => { const l = start(); if (l && !l.found.length) void go(l); }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [key, few, !oldest]);
  useEffect(() => () => { look.current = null; }, []);

  const l = look.current?.key === key ? look.current : null;
  return {
    found: l?.found ?? [],
    // Not started yet counts as looking when it is about to: the page must not say that nothing matches before it has looked.
    looking: l ? l.looking : !!key && few && !!oldest,
    more: !!key && !l?.done,
    failed: !!l?.failed,
    next: async () => { const s = start(); if (s) await go(s); },
  };
}
