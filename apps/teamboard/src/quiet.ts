// Cards gone quiet (Labs, Board's own `labsQuietCards` setting, off by default): a card that was started and has not changed
// for a while says so. Pure: which cards, for how long, and in which words.
//
// It goes by `updatedAt`, which the Portal and the personal board set on every edit, move, link and change of a bot's work,
// and not on a comment. So a card people are talking about can still be quiet, and its words say "comments aside".
import type { Column, Task } from "./core";
import { isDecision, parseReviewDate } from "./decisions";
import { waitingColumns } from "./waiting";

/** The choices for how many days make a card quiet. */
export const QUIET_CHOICES = [3, 5, 7, 14] as const;
export type QuietAfter = (typeof QUIET_CHOICES)[number];
export const DEFAULT_QUIET: QuietAfter = 7;
export const QUIET_KEY = "teamboard.quiet";
/** The choice as remembered on this device. Anything unexpected is the usual seven days. */
export function parseQuietAfter(raw: unknown): QuietAfter {
  const days = raw && typeof raw === "object" ? (raw as { days?: unknown }).days : undefined;
  return QUIET_CHOICES.find((d) => d === days) ?? DEFAULT_QUIET;
}

const DAY = 86_400_000;
/** Full days between two moments on the local clock: 9:00 to 9:00 is one day, also over a daylight saving change. */
export function fullDays(from: number, to: number): number {
  const a = new Date(from), b = new Date(to);
  const date = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  const clock = (d: Date) => ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
  return Math.max(0, date(b) - date(a) - (clock(b) < clock(a) ? 1 : 0));
}

export interface QuietInput { columns: readonly Column[]; doneColumn: string | undefined; now: number; after: number }

/** A bot has the task in hand. A claim is renewed without touching `updatedAt`; one a day old is no longer a sign of work. */
function botAtWork(t: Task, now: number): boolean {
  const w = t.work;
  if (!w || (w.state !== "claimed" && w.state !== "running")) return false;
  return typeof w.claimedAt !== "number" || now - w.claimedAt < DAY;
}

/**
 * How many days a card has been quiet, or null when it is not. Only cards past the columns work waits in (waiting.ts) and not
 * done. A task a bot is working on is not quiet, and neither is a decision with a review date: it is meant to rest until then,
 * and the board already says when its review is due.
 */
export function quietFor(t: Task, i: QuietInput): number | null {
  if (t.column === i.doneColumn || waitingColumns(i.columns, i.doneColumn).has(t.column) || !i.columns.some((c) => c.id === t.column)) return null;
  if (!Number.isFinite(t.updatedAt) || t.updatedAt <= 0) return null;
  if (botAtWork(t, i.now) || (isDecision(t) && parseReviewDate(t.notes ?? ""))) return null;
  const days = fullDays(t.updatedAt, i.now);
  return days >= i.after ? days : null;
}

/** The quiet cards by id, with their days. */
export function quietCards(tasks: readonly Task[], i: QuietInput): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tasks) { const d = quietFor(t, i); if (d !== null) out.set(t.id, d); }
  return out;
}

/** "No change in 9 days"; on a card with comments, "No change in 9 days, comments aside", since a comment is not a change here. */
export const quietLine = (days: number, comments: number): string => `No change in ${days} days${comments > 0 ? ", comments aside" : ""}`;
export const QUIET_HINT = "Goes by the last edit or move. Comments do not count as a change.";

/**
 * "Gone quiet" beside the board's quick filters, which add up: `byQuick` is what they keep of `tasks`. `quiet` null: not on.
 * The order of `tasks` is kept.
 */
export function applyQuiet(tasks: Task[], byQuick: Task[], anyQuick: boolean, quiet: ReadonlyMap<string, unknown> | null): Task[] {
  if (!quiet) return byQuick;
  const kept = new Set(anyQuick ? byQuick : []);
  return tasks.filter((t) => kept.has(t) || quiet.has(t.id));
}
