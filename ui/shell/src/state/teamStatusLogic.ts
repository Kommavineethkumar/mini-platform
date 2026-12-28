// The shell's side of "How things are with you", as pure functions (docs/design/collaboration-framework.md, "Status"): the ready ones
// and the words for one. What an entry may say and whose it is, is read with `@mini/types/teamStatus`, as an agent's tools read it.
// `teamStatus.ts` feeds these.
import { dayAfter, dayOf, dayStart, type Cover, type End } from "@mini/types/teamStatus";
import { dateWords } from "./dateWords";

export { FAR_MS, STATUS_MAX, cleanStatus, dayAfter, dayOf, dayStart, endOn, isOver, parseStatus, statusEntryId, statusValue, type Cover, type End, type TeamStatus } from "@mini/types/teamStatus";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** It says they are away: it ends as a day begins. An hour in a meeting is not being away, and "until I clear it" may be anything. */
export const isAway = (s: End): boolean => s.day !== undefined;

// ------------------------------------------------------------------ setting one

export const inAnHour = (now: number): End => ({ until: now + HOUR });
const onDay = (day: string): End => ({ until: dayStart(day) ?? undefined, day });
export const tomorrow = (now: number): End => onDay(dayAfter(now, 1));
/** The next Monday that is not today. */
export const monday = (now: number): End => onDay(dayAfter(now, ((8 - new Date(now).getDay()) % 7) || 7));

/** Ready ones, each with the end that goes with it. */
export const READY: readonly { text: string; end: (now: number) => End; ends: string }[] = [
  { text: "In a meeting", end: inAnHour, ends: "for an hour" },
  { text: "Heads down", end: inAnHour, ends: "for an hour" },
  { text: "Out today", end: tomorrow, ends: "until tomorrow" },
  { text: "Back on Monday", end: monday, ends: "until Monday" },
];

// ------------------------------------------------------------------ words

const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
const weekday = dateWords({ weekday: "long" });
const date = dateWords({ day: "numeric", month: "long" });
const dateAndYear = dateWords({ day: "numeric", month: "long", year: "numeric" });

const dayWords = (start: number, now: number): string => {
  const day = dayOf(start);
  if (day === dayAfter(now, 1)) return "tomorrow";
  if (day <= dayAfter(now, 6)) return weekday(start);
  return new Date(start).getFullYear() === new Date(now).getFullYear() ? date(start) : dateAndYear(start);
};

/** "until 15:00", "until tomorrow", "until Monday", "until 4 January"; "" with no end, or when the text says that day itself. */
export function untilWords(s: { text: string } & End, now: number): string {
  if (s.until === undefined) return "";
  const start = dayStart(s.day);
  // A day that has begun here ends later today, where the person is: then the hour says it.
  if (start !== null && dayOf(start) > dayOf(now)) {
    const words = dayWords(start, now), text = s.text.toLowerCase();
    if ([words, weekday(start), ...(words === "tomorrow" ? ["today"] : [])].some((w) => text.includes(w.toLowerCase()))) return "";
    return `until ${words}`;
  }
  return s.until - now < DAY / 2 || dayOf(s.until) === dayOf(now) ? `until ${clock(s.until)}` : `until ${dayWords(s.until, now)}`;
}

type Words = { text: string; via?: string; cover?: Pick<Cover, "name"> } & End;
/** "In a meeting, until 15:00", through what it was said when an agent did, and who covers: "Away, until Monday. Ben covers". */
export const statusWords = (s: Words, now: number): string => { const said = [s.text, untilWords(s, now), s.via ? `via ${s.via}` : ""].filter(Boolean).join(", "); return s.cover ? `${said}. ${s.cover.name} covers` : said; };
/** Beside a choice that is about a teammate: "Leo says: Back on Monday". Their words, marked as theirs. */
export const statusSays = (name: string, s: Words, now: number): string => `${name} says: ${statusWords(s, now)}`;

/** The other workspaces a status is told to: "Research", or how many. */
export const othersWords = (others: readonly string[], org: string | undefined): string => (others.length > 1 ? `${others.length} other workspaces${org ? ` of ${org}` : ""}` : others[0] ?? "");
/** Who hears a status, as a sentence. `others`: the names of the other workspaces it goes to. */
export function whoSees(place: string, others: readonly string[], org: string | undefined): string {
  const also = othersWords(others, org);
  return `Everyone in ${place}${also && ` and ${also}`} sees this, also while you are away.`;
}
