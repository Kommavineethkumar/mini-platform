// What a request form leaves on the board (forms.ts): a small hand on the cards that came from one, with the days it has waited while
// nobody has picked it up, a filter that shows only those, and a button that says how many nobody has picked up (incoming.ts).
import { createContext } from "preact";
import { useContext, useMemo, useState } from "preact/hooks";
import { Button, Chip, Icon } from "@mini/kit";
import type { Column, Task } from "./core";
import { askedWith, type RequestsByTask } from "./forms";
import { cameIn, daysSince, waitWords, waitingWords, type CameIn } from "./incoming";

/** What a card says. `wait`: how long nobody has picked it up, once that is a day. */
export interface Mark { words: string; wait?: string }
type Marks = ReadonlyMap<string, Mark>;
const NOBODY: Marks = new Map();
/** The tasks a form made, by id. */
export const RequestBy = createContext<Marks>(NOBODY);

export interface RequestMarks {
  marks: Marks;
  /** The same while the filter is on, else null. */
  only: Marks | null;
  toggleOnly: () => void;
  clear: () => void;
  came: CameIn;
}
export function useRequestMarks(tasks: readonly Task[], requests: RequestsByTask, columns: readonly Column[], doneColumn: string | undefined): RequestMarks {
  const [picked, setPicked] = useState(false);
  const came = useMemo(() => cameIn({ tasks, requests, columns, doneColumn }), [tasks, requests, columns, doneColumn]);
  // The same map while it holds the same words, so that a refresh of the board redraws no card for it.
  const at = Date.now(), waits = new Map(came.waiting.flatMap((a) => (daysSince(a.at, at) > 0 ? [[a.task.id, waitWords(a.at, at)] as const] : [])));
  const now = JSON.stringify(tasks.flatMap((t): [string, Mark][] => {
    const form = askedWith(requests, t), wait = waits.get(t.id);
    return form ? [[t.id, { words: `Asked by ${t.createdBy?.name || "a teammate"} with “${form}”${wait ? `, ${wait} ago. Nobody has picked it up` : ""}`, ...(wait ? { wait } : {}) }]] : [];
  }));
  const marks = useMemo((): Marks => (now === "[]" ? NOBODY : new Map(JSON.parse(now) as [string, Mark][])), [now]);
  return { marks, only: picked && marks.size ? marks : null, toggleOnly: () => setPicked((v) => !(v && marks.size)), clear: () => setPicked(false), came };
}

export function RequestMark({ taskId }: { taskId: string }) {
  const mark = useContext(RequestBy).get(taskId);
  return mark ? <span class="follow-mark" title={mark.words}><Icon name="hand" size={12} />{mark.wait && <span aria-hidden="true">{mark.wait}</span>}<span class="sr-only">{mark.words}</span></span> : null;
}

/** The chip among the quick filters, only while the board holds something that was asked for with a form. */
export function RequestChip({ asked, tasks, pending }: { asked: RequestMarks; tasks: readonly Task[]; pending: boolean }) {
  if (!asked.marks.size) return null;
  const count = tasks.reduce((n, t) => n + (asked.marks.has(t.id) ? 1 : 0), 0);
  return <Chip pressed={!!asked.only} title="Tasks somebody asked for with a request form" count={pending || !count ? undefined : count} onClick={asked.toggleOnly}>Requests</Chip>;
}

/** Beside "Make a request", for the people who can take one, while something waits for somebody. */
export function CameInButton({ came: { waiting }, onClick }: { came: CameIn; onClick: () => void }) {
  if (!waiting.length) return null;
  const words = waitingWords(waiting, Date.now());
  return <Button size="sm" kind="ghost" icon="clock" class="tb-came" haspopup="dialog" title={words} label={`What came in: ${words}`} onClick={onClick}><span class="tb-word">What came in · </span>{waiting.length}</Button>;
}
