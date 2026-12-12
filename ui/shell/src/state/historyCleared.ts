// Look again (Labs: the Browser app setting `labsLookAgain`, design hub browse.html#look-again): "To forget: this page's Forget
// button, or Settings › Privacy › Clear history for both." Delete browsing data runs here in the shell, and the host rewrites the
// Browser's history list without telling the Browser, so a Browser pane open beside Settings went on showing "Changed since" for
// pages whose visits were gone until it next came to the front. Every browsing-data clear the shell makes goes through this: once
// the host answered, and only while the person has Look again on, each Browser frame is told what range was deleted (a
// `lookAgain.historyCleared {since?, until}` command, times only, never an address). The Browser then forgets at once the kept text
// of pages read in that range and of pages History no longer has a visit for (apps/browser/src/core/lookAgainHistoryTie.ts).
// An agent-only clear sends nothing, since Agent tabs are never kept. With the switch off, nothing is sent.
import { api } from "../api/client";
import { broadcast } from "../frame/bridge";
import { BROWSER_APP, labById, readLab } from "./labs";

/** The command the Browser listens for (`HISTORY_CLEARED_COMMAND` in apps/browser/src/core/lookAgainHistoryTie.ts). */
export const HISTORY_CLEARED_COMMAND = "lookAgain.historyCleared";

/** What a browsing-data clear asks the host for (`POST /api/v1/data/clear-browsing`). */
export interface ClearBrowsingBody { since?: number; agentOnly?: boolean }

/** The word's args: the range the clear covered, up to when the shell asked. */
export function clearedArgs(b: ClearBrowsingBody, until: number): { since?: number; until: number } | null {
  if (b.agentOnly) return null;
  return b.since === undefined ? { until } : { since: b.since, until };
}

/** Tell the Browser frames of this window, while Look again is on. Never throws: the Browser also checks when it comes back. */
export async function tellBrowsersCleared(b: ClearBrowsingBody, until: number): Promise<boolean> {
  const args = clearedArgs(b, until);
  const lab = labById("lookagain");
  if (!args || !lab) return false;
  let on = false;
  try { on = await readLab(lab); } catch { return false; }
  if (!on) return false;
  broadcast({ type: "command", name: HISTORY_CLEARED_COMMAND, args }, (c) => c.appId === BROWSER_APP);
  return true;
}

/** Delete browsing data through the host, then tell the Browser what went. Answers the host's own count. */
export async function clearBrowsingHistory(b: ClearBrowsingBody = {}): Promise<{ cleared: number }> {
  const until = Date.now();
  const r = await api.clearBrowsingHistory(b);
  void tellBrowsersCleared(b, until);
  return r;
}
