// Where an event is: a room, an address, a café, in the person's own words. It is part of the event (`where`, model.ts), so everyone who
// sees the event sees it. An event from before the field, or from a calendar file read by an older Schedule, says it in the first line of
// its notes ("Where: Room 4"): it is read from there as well, and moves into the field when that event is saved. Pure.
//
// A "place" elsewhere in this app is a workspace (otherPlaces.ts); here it is always a spot on the earth, or a room.
import { LIMITS, isJoinLink, type ScheduleEvent } from "./model";

const FIRST = /^Where: ([^\n]{1,200})(?:\n+|$)/;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** As it is kept: on one line, without characters that turn or hide text, and no longer than the field holds. */
export const cleanWhere = (s: string): string => oneLine(s.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ")).slice(0, LIMITS.where).replace(/[\ud800-\udbff]$/, "").trim();

/** An event's place and its notes without it, whichever way it is kept. */
export function splitWhere(e: Pick<ScheduleEvent, "where" | "notes">): { where: string; notes: string } {
  const notes = e.notes ?? "";
  if (e.where !== undefined) return { where: e.where, notes };
  const m = FIRST.exec(notes);
  return m?.[1] ? { where: m[1].trim(), notes: notes.slice(m[0].length) } : { where: "", notes };
}
export const whereOf = (e: Pick<ScheduleEvent, "where" | "notes">): string => splitWhere(e).where;

/** The event at another place (empty: none). The old line in the notes goes, so that it is never said in two ways. */
export function withWhere(e: ScheduleEvent, where: string): ScheduleEvent {
  const { where: _where, notes: _notes, ...rest } = e, { notes } = splitWhere(e), next = cleanWhere(where);
  return { ...rest, ...(notes ? { notes } : {}), ...(next ? { where: next } : {}) };
}

// ------------------------------------------------------------------ on a map

/** A room of a building one is in already, or no spot at all: a map finds nothing, or something else of that name. */
const NO_MAP = /^(?:(?:conference |meeting |board |class)?rooms?|desk|floor|level|office|studio|hall|booth|table)\b[\s#:]*[\w.-]{0,6}$|^(?:online|remote|zoom|teams|google meet|phone|call|video(?: call)?|home|at home|office|my desk|here|tbd|tbc)\.?$/i;

/** What a press on the place opens: the page it names, or a map that looks for it. Null for what no map knows. */
export function mapLink(where: string): { href: string; page: boolean } | null {
  const text = oneLine(where);
  const page: boolean = isJoinLink(text);
  if (page) return { href: text, page };
  return text.length < 3 || !/\p{L}/u.test(text) || NO_MAP.test(text) ? null : { href: `https://www.openstreetmap.org/search?query=${encodeURIComponent(text)}`, page: false };
}

// ------------------------------------------------------------------ places used before

export interface Used<W> { where: string; /** How long the way was, the last time it was said. */ way?: W | undefined }
const fold = (s: string): string => oneLine(s).toLowerCase();

/** The places of these events, each once as it was written last, the latest first. `wayOf`: the travel time kept for an event. */
export function usedPlaces<W>(events: readonly { id: string; value: ScheduleEvent }[], wayOf: (id: string) => W | undefined): Used<W>[] {
  const found = new Map<string, Used<W> & { at: number; wayAt: number }>();
  for (const { id, value } of events) {
    const where = whereOf(value);
    if (!where || isJoinLink(where)) continue;
    const key = fold(where), had = found.get(key), way = wayOf(id), at = value.start;
    if (!had) { found.set(key, { where, way, at, wayAt: way ? at : -Infinity }); continue; }
    if (at > had.at) { had.at = at; had.where = where; }
    if (way && at > had.wayAt) { had.way = way; had.wayAt = at; }
  }
  return [...found.values()].sort((a, b) => b.at - a.at || (a.where < b.where ? -1 : 1)).map(({ where, way }) => ({ where, ...(way ? { way } : {}) }));
}

/** As many as fit in a line or two. */
const OFFERED = 4;
/** What to offer under the field: the latest while it is empty, then those with a word that starts as typed. None once it says one of them. */
export function placesToOffer<W>(typed: string, used: readonly Used<W>[]): Used<W>[] {
  const q = fold(typed);
  if (!q) return used.slice(0, OFFERED);
  if (used.some((u) => fold(u.where) === q)) return [];
  const starts = (u: Used<W>) => { const s = fold(u.where); return s.startsWith(q) || s.split(/[\s,(-]+/).some((w) => w.startsWith(q)); };
  return [...used.filter(starts), ...used.filter((u) => !starts(u) && q.length > 2 && fold(u.where).includes(q))].slice(0, OFFERED);
}

// ------------------------------------------------------------------ in what another app sent

const LABELLED = /^(?:where|place|location|venue|address|room)\s*:\s*(\S.*)$/i;
const ROOM = /^room\s*:/i;
/** "12 Oak Street, Leeds", "221B Baker St": a line that is an address and little else, written as one, with capitals. */
const STREET = /^(?:[Aa]t\s+)?(?!\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))\d{1,5}[A-Za-z]?,?\s+(?:(?:\p{Lu}[\p{L}.'’-]*|\d{1,3}(?:st|nd|rd|th))\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Square|Sq|Boulevard|Blvd|Court|Ct|Place|Pl|Way|Terrace|Close|Crescent|Quay|Row|Mews)\b\.?(?:\s*,?\s.{0,60})?$/u;
const NOWHERE = /^(?:tbd|tbc|online|remote|zoom|teams|google meet)\.?$/i;

/** The place a line of `text` names, and the words without that line. `bare`: a line without its marks. A line with a link names no place. */
export function whereIn(text: string, bare: (line: string) => string): { where: string; rest: string } {
  const lines = text.split("\n");
  for (const [i, raw] of lines.entries()) {
    const words = bare(raw.slice(0, 2000));
    if (/https?:\/\//i.test(words)) continue;
    const said = LABELLED.exec(words)?.[1], found = said ? (ROOM.test(words) ? words.replace(/\s*:\s*/, " ") : said) : STREET.test(words) ? words.replace(/^at\s+/i, "") : "";
    if (found && oneLine(found).length <= LIMITS.where && !NOWHERE.test(found)) return { where: cleanWhere(found), rest: lines.filter((_, j) => j !== i).join("\n") };
  }
  return { where: "", rest: text };
}
