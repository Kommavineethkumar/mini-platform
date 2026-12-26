// Tidy inactive tabs: which tabs have sat unused long enough to be closed in one go (part 1: the rule only, no screen).
// Pure. It only says which tabs are idle; whether each one is remembered is decided when the batch is written to the closed
// ring (`pushClosedBatch`, core/closed.ts), and one Undo brings them all back with `takeClosedById`.
import { closedEntry } from "./closed";
import { keepsTime } from "./snooze";
import type { Settings, TabsState } from "./types";

const DAY_MS = 86_400_000;

/** At most this many tabs in one tidy, a quarter of the closed ring, so one tidy cannot push out much of what the person closed. */
export const TIDY_MAX_PER_RUN = 5;

/**
 * The tabs idle for `days` days or more, longest idle first, and how many more were left for the next time. Off (nothing) unless
 * `days` is a whole number of at least 1. Never the tab in front, a tab in `keep` (shown in another pane), a pinned, private,
 * agent, Peek, snoozed (or coming back again and again) or grouped tab, a tab whose last use is unknown (0) or in the future, or a tab the closed ring would not
 * remember (blank page, start page, no address). Sleeping tabs count as idle.
 */
export function tabsToTidy(s: TabsState, now: number, days: number, keep: ReadonlySet<string> = new Set()): { ids: string[]; left: number } {
  if (!Number.isInteger(days) || days < 1) return { ids: [], left: 0 };
  const limit = days * DAY_MS;
  const idle: { id: string; at: number }[] = [];
  for (const t of s.tabs) {
    if (t.id === s.activeId || keep.has(t.id)) continue;
    if (t.pinned || t.private || t.agent || t.peek || keepsTime(t) || t.group) continue;
    if (typeof t.lastActive !== "number" || !Number.isFinite(t.lastActive) || t.lastActive <= 0) continue;
    if (now - t.lastActive < limit) continue;
    if (closedEntry(t, s.groups, undefined, now) === null) continue;
    idle.push({ id: t.id, at: t.lastActive });
  }
  idle.sort((a, b) => a.at - b.at);
  return { ids: idle.slice(0, TIDY_MAX_PER_RUN).map((x) => x.id), left: Math.max(0, idle.length - TIDY_MAX_PER_RUN) };
}

/** The person's own calendar day as `YYYY-MM-DD` (local time, never UTC, which would roll over at the wrong hour). */
export function localDay(now: number): string {
  const d = new Date(now);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * Whether today's automatic tidy is still to do: the switch is on, the days row is a whole number of at least 1, and the last
 * day it ran (`lastDay`, anything the store held) is not today. A value that is not a day counts as "never ran".
 */
export function autoTidyDue(settings: Pick<Settings, "autoTidy" | "tidyAfterDays">, lastDay: unknown, now: number): boolean {
  if (settings.autoTidy !== true || !Number.isInteger(settings.tidyAfterDays) || settings.tidyAfterDays < 1) return false;
  return lastDay !== localDay(now);
}

/** The tabs to tidy under the person's setting: nothing while `tidyAfterDays` is 0 (off). Pure; `now` and `keep` come from the caller. */
export function tidyList(s: TabsState, settings: Pick<Settings, "tidyAfterDays">, now: number, keep: ReadonlySet<string> = new Set()): { ids: string[]; left: number } {
  return tabsToTidy(s, now, settings.tidyAfterDays, keep);
}
