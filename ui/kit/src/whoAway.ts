// Who is away, for an app that is about to hand somebody work or wait for them: one question to Schedule
// (`schedule.away.list.v1`, answered to Board, Check-ins and the person), one way to read the answer, and the hook that asks.
// It is what those people put on the shared schedule themselves, as whole days: a person and days, never what it is called.
//
// Asked when a view is opened and when the person comes back to it, never on a timer and never kept. No Schedule here, an older
// one, or no answer: nobody is known to be away, and the app goes on exactly as it does without this.
import { useEffect, useState } from "preact/hooks";
import type { BringUpHost } from "./bringUp";

export const WHO_AWAY = "schedule.away.list.v1";
/** How many days one question may cover. */
export const WHO_AWAY_DAYS = 31;

/** The first and the last day, `YYYY-MM-DD`. */
export interface DaySpan { from: string; to: string }
/** By the person's bare id, soonest first; days that follow each other are one stretch. Someone who is not in it is not known to be away. */
export type WhoAway = ReadonlyMap<string, readonly DaySpan[]>;
export const NOBODY_AWAY: WhoAway = new Map();

const MOST = 200, DAY = /^\d{4}-\d{2}-\d{2}$/;
const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const isDay = (x: unknown): x is string => typeof x === "string" && DAY.test(x) && !Number.isNaN(Date.parse(x));

/** What Schedule answered to one or more questions, as far as it makes sense. */
export function readWhoAway(...outs: unknown[]): WhoAway {
  const by = new Map<string, DaySpan[]>();
  for (const out of outs) {
    const { people } = rec(out);
    for (const x of Array.isArray(people) ? people.slice(0, MOST) : []) {
      const { id, from, to } = rec(x), who = typeof id === "string" ? bare(id) : "";
      if (!who || !isDay(from) || !isDay(to) || to < from) continue;
      const has = by.get(who) ?? [];
      if (!has.some((d) => d.from === from && d.to === to)) by.set(who, [...has, { from, to }].sort((a, b) => (a.from < b.from ? -1 : 1)));
    }
  }
  return by.size ? by : NOBODY_AWAY;
}

/** The stretch a day falls in, for one person. */
export const awayOn = (days: readonly DaySpan[] | undefined, day: string): DaySpan | null => days?.find((d) => d.from <= day && d.to >= day) ?? null;
/** The people who are away on every day from `from` to `to`. */
export const awayThrough = (who: WhoAway, from: string, to: string): ReadonlySet<string> =>
  new Set([...who].flatMap(([id, days]) => (days.some((d) => d.from <= from && d.to >= to) ? [id] : [])));

/** The first day of Monday to Friday after a stretch that is not away too. */
export function backAfter(days: readonly DaySpan[], stretch: DaySpan): string {
  const at = new Date(`${stretch.to}T00:00:00Z`);
  for (let i = 0; i < 400; i++) {
    at.setUTCDate(at.getUTCDate() + 1);
    const day = at.toISOString().slice(0, 10), week = at.getUTCDay();
    if (week !== 0 && week !== 6 && !awayOn(days, day)) return day;
  }
  return stretch.to;
}

const place = (m: Pick<BringUpHost, "context">): string => { const c = m.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };

/** Who is away in these days, each at most 31 long; nothing is asked while there are none. A late answer, or one from a workspace that was left, is dropped. */
export function useWhoAway(m: Pick<BringUpHost, "cap" | "invoke" | "on" | "context">, days: readonly DaySpan[]): WhoAway {
  const at = days.length ? JSON.stringify([place(m), days]) : "";
  const [read, setRead] = useState<{ place: string; who: WhoAway }>({ place: "", who: NOBODY_AWAY });
  useEffect(() => {
    if (!at) return;
    const [was, ranges] = JSON.parse(at) as [string, DaySpan[]];
    let turn = 0;
    const look = async () => {
      const mine = ++turn, current = () => mine === turn && was === place(m);
      let here = false;
      try {
        const { actions } = rec(await m.cap("actions.invoke", "list", {}));
        here = Array.isArray(actions) && actions.some((a) => rec(a).id === WHO_AWAY);
      } catch { /* cannot tell: nothing is said */ }
      if (!current()) return;
      const outs = here ? await Promise.all(ranges.map(async (d) => { try { const r = rec(await m.invoke(WHO_AWAY, { ...d })); return r.status === "ok" ? r.output : null; } catch { return null; } })) : [];
      if (current()) setRead({ place: was, who: readWhoAway(...outs) });
    };
    const again = () => { void look(); };
    again();
    window.addEventListener("focus", again);
    let off: (() => void) | undefined;
    try { off = m.on("visibility", (visible) => { if (visible) again(); }); } catch { /* not hosted: asked once */ }
    return () => { turn++; window.removeEventListener("focus", again); off?.(); };
  }, [at, m]);
  return at && read.place === place(m) ? read.who : NOBODY_AWAY;
}
