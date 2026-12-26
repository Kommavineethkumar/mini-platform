// "Since you last looked" (Activity): where the person left off, and what happened without them since. Kept on this device: the time
// of the newest event the page had shown and when they left it, never an event. What the person did themself is not news to them.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { isNews } from "./logic";
import { storiesOf, toneOf, type Story } from "./stories";

export const SEEN_KEY = "mini.activity.seen";
/** Away for less than this is still the same look: nothing is summed up. */
export const AWAY_MS = 30 * 60_000;
/** The most events one look back reads. */
export const NEWS_MAX = 1000;
export const LEADS_MAX = 3;

/** `at`: the newest event shown. `left`: when the page was last in sight. */
export interface Seen { at: number; left: number }
export function readSeen(raw: string | null, now = Date.now()): Seen | null {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Seen> | null;
    const ok = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x <= now + 60_000;
    return v && ok(v.at) && ok(v.left) ? { at: v.at, left: v.left } : null;
  } catch { return null; }
}
const load = (): Seen | null => { try { return readSeen(localStorage.getItem(SEEN_KEY)); } catch { return null; } };
const store = (s: Seen) => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch { /* the next look simply has nothing to start from */ } };

export interface CatchUp { total: number; tasks: number; others: number; failed: number; denied: number; leads: Story[]; more: number }
const weight = (s: Story) => (s.counts.failed ? 4 : 0) + (s.counts.denied ? 2 : 0) + (s.task ? 1 : 0);
/** The sum of what is new, and the few jobs to read first: what went wrong, then the agents' tasks, then the longest. */
export function catchUp(news: readonly ActivityEvent[]): CatchUp {
  const jobs = storiesOf(news), by = (t: string) => news.filter((e) => toneOf(e) === t).length;
  const leads = [...jobs].sort((a, b) => weight(b) - weight(a) || b.events.length - a.events.length || b.to - a.to).slice(0, LEADS_MAX);
  return { total: news.length, tasks: jobs.filter((s) => s.task).length, others: jobs.filter((s) => !s.task).length, failed: by("failed"), denied: by("denied"), leads, more: jobs.length - leads.length };
}

export interface News {
  /** Events after this are new to the person; undefined on the very first look. */
  from?: number;
  /** When they left, while a sum is worth showing. */
  left?: number;
  sum?: CatchUp;
  /** There were more than one look back reads. */
  capped: boolean;
  done: () => void;
}

/**
 * `held`: the events the page holds, newest first, without a gap; the ones that land while the page is open join the sum. `onRead`
 * gives the page what one look back read, from the newest event to where the person left off, so the list has all of it too.
 */
export function useNews(held: readonly ActivityEvent[], onRead: (read: readonly ActivityEvent[]) => void): News {
  const [was, setWas] = useState<Seen | null>(load);
  const [read, setRead] = useState<{ from: number; capped: boolean }>();
  const [closed, setClosed] = useState(false);
  const newest = useRef(0);
  newest.current = held[0]?.at ?? newest.current;
  // The page's own clock at the start of this look: how long the person was away does not grow while they read.
  const [came, setCame] = useState(() => Date.now());
  useEffect(() => {
    const leave = () => { if (newest.current) store({ at: newest.current, left: Date.now() }); };
    const see = () => {
      if (document.visibilityState === "hidden") { leave(); return; }
      const s = load();
      if (s && Date.now() - s.left >= AWAY_MS) { setWas(s); setCame(Date.now()); setClosed(false); }
    };
    document.addEventListener("visibilitychange", see);
    window.addEventListener("pagehide", leave);
    return () => { document.removeEventListener("visibilitychange", see); window.removeEventListener("pagehide", leave); leave(); };
  }, []);
  const away = !!was && came - was.left >= AWAY_MS && !closed;
  const from = was?.at;
  useEffect(() => {
    if (!away || from === undefined) return;
    let on = true;
    // When it cannot be read, the sum is of the events the page holds itself.
    api.activity({ since: from + 1, limit: NEWS_MAX }).then((r) => { if (on) { onRead(r); setRead({ from, capped: r.length >= NEWS_MAX }); } }).catch(() => { if (on) setRead({ from, capped: true }); });
    return () => { on = false; };
  }, [away, from]);
  const sum = useMemo(() => {
    if (!away || from === undefined || read?.from !== from) return undefined;
    const news = held.filter((e) => isNews(e, from));
    return news.length ? catchUp(news) : undefined;
  }, [away, from, read, held]);
  const done = () => { setClosed(true); if (newest.current) { const s = { at: newest.current, left: Date.now() }; store(s); setWas(s); } };
  return { from, left: sum ? was?.left : undefined, sum, capped: !!read?.capped, done };
}
