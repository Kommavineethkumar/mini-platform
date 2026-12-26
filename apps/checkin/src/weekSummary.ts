// "Sum up this week": one week's check-ins of a shared project as plain text to pass on. Pure: SummaryPage.tsx draws it.
//
// It is made from the check-ins alone and in their own words, by the same reading as the round-up (roundup.ts) and the list of what
// is in the way (openBlockers.ts): what was finished in the week, and what each person's latest check-in of that week says is coming
// up and in the way. A line that several people wrote stands once, with all their names. What its writer has cleared is left out.
import type { Health, Update } from "./core";
import { isAutomatic, parseCheckin, sameWords, SUMMARY_TITLE } from "./checkinBody";
import { goalLines, type Goal } from "./goals";
import type { Moment } from "./highlights";
import { openBlockers, type RoomEntry } from "./openBlockers";
import { blockersOf } from "./replies";
import { written } from "./round";
import { roundUp, roundUpOf, weekWords } from "./roundup";
import { weekStart } from "./weeks";
import type { Member } from "./whosin";

export interface SumLine { text: string; more: string[]; who: string[]; helpers: string[] }
export interface Summary {
  start: number; end: number; week: string; /** The week is over. */ over: boolean;
  /** The finished lines that somebody marked as a highlight. They stand here and not under `done` as well. */
  highlights: SumLine[]; done: SumLine[]; next: SumLine[]; blockers: SumLine[];
  /** Who thanked whom, and for what, a line each. */
  thanks: string[];
  /** How each goal somebody talked about or finished in the week moved. */
  goals: { text: string; more: string[] }[];
  /** Null while it is not certain who has not checked in. */
  missing: string[] | null;
  /** Check-ins it is made from, posts in another form that are not in it, and whether earlier ones of the week may not be loaded. */
  used: number; others: number; partial: boolean;
}
export interface SummaryInput {
  feed: readonly Update[]; back: number; /** Other days than that week (pageToShare.ts). */ days?: { start: number; end: number }; now: number; me: string;
  /** Who can add to the project. */
  people: readonly Member[] | null | undefined;
  entries: readonly RoomEntry[]; nameOf(id: string): string | undefined;
  /** What was marked and thanked for (highlights.ts), when it goes in. */
  good?: readonly Moment[];
  /** The project's goals (goals.ts), when they go in. */
  goals?: readonly Goal[];
  /** What is shown with the lines of check-ins of the week (shownWorkRules.ts), each with the line it is for. */
  shown?: readonly { said: number; line: string; name: string }[];
}

/** How many weeks before this one a week began. */
export const weeksBack = (start: number, now: number): number => Math.max(0, Math.round((weekStart(now) - weekStart(start)) / (7 * 86_400_000)));

/** The same words from two people stand once, with both names. */
function add(to: SumLine[], text: string, more: readonly string[], who: string, helpers: readonly string[] = []): void {
  const words = sameWords(text), line = to.find(l => sameWords(l.text) === words) ?? { text, more: [], who: [], helpers: [] };
  if (!to.includes(line)) to.push(line);
  if (!line.who.includes(who)) line.who.push(who);
  line.more.push(...more.filter(m => !line.more.some(x => sameWords(x) === sameWords(m))));
  line.helpers.push(...helpers.filter(h => !line.helpers.includes(h)));
}

export function summaryOf({ feed, back, days, now, me, people, entries, nameOf, good = [], goals = [], shown = [] }: SummaryInput): Summary {
  const own = feed.filter(u => !isAutomatic(u)), r = days ? roundUpOf(own, days, true) : roundUp(own, now, back, true), at = Math.min(now, r.end - 1);
  const done: SumLine[] = [], next: SumLine[] = [], blockers: SumLine[] = [];
  for (const p of r.people) {
    for (const l of p.lines.done) add(done, l.text, l.more, p.name);
    // What a later check-in of the week no longer has is not coming up any more.
    for (const l of p.lines.next) if (l.from === null) add(next, l.text, l.more, p.name);
  }
  for (const s of shown) {
    const line = s.name && s.said >= r.start && s.said < r.end ? done.find(l => sameWords(l.text) === sameWords(s.line)) : undefined;
    if (line && !line.more.includes(s.name)) line.more.push(s.name);
  }
  const upTo = feed.filter(u => u.createdAt < r.end), posts = new Map(upTo.map(u => [u.id, u]));
  for (const b of openBlockers(upTo, entries, me, nameOf, at).open) {
    const u = posts.get(b.updates[0] ?? "");
    if (u && u.createdAt >= r.start) add(blockers, b.text, blockersOf(u).find(x => x.words === b.words)?.more ?? [], b.name, b.helpers.map(h => h.name));
  }
  const kept = good.filter(m => m.said >= r.start && m.said < r.end), marked = new Set(kept.filter(m => m.words && m.marks.length).map(m => sameWords(m.line)));
  const isMarked = (l: SumLine) => marked.has(sameWords(l.text));
  const thanks = kept.flatMap(m => m.thanks.map(t => `${t.name} to ${m.who.name}${m.line ? `, for ${m.line}` : ""}${t.text ? `: “${t.text}”` : ""}`));
  const wrote = written(upTo, r.start), has = new Set(wrote.map(u => u.who)), took = new Set(written(feed, -Infinity).map(u => u.who));
  // Whoever runs the organisation can add to every project, so they are waited for only where they take part (dayStatus.ts).
  const waited = people?.filter(p => !p.admin || took.has(p.id)), sure = !r.partial && own.every(u => u.createdAt < r.start || u.createdAt >= r.end || !!(u.author as { id?: unknown } | undefined)?.id);
  return {
    start: r.start, end: r.end, week: weekWords(r, now), over: r.end <= now, highlights: done.filter(isMarked), done: done.filter(l => !isMarked(l)), next, blockers, thanks, goals: goalLines(goals, r.start, r.end, true),
    missing: waited && sure ? waited.filter(p => !has.has(p.id)).map(p => p.name).sort((a, b) => a.localeCompare(b)) : null,
    used: r.used.filter(u => parseCheckin(u.body)).length, others: r.others.length, partial: r.partial,
  };
}

export const summaryTitle = (s: Summary): string => `${SUMMARY_TITLE}${s.week}`;
const all = (names: readonly string[]): string => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** The text the person starts from. A part with nothing in it is left out. */
export function summaryText(s: Summary): string {
  const line = (l: SumLine): string[] => [`- ${l.text} (${all(l.who)})${l.helpers.length ? `. ${all(l.helpers)} ${l.helpers.length === 1 ? "is" : "are"} helping` : ""}`, ...l.more.map(m => `  - ${m}`)];
  const part = (title: string, lines: string[]): string[] => lines.length ? ["", title, ...lines] : [];
  return [summaryTitle(s),
    ...part("Goals", s.goals.flatMap(g => [`- ${g.text}`, ...g.more.map(m => `  - ${m}`)])), ...part("Highlights", s.highlights.flatMap(line)), ...part(s.highlights.length ? "Also completed" : "Completed", s.done.flatMap(line)), ...part("Up next", s.next.flatMap(line)), ...part("In the way", s.blockers.flatMap(line)), ...part("Thanks", s.thanks.map(t => `- ${t}`)),
    ...part(s.over ? "Did not check in" : "Not checked in yet", (s.missing ?? []).map(n => `- ${n}`))].join("\n");
}

/** What it is posted with to begin with: the least good of what people chose in their latest check-in of the week. */
export function summaryHealth(feed: readonly Update[], s: Pick<Summary, "start" | "end">): Health {
  const latest = [...new Map(written(feed, s.start).filter(u => u.createdAt < s.end).map(u => [u.who, u.health])).values()];
  return latest.includes("off_track") ? "off_track" : latest.includes("at_risk") ? "at_risk" : "on_track";
}

/** What to know before going by the text; empty when there is nothing to say. `way`: what was cleared and who helps could be read. */
export const summaryNotes = (s: Summary, way: boolean, people: boolean): string[] => [
  ...(s.partial ? ["Earlier check-ins of this week may be missing: only the most recent ones are loaded."] : []),
  ...(!way && s.blockers.length ? ["Who is helping and what was cleared could not be read."] : []),
  ...(people && !s.missing ? ["It is not certain who has not checked in, so nobody is listed."] : []),
  ...(s.others ? [`${s.others} ${s.others === 1 ? "update" : "updates"} in another form ${s.others === 1 ? "is" : "are"} not in it.`] : []),
];
