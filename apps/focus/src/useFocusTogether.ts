// The team room behind "Focus together at a time" (focusTogether.ts, repeatPlans.ts), followed while Focus is open. It follows events,
// and one timer for the next moment a line changes by itself. In a personal workspace nothing is opened.
//
// What is done to a plan that repeats, for everyone, is written against the entry it was read from, at once or not at all (`care`): it
// never waits on this computer to be sent when somebody else may have the plan. When somebody was first, it is looked at again.
import { mini } from "@mini/sdk";
import type { CollabEntry, CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { cleanWords, comingRows, entryId, inValue, movedValue, nextPlanChange, noMorePlans, overOf, planKey, planRows, PLANS_ROOM, type InValue, type PlanRow, type Terms } from "./focusTogether";
import { cleanName } from "./inFocus";
import { changedPlan, handedPlan, isItsDay, type PlanForm } from "./planCare";
import { acknowledged, answered, answerId, keeperOf, mayTake, orphansOf, plansProblem, renewOf, repeatRows, seriesId, sorted, spentOf, type AnswerValue, type PlansValue, type Say, type SeriesValue } from "./repeatPlans";
import { skipping, SKIPS_MAX, wallAt, zoneHere, type Repeat } from "./repeating";
import { newTag, useTeamRoom } from "./useTeamRoom";
import { useTellTimes } from "./useTellTimes";

/** How long Undo brings a stopped plan back, and how long everyone's own answers to it are kept for that. */
export const UNDO_MS = 5 * 60_000;
const ORPHAN_MS = 2 * UNDO_MS;
/** An entry that is taken away or said again is not tried again sooner than this. */
const TRY_AGAIN_MS = 24 * 60 * 60_000;

/**
 * What came of something done to a plan for everyone. `gone`: it has stopped. `theirs`: `name` plans it, and the person may not do
 * this. `changed`: it is not the plan they were looking at any more.
 */
export type Care = { did: "done" | "failed" | "offline" | "gone" | "changed" } | { did: "theirs"; name: string };
type PlanEntry = CollabEntry<PlansValue> & { value: SeriesValue };
/** How often something is tried again because somebody else wrote first. */
const TRIES = 4;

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
  /** Whoever was in a plan for one time first says another time, length or words. The others stay in for what it was until they go along. */
  move: (row: PlanRow, to: Terms) => Promise<"done" | "failed" | "gone" | "begun">;
  /** The person's own word on a plan that repeats. */
  say: (row: PlanRow, say: Say) => Promise<boolean>;
  /** Out of the time whose moment has come, whichever kind of plan it is. */
  notThisTime: (row: PlanRow) => Promise<boolean>;
  /** The person has read what changed. */
  ok: (row: PlanRow) => Promise<boolean>;
  /** Its planner leaves a day of it out for everyone, or puts it back. */
  skip: (row: PlanRow, date: string, out: boolean) => Promise<Care>;
  /** Its planner stops it for everyone. `undo` brings it back. */
  stop: (row: PlanRow) => Promise<Care & { undo?: () => Promise<boolean> }>;
  /** When its next time would be with what the form says, and whether that is what it is already. Null while it has no time or no day. */
  changing: (row: PlanRow, form: PlanForm) => { start: number; same: boolean } | null;
  /** Its planner changes it from its next time on, and may hand it to somebody who is in. `turn`: the change of it that they were looking at. */
  change: (row: PlanRow, turn: number, form: PlanForm, to?: { id: string; name: string }) => Promise<Care>;
  /** The person plans it from now on. */
  take: (row: PlanRow) => Promise<Care>;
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

  useTellTimes(room && rs.status === "live" ? rs.entries : undefined, team, change);

  // Each entry of a plan that is over is asked away once a day at most while the room is open: a refusal is not tried round and
  // round. So is each one that is said again, which a Focus that stays open has to do every week.
  const tried = useRef(new Map<string, number>());
  useEffect(() => { tried.current.clear(); }, [room]);
  const settled = !!room && !!me && !rs.readOnly && rs.status === "live";
  useEffect(() => {
    if (!room || !me || !settled) return;
    const at = Date.now(), untried = (id: string) => at - (tried.current.get(id) ?? -Infinity) >= TRY_AGAIN_MS;
    const old = [...overOf(sorted(rs.entries).once, me, at), ...spentOf(rs.entries, me, at)].filter(untried), again = renewOf(rs.entries, me, name, at).filter((a) => untried(a.id));
    if (!old.length && !again.length) return;
    for (const id of [...old, ...again.map((a) => a.id)]) tried.current.set(id, at);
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
  const answerTo = (row: PlanRow) => {
    const was = room?.get(answerId(row.tag, me))?.value as AnswerValue | undefined;
    return was && was.of === row.series?.of ? was : undefined;
  };
  const answer = (row: PlanRow, value: AnswerValue | null) => {
    const id = answerId(row.tag, me);
    return value || room?.get(id) ? done(room?.batch([value ? { op: "set", id, value } : { op: "del", id }])) : Promise.resolve(true);
  };
  const say = async (row: PlanRow, what: Say) => {
    const { series } = row, plan = planOf(row);
    if (!room || !series || !plan) return false;
    // `saw` is what the line said that they pressed on, which may be behind the plan by now: then they still read what changed.
    return answer(row, answered(answerTo(row), what, { of: series.of, date: series.date, name, today: wallAt(Date.now(), plan.zone).date, saw: series.turn, fits: (d) => isItsDay(plan, d) }));
  };
  const ok = async (row: PlanRow) => {
    const plan = planOf(row), was = answerTo(row);
    return !plan || !was || answer(row, acknowledged(was, plan, wallAt(Date.now(), plan.zone).date));
  };
  /**
   * One write to a plan's entry, on top of exactly the entry that `next` was given. It answers what the plan becomes, null for no
   * plan, or why it cannot be done. The Portal refuses the later of two such writes, and then `next` is asked again with the other.
   */
  const care = async (row: PlanRow, next: (plan: PlanEntry) => SeriesValue | null | Care): Promise<Care> => {
    const id = row.series?.id;
    if (!room || !id) return { did: "failed" };
    let sent: SeriesValue | undefined;
    for (let i = 0; i < TRIES; i++) {
      if (room.status !== "live") return { did: "offline" };
      const at = room.get(id) as PlanEntry | undefined;
      if (!at) return { did: "gone" };
      // It was written, and only the answer to that was lost.
      if (sent && at.by === me && JSON.stringify(at.value) === JSON.stringify(sent)) return { did: "done" };
      const to = next(at);
      if (to && "did" in to) return to;
      sent = to ?? undefined;
      try {
        // A write of one's own that is still on its way: the room sends this one on top of it.
        if (at.pending || !room.writeNow) await (to ? room.update(id, to) : room.remove(id));
        else await room.writeNow(to ? { op: "set", id, value: to, ifSeq: at.seq } : { op: "del", id, ifSeq: at.seq }, () => true);
        return { did: "done" };
      } catch { if (room.get(id)?.seq === at.seq) return { did: room.status === "live" ? "failed" : "offline" }; }
    }
    return { did: "failed" };
  };
  /** Only for its planner. */
  const own = (at: PlanEntry): Care | undefined => (keeperOf(at) === me ? undefined : { did: "theirs", name: cleanName(at.value.name) });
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
    leave, say, ok,
    move: async (row, to) => {
      const id = entryId(row.tag, me), mine = room?.get(id), next = { ...to, words: cleanWords(to.words) };
      if (row.start <= Date.now()) return "begun";
      // In another window they may be out of it by now, or have moved it already.
      if (!room || mine?.by !== me || planKey(row.tag, mine.value as InValue) !== row.key) return room ? "gone" : "failed";
      if (planKey(row.tag, next) === row.key) return "done";
      return await done(room.batch([{ op: "set", id, value: movedValue(mine.value as InValue, next, name, row.names.length > 0) }])) ? "done" : "failed";
    },
    notThisTime: (row) => (row.series ? say(row, "skip") : leave(row)),
    skip: (row, date, out) => care(row, (at) => {
      const skip = skipping(at.value.skip, date, out, wallAt(Date.now(), at.value.zone).date);
      return own(at) ?? (skip.length <= SKIPS_MAX ? { ...at.value, skip } : { did: "failed" });
    }),
    stop: async (row) => {
      let plan: SeriesValue | undefined;
      const mine = answerTo(row), came = await care(row, (at) => { plan = at.value; return own(at) ?? null; });
      if (came.did !== "done" || !room || !row.series || !plan) return came;
      const id = row.series.id, value = plan;
      if (mine) void answer(row, null);
      return { ...came, undo: () => done(room.batch([{ op: "set", id, value }, ...(mine ? [{ op: "set" as const, id: answerId(row.tag, me), value: mine }] : [])])) };
    },
    changing: (row, form) => {
      const plan = planOf(row), to = plan && changedPlan(plan, form, { keeper: me, name, now: Date.now(), here: zoneHere() });
      return to ? { start: to.start, same: to.same } : null;
    },
    change: async (row, turn, form, to) => {
      const came = await care(row, (at) => {
        // In another window of theirs, or by somebody who had it for a while: they have not seen the plan that this would change.
        if (own(at) || (at.value.turn ?? 0) !== turn) return own(at) ?? { did: "changed" };
        const next = changedPlan(at.value, { ...form, words: cleanWords(form.words) }, { keeper: me, name: inValue(row, name).name, now: Date.now(), here: zoneHere() });
        return next ? (to ? handedPlan(next.value, me, { id: to.id, name: inValue(row, to.name).name }) : next.same ? { did: "done" } : next.value) : { did: "failed" };
      });
      if (came.did === "done") await ok(row);
      return came;
    },
    take: async (row) => {
      const came = await care(row, (at) => {
        if (keeperOf(at) === me) return { did: "done" };
        return mayTake(room?.entries() ?? [], at.id, me, Date.now()) ? handedPlan(at.value, keeperOf(at), { id: me, name: inValue(row, name).name }) : { did: "theirs", name: cleanName(at.value.name) };
      });
      if (came.did === "done") await ok(row);
      return came;
    },
    look,
  };
}
