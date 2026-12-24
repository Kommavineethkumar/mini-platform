// What has to be done before a trip that is neither a booking nor a thing to pack: a visa, the neighbour, foreign money. On a shared trip
// one person does it (`who`), nobody does yet, or everyone who goes does it for themselves (`all`), each with a tick of their own (`did`). Pure.
import { line, LINE_MAX, parseDay, plural, problem, type Teammate, type Todo, type TripTeam } from "./core";
import { addDays, dateText, dayName, dayOf, daysBetween, dayTitle, isDay, MONTHS } from "./days";

/** The people as this needs them. Left out: a trip of one's own. */
type Team = Pick<TripTeam, "self" | "going"> | undefined;
/** As the view and the Agent get it. People are named by their ids among the trip's people. */
export interface TodoOut {
  id: string; text: string;
  /** Do it by this day. */
  day?: string;
  done: boolean;
  /** On a shared trip: who does it. Left out with `everyone` too: nobody yet. */
  who?: string;
  /** On a shared trip, when everyone who goes does it for themselves: who has, and who has not yet. */
  everyone?: { did: string[]; left: string[] };
}

export function withTodo(base: Todo, f: { text?: unknown; day?: unknown }): Todo {
  const next: Todo = { ...base };
  if (f.text !== undefined) next.text = line(f.text, LINE_MAX, "A thing to do");
  if (!next.text) throw problem("Say what has to be done, like “Renew my passport”.");
  if (f.day !== undefined) { const day = parseDay(f.day, "The day"); if (day) next.day = day; else delete next.day; }
  return next;
}
/** Who does it: one person, everyone for themselves, or nobody yet. Only `instead` takes it from somebody else. What was done starts over. */
export function withDoer(t: Todo, to: Teammate | "everyone" | null, self: string, instead = false): Todo {
  const { who, all, done: _done, did: _did, ...rest } = t;
  if (to === "everyone" ? all : to ? who?.id === to.id : !who && !all) return t;
  if (who && who.id !== self && !instead) throw problem(`${who.name} does it already.`, "conflict");
  return to === "everyone" ? { ...rest, all: true } : to ? { ...rest, who: { id: to.id, name: to.name } } : rest;
}
/** Done, or not after all. Only who does a thing says so; whoever did what nobody had taken is who does it. */
export function withDone(t: Todo, done: boolean, self: Teammate | undefined): Todo {
  const { done: was, ...rest } = t;
  if (!!was === done) return t;
  if (self && t.who && t.who.id !== self.id) throw problem(`${t.who.name} does it now.`, "conflict");
  if (self && t.all) throw problem("Everyone does this for themselves.", "conflict");
  return done ? { ...rest, done: true, ...(self ? { who: { id: self.id, name: self.name } } : {}) } : rest;
}

const didIt = (t: Todo, id: string): boolean => !!t.did?.some((p) => p.id === id);
/** Whether this person's part of it is done. */
export const doneFor = (t: Todo, self: string | undefined): boolean => (t.all && self ? didIt(t, self) : !!t.done);
/** Whether the person is the one to do it, and has not yet. */
export function isMine(t: Todo, team: Team): boolean {
  if (doneFor(t, team?.self.id)) return false;
  return !team || (t.all ? team.going.some((p) => p.id === team.self.id) : t.who?.id === team.self.id);
}
/** What this person has to think of: their own and, when they go, what nobody does yet. */
export const leftToDo = (all: readonly Todo[], team: Team): Todo[] => all.filter((t) => isMine(t, team) || (!!team && !t.who && !t.all && !t.done && team.going.some((p) => p.id === team.self.id)));
/** "1 thing to do before you go" */
export const toDoText = (n: number): string => `${n} ${n === 1 ? "thing" : "things"} to do before you go`;

/** What has a day comes first, by that day; the rest in the order it was added. */
export const byDue = (a: Pick<Todo, "id" | "day">, b: Pick<Todo, "id" | "day">): number => (`${a.day ?? "9999"} ${a.id}` < `${b.day ?? "9999"} ${b.id}` ? -1 : 1);
export function todoOut({ id, text, day, done, who, all, did }: Todo, team: Team): TodoOut {
  const base = { id, text, ...(day ? { day } : {}) };
  if (!team) return { ...base, done: !!done };
  if (!all) return { ...base, done: !!done, ...(who ? { who: who.id } : {}) };
  const has = new Set(did?.map((p) => p.id)), everyone = { did: team.going.filter((p) => has.has(p.id)).map((p) => p.id), left: team.going.filter((p) => !has.has(p.id)).map((p) => p.id) };
  return { ...base, done: everyone.did.length > 0 && !everyone.left.length, everyone };
}

// ---------------------------------------------------------------- when it is due

/** Something for the morning reminder to count. `nobody`: on a shared trip, nobody does it yet. */
export interface Due { day: string; nobody?: true }
/** What of it the reminder speaks of: due tomorrow or today, and once more the day after. */
export const dueNear = (all: readonly Todo[], team: Team, today: string): Due[] =>
  leftToDo(all, team).flatMap(({ day, who, all: each }) => (day && Math.abs(daysBetween(today, day)) <= 1 ? [{ day, ...(team && !who && !each ? { nobody: true as const } : {}) }] : []));

/** "1 thing to do before you go is due today and nobody does it yet. 2 more are due by tomorrow". Others can see the reminder, so it says no
 *  more than how many. Empty when there is none. */
export function dueText(all: readonly Due[], today: string): string {
  const days = all.map((d) => d.day).sort(), first = days[0], last = days[days.length - 1];
  if (!first || !last) return "";
  const now = all.filter((d) => d.day === first), n = now.length, more = all.length - n;
  const due = (many: number, day: string, by = ""): string => (day < today ? `${many === 1 ? "was" : "were"} due yesterday` : `${many === 1 ? "is" : "are"} due ${by}${day === today ? "today" : "tomorrow"}`);
  const others = more && `${more} more ${due(more, last, days[n] === last ? "" : "by ")}`;
  return [`${toDoText(n)} ${due(n, first)}${now.every((d) => d.nobody) ? ` and nobody does ${n === 1 ? "it" : "them"} yet` : ""}`, others].filter(Boolean).join(". ");
}

/** What is left to do, `all` in the order of `byDue`, on one line of the widget and the launcher. What is due by now is named, and `urgent`. */
export function toDoLine(all: readonly Todo[], today: string): { title: string; about: string[]; urgent: boolean } | null {
  const [first] = all;
  if (!first) return null;
  if (!first.day || first.day > today) return { title: "To do before you go", about: [plural(all.length, "thing")], urgent: false };
  return { title: first.text, about: [first.day < today ? `Was due ${dateText(first.day, today)}` : "Due today", ...(all.length > 1 ? [`${plural(all.length - 1, "more thing")} to do`] : [])], urgent: true };
}

// ---------------------------------------------------------------- a day in the words

const MONTH = `(${MONTHS.map((m) => (m.length > 3 ? `${m.slice(0, 3)}${m === "September" ? "t?" : ""}|${m}` : m)).join("|")})\\.?`, YEAR = "(?:,?\\s+(20\\d\\d))?", DATE = "(\\d{1,2})(?:st|nd|rd|th)?";
const DAY_FIRST = new RegExp(`^(?:the\\s+)?${DATE}\\s*(?:of\\s+)?${MONTH}${YEAR}$`, "i"), MONTH_FIRST = new RegExp(`^${MONTH}\\s+${DATE}${YEAR}$`, "i");
const WEEKDAY = /^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)$/i;

const isOn = (day: string, weekday: string): boolean => dayName(day).toLowerCase().startsWith(weekday.slice(0, 3));
/** The day these words say, or undefined when that is not clear. Without a year it is the next one there is, and not after the trip. */
function saidDay(words: string, today: string, last: string | undefined): string | undefined {
  const low = words.toLowerCase();
  if (low === "today") return today;
  if (low === "tomorrow") return addDays(today, 1);
  if (isDay(words)) return words;
  // The day it is today can also mean the one in a week, and "sun" the one in the sky.
  if (WEEKDAY.test(words)) return low === "sun" ? undefined : [1, 2, 3, 4, 5, 6].map((n) => addDays(today, n)).find((d) => isOn(d, low));
  // "Mon 3 May", when 3 May is a Monday.
  const [, on, rest] = /^([a-z]+),?\s+(.+)$/i.exec(words) ?? [];
  if (on && rest && WEEKDAY.test(on)) { const d = saidDay(rest, today, last); return d && isOn(d, on.toLowerCase()) ? d : undefined; }
  const a = DAY_FIRST.exec(words), b = a ? null : MONTH_FIRST.exec(words), [date, month, year] = a ? [a[1], a[2], a[3]] : b ? [b[2], b[1], b[3]] : [];
  if (!date || !month) return undefined;
  const m = MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === month.slice(0, 3).toLowerCase()) + 1, inYear = (y: number) => dayOf(y, m, Number(date)) ?? undefined;
  if (year) return inYear(Number(year));
  const y = Number(today.slice(0, 4)), next = [inYear(y), inYear(y + 1)].find((d) => d && d >= today);
  return next && last && next > last ? undefined : next;
}
/** "Drop by Mon 3 May" is a visit, not a last day. */
const VISIT = /(^|\s)(drop|stop|come|pop|swing|call|go|pass|run)$/i;
/** One typed line as something to do: "Get a visa by 3 May" is due on 3 May, "before Friday" on the Thursday. What is not clearly a day that is
 *  still to come stays in the words. `last`: the trip's last day. */
export function parseTodoLine(typed: string, today: string, last?: string): { text: string; day?: string } {
  const s = typed.trim(), m = s.length > LINE_MAX ? null : /^(.*[^\s,;:–—-])[\s,;:–—-]*\s(by|before)\s+(\S.*?)\.?$/i.exec(s), said = m?.[3] && !VISIT.test(m[1] ?? "") ? saidDay(m[3], today, last) : undefined;
  if (!m?.[1] || !said) return { text: s };
  const day = m[2]?.toLowerCase() === "before" ? addDays(said, -1) : said;
  return day < today ? { text: s } : { text: m[1], day };
}
/** "By Mon 3 May": the day that was read in the line, to see before it is added. */
/** What a line about one needs to know. */
export type Dated = Pick<Todo, "text" | "day">;
export const dayRead = (day: string | undefined, today: string): string => (day ? `By ${dayTitle(day).slice(0, 4)}${dateText(day, today)}` : "");
