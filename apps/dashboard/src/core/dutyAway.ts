// A duty and the days its person is away: which days of the turn now, or of the next one, nobody has, who could take them, and the
// words. Pure. The days away are what Schedule shows this reader (core/duties.ts, `awayDays`), and none of that is ever written: the
// room only holds who covers which day (`days.<key>`). ui/Duties.tsx draws it.
import { dayNumber } from "./dates";
import { awayUntil, dayIn, dayText, dayWord, isWorkday, onlyOne, type AwaySpan, type Covered, type Duty, type Person, type Turn } from "./duties";

/** Days of one turn on which whoever has them is away. */
export interface Gap {
  turn: Turn;
  /** It is the turn after this one. */
  next: boolean;
  /** Who has these days as it stands: the one whose turn it is, or somebody who covered and is away too now. */
  who: Person;
  days: string[];
  /** Nothing that is left of the turn is theirs to do: it is handed over as one. */
  whole: boolean;
  /** "until Wednesday", when they are away now and for the rest of it. */
  until: string;
  /** Who covers for them, as Schedule says it, or nothing. */
  cover: string;
}
const num = (day: string): number => dayNumber(day) ?? 0;
/** Who has a day of a turn. */
export const whoOn = (d: Duty, t: Turn, day: string): Person => d.covered.find((c) => c.start === t.start && c.days.includes(day))?.who ?? t.who;

/** The first days of this turn that nobody has, or null. `away`: when somebody is away, nothing where that is not known. */
export function gapIn(d: Duty, t: Turn, away: (p: Person) => readonly AwaySpan[], now: number): Gap | null {
  const today = dayIn(d.zone, now), left: { n: number; day: string; who: Person; span: AwaySpan | undefined }[] = [];
  for (let n = Math.max(num(t.start), today); n < num(t.end); n++) {
    const day = dayText(n), who = whoOn(d, t, day);
    left.push({ n, day, who, span: away(who).find((a) => a.from <= n && n <= a.to) });
  }
  const first = left.find((x) => x.span);
  if (!first?.span) return null;
  const work = left.filter((x) => isWorkday(x.n)), whole = (work.length ? work : left).every((x) => x.span && x.who.id === t.who.id);
  const mine = left.filter((x) => x.span && x.who.id === first.who.id && (whole || x.span === first.span));
  return { turn: t, next: t.start !== d.turn.start, who: first.who, days: mine.map((x) => x.day), whole, until: whole && first.n === today ? awayUntil(first.span, now) : "", cover: first.span.cover };
}

/** Who to suggest: exactly whom they named in Schedule, else whoever comes next. Never somebody who is away then too, or has left. */
export function helperFor(d: Duty, g: Gap, o: { away: (p: Person) => readonly AwaySpan[]; left: (p: Person) => boolean; team: readonly Person[] | null; known: readonly Person[] }): Person | null {
  const at = d.people.findIndex((p) => p.id === g.turn.by.id), named = g.cover ? onlyOne(g.cover, o.team, o.known) : null;
  return [named, ...d.people.slice(at + 1), ...d.people].find((p) => p && canHelp(p, g, o)) ?? null;
}
export const canHelp = (p: Person, g: Gap, o: { away: (p: Person) => readonly AwaySpan[]; left: (p: Person) => boolean }): boolean =>
  p.id !== g.who.id && !o.left(p) && !g.days.some((day) => o.away(p).some((a) => a.from <= num(day) && num(day) <= a.to));

/** What is still to come of the days that are covered, without those the line itself tells (whoever has it today). */
export function coveredAhead(d: Duty, now: number): Covered[] {
  const today = dayText(dayIn(d.zone, now)), told = (day: string) => d.has !== d.turn && day >= d.has.start && day < d.has.end;
  return d.covered.flatMap((c) => { const days = c.days.filter((day) => day >= today && !told(day)); return days.length && c.start <= d.next.start ? [{ ...c, days }] : []; });
}

// ---------------------------------------------------------------- words

/** "today", "Thursday and Friday", "from Thursday to Sunday", "Mon 26 Jan": days of the calendar, the same for every reader. */
export function daysWords(days: readonly string[], now: number): string {
  const runs: number[][] = [];
  for (const n of days.map(num).sort((a, b) => a - b)) { const run = runs[runs.length - 1]; if (run && run[run.length - 1] === n - 1) run.push(n); else runs.push([n]); }
  const said = runs.flatMap((r) => (r.length > 2 ? [`from ${dayWord(r[0] ?? 0, now)} to ${dayWord(r[r.length - 1] ?? 0, now)}`] : r.map((n) => dayWord(n, now))));
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0] ?? "";
}
/** "Asha is away Thursday and Friday." */
export function gapWords(g: Gap, me: string | undefined, now: number): string {
  return `${g.who.id === me ? "You are" : `${g.who.name} is`} away ${g.until || daysWords(g.days, now)}${g.next ? ", in the next turn" : ""}.`;
}
/** "Ben covers Thursday and Friday." */
export function coveredWords(d: Duty, c: Covered, me: string | undefined, now: number): string {
  const when = `${daysWords(c.days, now)}${c.start !== d.turn.start ? ", in the next turn" : ""}`;
  return c.for.id === me ? `${c.who.name} covers for you ${when}.` : `${c.who.id === me ? "You cover" : `${c.who.name} covers`} ${when}.`;
}
/** How long after its last day a cover is still told to the person who was away. Shorter than days are kept, so none comes back half. */
const TOLD_DAYS = 14;
/** What is covered for this person, or by them: still to come, or just over. */
export const coveredFor = (d: Duty, me: string | undefined, now: number): Covered[] => {
  const since = dayText(dayIn(d.zone, now) - TOLD_DAYS);
  return d.covered.filter((c) => (c.for.id === me || c.who.id === me) && (c.days[c.days.length - 1] ?? "") >= since);
};
/** One covered stretch, short: what is remembered of it. */
export const coveredMark = (c: Covered): string => `${c.days[0] ?? ""}x${c.days.length}:${c.who.id.slice(0, 40)}`;
/** Said once to somebody it is about, while they look. */
export const coveredSaid = (d: Duty, c: Covered, me: string | undefined, now: number): string => `${d.title}: ${c.who.id === me ? `you cover for ${c.for.name}` : `${c.who.name} covers for you`} ${daysWords(c.days, now)}.`;
