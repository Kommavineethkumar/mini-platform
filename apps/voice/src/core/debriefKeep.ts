// "Keep a note and the tasks": a debrief of one's own ends as one note and as tasks with the day they name, in one press. What goes is
// what the draft shows and "Send to…" would hand over (core/debrief.ts `leaving`). Each part is made once, also when a press is repeated.
import { firstLine, whenIn, type When } from "@mini/sdk/write-down";
import { debriefMarkdown, leaving, type Draft, type Line } from "./debrief";

/** The day a task names, without its time: a task is due on a day. */
export function dueOf(text: string, now: number): When | undefined {
  const when = whenIn(firstLine(text), now);
  if (!when) return undefined;
  const [y, m, d] = when.start.slice(0, 10).split("-").map(Number), day = new Date(y, m - 1, d);
  // Only a time ("at 7") is no day: the task would be due on one that nobody said.
  if (!whenIn(firstLine(text).replace(/\b\d{1,2}[:.]\d{2}\b|\b(?:at\s+)?\d{1,2}\s*[ap]\.?m\b|\bat\s+\d{1,2}\b|\bnoon\b/gi, " "), now)) return undefined;
  return { start: when.start.slice(0, 10), said: day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) };
}

/** The same for a line of a draft: a day in what was said goes by when it was said, one in a line written since by today. */
export const dueIn = (d: Pick<Draft, "said">, line: Pick<Line, "text" | "from">, now: number): When | undefined => dueOf(line.text, line.from === null ? now : d.said ?? now);

export interface KeepTask { id: string; title: string; notes: string; due?: string }
export interface KeepPlan { note: string; tasks: KeepTask[] }

/** What is made of the draft, or null when there is no task in it: a note alone goes with "Send to…". */
export function keepPlan(d: Draft, now: number): KeepPlan | null {
  const l = leaving(d);
  if (!l.tasks.length) return null;
  const { title, text } = debriefMarkdown(d);
  return {
    // The boxes to tick are on the Board, so the note lists the tasks and does not ask for a second tick.
    note: `${title}\n\n${text.replace(/^- \[ \] /gm, "- ")}`,
    tasks: l.tasks.map((t) => { const due = dueIn(d, t, now); return { id: t.id, title: t.text, notes: `From the debrief “${title}”.`, ...(due ? { due: due.start } : {}) }; }),
  };
}

/** `onWait`: Mini asks the person first, and waits for their answer in Requests. */
export interface KeepApps { note(text: string, onWait?: () => void): Promise<string>; task(t: KeepTask, onWait?: () => void): Promise<string> }
/** What was made of one draft already: the note, and tasks by their line. */
export interface Kept { draft: string; note: string | null; tasks: ReadonlyMap<string, string> }
export const nothingKept = (draft: string): Kept => ({ draft, note: null, tasks: new Map() });
export const isAllKept = (plan: KeepPlan, kept: Kept): boolean => kept.note !== null && plan.tasks.every((t) => kept.tasks.has(t.id));

/** Makes what is not made yet, one after another, and stops at the first that did not work. `why`: what went wrong, "" when nothing did. */
export async function keepAll(plan: KeepPlan, was: Kept, apps: KeepApps, onStep: (k: Kept) => void = () => {}, onWait?: () => void): Promise<{ kept: Kept; why: string }> {
  let kept = was;
  const step = (k: Kept) => { kept = k; onStep(k); };
  let what = "The note";
  try {
    if (kept.note === null) step({ ...kept, note: await apps.note(plan.note, onWait) });
    for (const t of plan.tasks) {
      if (kept.tasks.has(t.id)) continue;
      what = `“${t.title}”`;
      step({ ...kept, tasks: new Map(kept.tasks).set(t.id, await apps.task(t, onWait)) });
    }
    return { kept, why: "" };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { kept, why: code === "request_denied" || code === "denied_by_rule" ? `${what} was not allowed, so it was not made.` : code === "request_expired" ? `${what} was not made. The request was not answered in time.` : `${what} could not be made.` };
  }
}

const count = (n: number) => (n === 1 ? "one task" : `${n} tasks`);
/** The button, which says all that a press makes. */
export const keepLabel = (plan: KeepPlan, kept: Kept): string => {
  const left = plan.tasks.filter((t) => !kept.tasks.has(t.id)).length;
  if (kept.note !== null) return `Make the other ${left === 1 ? "task" : `${left} tasks`}`;
  return `Keep a note and ${count(left)}`;
};
export const keptSaid = (kept: Kept): string => (kept.note === null ? "" : kept.tasks.size ? `Kept as a note and ${count(kept.tasks.size)}.` : "Kept as a note.");
