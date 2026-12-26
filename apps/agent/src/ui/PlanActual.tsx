// Labs: How the plan went (app setting `labsPlanActual`, off by default; Settings › Labs). The run view's checklist with
// what each item took, the items added along the way marked, and one line on how the plan went. The pure part is
// planActualModel.ts; this file follows the switch, keeps a live run's clock moving and hands TodoList its marks.
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../core/types";
import { TodoList } from "./common";
import type { Controller } from "./controller";
import { planActual, planActualOn } from "./planActualModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown };
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function usePlanActual(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => planActualOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(planActualOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

/** The run's checklist read against its times; `now` fixes the clock (tests). */
export function PlanTodoList({ run, now: fixedNow }: { run: Run; now?: number }) {
  const live = run.status === "running" || run.status === "waiting";
  const [tick, setTick] = useState(() => fixedNow ?? Date.now());
  const going = live && !!run.todo?.some((i) => i.status === "in_progress");
  useEffect(() => {
    if (!going || fixedNow !== undefined) return;
    setTick(Date.now());
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [going, fixedNow]);
  const items = run.todo ?? [];
  return <TodoList items={items} expanded plan={planActual(items, run, fixedNow ?? tick)} />;
}
