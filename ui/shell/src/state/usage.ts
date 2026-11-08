// Local usage counters, the shell's side (AK10, D29, D32): "this app was opened", "this action was pressed", and what the host says
// about them. Counts only: an app id and an action id go to the host on this computer, which keeps a number per day. Nothing here
// carries a title, a page or any content, and nothing leaves the device. Kept apart from suggestions.ts so the store can call it.
import { signal } from "@preact/signals";
import { api, type UsageInfo } from "../api/client";

/** What the host last said: whether counting is on, the organization's `dashboard.proactive`, and the counters. */
export const usageInfo = signal<UsageInfo | null>(null);

export async function loadUsage(): Promise<UsageInfo | null> {
  try { const u = await api.usage(); usageInfo.value = u; return u; } catch { return usageInfo.peek(); }
}

const counting = () => usageInfo.peek()?.enabled !== false;

/** An app view was opened by the person. Best effort; ignored while usage suggestions are off. */
export function recordOpen(appId: string): void {
  if (counting()) api.usageRecord(appId).catch(() => { /* counting is best effort */ });
}
/** An action was pressed by the person (top bar, palette). */
export function recordAction(appId: string, actionId: string): void {
  if (counting()) api.usageRecord(appId, actionId).catch(() => { /* best effort */ });
}
