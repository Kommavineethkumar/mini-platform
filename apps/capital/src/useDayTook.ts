// What Mini knows of a day, for "Fill in hours from your day" (Labs): Schedule, Focus and the Board, only read, and only the ones
// that are installed. Read again when Capital comes back into view and when another hour has passed.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { BLOCKS, blocksOn, EVENTS, eventsOn, finishedOn, LEFT_KEY, leftOf, type Took } from "./fillDay";
import { actionIds, ALL_TASKS, isPersonal } from "./planDay";

export interface DayTook {
  day: string; took: Took[];
  /** The apps that are there and could not be read. */
  missed: string[];
}

async function readDay(day: string, today: string): Promise<DayTook> {
  let ids: ReadonlySet<string>;
  try { ids = actionIds(await mini.cap("actions.invoke", "list", {})); } catch { return { day, took: [], missed: [] }; }
  const personal = isPersonal(mini.context), missed: string[] = [];
  const ask = async (app: string, action: string, input: object, read: (answer: unknown) => Took[] | null): Promise<Took[]> => {
    if (!ids.has(action)) return [];
    const took = await mini.call<unknown>(action, input).then(read, () => null);
    if (!took) missed.push(app);
    return took ?? [];
  };
  const took = await Promise.all([
    ask("Schedule", EVENTS, { from: day, to: day, limit: 100 }, a => eventsOn(a, day, !personal)),
    ask("Focus", BLOCKS, { sinceDays: day === today ? 1 : 2, limit: 200 }, a => blocksOn(a, day)),
    ask("the Board", ALL_TASKS, { ...(personal ? {} : { assignee: "me" }), limit: 500 }, a => finishedOn(a, day, personal)),
  ]);
  return { day, took: took.flat(), missed };
}

/** `day` null: nothing to read yet. */
export function useDayTook(day: string | null, today: string, hour: number): { read: DayTook | null; again: () => void } {
  const [read, setRead] = useState<DayTook | null>(null);
  const turn = useRef(0);
  const again = useCallback(() => { const mine = ++turn.current; if (day) void readDay(day, today).then(r => { if (mine === turn.current) setRead(r); }); }, [day, today]);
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
