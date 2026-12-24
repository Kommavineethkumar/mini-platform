// Asking an app for what one of Mini's own pages shows: through its own read-only action, as the person, in one workspace, and never
// waiting longer than a search does. Used by the home page (acrossDayStore.ts, homeWorkStore.ts).
import type { Context } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import { SEARCH_SOURCE_TIMEOUT_MS } from "./crossSearch";

/** One app's answer. `none`: the workspace does not have the app, or not with this action. `failed`: it did not answer, or not in a way that reads. */
export type Got<T> = T | "none" | "failed";

/** `ask`, or a failure once it has taken too long. */
export async function inTime<T>(ask: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([ask, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), SEARCH_SOURCE_TIMEOUT_MS); })]);
  } finally { clearTimeout(timer); }
}

/** Is the app here and on, with this action, which only reads? */
export const canAsk = (apps: Iterable<ShellApp>, appId: string, action: string): boolean =>
  [...apps].some((a) => a.id === appId && a.enabled && !!a.manifest.actions?.some((x) => x.id === action && x.sideEffect === "none"));

/** Asks once `canAsk` says so. Never rejects. */
export async function askApp<T>(context: Context, action: string, input: Record<string, unknown>, read: (out: unknown) => Got<T>): Promise<Got<T>> {
  try {
    const r = await inTime(api.invoke({ action, input, context }));
    return r.status === "ok" ? read(r.output) : "failed";
  } catch { return "failed"; }
}
