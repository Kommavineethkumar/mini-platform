// Who said in Schedule that they are away on the days plans to focus together are on (planTimes.ts reads the answer). Asked when a plan
// comes on another day, and when Focus comes back into view. Without a plan, or without a Schedule, nothing is asked and nothing is said.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { actionIds, samePlace, type TaskPlace } from "./focusTasks";
import { here } from "./FocusTasksView";
import { EVENTS_ACTION } from "./nextEvent";
import { awayOf, awayOn, daysToLook, type AwaySpan } from "./planTimes";

export type AwayAt = (at: number) => { me: boolean; names: string[] } | null;

export function useComingAway(on: boolean, starts: readonly number[]): AwayAt {
  const [read, setRead] = useState<{ place: TaskPlace; away: AwaySpan[] }>(), turn = useRef(0);
  const last = starts.length ? Math.max(...starts) : 0, days = [...new Set(starts.map((s) => new Date(s).toDateString()))].sort().join(), place = here();
  const look = async () => {
    const t = ++turn.current, from = here();
    if (!on || !days || !from) return;
    // Mini is asked which actions are here first, so a Schedule that is not installed is never asked.
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    const answer = t === turn.current && ids?.has(EVENTS_ACTION) ? await mini.call<unknown>(EVENTS_ACTION, daysToLook(Date.now(), last)).catch(() => null) : null;
    if (t === turn.current && samePlace(from, here())) setRead({ place: from, away: awayOf(answer) });
  };
  const again = useRef(look);
  again.current = look;
  useEffect(() => { void look(); }, [on, days, place?.workspace, place?.project]);
  useEffect(() => {
    const off = mini.on("visibility", (v: boolean) => { if (v) void again.current(); });
    return () => { turn.current++; off(); };
  }, []);
  return (at) => (on && read && samePlace(read.place, place) ? awayOn(read.away, at) : null);
}
