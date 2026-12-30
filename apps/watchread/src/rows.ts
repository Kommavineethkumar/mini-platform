// A title as every place shows it, and the lists made of them: what is found, what can be chosen by, what a year held. Pure.
import { addDays, dateText, daysBetween, LAST_WEEKS, lastText, outText, shortDate, yearOf } from "./days";
import { leftText } from "./progress";
import { understand } from "./understand";
import { compareNames, fold, goesBack, type Kind, KINDS, type Length, type State, notOut, STATES, type Title, type Verdict } from "./title";

export const KIND_WORD: Record<Kind, { one: string; many: string }> = {
  film: { one: "Film", many: "Films" }, series: { one: "Series", many: "Series" }, book: { one: "Book", many: "Books" }, podcast: { one: "Podcast", many: "Podcasts" }, game: { one: "Game", many: "Games" },
};
export const KIND_ICON = { film: "play", series: "laptop", book: "book", podcast: "mic", game: "puzzle" } as const satisfies Record<Kind, string>;
export const STATE_WORD: Record<State, string> = { waiting: "To watch or read", underway: "Under way", finished: "Finished" };
export const LENGTH_WORD: Record<Length, string> = { short: "Short", evening: "An evening", long: "Long" };
export const VERDICT_WORD: Record<Verdict, string> = { loved: "Loved it", fine: "Fine", notForMe: "Not for me" };

const small = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`;
const DOT = " · ";

/** Where the person is: "Season 2, episode 4 of 10", "Chapter 7", "Page 143 of 412". */
export function atText(t: Partial<Pick<Title, "season" | "episode" | "episodes" | "chapter" | "chapters" | "page" | "pages">>): string | undefined {
  const of = (n: number | undefined) => (n ? ` of ${n}` : "");
  if (t.season) return `Season ${t.season}${t.episode ? `, episode ${t.episode}${of(t.episodes)}` : ""}`;
  if (t.episode) return `Episode ${t.episode}${of(t.episodes)}`;
  if (t.chapter) return `Chapter ${t.chapter}${of(t.chapters)}`;
  return t.page ? `Page ${t.page}${of(t.pages)}` : undefined;
}

export interface Row extends Omit<Title, "v" | "in"> {
  /** Where the person is, in words. */
  at?: string;
  /** How much is left, in words, when it is under way and its end is known: "6 episodes left". */
  left?: string;
  /** It waits and is not out yet. */
  soon?: true;
  /** It is still to do, and its last day is near: a library book, or a film that leaves the service. */
  hurry?: true;
  /** It is finished, and still to be given back. */
  back?: true;
  /** What is worth knowing beside the title now: "Film · 2023 · MUBI · from Ravi", "Book · by Susanna Clarke", "Season 2, episode 4 · Disney+", "Book · 12 Mar · Loved it". */
  line: string;
}

/** The day something was finished, or left halfway, as a row says it. */
const endText = (t: Pick<Title, "ended" | "stopped">, today: string): string => (!t.ended ? (t.stopped ? "stopped halfway" : "") : `${t.stopped ? "stopped " : ""}${dateText(t.ended, today)}`);

export function rowOf(t: Title, today: string): Row {
  const { v: _v, in: _in, ...plain } = t, at = atText(t), left = t.state === "underway" ? leftText(t) : undefined, kind = KIND_WORD[t.kind].one, from = t.from && `from ${t.from}`, by = t.by && `by ${t.by}`;
  const out = t.state === "waiting" && t.out ? outText(t.out, today) : "", soon = notOut(t, today), hand = goesBack(t), days = t.until ? daysBetween(today, t.until) : Number.POSITIVE_INFINITY;
  const until = t.until && (t.state !== "finished" || hand) ? lastText(t.until, today, hand) : "", hurry = t.state !== "finished" && !soon && days <= LAST_WEEKS && (hand || days >= 0), back = t.state === "finished" && !!until;
  const facts = t.state === "waiting" ? [kind, until, by, out, at && small(at), !out && t.year, t.where, from, t.length && small(LENGTH_WORD[t.length])]
    : t.state === "underway" ? [...(at ? [at] : [kind, t.began && `started ${dateText(t.began, today)}`]), until, t.where]
    : [kind, until, endText(t, today), t.verdict && VERDICT_WORD[t.verdict]];
  return { ...plain, ...(at ? { at } : {}), ...(left ? { left } : {}), ...(soon ? { soon: true as const } : {}), ...(hurry ? { hurry: true as const } : {}), ...(back ? { back: true as const } : {}), line: facts.filter(Boolean).join(DOT) };
}

// ---------------------------------------------------------------- finding and choosing

export interface Wanted { query?: string | undefined; state?: State | undefined; kind?: Kind | undefined; length?: Length | undefined; where?: string | undefined; from?: string | undefined; year?: number | undefined; verdict?: Verdict | undefined; /** Only what is not out yet. */ soon?: boolean | undefined; /** Only what is on this list of the person's own. */ list?: string | undefined }

/** The titles that hold every word of the query and fit whatever else was chosen. */
export function search<T extends Row>(rows: readonly T[], w: Wanted): T[] {
  const words = fold(w.query ?? "").split(/\s+/).filter(Boolean), where = fold(w.where?.trim() ?? ""), from = fold(w.from?.trim() ?? ""), list = fold(w.list?.trim() ?? "");
  return rows.filter((r) => {
    if ((w.state && r.state !== w.state) || (w.kind && r.kind !== w.kind) || (w.length && r.length !== w.length) || (w.verdict && r.verdict !== w.verdict) || (w.soon && !r.soon) || (list && !onList(r, list))) return false;
    if ((where && fold(r.where ?? "") !== where) || (from && fold(r.from ?? "") !== from) || (w.year && !yearsIn(r).includes(w.year))) return false;
    if (!words.length) return true;
    const all = fold([r.name, r.by, r.from, r.where, r.year, KIND_WORD[r.kind].one, ...(r.lists ?? []), r.notes].filter(Boolean).join("\n"));
    return words.every((word) => all.includes(word));
  });
}

/** The words of the notes around what was looked for, when nothing else about the title says why it was found. */
export function foundInNotes(r: Row, query: string): string | undefined {
  const rest = fold([r.name, r.by, r.from, r.where, r.year, KIND_WORD[r.kind].one].filter(Boolean).join("\n")), said = (r.notes ?? "").replace(/https?:\/\/\S+/gi, " "), tidy = (t: string) => t.replace(/\s+/g, " ").trim();
  const word = fold(query).split(/\s+/).find((w) => w && !rest.includes(w)), notes = tidy(word && fold(said).includes(word) ? said : r.notes ?? ""), at = word ? fold(notes).indexOf(word) : -1;
  if (at < 0) return undefined;
  const from = at < 24 ? 0 : notes.lastIndexOf(" ", at - 12) + 1;
  return `${from ? "…" : ""}${notes.slice(from, from + 120)}${notes.length > from + 120 ? "…" : ""}`;
}
/** The web addresses in the notes, each once, with the site to call them by. */
export function linksIn(notes = ""): { url: string; site: string }[] {
  return [...new Set(notes.match(/https?:\/\/[^\s<>"“”]+/gi)?.map((u) => u.replace(/[.,;:!?)\]]+$/, "")))].flatMap((u) => { try { const { href, hostname } = new URL(u); return [{ url: href, site: hostname.replace(/^www\./, "") }]; } catch { return []; } });
}
/** One title as a line to send to someone: what it is and who made it, not who told of it or how far one is. */
export const tellText = (r: Row): string => [r.name, KIND_WORD[r.kind].one.toLowerCase(), r.by && `by ${r.by}`, r.year].filter(Boolean).join(", ");

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** What was told last, begun last and finished last stands first. An id says which of one day came later. */
export function compareRows(a: Row, b: Row): number {
  const day = (r: Row): string => (r.state === "waiting" ? r.added : r.state === "underway" ? r.began : r.ended) ?? "";
  return STATES.indexOf(a.state) - STATES.indexOf(b.state) || byText(day(b), day(a)) || byText(b.id, a.id);
}

/** What waits, as it is worth looking at: what came out lately first, for that is news. */
export const newsFirst = (rows: readonly Row[], today: string): Row[] => {
  const fresh = (r: Row) => !!r.out && r.out <= today && r.out >= addDays(today, -30);
  return [...rows.filter(fresh).sort((a, b) => byText(b.out ?? "", a.out ?? "") || compareRows(a, b)), ...rows.filter((r) => !fresh(r))];
};
/** What the person put up next, in their order. */
export const upNextOf = <T extends Pick<Row, "state" | "next" | "soon">>(rows: readonly T[]): T[] => rows.filter((r) => r.state === "waiting" && r.next && !r.soon).sort((a, b) => (a.next ?? 0) - (b.next ?? 0));
/** What there is a last day for, the nearest first. */
export const byLastDay = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => byText(a.until ?? "", b.until ?? "") || compareRows(a, b));
/** What is not out yet, the next one first. */
export const bySoonest = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => byText(a.out ?? "", b.out ?? "") || compareRows(a, b));

/** `list` is folded already. */
const onList = (r: Pick<Row, "lists">, list: string): boolean => !!r.lists?.some((l) => fold(l) === list);
export interface OwnList { name: string; count: number; finished: number }
/** The person's own lists, by name. There is one as long as a title is on it. */
export function listsOf(rows: readonly Pick<Row, "lists" | "state" | "stopped">[]): OwnList[] {
  const all = new Map<string, OwnList>();
  for (const r of rows) for (const name of r.lists ?? []) {
    const there = all.get(fold(name)) ?? { name, count: 0, finished: 0 };
    all.set(fold(name), { ...there, count: there.count + 1, finished: there.finished + (r.state === "finished" ? 1 : 0) });
  }
  return [...all.values()].sort((a, b) => byText(fold(a.name), fold(b.name)));
}
/** These names as the lists that are there are written. */
export const asWritten = (names: readonly unknown[], there: readonly OwnList[]): unknown[] => names.map((n) => (typeof n === "string" ? there.find((l) => fold(l.name) === fold(n.trim()))?.name ?? n : n));
/** One list as text to send to someone. Who told of a title, and what is in the notes, stays here. */
export const listAsText = (name: string, rows: readonly Row[]): string => [name, ...rows.map((r) => `${r.state === "finished" ? "✓" : "-"} ${tellText(r)}`)].join("\n");

/** Each place or person once, as first written: the most used first. */
export function usedOf(rows: readonly Row[], what: "where" | "from"): string[] {
  const seen = new Map<string, { name: string; n: number }>();
  for (const r of rows) { const name = r[what]; if (!name) continue; const was = seen.get(fold(name)); if (was) was.n++; else seen.set(fold(name), { name, n: 1 }); }
  return [...seen.values()].sort((a, b) => b.n - a.n || byText(fold(a.name), fold(b.name))).map((x) => x.name);
}

/** One of `rows`, none of those in `not`. `chance` is from 0 up to 1. */
export function pickOne<T extends Row>(rows: readonly T[], not: readonly string[], chance: number): T | null {
  const left = rows.filter((r) => !not.includes(r.id));
  return left[Math.min(left.length - 1, Math.floor(chance * left.length))] ?? null;
}

// ---------------------------------------------------------------- counting

export const ONE_MANY = (kind: Kind, n: number): string => `${n} ${KIND_WORD[kind][n === 1 ? "one" : "many"].toLowerCase()}`;
/** "14 films, 6 books". */
export const kindsText = (kinds: readonly Kind[]): string => KINDS.flatMap((k) => { const n = kinds.filter((x) => x === k).length; return n ? [ONE_MANY(k, n)] : []; }).join(", ");

/** Each day it was finished. One left halfway was not finished. */
export const finishedOn = (r: Pick<Row, "ended" | "before" | "stopped">): string[] => [...(r.before ?? []), ...(r.ended && !r.stopped ? [r.ended] : [])];
/** The years it was finished in, each time it was. One left halfway was not finished. */
const yearsIn = (r: Pick<Row, "ended" | "before" | "stopped">): number[] => finishedOn(r).map(yearOf);
export interface Year { year: number; count: number; text: string }
/** What was finished in each year, the latest first. */
export function yearsOf(rows: readonly Row[]): Year[] {
  const years = new Map<number, Kind[]>();
  for (const r of rows) for (const y of yearsIn(r)) { const kinds = years.get(y); if (kinds) kinds.push(r.kind); else years.set(y, [r.kind]); }
  return [...years].sort(([a], [b]) => b - a).map(([year, kinds]) => ({ year, count: kinds.length, text: kindsText(kinds) }));
}

/** The one figure that matters now: "23 to watch or read". */
export function summaryText(rows: readonly Row[]): string {
  const n = (s: State) => rows.filter((r) => r.state === s).length, soon = rows.filter((r) => r.soon).length, [waiting, underway, finished] = [n("waiting") - soon, n("underway"), n("finished")];
  if (!rows.length) return "Nothing yet";
  return waiting ? `${waiting} to watch or read` : underway ? `${underway} under way` : soon ? `${soon} not out yet` : `${finished} finished`;
}

// ---------------------------------------------------------------- the list as text

/** One title in the words that are understood when they are pasted back. A name that would be cut there, like “Dune - Part Two”, goes in quotes. */
function asLine(r: Row, thisYear: number): string {
  const line = lineWith(r, r.name), quoted = lineWith(r, `“${r.name}”`), nameIn = (l: string) => understand(l, { thisYear }).name;
  return nameIn(line) !== r.name && nameIn(quoted) === r.name ? quoted : line;
}
const lineWith = (r: Row, name: string): string => [name, KIND_WORD[r.kind].one.toLowerCase(), r.by && `by ${r.by}`, r.soon && r.out ? `out ${shortDate(r.out, yearOf(r.out)).replace(",", "")}` : r.year, r.where && (r.state === "finished" ? "" : r.where), r.from && `from ${r.from}`].filter(Boolean).join(", ");

/** Everything as plain text: the three lists, and what was finished year by year. */
export function listText(rows: readonly Row[], today: string): string {
  const line = (r: Row) => asLine(r, yearOf(today)), all = [...rows].sort(compareRows), of = (s: State) => all.filter((r) => r.state === s), finished = of("finished");
  const years = [...new Set(finished.map((r) => (r.ended ? yearOf(r.ended) : 0)))];
  const parts: [string, string[]][] = [
    [STATE_WORD.waiting, [...of("waiting")].sort(compareNames).map(line)],
    [STATE_WORD.underway, of("underway").map((r) => [line(r), r.at && small(r.at)].filter(Boolean).join(", "))],
    ...years.map((y): [string, string[]] => [y ? `Finished in ${y}` : "Finished on a day nobody wrote down", finished.filter((r) => (r.ended ? yearOf(r.ended) : 0) === y).map((r) => [line(r), endText(r, today), r.verdict && VERDICT_WORD[r.verdict]].filter(Boolean).join(", "))]),
  ];
  return parts.filter(([, lines]) => lines.length).map(([head, lines]) => `${head}\n${lines.join("\n")}`).join("\n\n");
}
