// The other apps Cookbook works with, and only on a person's press: Notes, for the week or the shopping list as a note there,
// Recipes, to have that note made every week, Spending, for what the shop came to, and Mini's own timers, for a step. Each is offered only while it is installed and on in this workspace, and everything
// else is the same without it.
import { mini } from "@mini/sdk";
import { openRoutine, recipesHere } from "@mini/sdk/recipe-offer";
import { useEffect, useState } from "preact/hooks";

const NOTES = "dev.mini.notes", SPENDING = "dev.mini.spending", TIMERS = "dev.mini.platform";
const APPS = "/api/v1/apps?context=current";

async function hasApp(id: string): Promise<boolean> {
  try {
    const apps = await mini.request<unknown>("GET", APPS);
    return Array.isArray(apps) && apps.some((a: { id?: unknown; enabled?: unknown } | null) => a?.id === id && a.enabled !== false);
  } catch { return false; }
}

/** Whether Notes can be used now. Asked again when the app comes back into sight: it may have been installed since. */
export const useNotes = (): boolean => useHere(hasNotes);
const hasNotes = (): Promise<boolean> => hasApp(NOTES);
/** Whether Mini's timers can be used now. */
export const useTimers = (): boolean => useHere(hasTimers);
const hasTimers = (): Promise<boolean> => hasApp(TIMERS);
/** Whether the shopping list can be put in a note every week: that is Recipes' to do, and it writes in Notes. */
export const useEveryWeek = (): boolean => useHere(canEveryWeek);
const canEveryWeek = (): Promise<boolean> => recipesHere(mini, [NOTES]);

/** Whether a total can go into Spending. The worker writes it there (spending.ts). */
export const useSpendingHere = (): boolean => useHere(hasSpending);
const hasSpending = (): Promise<boolean> => hasApp(SPENDING);

function useHere(ask: () => Promise<boolean>): boolean {
  const [there, setThere] = useState(false);
  useEffect(() => {
    let live = true;
    const look = (): void => { void ask().then((yes) => { if (live) setThere(yes); }); };
    look();
    const offs = [mini.on("visibility", (visible) => { if (visible) look(); }), mini.on("context", look)];
    return () => { live = false; for (const off of offs) off(); };
  }, []);
  return there;
}

/** Makes one note and answers with its id. `waiting`: Mini asks the person first. */
export async function makeNote(text: string, waiting: () => void): Promise<string> {
  const { id } = await mini.call<{ id: string }>("notes.create.v1", { text, app: "Cookbook", expectedWorkspace: mini.context.workspace }, { onPending: waiting });
  return id;
}
/** Starts one of Mini's own timers and answers with its id and when it is up. */
export async function startTimer(name: string, minutes: number, waiting: () => void): Promise<{ id: string; at: number }> {
  const { id, nextAt } = await mini.call<{ id?: string; nextAt?: number | null }>("platform.timer.start.v1", { name: name.slice(0, 80), minutes }, { onPending: waiting });
  return { id: id ?? "", at: nextAt ?? Date.now() + minutes * 60_000 };
}
/** Pauses a timer that was started here, lets it go on, or gives it a minute more. `left`: it is paused, with so many milliseconds to go. */
export async function changeTimer(id: string, what: "pause" | "resume" | "add", waiting: () => void): Promise<{ at?: number; left?: number }> {
  const { nextAt, leftMs } = await mini.call<{ nextAt?: number | null; leftMs?: number }>("platform.timer.change.v1", { id, do: what }, { onPending: waiting });
  return { ...(nextAt ? { at: nextAt } : {}), ...(leftMs === undefined ? {} : { left: leftMs }) };
}
/** Stops a timer that was started here. */
export const stopTimer = async (id: string, waiting: () => void): Promise<void> => { await mini.call("platform.reminder.remove.v1", { id }, { onPending: waiting }); };
export const openNote = (noteId: string): void => { void mini.ui.openView({ app: NOTES, view: "main", params: { noteId } }); };
/** Recipes, filled in with its shopping list as a routine. Nothing is saved or written until the person saves it there; if there is one already, that opens. */
export const everyWeek = (): void => openRoutine(mini, { recipeId: "shopping-for-week" });
