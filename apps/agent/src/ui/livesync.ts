// When the Agent view looks at its store again. An idle view does nothing at all: no timer runs. It wakes on events
// (the view coming back into sight, the window getting focus, the host's events for this app, another Agent pane
// saying something changed) and polls only while a run is going or waiting somewhere, and only while it can be seen.

import type { Run } from "../core/types";

/** Same saved run, without scanning its history: the active reply and its thinking can grow in place. */
export function foreignRunProgressed(before: Run, after: Run): boolean {
  if (before.status !== after.status || before.endedAt !== after.endedAt ||
      before.steps.length !== after.steps.length || before.segments.length !== after.segments.length ||
      before.resume?.heartbeatAt !== after.resume?.heartbeatAt ||
      before.resume?.generation !== after.resume?.generation ||
      before.resume?.ownerId !== after.resume?.ownerId || before.resume?.ownerView !== after.resume?.ownerView) return true;
  // A turn can append to both segments. The answer is not necessarily the final segment.
  for (const offset of [-1, -2]) {
    const a = before.segments.at(offset), b = after.segments.at(offset);
    if (a?.type !== b?.type || (a && b && "text" in a && "text" in b && a.text !== b.text)) return true;
  }
  return false;
}

/** How often a live run is followed while it keeps changing. */
export const LIVE_POLL_MS = 2000;
/** The slowest check of a run that looks stuck (a crashed run can stay "running" in the store). */
export const LIVE_POLL_MAX_MS = 30_000;
/** Bursts of wake-ups (several events at once) are read as one. */
export const WAKE_DEBOUNCE_MS = 120;

export const isLiveStatus = (s: string | undefined): boolean => s === "running" || s === "waiting";

export interface LiveInputs {
  /** A run of this view is going (it must hear stop and pause requests from other panes). */
  ownRunning: boolean;
  /** This view published runs that wait for a slot (the shared list must stay fresh). */
  publishedQueue: boolean;
  /** Statuses of the open chat, the chat list and the Tasks list (runs started elsewhere: another pane, a routine, the CLI). */
  statuses: readonly (string | undefined)[];
}

/** Is there anything only polling can follow? False means no timer at all. */
export function needsLivePoll(i: LiveInputs): boolean {
  return i.ownRunning || i.publishedQueue || i.statuses.some(isLiveStatus);
}

/** The next poll's delay: 2 s while something changes (or a run of this view goes), doubling up to 30 s while nothing does. */
export function nextPollDelay(prev: number, changed: boolean, ownRunning: boolean): number {
  if (changed || ownRunning) return LIVE_POLL_MS;
  return Math.min(LIVE_POLL_MAX_MS, Math.max(LIVE_POLL_MS, prev * 2));
}

/** Can the person see this view? The page (`document.hidden`) and the shell (a parked or hidden pane) both count. */
export function viewVisible(shellVisible: boolean, doc: { hidden?: boolean; visibilityState?: string } | undefined = typeof document === "undefined" ? undefined : document): boolean {
  if (!shellVisible) return false;
  if (!doc) return true;
  return !(doc.hidden === true || doc.visibilityState === "hidden");
}
