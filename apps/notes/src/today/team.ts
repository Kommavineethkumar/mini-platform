// A team note for today (labs): which entry of the shared room is a day's note, and each person's own line in it. Pure logic;
// opening and making the note are in useTeamToday.tsx.
import { scanLines } from "../core";
import { dateOf, dayOf, underList, type DayNote } from "./model";

const PREFIX = "n_day";

/**
 * The one id a day's note can have in a team's room. It is made from the date, so everyone who presses Today on that date asks
 * for the same entry, whatever their language writes in its title and however close together they press. (An id made the usual
 * way, `newId`, starts with the time in base 36, which reads "day…" for the year 2002 only.)
 */
export const teamDayId = (day: string): string => PREFIX + day.replace(/-/g, "");

/** The day an entry is the note of; null for every other note. */
export function teamDayOf(id: string): string | null {
  const m = id.startsWith(PREFIX) ? id.slice(PREFIX.length).match(/^(\d{4})(\d\d)(\d\d)$/) : null;
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  return dayOf(dateOf(day)) === day ? day : null;
}

/** The days that have a note, oldest first. */
export const teamDays = (notes: readonly { id: string }[]): DayNote[] =>
  notes.flatMap((n) => { const day = teamDayOf(n.id); return day ? [{ day, id: n.id }] : []; }).sort((a, b) => a.day.localeCompare(b.day));

/** A person's name as it can stand at the start of a line: one line, no marks that would end it early. */
export const lineName = (name: string | undefined): string => (name ?? "").replace(/[:*_`[\]\s]+/g, " ").trim().slice(0, 60).trim();

const LIST_ITEM = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/;

/**
 * Where to go on writing `name`'s own line ("- Asha: …"): its end, or the end of what is indented under it; -1 when there is
 * none. Two people with exactly the same name share one line: nothing in the note says which of them wrote it.
 */
export function myLineEnd(markdown: string, name: string): number {
  if (!name) return -1;
  const want = `${name}:`.toLocaleLowerCase(), lines = markdown.replace(/\r/g, " ").split("\n"), code = scanLines(markdown);
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", m = code[i]?.code ? null : line.match(LIST_ITEM);
    if (m && (m[2] ?? "").replace(/\*\*/g, "").toLocaleLowerCase().startsWith(want)) {
      let end = at + line.length;
      const indent = (m[1] ?? "").length;
      for (let j = i + 1; j < lines.length; j++) {
        const under = lines[j] ?? "";
        if (!under.trim() || (under.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
        end += 1 + under.length;
      }
      return end;
    }
    at += line.length + 1;
  }
  return -1;
}

/**
 * The change that adds `name`'s line at the end of the note. Only empty lines at the end are taken up: a space after the line
 * above ("- Ben: ") belongs to the person who may be writing there now, and changing it too would make two edits of one line.
 */
export function newLine(markdown: string, name: string): { from: number; insert: string } {
  const from = markdown.replace(/(?:\r?\n[ \t]*)+$/, "").length;
  const body = markdown.slice(0, from);
  return { from, insert: `${body ? (underList(body) ? "\n" : "\n\n") : ""}- ${name}: ` };
}
