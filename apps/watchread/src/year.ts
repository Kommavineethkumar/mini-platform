// A year looked back on: how much, month by month, what was loved, and the few things worth telling about it. All of it is worked out
// from the titles and their days. Pure.
import { daysBetween, MONTHS, yearOf } from "./days";
import { type GoalStand, standsOf, type YearGoals } from "./goals";
import { finishedOn, kindsText, KIND_WORD, type Row, yearsOf } from "./rows";
import { fold, type Kind, KINDS } from "./title";

export interface Ending { row: Row; day: string }
export interface Month { /** 0 is January. */ index: number; name: string; /** What was finished in it, the first one first. */ endings: Ending[]; text: string }
/** One thing worth telling. `id`: the title it is about. */
export interface Fact { label: string; value: string; note?: string; id?: string }
export interface YearReview {
  year: number; count: number; text: string;
  /** How that is beside the year before, when there is one. */
  beside?: string;
  kinds: { kind: Kind; count: number }[];
  months: Month[]; loved: Row[]; facts: Fact[]; goals: GoalStand[];
}

const times = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** From this many on, somebody or somewhere stands out. */
const OFTEN = 2;

/** Who or what is there most often, with what was finished through it. The first by name when two are even. */
function most(rows: readonly Row[], what: "from" | "where"): { name: string; rows: Row[] } | undefined {
  const by = new Map<string, { name: string; rows: Row[] }>();
  for (const r of rows) { const name = r[what]; if (!name) continue; const there = by.get(fold(name)); if (there) there.rows.push(r); else by.set(fold(name), { name, rows: [r] }); }
  const [top] = [...by.values()].sort((a, b) => b.rows.length - a.rows.length || (fold(a.name) < fold(b.name) ? -1 : 1));
  return top && top.rows.length >= OFTEN ? top : undefined;
}

const daysText = (n: number): string => (n <= 1 ? "In one day" : `${n} days`);
const grouped = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

function factsOf(endings: readonly Ending[], months: readonly Month[], rows: readonly Row[], year: number): Fact[] {
  const facts: Fact[] = [], once = [...new Map(endings.map((e) => [e.row.id, e.row])).values()];
  const busiest = months.reduce<Month | undefined>((top, m) => (m.endings.length > (top?.endings.length ?? 0) ? m : top), undefined);
  if (busiest && busiest.endings.length >= OFTEN && endings.length > busiest.endings.length) facts.push({ label: "Busiest month", value: busiest.name, note: busiest.text });
  // Only what takes days can be quick or slow, and only its last time has the day it was begun.
  const took = once.filter((r) => r.began && r.ended && !r.stopped && yearOf(r.ended) === year && r.kind !== "film").map((r) => ({ row: r, days: daysBetween(r.began as string, r.ended as string) + 1 })).sort((a, b) => a.days - b.days);
  const [quick] = took, slow = took[took.length - 1];
  if (quick && slow && quick.days < slow.days) facts.push({ label: "Quickest", value: quick.row.name, note: daysText(quick.days), id: quick.row.id }, { label: "Took the longest", value: slow.row.name, note: daysText(slow.days), id: slow.row.id });
  const tips = most(once, "from"), loved = tips?.rows.filter((r) => r.verdict === "loved").length;
  if (tips) facts.push({ label: "Most tips from", value: tips.name, note: `${times(tips.rows.length, "title")}${loved ? `, ${loved} you loved` : ""}` });
  const place = most(once, "where");
  if (place) facts.push({ label: "Most often on", value: place.name, note: times(place.rows.length, "title") });
  const books = once.filter((r) => r.kind === "book" && r.pages), pages = books.reduce((n, r) => n + (r.pages ?? 0), 0);
  if (pages) facts.push({ label: "Pages read", value: grouped(pages), note: `In ${times(books.length, "book")}` });
  // How often it was finished by the end of this year: one that was new then is not told as seen before because of a later time.
  const soFar = (r: Row): number => finishedOn(r).filter((d) => yearOf(d) <= year).length, again = once.filter((r) => soFar(r) > 1), [first] = again;
  if (first) facts.push(again.length === 1 ? { label: "Not for the first time", value: first.name, note: `Finished ${times(soFar(first), "time")}`, id: first.id } : { label: "Not for the first time", value: times(again.length, "title"), note: again.slice(0, 2).map((r) => r.name).join(", ") });
  const stopped = rows.filter((r) => r.stopped && r.ended && yearOf(r.ended) === year).length;
  if (stopped) facts.push({ label: "Stopped halfway", value: times(stopped, "title") });
  return facts;
}

export function yearReview(rows: readonly Row[], year: number, goals: YearGoals | undefined, today: string): YearReview {
  const endings = rows.flatMap((row) => finishedOn(row).filter((d) => yearOf(d) === year).map((day) => ({ row, day }))).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.row.id < b.row.id ? -1 : 1));
  const months = MONTHS.map((name, index): Month => { const of = endings.filter((e) => Number(e.day.slice(5, 7)) === index + 1); return { index, name, endings: of, text: kindsText(of.map((e) => e.row.kind)) }; });
  const was = yearsOf(rows).find((y) => y.year === year - 1)?.count, more = endings.length - (was ?? 0);
  // A year that still goes on is not held against a whole one until it is past it.
  const beside = !was || !endings.length ? undefined : more > 0 ? `${more} more than in ${year - 1}` : more === 0 ? `As many as in ${year - 1}` : year < yearOf(today) ? `${-more} fewer than in ${year - 1}` : `${was} in ${year - 1}`;
  const kinds = KINDS.flatMap((kind) => { const count = endings.filter((e) => e.row.kind === kind).length; return count ? [{ kind, count }] : []; });
  return {
    year, count: endings.length, text: kindsText(endings.map((e) => e.row.kind)), ...(beside ? { beside } : {}), kinds, months,
    loved: [...new Set(endings.map((e) => e.row))].filter((r) => r.verdict === "loved"), facts: factsOf(endings, months, rows, year), goals: standsOf(goals, rows, year, today),
  };
}

/** The years there is something to say about, the latest first. This one is always among them, and the next one once it has a goal. */
export const reviewYears = (rows: readonly Row[], goals: Record<string, YearGoals>, today: string): number[] =>
  [...new Set([yearOf(today), ...yearsOf(rows).map((y) => y.year), ...Object.keys(goals).map(Number)])].filter((y) => y <= yearOf(today) + (goals[y] ? 1 : 0)).sort((a, b) => b - a);

/** The year as text to send to someone. Who told of a title, and what is in the notes, stays here. */
export function yearText(r: YearReview): string {
  const parts = [
    [`${r.year}: ${r.count ? r.text : "nothing finished yet"}`],
    r.loved.length ? ["Loved", ...r.loved.map((x) => `- ${x.name}${x.by ? `, ${x.by}` : ""}`)] : [],
    ...r.months.filter((m) => m.endings.length).map((m) => [m.name, ...m.endings.map(({ row }) => `- ${row.name} (${KIND_WORD[row.kind].one.toLowerCase()})`)]),
  ];
  return parts.filter((p) => p.length).map((p) => p.join("\n")).join("\n\n");
}
