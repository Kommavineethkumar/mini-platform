// What the goal for the week needs (Labs): the goal kept on this device for the workspace in front, the finished blocks of the
// last weeks from Focus's own list, and the person's working days from Schedule when it can say them.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { actionIds } from "./focusTasks";
import { KEPT_BLOCKS, spentOf, type Spent } from "./spentTime";
import { useKept, type KeptKey } from "./useKept";
import { DAYS_BACK, GOAL_KEY, HOURS_ACTION, MONDAY_TO_FRIDAY, packGoal, parseGoal, weekToAsk, workDaysOf, type Goal, type WorkDays } from "./focusGoal";

const KEPT: KeptKey<Goal | null> = { key: GOAL_KEY, parse: parseGoal, pack: packGoal };

/** `changed` names the finished blocks Focus last read, so the list is read again only when they differ. */
export function useWeekGoal(on: boolean, workspace: string | undefined, changed: string) {
  const kept = useKept(on, workspace, KEPT);
  const [read, setRead] = useState<{ workspace: string; spent: Spent[] | null }>();
  const [work, setWork] = useState<WorkDays>(MONDAY_TO_FRIDAY);
  const [open, setOpen] = useState(false);
  /** The goal as it was before the last change made here, for the way back. */
  const [before, setBefore] = useState<{ goal: Goal | null; said: string }>();
  const [problem, setProblem] = useState("");
  const turn = useRef(0);
  const { from: monday } = weekToAsk(Date.now());

  const load = async () => {
    const mine = ++turn.current, ws = workspace;
    if (!ws) return;
    const spent = await mini.call<unknown>("focus.digest.list.v1", { sinceDays: DAYS_BACK, limit: KEPT_BLOCKS, expectedWorkspace: ws }).then(spentOf, () => null);
    if (turn.current === mine) setRead((r) => ({ workspace: ws, spent: spent ?? (r?.workspace === ws ? r.spent : null) }));
  };
  useEffect(() => { if (on) void load(); }, [on, workspace, changed]);
  useEffect(() => {
    if (!on || !workspace) return;
    let live = true;
    // Mini is asked which actions are here first, so a Schedule that is not installed, or cannot say, is never asked.
    const ask = async () => {
      const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
      const answer = live && ids?.has(HOURS_ACTION) ? await mini.call<unknown>(HOURS_ACTION, weekToAsk(Date.now())).catch(() => null) : null;
      if (live) setWork(workDaysOf(answer));
    };
    void ask();
    const off = mini.on("visibility", (v: boolean) => { if (v) { setBefore(undefined); void ask(); } });
    return () => { live = false; off(); };
  }, [on, workspace, monday]);
  useEffect(() => { setOpen(false); setBefore(undefined); setProblem(""); }, [on, workspace]);
  useEffect(() => () => { turn.current++; }, []);

  const mine = read && read.workspace === workspace ? read : undefined, goal = kept.value;
  const put = async (next: Goal | null, said: string): Promise<boolean> => {
    const was = goal ?? null;
    setProblem("");
    if (!(await kept.change(() => next))) { setProblem(kept.refused() || "Your goal could not be saved on this device. Try again."); return false; }
    setBefore({ goal: was, said });
    return true;
  };
  return {
    /** Nothing is drawn until both are read, so the line never says "none of it" for a moment. */
    ready: on && goal !== undefined && mine !== undefined,
    goal: goal ?? null,
    /** The finished blocks, or null when they could not be read. */
    spent: mine?.spent ?? null,
    work, open, problem,
    before: on ? before : undefined,
    setOpen: (next: boolean) => { setOpen(next); if (!next) setBefore(undefined); setProblem(""); },
    reload: () => void load(),
    save: (g: Goal) => put(g, goal ? "Goal changed." : "Goal set."),
    remove: () => put(null, "Goal removed."),
    undo: async () => { const b = before; if (!b) return; setBefore(undefined); if (!(await kept.change(() => b.goal))) setProblem("That could not be undone. Try again."); },
  };
}
export type WeekGoalLab = ReturnType<typeof useWeekGoal>;
