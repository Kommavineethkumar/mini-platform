// An event for everyone made from a shape on the team's own board (Labs, `labsBoardTime`). Pure: what Schedule's New event form is
// opened with, what Schedule says of such events, and the words of their marks. PlanTime.tsx asks and draws.
//
// The event lives on the workspace's or project's shared schedule and says there which shape it came from: a link with ids, never the
// shape's words. The board keeps nothing of it. When it is is read from Schedule each time, so everyone on the board sees where it
// is now. An event only one person sees (plannedTimes.ts) is never in this answer.
import { eventTitle, SCHEDULE_APP, slotOf, slotWords, startClock, dayWord, type Slot } from "@mini/kit/src/planTimeModel";
import { linkIsHere, linkOfParams, linkParams, LINK_APP, LINK_VIEW, type LinkPlace } from "./links";
import type { ShapeId } from "./model";
import { others } from "./plannedTimes";

export const FROM_LIST = "schedule.from.list.v1";
/** The most of a frame's words that go along, in whole notes: the form shows a short list and not the whole board. */
export const NOTES_MOST = 1200;

/** An event of a shape: `day` with `eventId` opens it, also where the day it is stored on is another one here. */
export interface TeamSlot extends Slot { eventId: string; opens: string; past: boolean }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The events of each shape on this board, those to come first and soonest first. Anything that is not one is left out. */
export function readTeam(out: unknown, place: LinkPlace, now: number): Map<ShapeId, TeamSlot[]> {
  const { events } = rec(out), all = new Map<ShapeId, TeamSlot[]>();
  for (const x of Array.isArray(events) ? events : []) {
    const { back, eventId, day } = rec(x), slot = slotOf(x), target = linkOfParams(rec(back).params), [shape, more] = target?.ids ?? [];
    if (!slot || !target?.place || !shape || more || target.board !== null || !linkIsHere(target, place)) continue;
    if (typeof eventId !== "string" || !eventId || typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    all.set(shape, [...(all.get(shape) ?? []), { ...slot, eventId, opens: day, past: slot.end <= now }]);
  }
  for (const list of all.values()) list.sort((a, b) => Number(a.past) - Number(b.past) || (a.past ? b.start - a.start : a.start - b.start));
  return all;
}

/** What is said of a shape's events now: those still to come, else the last one that was. */
export function teamNow(all: readonly TeamSlot[] | undefined, now: number): TeamSlot[] {
  const coming = (all ?? []).filter((s) => s.end > now);
  return coming.length ? coming : (all ?? []).filter((s) => s.end <= now).slice(0, 1);
}

/** Schedule's New event form, filled in for everyone and not saved. Null when there is no link to the shape. */
export function teamForm(shape: ShapeId, place: LinkPlace, words: { title: string; notes: string }, minutes: number, first: Slot | undefined, now: number) {
  const params = linkParams([shape], null, place);
  if (!params?.ws) return null;
  const title = eventTitle(words.title);
  // A first line that is longer than a title stays whole in the notes.
  const notes = [words.title.length > title.length ? words.title : "", words.notes].filter(Boolean).join("\n\n");
  return { app: SCHEDULE_APP, view: "main", params: {
    intent: "create.event", from: LINK_APP, at: now,
    data: { title, ...(notes ? { notes } : {}), ...(first ? { start: first.start, end: first.start + minutes * 60_000 } : {}), everyone: true, back: { view: LINK_VIEW, params } },
  } };
}
/** Schedule, at one event. */
export const openEvent = (s: Pick<TeamSlot, "eventId" | "opens">) => ({ app: SCHEDULE_APP, view: "main", params: { eventId: s.eventId, day: s.opens } });

/** "Tomorrow 3:00 PM", "Tue, Jan 14, 3:00 PM"; "Was Tue, Jan 14" once it is over. */
export function teamWords(all: readonly TeamSlot[], today: string): string {
  const [first] = all;
  if (!first) return "";
  return first.past ? `Was ${wasDay(first, today)}` : `${dayWord(first.day, today)} ${startClock(first)}${others(all)}`;
}
const wasDay = (s: Slot, today: string): string => (s.day === today ? "today" : new Date(s.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }));
/** The mark's whole name: whose event, which shape, when, and what a press does. */
export function teamName(title: string, all: readonly TeamSlot[], today: string): string {
  const [first] = all;
  if (!first) return "";
  return `Event for everyone from “${title}”: ${first.past ? `was ${wasDay(first, today)}` : `${slotWords(first, today)}${others(all)}`}. Open it in Schedule`;
}
