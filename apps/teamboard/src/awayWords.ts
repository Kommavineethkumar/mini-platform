// "Away, back Thu" beside a person who is about to be handed work, and the line in a task whose assignee is away when it is due.
// Who is away is Schedule's to say, from what people put on the shared schedule themselves (kit's whoAway.ts); here are Board's
// questions and its words. Pure.
import { WHO_AWAY_DAYS, awayOn, backAfter, type DaySpan, type WhoAway } from "@mini/kit";
import { addDays } from "./plan";
import { bare } from "./core";
import { dayWord } from "./taskTime";

/** Someone who goes away within this many days is worth a word before they get work. */
const SOON = 6;

/** The days to ask about: a month from today, and the due date when that is further on. */
export function awayDays(today: string, due = ""): DaySpan[] {
  const last = addDays(today, WHO_AWAY_DAYS - 1);
  return [{ from: today, to: last }, ...(due > last ? [{ from: due, to: due }] : [])];
}

const named = (day: string, today: string): string => dayWord(day, today).replace(/,$/, "").replace(/^To/, "to");
const span = (d: DaySpan, today: string): string => (d.from === d.to ? named(d.from, today) : `${named(d.from, today)} to ${named(d.to, today)}`);

/** What stands under a name in a list of people; undefined for someone who is here. Being away when the task is due goes first. */
export function awaySub(who: WhoAway, id: string, today: string, due = ""): string | undefined {
  const days = who.get(bare(id));
  if (!days) return undefined;
  const soon = addDays(today, SOON), at = (due >= today ? awayOn(days, due) : null) ?? awayOn(days, today) ?? days.find((d) => d.from > today && d.from <= soon);
  return at && (at.from <= today ? `Away, back ${named(backAfter(days, at), today)}` : `Away ${span(at, today)}`);
}

/** The line under the due date; null when the assignee is here that day, or it is over. */
export function awaySaid(who: WhoAway, id: string | null, me: string, today: string, due: string): string | null {
  const days = id ? who.get(bare(id)) : undefined, at = days && due >= today ? awayOn(days, due) : null;
  if (!days || !at) return null;
  const is = id === me ? "are" : "is";
  if (at.from <= today) return `${is} away until ${named(backAfter(days, at), today)}, after this is due`;
  return at.from === at.to ? `${is} away that day` : `${is} away ${span(at, today)}, when this is due`;
}
