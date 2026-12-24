// The reads behind the plan and close-out forms (sources.ts), as hooks. Read when a form opens, its day changes, or the
// person comes back to the pane; never on a timer. An answer is kept with the workspace and day it was read for, and shown
// only while both are still the ones on screen.
import { NO_WORKING_DAYS, readWorkingDays, WORKING_HOURS, type WorkingDays } from "@mini/kit";
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Row } from "../core";
import { hourSuggestion } from "./closing";
import { type BoardTask, type DayEvent, readBoard, readEvents } from "./read";
import { ask, askEvents, askFocus, askTasks, miniSources } from "./sources";
import { hourStart } from "../todayGlanceModel";

/** Coming back twice within this long reads once. */
const AGAIN_MS = 3000;
/** What was read this long ago is read again when the person uses the pane. */
const STALE_MS = 60000;

/**
 * The moment Today last looked at the other apps: when it opened, each time the person comes back to the pane, and when they go
 * to a field or a button after a while, for a pane that never went away.
 */
export function useLookedAt(): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    const again = (after: number) => setAt((was) => { const now = Date.now(); return Math.abs(now - was) < after ? was : now; });
    const back = () => again(AGAIN_MS), used = () => again(STALE_MS);
    let off: (() => void) | undefined;
    try { off = mini.on?.("visibility", (visible) => { if (visible) back(); }); } catch { /* not hosted */ }
    window.addEventListener("focus", back);
    window.addEventListener("focusin", used);
    return () => { off?.(); window.removeEventListener("focus", back); window.removeEventListener("focusin", used); };
  }, []);
  return at;
}

const NO_EVENTS: DayEvent[] = [], NO_TASKS: BoardTask[] = [];

// In each effect below the key says what to read, and lookedAt is only why it reads again.
/** The events of the days `from` to `to` on Schedule; none until they are read, while `from` is not a day, or when Schedule is not here. */
export function useDayEvents(from: string, to: string, lookedAt: number): DayEvent[] {
  const workspace = mini.context?.workspace, key = `${workspace}|${from}|${to}`;
  const [read, setRead] = useState<{ key: string; events: DayEvent[] } | null>(null);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return;
    let live = true;
    void askEvents(miniSources, from, to).then((out) => { if (live) setRead({ key, events: readEvents(out) }); });
    return () => { live = false; };
  }, [key, lookedAt]);
  return read?.key === key ? read.events : NO_EVENTS;
}

/** The hours the person works on `day`, when they set their own in Schedule (Labs); nothing until read, or when Schedule cannot say. */
export function useWorkingDay(day: string, lookedAt: number, last = day): WorkingDays {
  const [read, setRead] = useState<{ day: string; known: WorkingDays } | null>(null);
  useEffect(() => {
    let live = true;
    void ask(miniSources, WORKING_HOURS, { from: day, to: last }).then((out) => { if (live) setRead({ day, known: readWorkingDays(out) }); });
    return () => { live = false; };
  }, [day, lookedAt]);
  return read?.day === day ? read.known : NO_WORKING_DAYS;
}

/** The person's Board tasks; none until they are read, or when Board is not here. */
export function useBoardTasks(lookedAt: number): BoardTask[] {
  const workspace = mini.context?.workspace ?? "";
  const [read, setRead] = useState<{ workspace: string; tasks: BoardTask[] } | null>(null);
  useEffect(() => {
    let live = true;
    void askTasks(miniSources, !isTeamWorkspace(mini.context)).then((out) => { if (live) setRead({ workspace, tasks: readBoard(out)?.tasks ?? NO_TASKS }); });
    return () => { live = false; };
  }, [workspace, lookedAt]);
  return read?.workspace === workspace ? read.tasks : NO_TASKS;
}

/** The suggestion for the hour being closed; "" while there is none. */
export function useHourSuggestion(hour: Row, lookedAt: number): string {
  const start = hourStart(hour);
  const key = start !== null ? `${mini.context?.workspace}|${hour.id}|${start}` : "";
  const [read, setRead] = useState<{ key: string; words: string } | null>(null);
  useEffect(() => {
    if (start === null) return;
    let live = true;
    const now = Date.now();
    // All three before anything is offered, so the words never change under a press; each gives up on its own (WAIT_MS).
    void Promise.all([askFocus(miniSources, start, now), askEvents(miniSources, String(hour.date), String(hour.date)), askTasks(miniSources, !isTeamWorkspace(mini.context))])
      .then(([focus, schedule, board]) => { if (live) setRead({ key, words: hourSuggestion(hour, { focus, schedule, board }, now) }); });
    return () => { live = false; };
  }, [key, lookedAt]);
  return useMemo(() => (key && read?.key === key ? read.words : ""), [key, read]);
}
