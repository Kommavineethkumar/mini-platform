// The plan of a board, live (periods.ts): its room, opened with the board, and what changes it. A change needs a connection, so that nobody
// is told that a task is in a period while that waits on their device. Each change is made on what the room holds that moment, and
// made once more when a teammate was first by a moment.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { bare, type Ctx } from "./core";
import { atOnce } from "./roomNow";
import { ESTIMATE_ID, GOAL_MAX, NAME_MAX, NO_PLAN, PERIODS_MAX, PLAN_ROOM, TASKS_MAX, cleanLine, newPeriodId, planProblem, readPlan, type By, type Draft, type EstimateEntry, type Ended, type PeriodEntry, type Plan, type PlanEntry, type Unit } from "./periods";

type Room = CollabRoom<PlanEntry, never>;
export const PLAN_OFFLINE = "You are offline. Work periods can be changed when you are back online.";
const CLOSED = "You can look at the work periods of this board, but not change them.", GONE = "That work period is not here any more.", CHANGED = "Somebody changed this meanwhile. Look at it again, then try once more.";
const FAILED = "Nothing was changed. Check your connection and try again.", FULL = `A work period holds up to ${TASKS_MAX} tasks.`, MANY = "There are as many work periods here as Board keeps. Delete an old one first.";
class No { constructor(readonly why: string) {} }
const codeOf = (e: unknown): unknown => (e as { collabCode?: unknown } | null)?.collabCode;

/** Each gives null when it is done, else in words why not. */
export interface PlanStore {
  plan: Plan; known: boolean; mayWrite: boolean; offline: boolean;
  /** Makes a period, or changes the one with this id. */ save(draft: Draft, id: string | null): Promise<{ id: string } | string>;
  remove(id: string): Promise<string | null>;
  /** Puts tasks in a period, or with "" in none. */ assign(tasks: readonly string[], to: string): Promise<string | null>;
  finish(id: string, ended: Omit<Ended, "at">): Promise<string | null>;
  /** Takes a finish back: the period is open again, and what went on comes back. */ reopen(id: string): Promise<string | null>;
  estimate(field: string | null, unit: Unit): Promise<string | null>;
}

export function usePeriods({ on, ctx, personal, canWrite }: { on: boolean; ctx: Ctx; personal: boolean; canWrite: boolean }): PlanStore {
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    const collab = mini.collab;
    if (!on || !collab) return;
    let turn = 0, mine: Room | null = null;
    const leave = () => { mine?.close(); mine = null; setRoom(null); };
    const open = async () => {
      const now = ++turn;
      try {
        const r = await collab.room<PlanEntry, never>(PLAN_ROOM, { presenceMs: 0, validate: planProblem }), { scope } = r;
        // Opened for another place than the board on screen: neither read nor written.
        const here = personal ? scope.kind === "personal" : scope.kind !== "personal" && bare(scope.workspaceId) === bare(ctx.workspace) && bare(scope.projectId ?? "") === bare(ctx.project ?? "");
        if (now !== turn || !here) { r.close(); return; }
        mine = r;
        setRoom(r);
      } catch { /* the board works without its plan */ }
    };
    const off = collab.onScope(() => { leave(); void open(); });
    void open();
    return () => { turn++; off(); leave(); };
  }, [on, personal, ctx.account, ctx.workspace, ctx.project]);

  const rs = useCollabRoom<PlanEntry, never>(room), known = !!room && (rs.status === "live" || rs.status === "offline");
  const plan = useMemo(() => (known ? readPlan(rs.entries) : NO_PLAN), [known, rs.entries]);
  const live = useRef(room);
  live.current = room;
  const acts = useRef<Omit<PlanStore, "plan" | "known" | "mayWrite" | "offline">>();
  acts.current ??= (() => {
    const by = (r: Room): By => ({ id: (r.scope.self?.id ?? "me").slice(0, 200), name: (r.scope.self?.name ?? "").slice(0, 120) });
    /** Writes one entry as `make` has it from what is there, or takes it out with null. Undefined: there is nothing to change. */
    const put = async (id: string, make: (now: PlanEntry | undefined, r: Room) => PlanEntry | null | undefined): Promise<void> => {
      for (let again = false; ; again = true) {
        const r = live.current;
        if (!r || r.status !== "live") throw new No(PLAN_OFFLINE);
        if (r.readOnly) throw new No(CLOSED);
        const now = r.get(id), value = make(now?.value, r);
        if (value === undefined || (value === null && !now)) return;
        try {
          if (value === null) await atOnce(r, { op: "del", id, ifSeq: now?.seq ?? 0 }, () => live.current === r);
          else if (now) await atOnce(r, { op: "set", id, value, ifSeq: now.seq }, () => live.current === r);
          // One that could not be sent does not wait here to turn up later.
          else if ((await r.update(id, value, { ifSeq: 0 })).pending) { await r.remove(id).catch(() => {}); throw new No(PLAN_OFFLINE); }
          return;
        } catch (e) {
          if (codeOf(e) === "collab_conflict" && !again && live.current === r) continue;
          throw e;
        }
      }
    };
    const asked = async (what: () => Promise<void>): Promise<string | null> => {
      try { await what(); return null; }
      catch (e) { const code = codeOf(e); return e instanceof No ? e.why : code === "collab_conflict" ? CHANGED : code === "collab_offline" ? PLAN_OFFLINE : code === "collab_forbidden" ? CLOSED : code === "collab_too_large" ? MANY : FAILED; }
    };
    const change = (id: string, make: (p: PeriodEntry) => PeriodEntry | undefined) => put(id, (now) => { if (now?.t !== "period") throw new No(GONE); return make(now); });
    const plus = (id: string, tasks: readonly string[]) => change(id, (p) => {
      const at = Date.now(), next = { ...p.tasks, ...Object.fromEntries(tasks.filter((t) => !(t in p.tasks)).map((t) => [t, at])) };
      if (Object.keys(next).length > TASKS_MAX) throw new No(FULL);
      return { ...p, tasks: next };
    });
    const minus = (id: string, tasks: readonly string[]) => change(id, (p) => (tasks.some((t) => t in p.tasks) ? { ...p, tasks: Object.fromEntries(Object.entries(p.tasks).filter(([t]) => !tasks.includes(t))) } : undefined));
    const others = (tasks: readonly string[], but: string): string[] => { const r = live.current; return r ? readPlan(r.entries()).periods.filter((p) => !p.done && p.id !== but && tasks.some((t) => t in p.tasks)).map((p) => p.id) : []; };
    const assign = async (tasks: readonly string[], to: string): Promise<void> => {
      // In its new period first: if the rest fails it is in the one it was put in last, never in none.
      if (to) await plus(to, tasks);
      for (const id of others(tasks, to)) await minus(id, tasks);
    };
    return {
      save: async (draft, was) => {
        const id = was ?? newPeriodId(), words = { name: cleanLine(draft.name, NAME_MAX), goal: cleanLine(draft.goal, GOAL_MAX), start: draft.start, end: draft.end };
        const why = await asked(() => (was ? change(was, (p) => ({ ...p, ...words })) : put(id, (_, r) => {
          if (readPlan(r.entries()).periods.length >= PERIODS_MAX) throw new No(MANY);
          return { t: "period", v: 1, ...words, tasks: {}, by: by(r), at: Date.now() };
        })));
        return why ?? { id };
      },
      remove: (id) => asked(() => put(id, () => null)),
      assign: (tasks, to) => asked(() => assign(tasks, to)),
      finish: (id, ended) => asked(async () => {
        if (ended.to && ended.moved.length) await plus(ended.to, ended.moved);
        await change(id, (p) => ({ ...p, tasks: Object.fromEntries(Object.entries(p.tasks).filter(([t]) => !ended.moved.includes(t))), done: { ...ended, at: Date.now() } }));
      }),
      reopen: (id) => asked(async () => {
        let back: { to: string; moved: string[] } | undefined;
        await change(id, (p) => {
          if (!p.done) return undefined;
          back = p.done;
          const { done, ...open } = p;
          return { ...open, tasks: { ...open.tasks, ...Object.fromEntries(done.moved.map((t) => [t, Date.now()])) } };
        });
        if (back?.to && back.moved.length) await minus(back.to, back.moved).catch((e) => { if (!(e instanceof No)) throw e; });
      }),
      estimate: (field, unit) => asked(() => put(ESTIMATE_ID, (_, r) => (field ? ({ t: "estimate", v: 1, field, unit, by: by(r), at: Date.now() } satisfies EstimateEntry) : null))),
    };
  })();
  return { plan, known, mayWrite: canWrite && known && !rs.readOnly, offline: rs.status === "offline", ...acts.current };
}
