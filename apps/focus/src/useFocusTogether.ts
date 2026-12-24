// The team room behind "Focus together at a time" (focusTogether.ts, repeatPlans.ts), followed while Focus is open. It follows events,
// and one timer for the next moment a line changes by itself. In a personal workspace nothing is opened.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { cleanWords, comingRows, entryId, inValue, nextPlanChange, noMorePlans, overOf, planRows, PLANS_ROOM, type PlanRow } from "./focusTogether";
import { answered, answerId, orphansOf, plansProblem, renewOf, repeatRows, seriesId, sorted, spentOf, type AnswerValue, type PlansValue, type Say, type SeriesValue } from "./repeatPlans";
import { skipping, SKIPS_MAX, wallAt, type Repeat } from "./repeating";
import { newTag, useTeamRoom } from "./useTeamRoom";

/** How long Undo brings a stopped plan back, and how long everyone's own answers to it are kept for that. */
export const UNDO_MS = 5 * 60_000;
const ORPHAN_MS = 2 * UNDO_MS;

export interface FocusTogether {
  /** Every plan that is not over yet, soonest first. One that repeats has a line for the time that is on and one for the next. */
  rows: PlanRow[];
  /** Those still to begin. */
  coming: PlanRow[];
  /** False for someone who may only look here, and while the plans cannot be reached. */
  mayWrite: boolean;
  /** Why no more can be proposed now. */
  full: "mine" | "all" | null;
  /** Mini cannot reach the workspace: what is shown may be out of date, and what was just said waits on this computer. */
  offline: boolean;
  /** The repeating plans that are here; undefined until that is known for sure. */
  here: ReadonlySet<string> | undefined;
  /** Each answers whether it was done. With `repeat` the plan repeats, and `start` is the first time of it. */
  propose: (p: { start: number; minutes: number; words: string; repeat?: Repeat }) => Promise<boolean>;
  join: (row: PlanRow) => Promise<boolean>;
  leave: (row: PlanRow) => Promise<boolean>;
  /** The person's own word on a plan that repeats. */
  say: (row: PlanRow, say: Say) => Promise<boolean>;
  /** Out of the time whose moment has come, whichever kind of plan it is. */
  notThisTime: (row: PlanRow) => Promise<boolean>;
  /** Its planner leaves a day of it out for everyone, or puts it back. */
  skip: (row: PlanRow, date: string, out: boolean) => Promise<boolean>;
  /** Its planner stops it for everyone. The answer brings it back; null when it was not stopped. */
  stop: (row: PlanRow) => Promise<(() => Promise<boolean>) | null>;
  /** Look at the clock again. */
  look: () => void;
}

/** Undefined in a personal workspace. */
export function useFocusTogether(team: CollabScope | undefined): FocusTogether | undefined {
  const me = team?.self?.id, name = team?.self?.name ?? "";
  const { room, rs } = useTeamRoom<PlansValue>(PLANS_ROOM, me ? team?.key : undefined, plansProblem);
  const [, setLook] = useState(0);
  const look = () => setLook((n) => n + 1);
  const now = Date.now();
  const rows = [...planRows(sorted(rs.entries).once, me, now), ...repeatRows(rs.entries, me, now)].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
  const change = nextPlanChange(rows, now);
  useEffect(() => {
    if (change === null) return;
    const timer = setTimeout(look, Math.max(0, change - Date.now()) + 20);
    // A computer that slept wakes with its timers late.
    const off = mini.on("visibility", (v: boolean) => { if (v) look(); });
    document.addEventListener("visibilitychange", look);
    return () => { clearTimeout(timer); off(); document.removeEventListener("visibilitychange", look); };
  }, [change]);

  // Each entry of a plan that is over is asked away once while the room is open: a refusal is not tried round and round. So is
  // each one that is said again.
  const tried = useRef(new Set<string>());
  useEffect(() => { tried.current.clear(); }, [room]);
  const settled = !!room && !!me && !rs.readOnly && rs.status === "live";
  useEffect(() => {
    if (!room || !me || !settled) return;
    const at = Date.now(), untried = (id: string) => !tried.current.has(id);
    const old = [...overOf(sorted(rs.entries).once, me, at), ...spentOf(rs.entries, me, at)].filter(untried), again = renewOf(rs.entries, me, name, at).filter((a) => untried(a.id));
    if (!old.length && !again.length) return;
    for (const id of [...old, ...again.map((a) => a.id)]) tried.current.add(id);
    room.batch([...old.map((id) => ({ op: "del" as const, id })), ...again.map((a) => ({ op: "set" as const, ...a }))]).catch(() => {});
  }, [room, me, rs.entries, settled, change]);
  const orphans = settled && me ? orphansOf(rs.entries, me).join("\n") : "";
  useEffect(() => {
    if (!room || !orphans) return;
    const timer = setTimeout(() => {
      const still = new Set(orphansOf(room.entries(), me ?? "")), gone = orphans.split("\n").filter((id) => still.has(id));
      if (gone.length) room.batch(gone.map((id) => ({ op: "del" as const, id }))).catch(() => {});
    }, ORPHAN_MS);
    return () => clearTimeout(timer);
  }, [room, orphans]);

  if (!team || !me) return undefined;
  const coming = comingRows(rows, now);
  const done = (p: Promise<void> | undefined) => (p ? p.then(() => true, () => false) : Promise.resolve(false));
  /** The plan as it is in the room now, which another window may have changed since the line was drawn. */
  const planOf = (row: PlanRow) => (row.series ? room?.get(row.series.id)?.value as SeriesValue | undefined : undefined);
  const leave = (row: PlanRow) => done(room?.batch([{ op: "del", id: entryId(row.tag, me) }]));
  const say = async (row: PlanRow, what: Say) => {
    const { series } = row, plan = planOf(row);
    if (!room || !series || !plan) return false;
    const id = answerId(row.tag, me), was = room.get(id)?.value as AnswerValue | undefined;
    const next = answered(was?.of === series.of ? was : undefined, what, { of: series.of, date: series.date, name, today: wallAt(Date.now(), plan.zone).date });
    return next || was ? done(room.batch([next ? { op: "set", id, value: next } : { op: "del", id }])) : true;
  };
  return {
    rows, coming,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed",
    full: noMorePlans(coming),
    offline: rs.status === "offline",
    here: rs.status === "live" ? new Set(sorted(rs.entries).series.map((s) => s.id)) : undefined,
    propose: ({ start, minutes, words, repeat }) => {
      const tag = newTag(), said = cleanWords(words);
      if (!repeat) return done(room?.batch([{ op: "set", id: entryId(tag, me), value: inValue({ start, minutes, words: said }, name) }]));
      const mine = inValue({ start, minutes, words: said }, name).name;
      return done(room?.batch([
        { op: "set", id: seriesId(tag, me), value: { ...repeat, words: said, name: mine } },
        { op: "set", id: answerId(tag, me), value: { of: me, since: repeat.first, days: [], name: mine } },
      ]));
    },
    // The words as they stand in the plan: said otherwise, it would be another plan.
    join: (row) => done(room?.batch([{ op: "set", id: entryId(row.tag, me), value: inValue(row, name) }])),
    leave, say,
    notThisTime: (row) => (row.series ? say(row, "skip") : leave(row)),
    skip: async (row, date, out) => {
      const plan = planOf(row);
      if (!room || !row.series || row.series.of !== me || !plan) return false;
      const skip = skipping(plan.skip, date, out, wallAt(Date.now(), plan.zone).date);
      return skip.length <= SKIPS_MAX && done(room.batch([{ op: "set", id: row.series.id, value: { ...plan, skip } }]));
    },
    stop: async (row) => {
      const plan = planOf(row), id = row.series?.id, mine = answerId(row.tag, me), answer = room?.get(mine)?.value;
      if (!room || !id || row.series?.of !== me || !plan) return null;
      if (!await done(room.batch([{ op: "del", id }, ...(answer ? [{ op: "del" as const, id: mine }] : [])]))) return null;
      return () => done(room.batch([{ op: "set", id, value: plan }, ...(answer ? [{ op: "set" as const, id: mine, value: answer }] : [])]));
    },
    look,
  };
}
