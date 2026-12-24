// Asks the apps what a question about the days ahead needs (dayGlance.ts), each through its own read-only action, in the
// workspace in front only. An app that is not here is left out without a word; one that fails or is slow is named.
import { WORKING_HOURS, readWorkingDays } from "@mini/kit";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { SEARCH_SOURCE_TIMEOUT_MS } from "./crossSearch";
import { EVENTS_LIST, ROUTINES_LIST } from "./crossSources";
import { TODO_BACK_DAYS, dayKey, readDates, readDays, readEvents, readReminders, readRoutines, readTasks, readTodos, sharedBoard, together, wantedKinds, type Glance, type Known, type ThingKind } from "./dayGlance";
import { addDays, startOfDay } from "./quickAdd";

export const TASKS_LIST = "teamboard.tasks.list.v1";
export const TODOS_LIST = "notes.todos.dated.v1";
export const REMINDERS_LIST = "platform.reminder.list.v1";
/** The dates of the apps picked under "Dates from your apps" in Schedule (Labs); none while that is off. */
export const DATES_DAY = "schedule.dates.day.v1";
const SOURCE: Record<ThingKind, string> = { event: EVENTS_LIST, date: DATES_DAY, task: TASKS_LIST, todo: TODOS_LIST, reminder: REMINDERS_LIST, routine: ROUTINES_LIST };
const EVENTS_MAX = 100, TASKS_MAX = 500;

/** The read-only action that answers for each kind this question needs, of the apps that are here. */
export function glanceSources(g: Glance, actions: readonly ActionInfo[]): Map<ThingKind, ActionInfo> {
  const out = new Map<ThingKind, ActionInfo>();
  for (const kind of wantedKinds(g)) {
    const a = actions.find((x) => x.id === SOURCE[kind] && x.sideEffect === "none");
    if (a) out.set(kind, a);
  }
  return out;
}

export interface GlanceAnswer { workspace: string; known: Known; /** Apps that did not answer, by name. */ failed: string[]; /** The kinds of thing they would have said. */ missing: ThingKind[]; now: number }

/** Resolves once every app has answered or run out of time; never rejects. */
export async function askGlance(g: Glance, actions: readonly ActionInfo[], invoke: (r: InvokeRequest) => Promise<InvokeResponse>, context: Context | undefined, now: number): Promise<GlanceAnswer> {
  const workspace = context?.workspace ?? "", failed: string[] = [], missing: ThingKind[] = [];
  const { from, to } = readDays(g, now), today = startOfDay(now);
  const ask = async (a: ActionInfo, input: Record<string, unknown>): Promise<unknown> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), SEARCH_SOURCE_TIMEOUT_MS); });
    try {
      const r = await Promise.race([invoke({ action: a.id, input, ...(context ? { context } : {}) }), late]);
      if (r.status !== "ok") throw new Error("no answer");
      return r.output;
    } finally { clearTimeout(timer); }
  };
  const read: Record<ThingKind, (a: ActionInfo) => Promise<Known>> = {
    event: async (a) => readEvents(await ask(a, { from: dayKey(from), to: dayKey(to), limit: EVENTS_MAX }), a.appId, from, now),
    // An extra: without an answer the day stands as it is, and only an app that was picked and kept silent is named.
    date: async (a) => {
      const out = await ask(a, { from: dayKey(from), to: dayKey(to) }).catch(() => null), silent = (out as { silent?: unknown } | null)?.silent;
      for (const name of Array.isArray(silent) ? silent : []) if (typeof name === "string" && name && !failed.includes(name)) failed.push(name.slice(0, 40));
      return readDates(out, from, now);
    },
    task: async (a) => {
      const all = await ask(a, { limit: TASKS_MAX });
      // On a board others share, whose a task is has to be asked. Without that answer every task shows, with its name on it.
      const mine = sharedBoard(all) ? await ask(a, { assignee: "me", limit: TASKS_MAX }).catch(() => undefined) : undefined;
      return readTasks(all, mine, a.appId, now);
    },
    todo: async (a) => readTodos(await ask(a, { today: dayKey(today), from: dayKey(addDays(today, -TODO_BACK_DAYS)), to: dayKey(to) }), a.appId, now),
    reminder: async (a) => readReminders(await ask(a, {}), a.appId, now),
    routine: async (a) => readRoutines(await ask(a, {}), a.appId, "to" in g ? g.to : to, now),
  };
  // Free time is counted in the hours the person works. No answer is not said: then the common hours count, as without it.
  const hours = g.ask === "free" ? actions.find((a) => a.id === WORKING_HOURS && a.sideEffect === "none") : undefined;
  const working = hours && ask(hours, { from: dayKey(from), to: dayKey(to) }).then(readWorkingDays, () => undefined);
  const parts = await Promise.all([...glanceSources(g, actions)].map(async ([kind, a]) => {
    try {
      const known = await read[kind](a);
      return { ...known, things: known.things.map((t) => (t.hit && context ? { ...t, hit: { ...t.hit, workspace } } : t)) };
    } catch {
      const name = a.appName || a.appId;
      missing.push(kind);
      if (!failed.includes(name)) failed.push(name);
      return null;
    }
  }));
  const own = await working;
  return { workspace, known: { ...together(parts.filter((k): k is Known => k !== null)), ...(own?.size ? { working: own } : {}) }, failed, missing, now };
}
