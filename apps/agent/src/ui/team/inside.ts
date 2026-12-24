// The search on the Shared chats page that looks inside the messages. Nothing is read until something is typed, and what was read is
// let go with the page. docs/design/agent-shared-chats.md
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Hit, hitIn, readThrough, SEARCHED, wordsIn } from "../../core/team/search";
import type { SharedChat, SharedCopy } from "../../core/team/shared";
import type { TeamHost } from "./useTeamChats";

/** Typing goes on for a moment before the first copy is asked for. */
const WAIT_MS = 250;
export interface Inside {
  /** Where the words stand, by chat. */
  hits: ReadonlyMap<string, Hit>;
  /** Messages are still being read. */
  reading: boolean;
  /** Chats whose messages could not be read. */
  missed: number;
  /** Older chats that a search leaves alone. */
  older: number;
}

export function useInside(host: TeamHost, query: string): Inside {
  const words = useMemo(() => wordsIn(query), [query]), on = words.length > 0, live = host.state === "live";
  const copies = useRef(new Map<string, SharedCopy>());
  const [came, setCame] = useState(0), [missed, setMissed] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState(false);
  const peek = useRef(host.peek);
  peek.current = host.peek;
  const rows = host.rows.slice(0, SEARCHED), ids = rows.map((r) => r.copy).join(" ");
  useEffect(() => {
    if (!on || !live) return;
    const want: SharedChat[] = rows.filter((r) => !copies.current.has(r.copy));
    setMissed(new Set());
    if (!want.length) return;
    const stop = new AbortController();
    setReading(true);
    const timer = setTimeout(() => {
      void readThrough(want, (chat, signal) => peek.current(chat, signal), stop.signal, (chat, copy) => {
        if (copy) { copies.current.set(chat.copy, copy); setCame((n) => n + 1); } else setMissed((now) => new Set(now).add(chat.copy));
      }).finally(() => { if (!stop.signal.aborted) setReading(false); });
    }, WAIT_MS);
    return () => { clearTimeout(timer); stop.abort(); setReading(false); };
  }, [on, live, ids]);
  const hits = useMemo(() => {
    const found = new Map<string, Hit>();
    for (const row of on ? rows : []) { const copy = copies.current.get(row.copy), hit = copy && hitIn(copy, words); if (hit) found.set(row.id, hit); }
    return found;
  }, [words, came, ids]);
  return { hits, reading: on && reading, missed: on ? missed.size : 0, older: Math.max(0, host.rows.length - SEARCHED) };
}
