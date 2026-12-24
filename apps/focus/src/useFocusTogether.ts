// The team room behind "Focus together at a time" (focusTogether.ts), followed while Focus is open. It follows events, and one timer
// for the next moment a line changes by itself. In a personal workspace nothing is opened.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { cleanWords, comingRows, entryId, inValue, nextPlanChange, noMorePlans, overOf, planProblem, planRows, PLANS_ROOM, type InValue, type PlanRow } from "./focusTogether";
import { newTag, useTeamRoom } from "./useTeamRoom";

export interface FocusTogether {
  /** Every plan that is not over yet, soonest first. */
  rows: PlanRow[];
  /** Those still to begin. */
  coming: PlanRow[];
  /** False for someone who may only look here, and while the plans cannot be reached. */
  mayWrite: boolean;
  /** Why no more can be proposed now. */
  full: "mine" | "all" | null;
  /** Mini cannot reach the workspace: what is shown may be out of date, and what was just said waits on this computer. */
  offline: boolean;
  /** Each answers whether it was done. */
  propose: (p: { start: number; minutes: number; words: string }) => Promise<boolean>;
  join: (row: PlanRow) => Promise<boolean>;
  leave: (row: PlanRow) => Promise<boolean>;
  /** Look at the clock again. */
  look: () => void;
}

/** Undefined in a personal workspace. */
export function useFocusTogether(team: CollabScope | undefined): FocusTogether | undefined {
  const me = team?.self?.id, name = team?.self?.name ?? "";
  const { room, rs } = useTeamRoom<InValue>(PLANS_ROOM, me ? team?.key : undefined, planProblem);
  const [, setLook] = useState(0);
  const look = () => setLook((n) => n + 1);
  const now = Date.now(), rows = planRows(rs.entries, me, now), change = nextPlanChange(rows, now);
  useEffect(() => {
    if (change === null) return;
    const timer = setTimeout(look, Math.max(0, change - Date.now()) + 20);
    // A computer that slept wakes with its timers late.
    const off = mini.on("visibility", (v: boolean) => { if (v) look(); });
    document.addEventListener("visibilitychange", look);
    return () => { clearTimeout(timer); off(); document.removeEventListener("visibilitychange", look); };
  }, [change]);

  // Each entry of a plan that is over is asked away once while the room is open: a refusal is not tried round and round.
  const tried = useRef(new Set<string>());
  useEffect(() => { tried.current.clear(); }, [room]);
  useEffect(() => {
    if (!room || !me || rs.readOnly || rs.status !== "live") return;
    const old = overOf(rs.entries, me, Date.now()).filter((id) => !tried.current.has(id));
    if (!old.length) return;
    for (const id of old) tried.current.add(id);
    room.batch(old.map((id) => ({ op: "del" as const, id }))).catch(() => {});
  }, [room, me, rs.entries, rs.readOnly, rs.status]);

  if (!team || !me) return undefined;
  const coming = comingRows(rows, now);
  const done = (p: Promise<void> | undefined) => (p ? p.then(() => true, () => false) : Promise.resolve(false));
  return {
    rows, coming,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed",
    full: noMorePlans(coming),
    offline: rs.status === "offline",
    propose: (p) => done(room?.batch([{ op: "set", id: entryId(newTag(), me), value: inValue({ ...p, words: cleanWords(p.words) }, name) }])),
    // The words as they stand in the plan: said otherwise, it would be another plan.
    join: (row) => done(room?.batch([{ op: "set", id: entryId(row.tag, me), value: inValue(row, name) }])),
    leave: (row) => done(room?.batch([{ op: "del", id: entryId(row.tag, me) }])),
    look,
  };
}
