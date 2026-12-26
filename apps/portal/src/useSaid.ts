// What was said on the few tasks that a list of Home shows ("Work you gave out", "Waiting for others").
import { useEffect, useRef, useState } from "preact/hooks";
import type { HandoverComment } from "@mini/briefs/handover";
import { commentsMark } from "./gaveOut";
import { taskComments } from "./taskComments";
import type { OrgTask } from "./types";

// Comments already read, by person and task, so that coming back to Home reads nothing again until a task changed.
interface Kept { mark: string; comments: HandoverComment[] }
const kept = new Map<string, Kept>();
const KEPT_MAX = 60;
function keep(key: string, value: Kept) {
  kept.delete(key);
  kept.set(key, value);
  for (const old of kept.keys()) { if (kept.size <= KEPT_MAX) break; kept.delete(old); }
}
/** Test hook: forget the comments that were read. */
export function forgetSaid() { kept.clear(); }

/** The comments of these few tasks, read once for each state of a task and only while `on`. `readOne`: a list with more tasks reads a few at a time. */
export function useSaid(account: string, meId: string, tasks: readonly OrgTask[], on: boolean, readOne = taskComments) {
  const [, redraw] = useState(0);
  const wanted = useRef(new Map<string, string>());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const keyOf = (task: string) => JSON.stringify([account, meId, task]);
  const marks = JSON.stringify(tasks.map((t) => [t.id, commentsMark(t)]));
  useEffect(() => {
    if (!on) return;
    for (const task of tasks) {
      const key = keyOf(task.id), mark = commentsMark(task);
      if (kept.get(key)?.mark === mark || wanted.current.get(key) === mark) continue;
      if (task.commentCount === 0) { keep(key, { mark, comments: [] }); redraw((n) => n + 1); continue; }
      wanted.current.set(key, mark);
      // A read that fails is tried again when the task changes: the row says less until then, and nothing untrue. An answer
      // for an earlier state of the task is not shown over a later one.
      readOne(account, task.id).then((comments) => {
        if (wanted.current.get(key) !== mark) return;
        keep(key, { mark, comments });
        if (live.current) redraw((n) => n + 1);
      }, () => {});
    }
  }, [on, marks, account, meId]);
  return {
    of: (task: string): HandoverComment[] | undefined => kept.get(keyOf(task))?.comments,
    /** Comments that a press just read. */
    put: (task: OrgTask, comments: HandoverComment[]) => {
      const key = keyOf(task.id), mark = commentsMark(task);
      wanted.current.delete(key);
      keep(key, { mark, comments });
      redraw((n) => n + 1);
    },
  };
}
