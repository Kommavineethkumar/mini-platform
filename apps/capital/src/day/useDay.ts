// The reads behind the plan and close-out forms (sources.ts), as hooks. Read when a form opens, its day changes, or the
// person comes back to the pane; never on a timer. An answer is kept with the workspace and day it was read for, and shown
// only while both are still the ones on screen.
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Row } from "../core";
import { hourSuggestion } from "./closing";
import { type BoardTask, type DayEvent, readBoard, readEvents } from "./read";
import { askEvents, askFocus, askTasks, miniSources } from "./sources";
import { hourStart } from "../todayGlanceModel";

/** Coming back twice within this long reads once. */
const AGAIN_MS = 3000;
/** A form left on screen this long is looked at again when the person goes to it. */
const STALE_MS = 60000;

/**
 * The moment the forms last looked at the day: when they opened, and each time the person comes back to the pane. The second
 * value looks again when that was a while ago, for a pane that never went away.
 */
export function useLookedAt(): [number, () => void] {
  const [at, setAt] = useState(() => Date.now());
  const again = (after: number) => setAt((was) => { const now = Date.now(); return Math.abs(now - was) < after ? was : now; });
  useEffect(() => {
    const back = () => again(AGAIN_MS);
    let off: (() => void) | undefined;
    try { off = mini.on?.("visibility", (visible) => { if (visible) back(); }); } catch { /* not hosted */ }
    window.addEventListener("focus", back);
    return () => { off?.(); window.removeEventListener("focus", back); };
  }, []);
  return [at, () => again(STALE_MS)];
}

const NO_EVENTS: DayEvent[] = [], NO_TASKS: BoardTask[] = [];

// In each effect below the key says what to read, and lookedAt is only why it reads again.
/** The events of `date` on Schedule; none until they are read, or when Schedule is not here. */
export function useDayEvents(date: string, lookedAt: number): DayEvent[] {
  const workspace = mini.context?.workspace, key = `${workspace}|${date}`;
  const [read, setRead] = useState<{ key: string; events: DayEvent[] } | null>(null);
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let live = true;
    void askEvents(miniSources, date).then((out) => { if (live) setRead({ key, events: readEvents(out) }); });
    return () => { live = false; };
  }, [key, lookedAt]);
  return read?.key === key ? read.events : NO_EVENTS;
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
export function useHourSuggestion(hour: Row | undefined, lookedAt: number): string {
  const start = hour ? hourStart(hour) : null;
  const key = hour && start !== null ? `${mini.context?.workspace}|${hour.id}|${start}` : "";
  const [read, setRead] = useState<{ key: string; words: string } | null>(null);
  useEffect(() => {
    if (!key || !hour || start === null) return;
    let live = true;
    const now = Date.now();
    // All three before anything is offered, so the words never change under a press; each gives up on its own (WAIT_MS).
    void Promise.all([askFocus(miniSources, start, now), askEvents(miniSources, String(hour.date)), askTasks(miniSources, !isTeamWorkspace(mini.context))])
      .then(([focus, schedule, board]) => { if (live) setRead({ key, words: hourSuggestion(hour, { focus, schedule, board }, now) }); });
    return () => { live = false; };
  }, [key, lookedAt]);
  return useMemo(() => (key && read?.key === key ? read.words : ""), [key, read]);
}
