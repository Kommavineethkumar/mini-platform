// What "Plan today" (Labs, planDay.ts) asks of other apps, and only while its switch is on: the Board's tasks, the dated to-dos
// in Notes, and whether Focus is here. Read only. Each app is asked on its own, so one that is missing, slow or broken leaves
// the plan to the others, and the person is told which one did not answer.
import { MiniApiError } from "@mini/sdk";
import { addDays, dayKey, startOfDay } from "./model";
import { nextPlanDay, NOTES_BACK } from "./planDay";
import type { OverlayClient } from "./overlays";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", FOCUS = "dev.mini.focus";
/** How long one app gets. A plan without it is of more use than a wait. */
const PATIENCE_MS = 6000;

export interface PlanRead {
  /** The answers as they came; undefined from an app that is not here or did not answer. */
  board: unknown;
  notes: unknown;
  /** The apps that are here and did not answer, by name. */
  silent: string[];
  /** Schedule may not ask other apps at all. */
  denied: boolean;
  /** Board or Notes is here, so there is something to plan from. */
  any: boolean;
}

const list = (v: unknown, key: string): boolean => typeof v === "object" && v !== null && Array.isArray((v as Record<string, unknown>)[key]);

const inTime = <T,>(p: Promise<T>, ms: number): Promise<T> => new Promise((done, fail) => {
  const t = setTimeout(() => fail(new Error("No answer in time.")), ms);
  p.then((v) => { clearTimeout(t); done(v); }, (e) => { clearTimeout(t); fail(e as Error); });
});

/**
 * Both answers, each checked for its shape. A team board is asked for the person's own tasks, so a teammate's never comes
 * back; a personal one is asked for all of its cards.
 */
export async function readSources(client: OverlayClient, o: { now: number; personal: boolean }, patience = PATIENCE_MS): Promise<PlanRead> {
  let here: ReadonlySet<string> | null = null;
  try { here = client.installed ? await inTime(client.installed(), patience) : null; }
  catch (e) {
    if (e instanceof MiniApiError && e.status === 403) return { board: undefined, notes: undefined, silent: [], denied: true, any: false };
  }
  const silent: string[] = [];
  const today = startOfDay(o.now);
  const ask = async (app: string, name: string, action: string, input: unknown, key: string): Promise<unknown> => {
    if (here && !here.has(app)) return undefined;
    try {
      const out = await inTime(client.invoke(action, input), patience);
      if (list(out, key)) return out;
    } catch { /* told as silent */ }
    silent.push(name);
    return undefined;
  };
  const [board, notes] = await Promise.all([
    ask(BOARD, "Board", "teamboard.tasks.list.v1", { ...(o.personal ? {} : { assignee: "me" }), limit: 500 }, "tasks"),
    ask(NOTES, "Notes", "notes.todos.dated.v1", { today: dayKey(today), from: dayKey(addDays(today, -NOTES_BACK)), to: dayKey(nextPlanDay(today)) }, "todos"),
  ]);
  return { board, notes, silent: silent.sort(), denied: false, any: !here || here.has(BOARD) || here.has(NOTES) };
}

/** Whether Focus is installed and switched on; false when that cannot be told, so no button promises what is not here. */
export async function focusIsHere(client: OverlayClient): Promise<boolean> {
  try { return (await client.installed?.())?.has(FOCUS) === true; } catch { return false; }
}
