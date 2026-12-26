// How far somebody is with a title, and when they would be done if they go on like this. Pure.
//
// A page is one that was read. An episode or a chapter is the one they are at, so it still counts as left.
import { addDays, dateText, daysBetween } from "./days";
import type { Title } from "./title";

type Placed = Partial<Pick<Title, "season" | "episode" | "episodes" | "chapter" | "chapters" | "page" | "pages">>;
export interface Progress { /** Behind them. */ done: number; total: number; left: number; unit: "episode" | "chapter" | "page" }

/** Null while the end is not known, or nothing is counted. */
export function progressOf(t: Placed): Progress | null {
  const of = (unit: Progress["unit"], done: number, total: number | undefined): Progress | null => (total && done <= total ? { unit, done, total, left: total - done } : null);
  if (t.page) return of("page", t.page, t.pages);
  if (t.chapter) return of("chapter", t.chapter - 1, t.chapters);
  return t.episode ? of("episode", t.episode - 1, t.episodes) : null;
}

/** At the last episode, chapter or page: the next step is to be finished. */
export const onLast = (t: Placed): boolean => { const p = progressOf(t); return !!p && p.left <= (p.unit === "page" ? 0 : 1); };

/** "6 episodes left", "Last chapter". */
export function leftText(t: Placed): string | undefined {
  const p = progressOf(t);
  if (!p) return undefined;
  return onLast(t) ? `Last ${p.unit}` : `${p.left} ${p.unit}${p.left === 1 ? "" : "s"} left`;
}

/** Fewer days say nothing yet about how somebody reads. */
const PACE_FROM = 2;
/** Further off than this is not a day anybody plans with. */
const PACE_MAX = 366;

/** The day they would finish if they go on as they did since they began, or null when that cannot be told. */
export function paceDay(t: Placed & Pick<Title, "began" | "state">, today: string): string | null {
  const p = progressOf(t);
  // The day a series was begun says nothing about a later season of it.
  if (!p || t.state !== "underway" || !t.began || p.done < 1 || onLast(t) || (t.season ?? 1) > 1) return null;
  const days = daysBetween(t.began, today);
  if (days < PACE_FROM) return null;
  const more = Math.ceil((p.left * days) / p.done);
  return more > PACE_MAX ? null : addDays(today, more);
}
export function paceText(t: Placed & Pick<Title, "began" | "state">, today: string): string | undefined {
  const day = paceDay(t, today);
  return day ? `At this pace you finish around ${dateText(day, today)}` : undefined;
}
