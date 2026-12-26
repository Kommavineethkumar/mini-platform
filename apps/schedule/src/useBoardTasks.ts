// The Board's tasks, for every part of Schedule that needs them ("Fit my tasks", what landed on planned time, time that is free
// again, days away): every task it has, finished ones too, and which are the person's own. However many parts want them, there is one
// read of them for each schedule: made when the first one asks, when Schedule comes back into view (a task may have been finished on
// the Board a moment ago) and now and then while it is open, and each part gets every answer. It ends with the last part that needs it.
// Nothing here changes a task.
import { actionsHere, oneRead } from "@mini/kit";
import { MiniApiError, mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useEffect, useState } from "preact/hooks";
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

interface Shared { users: Set<(read: BoardRead) => void>; read: BoardRead; ask: () => void; retry: () => void; stop: () => void }
const shared = new Map<string, Shared>();

function open(): Shared {
  let turn = 0;
  const tell = (next: BoardRead) => { it.read = next; for (const user of it.users) user(next); };
  const ask = () => {
    const mine = ++turn;
    // An answer that failed does not take away what was read a moment ago.
    const settle = (next: BoardRead) => { if (mine === turn && !(next.state === "failed" && it.read.state === "ok")) tell(next); };
    const context = mini.context;
    void (async () => {
      const ids = actionIds(await actionsHere(mini));
      if (mine !== turn) return;
      const focus = !!ids?.has(FOCUS_ACTION);
      if (!ids?.has(TASKS_ACTION)) { settle({ ...NONE, state: ids ? "missing" : "failed", focus }); return; }
      const team = isTeamWorkspace(context);
      const [all, own] = await Promise.all([
        oneRead(mini, TASKS_ACTION, { limit: MOST }),
        team ? oneRead(mini, TASKS_ACTION, { assignee: "me", limit: MOST }) : null,
      ]);
      const tasks = boardTasks(all, own);
      const count = boardRows(all)?.length ?? 0;
      const canChange = ids.has(UPDATE_ACTION) && (all as { board?: { readOnly?: unknown } | null } | null)?.board?.readOnly !== true;
      settle(tasks ? { state: "ok", tasks, focus, whole: count > 0 && count < MOST, canChange } : { ...NONE, state: "failed", focus });
    })().catch((e) => settle({ ...NONE, state: refused(e) ? "denied" : "failed" }));
  };
  const it: Shared = { users: new Set(), read: NONE, ask, retry: () => { if (it.read.state !== "ok") tell(NONE); ask(); }, stop: () => { turn++; } };
  const timer = mini.activeInterval(ask, REFRESH_MS, { immediate: true, resume: "always" });
  it.stop = () => { turn++; timer(); };
  return it;
}

/** `place`: which schedule is open; another one is another board. Null reads nothing. */
export function useBoardTasks(place: string | null): BoardRead & { retry: () => void } {
  const [read, setRead] = useState<{ place: string | null; is: BoardRead }>({ place, is: NONE });
  useEffect(() => {
    if (place === null) return;
    const had = shared.get(place), it = had ?? open();
    shared.set(place, it);
    const hear = (is: BoardRead) => setRead({ place, is });
    it.users.add(hear);
    hear(it.read);
    // Whoever joins later has the last answer at once, and one of now behind it (oneAsk: at the same moment that is the same request).
    if (had) it.ask();
    return () => {
      it.users.delete(hear);
      // Another part may join in the same breath, as when a switch goes on.
      void Promise.resolve().then(() => { if (it.users.size === 0 && shared.get(place) === it) { shared.delete(place); it.stop(); } });
    };
  }, [place]);
  const shown = place === null ? NONE : read.place === place && read.is !== NONE ? read.is : shared.get(place)?.read ?? NONE;
  return { state: shown.state, tasks: shown.tasks, focus: shown.focus, whole: shown.whole, canChange: !!shown.canChange, retry: () => { if (place !== null) shared.get(place)?.retry(); } };
}
