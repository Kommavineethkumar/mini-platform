// What Mini knows of a day, for "Fill in hours from your day" (Labs): Schedule, Focus and the Board, only read, and only the ones
// that are installed. Read again when Capital comes back into view and when another hour has passed.
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { askEvents, askFocus, askTasks, DAY_ACTION, EVENTS_ACTION, FOCUS_ACTION, miniSources, TASKS_ACTION } from "./day/sources";
import { blocksOn, eventsOn, finishedOn, LEFT_KEY, leftOf, type Took } from "./fillDay";

export interface DayTook {
  day: string; took: Took[];
  /** The apps that are there and could not be read. */
  missed: string[];
}

async function readDay(day: string): Promise<DayTook> {
  const here = await miniSources.actions(), shared = isTeamWorkspace(mini.context), missed: string[] = [];
  // An app that is not here is simply absent; one that is and gave no answer is named.
  const took = (app: string, actions: string[], answer: Promise<unknown>, read: (answer: unknown) => Took[] | null) => answer.then(a => {
    const list = read(a);
    if (!list && actions.some(id => here?.has(id))) missed.push(app);
    return list ?? [];
  });
  const all = await Promise.all([
    took("Schedule", [DAY_ACTION, EVENTS_ACTION], askEvents(miniSources, day, day), a => eventsOn(a, day, shared)),
    took("Focus", [FOCUS_ACTION], askFocus(miniSources, new Date(`${day}T00:00:00`).getTime(), Date.now()), a => blocksOn(a, day)),
    took("the Board", [TASKS_ACTION], askTasks(miniSources, !shared), a => finishedOn(a, day, !shared)),
  ]);
  return { day, took: all.flat(), missed };
}

/** `day` null: nothing to read yet. */
export function useDayTook(day: string | null, hour: number): { read: DayTook | null; again: () => void } {
  const [read, setRead] = useState<DayTook | null>(null);
  const turn = useRef(0);
  const again = useCallback(() => { const mine = ++turn.current; if (day) void readDay(day).then(r => { if (mine === turn.current) setRead(r); }); }, [day]);
  useEffect(() => {
    again();
    const off = mini.on("visibility", visible => { if (visible) again(); });
    return () => { off(); turn.current++; };
  }, [again, hour]);
  return { read: read && read.day === day ? read : null, again };
}

/** The offers left out, kept on this device for the workspace in front. One that cannot be kept lasts until Capital closes. */
export function useLeftOut(today: string): { left: string[] | null; change: (fn: (left: string[]) => string[]) => void } {
  const [left, setLeft] = useState<string[] | null>(null);
  const at = useRef(mini.context?.workspace), now = useRef<string[]>([]);
  useEffect(() => {
    let live = true;
    const done = (stored: unknown) => { if (live) { now.current = leftOf(stored, today); setLeft(now.current); } };
    mini.cap<{ value?: unknown } | undefined>("storage.kv", "getGuarded", { key: LEFT_KEY, expectedWorkspace: at.current }).then(r => done(r?.value), () => done(null));
    return () => { live = false; };
  }, [today]);
  const change = (fn: (left: string[]) => string[]) => {
    now.current = leftOf({ keys: fn(now.current) }, today);
    setLeft(now.current);
    mini.cap("storage.kv", "setGuarded", { key: LEFT_KEY, value: { keys: now.current }, expectedWorkspace: at.current }).catch(() => { /* kept until Capital closes */ });
  };
  return { left, change };
}
