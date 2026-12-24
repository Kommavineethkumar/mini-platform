// What a request form leaves on the board (forms.ts): a small hand on the cards that came from one, and a filter that shows only those.
import { createContext } from "preact";
import { useContext, useMemo, useState } from "preact/hooks";
import { Chip, Icon } from "@mini/kit";
import type { Task } from "./core";
import { askedWith, type RequestsByTask } from "./forms";

const NOBODY: ReadonlyMap<string, string> = new Map();
/** The tasks a form made, each with the words its card says. */
export const RequestBy = createContext<ReadonlyMap<string, string>>(NOBODY);

export interface RequestMarks {
  marks: ReadonlyMap<string, string>;
  /** The same while the filter is on, else null. */
  only: ReadonlyMap<string, string> | null;
  toggleOnly: () => void;
  clear: () => void;
}
export function useRequestMarks(tasks: readonly Task[], requests: RequestsByTask): RequestMarks {
  const [picked, setPicked] = useState(false);
  // The same map while it holds the same words, so that a refresh of the board redraws no card for it.
  const now = JSON.stringify(tasks.flatMap((t) => { const form = askedWith(requests, t); return form ? [[t.id, `Asked by ${t.createdBy?.name || "a teammate"} with “${form}”`]] : []; }));
  const marks = useMemo(() => (now === "[]" ? NOBODY : new Map(JSON.parse(now) as [string, string][])), [now]);
  return { marks, only: picked && marks.size ? marks : null, toggleOnly: () => setPicked((v) => !(v && marks.size)), clear: () => setPicked(false) };
}

export function RequestMark({ taskId }: { taskId: string }) {
  const words = useContext(RequestBy).get(taskId);
  return words ? <span class="follow-mark" title={words}><Icon name="hand" size={12} /><span class="sr-only">{words}</span></span> : null;
}

/** The chip among the quick filters, only while the board holds something that was asked for with a form. */
export function RequestChip({ asked, tasks, pending }: { asked: RequestMarks; tasks: readonly Task[]; pending: boolean }) {
  if (!asked.marks.size) return null;
  const count = tasks.reduce((n, t) => n + (asked.marks.has(t.id) ? 1 : 0), 0);
  return <Chip pressed={!!asked.only} title="Tasks somebody asked for with a request form" count={pending || !count ? undefined : count} onClick={asked.toggleOnly}>Requests</Chip>;
}
