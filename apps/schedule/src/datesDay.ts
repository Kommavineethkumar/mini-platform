// The dates of the apps the person picked (appDates.ts), for the launcher's answer about a day or a week ("friday", "next week").
// Only for the person: another app or an assistant is refused, as the apps refuse them (`mayReadDates`). Nothing is kept.
import { DATES_LIMITS, findDatesProviders, mayReadDates, parseDatesInput, parseDatesList, type DateItem, type DatesInput } from "@mini/sdk/dates";
import type { WorkerCtx } from "@mini/sdk/worker";
import { PICKED_KEY, parsePicked, withPicked } from "./appDates";
import { labsOf } from "./labs";

export const DATES_DAY_ACTION = "schedule.dates.day.v1";
/** The launcher waits for its slowest app: one that takes longer than this is named and left out. */
export const WAIT_MS = 1500;

export interface DatesDay {
  dates: (Omit<DateItem, "done" | "move"> & { app: string; appName: string; icon?: string })[];
  /** Picked apps that did not answer in time, by name. */
  silent?: string[];
}

export const mayAskDates = (actor: { kind?: string } | undefined, task: unknown): boolean => actor?.kind === "user" && mayReadDates(actor, task);

export async function datesDay(input: unknown, ctx: Pick<WorkerCtx, "cap" | "invoke" | "settings">): Promise<DatesDay> {
  return pickedDates(parseDatesInput(input), ctx);
}

/** What the picked apps have on these days, soonest first; nothing while the switch is off. Also for the morning note (datesMorning.ts). */
export async function pickedDates(range: DatesInput, ctx: Pick<WorkerCtx, "cap" | "invoke" | "settings">): Promise<DatesDay> {
  if (!labsOf(ctx.settings).appDates) return { dates: [] };
  const picked = parsePicked((await ctx.cap<{ value?: unknown } | null>("storage.kv", "get", { key: PICKED_KEY }))?.value);
  if (!picked.length) return { dates: [] };
  const apps = findDatesProviders(await ctx.cap("actions.invoke", "list", { apps: picked }), { exclude: "dev.mini.schedule" }).filter((a) => picked.includes(a.appId));
  const silent: string[] = [];
  const all = await Promise.all(apps.map(async ({ appId: app, appName, list: action }): Promise<DatesDay["dates"]> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("late")), WAIT_MS); });
      const list = parseDatesList(await Promise.race([ctx.invoke(action, range), late]));
      if (!list) throw new Error("not a list");
      return list.dates.map(({ done: _done, move: _move, ...d }) => ({ app, appName, ...(list.icon ? { icon: list.icon } : {}), ...d }));
    } catch { silent.push(appName); return []; }
    finally { clearTimeout(timer); }
  }));
  const dates = all.flat().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).slice(0, DATES_LIMITS.dates);
  return { dates, ...(silent.length ? { silent: silent.sort() } : {}) };
}

/** One app among the picked ones: read, or with `show` picked or left out. An open Schedule hears of it by the key that changed (useAppDates.ts). */
export async function datesFrom(input: unknown, ctx: Pick<WorkerCtx, "cap" | "settings">): Promise<{ on: boolean }> {
  const { app, show } = (input ?? {}) as { app?: unknown; show?: unknown };
  if (typeof app !== "string" || !app || app.length > 100) throw Object.assign(new Error("Say which app it is about."), { code: "invalid_input" });
  const was = parsePicked((await ctx.cap<{ value?: unknown } | null>("storage.kv", "get", { key: PICKED_KEY }))?.value);
  if (typeof show !== "boolean") return { on: labsOf(ctx.settings).appDates && was.includes(app) };
  if (was.includes(app) !== show) await ctx.cap("storage.kv", "set", { key: PICKED_KEY, value: withPicked(was, app, show) });
  return { on: show };
}
