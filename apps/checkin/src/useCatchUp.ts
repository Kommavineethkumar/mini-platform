// Since you last looked, wired to the page: when a visit begins and ends, and what is kept of it on this device (catchUp.ts).
//
// A visit begins when the check-ins open, and again when the person comes back to a page that was hidden (HIDDEN_MS) or
// untouched (AWAY_MS) for a while. It ends when they leave. What they have seen is moved on only once the line was on their screen,
// or there was none, and only to what was there while they were: a page left open on an empty chair stays news. A Mini that is
// quit without a word says a line twice, never not at all.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { AWAY_MS, catchUp, HIDDEN_MS, further, lookNow, readLook, type Look, type News } from "./catchUp";
import type { Context, Update } from "./core";
import { key } from "./service";
import type { Way } from "./useOpenBlockers";

/** Untouched for less than this, a person may well be watching: what they see arrive counts as seen. */
const WATCHING_MS = 3 * 60_000;
/** What was cleared, and the check-ins read again on coming back, are waited for this long. Without them the line says less. */
export const PARTS_MS = 5_000;

interface Visit { base: Look | null; /** The list as it was when they came back: it is read again first. */ old: Update[] | null }
interface Found { since: Look; until: Look; line: boolean; at: number | null }
export interface CatchUp {
  /** What is new, while the line about it waits. */
  news: News | null; since: number;
  /** The place they are at while they are taken through it. */
  walk: { news: News; at: number } | null;
  /** Whether a check-in is the one the walk is at, and whether it came since they last looked. */
  here(id: string): boolean; isNew(id: string): boolean;
  /** The line was on their screen. */
  seen(): void;
  go(at: number): void;
  end(): void;
}

/** `me`: the signed-in person, null while that is not known: then nothing is said or kept. */
export function useCatchUp({ on, ctx, me, feed, way, visible }: { on: boolean; ctx: Context; me: string | null; feed: Update[] | null; way: Way; visible: boolean }): CatchUp {
  const kv = (mini as Partial<typeof mini>).kv, place = on && me && kv ? key(ctx, `last-look:${encodeURIComponent(me)}`) : null;
  const [visit, setVisit] = useState<Visit | null>(null), [found, setFound] = useState<Found | null>(null), [late, setLate] = useState(false);
  const live = useRef({ feed, way, visible });
  live.current = { feed, way, visible };
  /** What is on the page now counts as seen. */
  const settled = useRef(false), mark = useRef<Look | null>(null), touched = useRef(Date.now());
  const begin = useRef<(old: Update[] | null) => void>(() => {}), keep = useRef<() => void>(() => {});
  const busy = useRef(false);
  busy.current = !!found && (found.line || found.at !== null);
  /** How far the clearings were told, when they could not be read in time: the rest is said on the next visit. */
  const untold = useRef<number | null>(null);
  const look = () => {
    const { feed: list, way: w } = live.current;
    if (list) mark.current = { ...lookNow(list, w.entries, Date.now()), ...(untold.current === null ? {} : { cleared: untold.current }) };
  };

  useEffect(() => {
    setVisit(null); setFound(null);
    if (!place || !kv) return;
    let here = true, turn = 0, last: Promise<unknown> = Promise.resolve();
    /** One after the other, so a visit that begins reads what the one before it kept. */
    const queue = (go: () => Promise<unknown>) => { last = last.then(go).catch(() => { /* nothing is said, and the next visit says it again */ }); };
    const read = () => kv.get<unknown>(place, ctx.workspace).then(readLook);
    settled.current = false; mark.current = null; touched.current = Date.now();
    keep.current = () => {
      const now = mark.current;
      // What another window has shown since stays.
      if (settled.current && now) queue(async () => kv.set(place, further(now, await read()), ctx.workspace));
    };
    begin.current = old => {
      const mine = ++turn;
      settled.current = false;
      setVisit(null); setFound(null); setLate(false);
      queue(async () => { const base = await read(); if (here && turn === mine) setVisit({ base, old }); });
    };
    begin.current(null);
    const touch = () => {
      const now = Date.now(), still = now - touched.current;
      if (still < 1_000) return;
      touched.current = now;
      if (!settled.current) return;
      if (still >= AWAY_MS && !busy.current) { keep.current(); begin.current(null); }
      else look();
    };
    const leave = () => keep.current(), events = ["pointerdown", "pointermove", "keydown", "wheel"] as const, quiet = { passive: true, capture: true };
    for (const e of events) window.addEventListener(e, touch, quiet);
    window.addEventListener("pagehide", leave);
    return () => {
      leave();
      here = false;
      begin.current = () => {}; keep.current = () => {};
      for (const e of events) window.removeEventListener(e, touch, quiet);
      window.removeEventListener("pagehide", leave);
    };
  }, [place, kv]);

  // Out of sight they have left; back after a while it is a new visit, once the check-ins were read again.
  const hiddenAt = useRef<number | null>(null);
  useEffect(() => {
    if (!visible) { hiddenAt.current = Date.now(); keep.current(); return; }
    const was = hiddenAt.current;
    hiddenAt.current = null; touched.current = Date.now();
    if (was !== null && Date.now() - was >= HIDDEN_MS && !busy.current) begin.current(live.current.feed);
  }, [visible]);

  useEffect(() => {
    if (!visit || found) return;
    const timer = setTimeout(() => setLate(true), PARTS_MS);
    return () => clearTimeout(timer);
  }, [visit, found]);
  useEffect(() => {
    if (!visit || found || !feed || !me || !visible || (!late && (!way.ready || feed === visit.old))) return;
    const until = lookNow(feed, way.entries, Date.now()), since = visit.base;
    const any = !!since && !!catchUp({ feed, me, way: way.ready ? way : null, since, until });
    setFound({ since: since ?? until, until, line: any, at: null });
    untold.current = way.ready ? null : since?.cleared ?? null;
    look();
    if (any) return;
    settled.current = true;
    keep.current();
  }, [visit, found, feed, me, visible, late, way.ready, way.entries]);
  // What arrives while they are at the page is seen as it arrives.
  useEffect(() => { if (found && visible && Date.now() - touched.current < WATCHING_MS) look(); }, [found, feed, way.entries, visible]);

  const { ready, open, entries } = way;
  const news = useMemo(() => found && feed && me && found.since !== found.until ? catchUp({ feed, me, way: ready ? { open, entries } : null, since: found.since, until: found.until }) : null, [found?.since, found?.until, feed, me, ready, open, entries]);
  const fresh = useMemo(() => new Set(news?.stops.flatMap(s => s.fresh ? [s.id] : [])), [news]);
  const at = news && found?.at != null ? Math.min(found.at, news.stops.length - 1) : null;
  // Everything the walk went through was deleted meanwhile, or the line has nothing left to say.
  useEffect(() => { if (found && !news && (found.line || found.at !== null)) { settled.current = true; setFound({ ...found, line: false, at: null }); } }, [found, news]);
  const settle = () => { settled.current = true; keep.current(); };
  return {
    news: found?.line ? news : null, since: found?.since.at ?? 0,
    walk: news && at !== null ? { news, at } : null,
    here: id => at !== null && news?.stops[at]?.id === id, isNew: id => fresh.has(id),
    seen: () => { settled.current = true; },
    go: to => { settle(); setFound(f => f && { ...f, line: false, at: to }); },
    end: () => { settle(); setFound(f => f && { ...f, line: false, at: null }); },
  };
}
