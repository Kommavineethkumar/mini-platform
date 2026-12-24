// What to focus on, for a person who has not yet: up to three real things, from today's plan in Capital and the open tasks on
// their Board. Pure and read only; FocusSuggestions.tsx asks and draws.
import { dueWords, offeredTasks, rec, str, type OfferedTask } from "./focusTasks";
import { cleanTitle, dayOf } from "./blockPlan";

export const HOURS_ACTION = "capital.hour.list.v1";
export const MOST_SUGGESTED = 3;
const HOUR_MS = 3_600_000;

export interface Suggestion { title: string; /** Why it is here: "Today 14:00", "Due today". */ why: string; /** Set for one from the Board, so the block can be linked to it. */ task?: OfferedTask }

/** Today's planned hours that are not over yet, soonest first, from what `capital.hour.list.v1` answers. */
export function planSuggestions(answer: unknown, now: number, timeOf: (ms: number) => string): Suggestion[] {
  const list = rec(answer)?.hours;
  if (!Array.isArray(list)) return [];
  const today = dayOf(now);
  return list.flatMap((x) => {
    const h = rec(x), start = str(h?.startTime), title = cleanTitle(str(h?.intention));
    if (h?.status !== "planned" || h.date !== today || !title || !/^\d{2}:\d{2}$/.test(start)) return [];
    const at = new Date(`${today}T${start}:00`).getTime();
    return at + HOUR_MS > now ? [{ title, why: at <= now ? "Now" : `Today ${timeOf(at)}`, at }] : [];
  }).sort((a, b) => a.at - b.at).map(({ title, why }) => ({ title, why }));
}

/** What a new Board starts with (apps/teamboard/src/personal.ts `seedState`): cards about Mini, not the person's work. */
const STARTERS: ReadonlySet<string> = new Set(["Explore the files in this workspace", "Hand a task to the Agent", "Draft a note or blueprint for your next idea"]);

/** The open tasks of the Board, in the order Focus offers them, without the ones a new board came with. */
export function boardSuggestions(answer: unknown, now: number, personal: boolean): Suggestion[] {
  const r = rec(answer);
  const own = r && Array.isArray(r.tasks) ? { ...r, tasks: r.tasks.filter((t) => !STARTERS.has(str(rec(t)?.title))) } : answer;
  return (offeredTasks(own, now, personal) ?? []).map((task) => ({ title: cleanTitle(task.title), why: task.due ? dueWords(task.due, now) : "On your Board", task }));
}

/** The first few, each title once: today's plan leads, since the person has already chosen it. */
export function suggestions(...from: readonly Suggestion[][]): Suggestion[] {
  const seen = new Set<string>();
  return from.flat().filter((s) => { const k = s.title.toLowerCase(); return !seen.has(k) && !!seen.add(k); }).slice(0, MOST_SUGGESTED);
}

/** The preset for an hour: 60 minutes, else the longest of at least 45. Undefined when there is none so long. */
export function hourPreset<P extends { minutes: number }>(presets: readonly P[]): P | undefined {
  return presets.find((p) => p.minutes === 60) ?? [...presets].filter((p) => p.minutes >= 45 && p.minutes <= 90).sort((a, b) => b.minutes - a.minutes)[0];
}
