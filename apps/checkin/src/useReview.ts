// The weekly review's own state: whose it is, what is kept of it on this device, and the three things that stand at the top of
// Check-ins. Pure parts in review.ts; ReviewPage.tsx and ThreeThings.tsx draw it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { personal, type Context, type Update } from "./core";
import type { BoardTasks } from "./boardTasks";
import { fresh, forWeek, readKept, reviewWeek, standing, type Kept, type Review, type ReviewWeek, type Thing } from "./review";
import { keep, key, readBoard, signedIn, type Client } from "./service";

/** How long typing rests before it is kept. */
const KEEP_AFTER_MS = 500;

export interface WeekReview {
  /** Whose it is is known and what was kept has been read, so it can be opened. */
  ready: boolean; week: ReviewWeek; open: boolean;
  /** "" on the person's own, else their id. */
  me: string;
  kept: Kept & { now: Review };
  change(change: (kept: Kept & { now: Review }) => Kept): void;
  start(): void; leave(): void;
  /** Stands by the tabs: the days for it, until it is finished. */
  offered: boolean;
  /** The review whose three things stand now, and the board they are looked up on. */
  standing: Review | null; board: BoardTasks | null;
  /** Ticks one of them that is no task, or takes the tick away. */
  tick(thing: Thing, done: boolean): void;
}

export function useReview({ on, ctx, client, feed }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null }): WeekReview {
  const own = personal(ctx), now = Date.now(), minute = Math.floor(now / 60_000);
  const today = useMemo(() => reviewWeek(now), [minute]);
  const [who, setWho] = useState<{ ctx: Context; me: string; kept: Kept } | null>(null), [open, setOpen] = useState<Context | null>(null);
  const [board, setBoard] = useState<{ ctx: Context; board: BoardTasks } | null>(null);
  const mine = who?.ctx === ctx ? who : null, opened = on && !!mine && open === ctx;
  // A review that is open stays with the week it was opened for, past Thursday noon too.
  const begun = useRef(today), week = opened ? begun.current : today;
  begun.current = week;
  const name = mine ? nameOf(mine.me) : "";
  const latest = useRef(who);
  latest.current = who;

  useEffect(() => {
    if (!on) { setWho(null); setOpen(null); return; }
    let live = true;
    void (async () => {
      const me = own ? "" : await signedIn(client);
      if (me === null) return;
      const kept = readKept(await client.get<unknown>(key(ctx, nameOf(me))));
      if (live) setWho({ ctx, me, kept });
    })().catch(() => { /* not known who is signed in, or not readable: the review is not offered, and nothing is written over it */ });
    return () => { live = false; };
  }, [on, own, ctx, client]);

  // What is typed is kept a moment later, and at once when the page goes away or another project comes to the front.
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; write(): void } | null>(null);
  const flush = useCallback(() => { const w = waiting.current; waiting.current = null; if (w) { clearTimeout(w.timer); w.write(); } }, []);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); };
  }, [flush]);
  useLayoutEffect(() => flush, [ctx, flush]);

  const kept = useMemo(() => (mine ? forWeek(mine.kept, week.week) : { now: fresh(week.week), last: null, solved: {} }), [mine, week.week]);
  const change: WeekReview["change"] = how => {
    const was = latest.current;
    if (!was || was.ctx !== ctx) return;
    const next = { ...was, kept: how(forWeek(was.kept, week.week)) };
    latest.current = next;
    setWho(next);
    if (waiting.current) clearTimeout(waiting.current.timer);
    // Not kept this time: the next change tries again with all of it.
    const write = () => { void keep(client, ctx, name, () => latest.current?.ctx === ctx ? latest.current.kept : next.kept).catch(() => {}); };
    waiting.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  };

  const stands = on && mine ? standing(mine.kept, now) : null;
  const tick: WeekReview["tick"] = (thing, done) => { change(k => {
    const { done: _, ...bare } = thing, week = stands?.week;
    const set = <R extends Review | null>(r: R): R => (r?.week === week && r ? { ...r, picks: r.picks.map(p => (p.text === thing.text && p.task === thing.task ? { ...bare, ...(done ? { done: true as const } : {}) } : p)) } : r);
    return { ...k, now: set(k.now), last: set(k.last) };
  }); flush(); };
  // Looked up again with each reading of the check-ins, so a thing finished on the Board is ticked when the person is back.
  const look = !!stands?.picks.some(p => p.task) && !opened;
  useEffect(() => {
    if (!look) return;
    let live = true;
    readBoard(client, ctx).then(b => { if (live) setBoard({ ctx, board: b }); }, () => {});
    return () => { live = false; };
  }, [look, client, ctx, feed]);

  return {
    ready: on && !!mine, week, open: opened, me: mine?.me ?? "", kept, change,
    start: () => setOpen(ctx), leave: () => { flush(); setOpen(null); },
    tick, offered: on && !!mine && week.offered && !kept.now.doneAt,
    standing: stands, board: board?.ctx === ctx ? board.board : null,
  };
}
const nameOf = (me: string) => (me ? `review:${encodeURIComponent(me)}` : "review");
