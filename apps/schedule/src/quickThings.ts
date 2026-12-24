// Quick to-dos share one block of time ("3 quick things"). Pure: what goes together, and what a shared block is once one of its
// to-dos leaves it. The rules of where a block goes stay in fitTasks.ts.
//
// Why together: a quarter of an hour each, with ten minutes between, would cut a morning into pieces no real task fits in, give
// each errand its own reminder and draw blocks too low to read. Only quick to-dos from Notes do this. A Board task keeps a block of
// its own, since the Board shows when it is planned.
import { TOGETHER } from "./about";
import { deadlineOf, fitTasks, type FitAsk, type FitTask, type Fitted } from "./fitTasks";
import { MINUTE } from "./model";

/** How long a to-do gets unless the person says otherwise, in minutes. One of this length is quick. */
export const QUICK = 15;
export const quickTitle = (n: number): string => `${n} quick things`;

/** Quick to-dos in the order they are due, in groups as even as they can be. */
export function groupsOf(quick: FitTask[]): FitTask[][] {
  const list = quick.map((t, order) => ({ t, order, by: deadlineOf(t) ?? Infinity }))
    .sort((a, b) => (a.by === b.by ? a.order - b.order : a.by - b.by)).map((x) => x.t);
  const out: FitTask[][] = [];
  for (let left = Math.ceil(list.length / TOGETHER), at = 0; left > 0; left--) {
    const size = Math.ceil((list.length - at) / left);
    out.push(list.slice(at, at + size));
    at += size;
  }
  return out;
}

/** A group as one task: it has to be done before the first of its dates that is still to come. */
function asOne(group: FitTask[], now: number): FitTask {
  const [first] = group as [FitTask, ...FitTask[]];
  if (group.length === 1) return first;
  const ahead = group.find((t) => (deadlineOf(t) ?? 0) > now) ?? first;
  return { id: first.id, minutes: group.reduce((sum, t) => sum + t.minutes, 0), due: ahead.due, dueMinute: ahead.dueMinute, whole: true };
}

export interface FittedTogether extends Fitted { /** The ids that share the block placed under an id: itself first. Not there for one that is alone. */ together: Map<string, string[]> }

/** `fitTasks`, with the tasks of `quick` in shared blocks. A group with no place before its date is tried as smaller ones, down to each by itself. */
export function fitTogether(o: FitAsk & { quick: ReadonlySet<string> }): FittedTogether {
  const alone = o.tasks.filter((t) => !o.quick.has(t.id));
  let groups = groupsOf(o.tasks.filter((t) => o.quick.has(t.id)));
  for (;;) {
    const f = fitTasks({ ...o, tasks: [...alone, ...groups.map((g) => asOne(g, o.now))] });
    const short = new Set(f.short.map((s) => s.taskId));
    const next = groups.flatMap((g) => {
      const half = Math.ceil(g.length / 2);
      return g.length > 1 && short.has(g[0]?.id ?? "") ? [g.slice(0, half), g.slice(half)] : [g];
    });
    if (next.length === groups.length) return { ...f, together: new Map(groups.flatMap((g) => (g[0] && g.length > 1 ? [[g[0].id, g.map((t) => t.id)] as const] : []))) };
    groups = next;
  }
}

/** The end of a shared block that keeps only some of its things: each had an equal part. A block the person made another length stays as it is. */
export const endWith = (at: { start: number; end: number }, had: number, left: number): number =>
  (at.end - at.start === had * QUICK * MINUTE ? at.start + left * QUICK * MINUTE : at.end);
