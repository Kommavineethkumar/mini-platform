// Page checks and the page's calls: which calls failed during a run, for its result and its report, and the rule "no call may
// fail". What is noted for a result stays in memory until the Browser closes; nothing is stored.
import { signal } from "@preact/signals";
import { callFrom, digest, failedLines, isOwn, leftBehind, stateOf, type Call } from "./core/calls";
import { cover } from "./core/cover";
import { endStamped, trackerFor } from "./live";
import { engineOfTab, webviewIdOf } from "../pages";
import { wv } from "../webview";

/** What a run's calls came to, for the result of the run that ended at `at`. */
export interface RunCalls { at: number; failed: string[]; /** The run's tab, while it is still there. */ tabId?: string }
export const runCalls = signal<Readonly<Record<string, RunCalls>>>({});

const siteHost = (url: string): string => { try { return new URL(url).host; } catch { return ""; } };
/** Where the engine's list stands, so a run in a tab that was open before counts only its own calls. */
export async function callsMark(tabId: string): Promise<number | undefined> {
  const id = webviewIdOf(tabId);
  return id ? wv.network(id, { limit: 1 }).then((r) => r.next, () => undefined) : undefined;
}
/** The calls that failed since `since`. `known: false` when this engine does not say how a call went; null when it can't be asked. */
export async function failedSince(tabId: string, since: number | undefined, pageUrl: string): Promise<{ known: boolean; next: number; failed: string[] } | null> {
  const id = webviewIdOf(tabId);
  if (!id) return null;
  const r = await wv.network(id, { ...(since === undefined ? {} : { since }), limit: 500 }).catch(() => null);
  if (!r || !Array.isArray(r.entries)) return null;
  const host = siteHost(pageUrl), tracker = trackerFor(host), end = endStamped(engineOfTab(tabId));
  const all = r.entries.map((e) => callFrom(e, end)).filter((c): c is Call => !!c);
  const failed = all.filter((c) => isOwn(c, tracker) && stateOf(c) === "failed" && !leftBehind(c, all));
  return { known: digest(all, tracker).told, next: typeof r.next === "number" ? r.next : 0, failed: failedLines(failed, (c) => cover(c.url).path, host) };
}
/** "During this run 2 calls failed: POST /orders, 500; GET /stock, 404". */
export const duringSaid = (failed: readonly string[]): string => `During this run ${failed.length === 1 ? "1 call" : `${failed.length} calls`} failed: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? ` and ${failed.length - 3} more` : ""}`;
