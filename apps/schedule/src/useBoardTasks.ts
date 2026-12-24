// The Board's tasks for "Fit my tasks" (Labs): every task it has, finished ones too, and which are the person's own. Read when the
// switch goes on, when Schedule comes back into view (a task may have been finished on the Board a moment ago) and now and then
// while it is open. Nothing here changes a task.
import { MiniApiError, mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useRef, useState } from "preact/hooks";
import { boardRows } from "./overlays";
import { boardTasks, type BoardTask } from "./taskBlocks";

const TASKS_ACTION = "teamboard.tasks.list.v1";
/** Changes a task: only "Days away" (useDaysAway.ts) asks for it, on a press. */
export const UPDATE_ACTION = "teamboard.task.update.v1";
const FOCUS_ACTION = "focus.session.start.v1";
const REFRESH_MS = 5 * 60_000;
/** The most tasks the Board names in one answer. */
const MOST = 500;

export type BoardState = "loading" | "ok" | "missing" | "denied" | "failed";
export interface BoardRead { state: BoardState; tasks: BoardTask[]; /** Focus is here, so a block can be started from a task. */ focus: boolean; /** Every task of the board is in `tasks`. */ whole: boolean; /** This person may give a task another date on this board. */ canChange?: boolean }
const NONE: BoardRead = { state: "loading", tasks: [], focus: false, whole: false };

/** The ids of the actions other apps offer here, from `actions.invoke/list`; null when the answer is not a list. */
export function actionIds(listing: unknown): ReadonlySet<string> | null {
  const list = Array.isArray(listing) ? listing : (listing as { actions?: unknown } | null | undefined)?.actions;
  if (!Array.isArray(list)) return null;
  return new Set(list.flatMap((a: unknown) => { const id = (a as { id?: unknown } | null)?.id; return typeof id === "string" ? [id] : []; }));
}
/** Mini, or a rule, does not let Schedule ask. */
export const refused = (e: unknown): boolean => e instanceof MiniApiError && (e.code === "capability_not_granted" || e.code === "capability_not_declared" || e.code === "denied_by_rule");

/** `place`: which schedule is open; another one is another board. Null reads nothing. */
export function useBoardTasks(place: string | null): BoardRead & { retry: () => void } {
  const [read, setRead] = useState<BoardRead & { place: string | null }>({ ...NONE, place });
  const turn = useRef(0);
  const ask = useRef(() => {});
  ask.current = () => {
    if (place === null) return;
    const mine = ++turn.current;
    // An answer that failed does not take away what was read a moment ago.
    const settle = (next: BoardRead) => { if (mine === turn.current) setRead((was) => (next.state === "failed" && was.place === place && was.state === "ok" ? was : { ...next, place })); };
    const context = mini.context;
    void (async () => {
      const ids = actionIds(await mini.cap("actions.invoke", "list", {}));
      if (mine !== turn.current) return;
      const focus = !!ids?.has(FOCUS_ACTION);
      if (!ids?.has(TASKS_ACTION)) { settle({ ...NONE, state: ids ? "missing" : "failed", focus }); return; }
      const team = isTeamWorkspace(context);
      const [all, own] = await Promise.all([
        mini.call<unknown>(TASKS_ACTION, { limit: MOST }),
        team ? mini.call<unknown>(TASKS_ACTION, { assignee: "me", limit: MOST }) : null,
      ]);
      const tasks = boardTasks(all, own);
      const count = boardRows(all)?.length ?? 0;
      const canChange = ids.has(UPDATE_ACTION) && (all as { board?: { readOnly?: unknown } | null } | null)?.board?.readOnly !== true;
      settle(tasks ? { state: "ok", tasks, focus, whole: count > 0 && count < MOST, canChange } : { ...NONE, state: "failed", focus });
    })().catch((e) => settle({ ...NONE, state: refused(e) ? "denied" : "failed" }));
  };
  useEffect(() => {
    if (place === null) return;
    const stop = mini.activeInterval(() => ask.current(), REFRESH_MS, { immediate: true, resume: "always" });
    return () => { turn.current++; stop(); };
  }, [place]);
  const shown = read.place === place && place !== null ? read : NONE;
  return { state: shown.state, tasks: shown.tasks, focus: shown.focus, whole: shown.whole, canChange: !!shown.canChange, retry: () => { setRead({ ...NONE, place }); ask.current(); } };
}
