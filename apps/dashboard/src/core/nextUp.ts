// The greeting's one line about the day: what is on, or what comes next on Schedule today, and how long until then. Pure; the
// store reads Schedule's own "Up next" widget (BRIEFING_SOURCES.meetings), so nothing is asked of Schedule that it does not show.
import { clip, timeOfDay } from "./format";
import type { ActionRef, Doc, OpenTarget, WidgetData } from "./types";
import { SCHEDULE_APP } from "./briefing";

const MIN = 60_000;
/** Schedule's widget is made anew every minute. Older than this, it no longer says what is next. */
const MAX_AGE = 10 * MIN;
const SOON = 60 * MIN;
const TITLE_MAX = 60;
const JOIN = "schedule.event.join.v1";

export interface NextUp { /** "Next" or "Now". */ when: "Next" | "Now"; title: string; /** "3:05 PM, in 35 min"; none for what is on. */ at?: string; open: OpenTarget; /** On, or within the hour: it goes before "Back to" (Resume.tsx) in the greeting. */ soon: boolean; /** There while Schedule itself offers it. */ join?: ActionRef }

/** "35 min", "2 h 5 min". */
export function shortLength(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}
/** "in 35 min", "in 2 h 5 min": whole minutes, as a clock on the wall would count them. */
export const inShort = (ms: number): string => `in ${shortLength(Math.max(1, Math.ceil(ms / MIN)))}`;

/** What to say, or null when nothing more is on today. What is still to come goes before what is on: that has already been noticed. */
export function nextUp(data: WidgetData | undefined, now: number): NextUp | null {
  if (!data || (typeof data.updatedAt === "number" && now - data.updatedAt > MAX_AGE)) return null;
  const today = new Date(now).toDateString();
  const rows = (data.items ?? []).flatMap((i) => (typeof i.time === "number" && Number.isFinite(i.time) && i.title ? [{ i, time: i.time }] : [])).sort((a, b) => a.time - b.time);
  const row = rows.find((r) => r.time > now && new Date(r.time).toDateString() === today) ?? rows.find((r) => r.time <= now);
  if (!row) return null;
  const join = data.actions?.find((a) => a.id === JOIN);
  return {
    when: row.time > now ? "Next" : "Now", title: clip(row.i.title, TITLE_MAX), open: row.i.open ?? { app: SCHEDULE_APP, view: "main" },
    soon: row.time - now <= SOON,
    ...(row.time > now ? { at: `${timeOfDay(row.time)}, ${inShort(row.time - now)}` } : {}), ...(join ? { join } : {}),
  };
}

/** The dashboard has a tile that says it already: Schedule's own, or the Today briefing. */
export const saidByTile = (doc: Pick<Doc, "items"> | null): boolean =>
  !!doc?.items.some(({ ref }) => (ref.t === "app" && ref.app === SCHEDULE_APP && ref.widget === "next") || (ref.t === "builtin" && ref.id === "today"));
