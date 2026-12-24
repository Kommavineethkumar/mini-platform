// Starting, reading and stopping a watched page from the views (../pageWatch.ts). A watch is an ordinary routine, so it is saved,
// paused, run and deleted through the same calls (api.ts); only what is remembered between checks is its own.
import { mini } from "@mini/sdk";
import { type Routine, deviceTzOffset, deviceZone, newId, zoneOffsetAt } from "../core";
import { type Often, type PageWatch, type WatchState, readState, scheduleFor, stateKey, watchIdOf, WATCH_RECIPE } from "../pageWatch";
import { type DeletedRoutine, type RoutineRow, api } from "./api";

/** Asked of the host itself: the worker writes these, and `mini.kv` goes on answering what this view read before. */
export async function readWatchStates(ids: string[]): Promise<Record<string, WatchState>> {
  const got = ids.length ? await mini.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: ids.map(stateKey) }).catch(() => undefined) : undefined;
  return Object.fromEntries(ids.map((id) => [id, readState(got?.values?.[stateKey(id)])]));
}

/** What the Browser kept of the page goes. It may not be there to ask, and stopping must not wait for it. */
const letGo = (watchId: string): void => { void mini.call("browser.page.compare.v1", { watchId, watch: { forget: true } }).catch(() => undefined); };

export interface WatchForm { url: string; watch: PageWatch; often: Often | "kept"; at: string }

/** The routine for the form: a new one, or the one being changed with everything else it holds. */
export function watchRoutine(form: WatchForm, row?: RoutineRow, now = Date.now()): Routine {
  const zone = deviceZone();
  const schedule = form.often === "kept" && row ? row.schedule : scheduleFor(form.often === "kept" ? "hour" : form.often, form.at, zone);
  const { history: _h, host: _s, pausedReason: _p, skipUntil: _u, ...kept } = row ?? {} as Partial<RoutineRow>;
  return {
    allow: [], createdAt: now, ...kept,
    id: row?.id ?? newId("rt", now), recipeId: WATCH_RECIPE, label: form.watch.title.slice(0, 80), inputs: { url: form.url }, watch: form.watch,
    schedule, tzOffsetMinutes: schedule.timeZone ? zoneOffsetAt(schedule.timeZone, now) : row?.tzOffsetMinutes ?? deviceTzOffset(),
    // Being told is what a watch is for, whatever the app's setting for finished routines says.
    notify: "toast", catchUp: true, enabled: true, updatedAt: now,
  };
}

export async function saveWatch(r: Routine, row?: RoutineRow): Promise<void> {
  await api.saveRoutine(r);
  // One made with an ID typed by hand before this: its page is kept under a name of its own from now on.
  if (row && !row.watch && row.inputs.watchId) letGo(row.inputs.watchId);
  // Another page under the same watch: the Browser starts again from what it shows now.
  if (row?.watch && row.inputs.url !== r.inputs.url) letGo(watchIdOf(r.id));
}

export async function stopWatch(row: RoutineRow): Promise<DeletedRoutine> {
  const d = await api.deleteRoutine(row);
  void mini.kv.delete(stateKey(row.id)).catch(() => undefined);
  letGo(watchIdOf(row.id));
  return d;
}

/** `reload`: a tab that has it open already shows it as it is now. */
export const openPage = (url: string, reload = false): void => { mini.ui.openView({ app: "dev.mini.browser", view: "main", params: { url, ...(reload ? { reload } : {}) } }); };
