// What teammates say of themselves ("Back on Monday") where the Portal shows and picks people (docs/design/collaboration-framework.md,
// "Status"). The shell keeps one room of statuses in each workspace; here they become one status a person, over the workspaces the
// reader is in. Pure: useStatuses.ts reads, sections/StatusSays.tsx draws, and nothing here writes one.
//
// A teammate's Mini wrote the entries. `parseStatus` checks each and drops one that somebody else wrote. The name of who covers comes
// from the Portal's people, never from the entry. The words are the shell's (ui/shell/src/state/teamStatusLogic.ts).
import { parseCoreDoc } from "@mini/types/coreRoom";
import { dayAfter, dayOf, dayStart, isOver, parseStatus, type End, type TeamStatus } from "@mini/types/teamStatus";
import type { MeWorkspace } from "./types";
import { bare } from "./util";

/** The most workspaces read. A person's status goes to no more than this either. */
export const STATUS_PLACES = 12;
const HALF_DAY = 12 * 3_600_000;

/** `place`: the workspace it was read in, which is whose work a cover is about. */
export interface Status extends TeamStatus { place: string }

/** The workspaces the reader is a member of, the one in front first. An admin sees more of them and is not in those. */
export function statusPlaces(workspaces: readonly Pick<MeWorkspace, "id" | "role">[], front = ""): string[] {
  const ids = [...new Set(workspaces.filter((w) => !!w.role).map((w) => bare(w.id)))], first = bare(front);
  return (ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids).slice(0, STATUS_PLACES);
}

/** The statuses in a room, as the Portal answered it. */
export const statusesIn = (raw: unknown, place: string, now: number): Status[] =>
  parseCoreDoc(raw).entries.flatMap((e) => { const s = parseStatus(e, now); return s ? [{ ...s, place }] : []; });

/**
 * One status a person, the one they said last. The same one stands in all their workspaces, and only where the work is does it say who
 * covers, so that copy goes before the others. One that is over still counts here: an older one that was left somewhere is not true again.
 */
export function newestStatuses(all: readonly Status[]): Map<string, Status> {
  const by = new Map<string, Status>();
  for (const s of all) {
    const was = by.get(s.who);
    if (!was || s.at > was.at || (s.at === was.at && !!s.cover && !was.cover)) by.set(s.who, s);
  }
  return by;
}

/** Those of these people that count now. */
export const statusesOf = (all: ReadonlyMap<string, Status> | undefined, who: readonly string[], now: number): Map<string, Status> =>
  new Map(who.flatMap((id) => { const s = all?.get(bare(id)); return s && !isOver(s, now) ? [[bare(id), s] as const] : []; }));

// ---------------------------------------------------------------- words

const words = (o: Intl.DateTimeFormatOptions) => { let f: Intl.DateTimeFormat | undefined; return (ms: number): string => { f ??= new Intl.DateTimeFormat(undefined, o); return f.format(ms); }; };
const clock = words({ hour: "numeric", minute: "2-digit" });
const weekday = words({ weekday: "long" });
const date = words({ day: "numeric", month: "long" });
const dateAndYear = words({ day: "numeric", month: "long", year: "numeric" });

function dayWords(start: number, now: number): string {
  const day = dayOf(start);
  if (day === dayAfter(now, 1)) return "tomorrow";
  if (day <= dayAfter(now, 6)) return weekday(start);
  return new Date(start).getFullYear() === new Date(now).getFullYear() ? date(start) : dateAndYear(start);
}

/** "until 15:00", "until tomorrow", "until Monday", "until 4 January"; "" with no end, or when the text says that day itself. */
export function untilWords(s: { text: string } & End, now: number): string {
  if (s.until === undefined) return "";
  const start = dayStart(s.day);
  // A day that has begun here ends later today, where the person is: then the hour says it.
  if (start !== null && dayOf(start) > dayOf(now)) {
    const said = dayWords(start, now), text = s.text.toLowerCase();
    return [said, weekday(start), ...(said === "tomorrow" ? ["today"] : [])].some((w) => text.includes(w.toLowerCase())) ? "" : `until ${said}`;
  }
  return s.until - now < HALF_DAY || dayOf(s.until) === dayOf(now) ? `until ${clock(s.until)}` : `until ${dayWords(s.until, now)}`;
}

/** "Out, until Monday", and through what it was said when an agent did. */
export const statusLine = (s: Pick<Status, "text" | "via"> & End, now: number): string =>
  [s.text, untilWords(s, now), s.via ? `via ${s.via}` : ""].filter(Boolean).join(", ");

/** "Ben says: Back on Monday." Their words, marked as theirs; about the reader it says who sees it. */
export function saysWords(name: string, s: Pick<Status, "text" | "via"> & End, now: number, self = false): string {
  const line = `${self ? "Your team sees" : `${name} says`}: ${statusLine(s, now)}`;
  return /[.!?…]$/.test(line) ? line : `${line}.`;
}

interface Named { userId: string; name: string; email?: string; status?: string }
export interface Covers { id: string; name: string }
/**
 * Who looks after their work until then. Nobody when the one they named is not among these people any more, or when the choice is about
 * another workspace (`place`), whose work was not handed to anyone. The reader (`me`) is there, whatever the list says.
 */
export function coverOf(s: Status, me: string, people: () => readonly Named[] | undefined, place?: string): Covers | null {
  const id = s.cover?.id;
  if (!id || (place && bare(place) !== s.place)) return null;
  if (id === me) return { id, name: "You" };
  const p = people()?.find((x) => bare(x.userId) === id && (x.status ?? "active") === "active"), name = p?.name || p?.email;
  return name ? { id, name } : null;
}
/** What follows the name of who covers: " looks after their work until then." */
export const coverWords = (s: End, reader: "covers" | "away" | "other"): string =>
  ` ${reader === "covers" ? "look" : "looks"} after ${reader === "away" ? "your" : "their"} work${s.until === undefined ? "" : " until then"}.`;
