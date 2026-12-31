// What a title is, as it is kept, and what may happen to it. Pure: the worker, the view, the launcher and the widget go by it.
//
// One record per title. Its key says in which of the three lists it stands (`w:`, `u:`, `f:` and its id), so the widget reads only the
// few that are under way, however many hundreds were finished over the years.
import { isDay, yearOf } from "./days";

export const KINDS = ["film", "series", "book", "podcast", "game"] as const;
export type Kind = (typeof KINDS)[number];
export const STATES = ["waiting", "underway", "finished"] as const;
export type State = (typeof STATES)[number];
export const LENGTHS = ["short", "evening", "long"] as const;
export type Length = (typeof LENGTHS)[number];
export const VERDICTS = ["loved", "fine", "notForMe"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const TITLES_MAX = 5000;
export const NAME_MAX = 200;
export const LINE_MAX = 80;
export const NOTES_MAX = 2000;
export const LIST_MAX = 40;
/** Lists one title can be on. */
export const LISTS_MAX = 12;
export const EPISODE_MAX = 9999;
export const PAGE_MAX = 99_999;
/** Something announced for later still has a year. */
export const YEARS_AHEAD = 20;

export interface Title {
  v: 1; id: string; name: string; kind: Kind; state: State;
  /** Who made it, who told the person about it, and where it can be found. */
  by?: string; from?: string; where?: string;
  year?: number; length?: Length; notes?: string;
  /** The person's own lists it is on, like "Book club". */
  lists?: string[];
  /** The day it comes out, or came out. */
  out?: string;
  /** The last day the person has it: a library book goes back, a film leaves the service. */
  until?: string;
  /** Its place in "Up next": the lowest first. It is the moment it was put there, so a new one stands last. */
  next?: number;
  /** Where the person is: a season and episode, a chapter, or a page. */
  season?: number; episode?: number; chapter?: number; page?: number;
  /** How many there are in all: episodes in this season or podcast, chapters, pages. */
  episodes?: number; chapters?: number; pages?: number;
  added: string; began?: string; ended?: string;
  /** Finished without reaching the end. */
  stopped?: true;
  verdict?: Verdict;
  /** The days it was finished before this time. */
  before?: string[];
  /** The import that brought it in, until the person changes it. */
  in?: string;
}

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" = "invalid_input"): Error => Object.assign(new Error(message), { code });
export const quoted = (name: string): string => `“${name}”`;

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(all: readonly T[], v: unknown): v is T => all.includes(v as T);
const upTo = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
const COUNTS = [["season", EPISODE_MAX], ["episode", EPISODE_MAX], ["episodes", EPISODE_MAX], ["chapter", EPISODE_MAX], ["chapters", EPISODE_MAX], ["page", PAGE_MAX], ["pages", PAGE_MAX]] as const;
type Count = (typeof COUNTS)[number][0];
/** What each kind counts. A film and a game are only begun and finished. */
const COUNTED: Record<Kind, readonly Count[]> = { film: [], series: ["season", "episode", "episodes"], book: ["chapter", "chapters", "page", "pages"], podcast: ["episode", "episodes"], game: [] };
/** The ends, not places anyone stands at. */
const TOTALS: readonly Count[] = ["episodes", "chapters", "pages"];

/** Names of lists as they are kept: each once, however it is written, and none that is empty or too long. */
export function listNames(v: readonly unknown[]): string[] {
  const seen = new Map<string, string>();
  for (const x of v) { const name = typeof x === "string" ? x.replace(/[\s\p{Cc}]+/gu, " ").trim() : ""; if (name && name.length <= LIST_MAX && !seen.has(fold(name))) seen.set(fold(name), name); }
  return [...seen.values()].slice(0, LISTS_MAX);
}

/** Takes away what does not belong to a title of this kind in this list. */
function tidy(t: Title): Title {
  const next = { ...t };
  for (const [k] of COUNTS) if (!COUNTED[t.kind].includes(k)) delete next[k];
  if (next.page && next.chapter) delete next.chapter;
  if (next.state === "waiting") delete next.began; else delete next.next;
  if (next.state !== "finished") { delete next.ended; delete next.stopped; delete next.verdict; }
  if (next.before && !next.before.length) delete next.before;
  return next;
}

/** A stored value as a title, or null when it is not one. Anything odd in it is left out. `state` is what its key says. */
export function readTitle(v: unknown, state: State): Title | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.name !== "string" || !v.name.trim() || !oneOf(KINDS, v.kind)) return null;
  const t: Title = { v: 1, id: v.id, name: v.name, kind: v.kind, state, added: isDay(v.added) ? v.added : "2000-01-01" };
  for (const k of ["by", "from", "where", "notes", "in"] as const) { const s = v[k]; if (typeof s === "string" && s.trim()) t[k] = s; }
  for (const k of ["began", "ended", "out", "until"] as const) { const d = v[k]; if (isDay(d)) t[k] = d; }
  for (const [k, max] of COUNTS) { const n = v[k]; if (upTo(n, max)) t[k] = n; }
  if (upTo(v.year, 9999)) t.year = v.year;
  if (upTo(v.next, Number.MAX_SAFE_INTEGER)) t.next = v.next;
  if (Array.isArray(v.lists)) { const all = listNames(v.lists); if (all.length) t.lists = all; }
  if (oneOf(LENGTHS, v.length)) t.length = v.length;
  if (oneOf(VERDICTS, v.verdict)) t.verdict = v.verdict;
  if (v.stopped === true) t.stopped = true;
  if (Array.isArray(v.before)) t.before = v.before.filter(isDay);
  return tidy(t);
}

/** A changed record as it goes into storage: what the change left alone stays as it is stored, also what cannot be read here. */
export function over<T extends object>(stored: unknown, was: T | undefined, now: T, leave: (key: string) => boolean = () => false): T {
  const before = { ...was } as Record<string, unknown>, out = { ...now } as Record<string, unknown>;
  for (const [k, v] of Object.entries(isObj(stored) ? stored : {})) if (before[k] === out[k] && !leave(k)) out[k] = v;
  return out as T;
}
/** What only a title of one kind, or in one list, has: with another kind or list nothing of it may come up again. */
const OF_PLACE: readonly string[] = [...COUNTS.map(([k]) => k), "next", "began", "ended", "stopped", "verdict"];
export const titleOver = (stored: unknown, was: Title, now: Title): Title => {
  const stands = was.state === now.state && was.kind === now.kind;
  return over(stored, was, now, (k) => k === "in" || k === "state" || (!stands && now[k as keyof Title] === undefined && OF_PLACE.includes(k)));
};
/** Nothing is written over what could not be read. */
export const unreadable = (what: string): Error => problem(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Watch and read, or a backup, may bring it back.`, "conflict");

// ---------------------------------------------------------------- what a person or the Agent gives

export interface TitleFields {
  name?: unknown; kind?: unknown; by?: unknown; from?: unknown; where?: unknown; notes?: unknown;
  /** 0 takes a number away, and an empty text a text. */
  year?: unknown; length?: unknown; out?: unknown; until?: unknown; next?: unknown; lists?: unknown;
  season?: unknown; episode?: unknown; episodes?: unknown; chapter?: unknown; chapters?: unknown; page?: unknown; pages?: unknown;
  state?: unknown; added?: unknown; began?: unknown; ended?: unknown; stopped?: unknown; verdict?: unknown; before?: unknown;
}

const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "" && v !== 0;

function text(v: unknown, max: number, what: string, lines = false): string {
  if (v !== undefined && v !== null && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = lines ? (v ?? "").replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim() : (v ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}
function pastDay(v: unknown, today: string, what: string): string {
  if (!isDay(v)) throw problem(`Give ${what} as a date, like 2026-11-02.`);
  if (v > today) throw problem(`Give ${what} as today or a day before it. That day has not come yet.`);
  return v;
}
function choice<T extends string>(all: readonly T[], v: unknown, what: string): T {
  if (!oneOf(all, v)) throw problem(`${what} is one of ${all.join(", ")}.`);
  return v;
}

const TEXTS = [["by", LINE_MAX, "Who made it"], ["from", LINE_MAX, "Who told you"], ["where", LINE_MAX, "Where it is"]] as const;
const COUNT_WORDS: Record<Count, string> = { season: "The season", episode: "The episode", episodes: "The number of episodes", chapter: "The chapter", chapters: "The number of chapters", page: "The page", pages: "The number of pages" };

/** The fields given in `f`, checked, over `base`. A field left out keeps what it was; an empty one is taken away. */
export function withFields(base: Title, f: TitleFields, today: string): Title {
  const next: Title = { ...base };
  const set = <K extends keyof Title>(k: K, v: Title[K] | undefined | "" | false) => { if (v) next[k] = v as Title[K]; else delete next[k]; };
  if (f.name !== undefined) {
    next.name = text(f.name, NAME_MAX, "The title");
    if (!next.name) throw problem("Give the title, like “Dune”.");
  }
  if (f.kind !== undefined) next.kind = choice(KINDS, f.kind, "The kind");
  if (f.state !== undefined) next.state = choice(STATES, f.state, "The list");
  for (const [k, max, what] of TEXTS) if (f[k] !== undefined) set(k, text(f[k], max, what));
  if (f.notes !== undefined) set("notes", text(f.notes, NOTES_MAX, "The notes", true));
  if (f.year !== undefined) {
    const last = yearOf(today) + YEARS_AHEAD;
    if (given(f.year) && !upTo(f.year, last)) throw problem(`Give the year it came out as a number up to ${last}, like 2023.`);
    set("year", given(f.year) ? f.year as number : undefined);
  }
  if (f.out !== undefined) {
    if (given(f.out) && (!isDay(f.out) || yearOf(f.out) > yearOf(today) + YEARS_AHEAD)) throw problem("Give the day it comes out as a date, like 2027-03-14.");
    // The day it came out says the year, and corrects one that was only guessed.
    if (given(f.out) && !given(f.year) && (!next.year || next.out)) next.year = yearOf(f.out as string);
    set("out", given(f.out) ? f.out as string : undefined);
  }
  if (f.until !== undefined) {
    if (given(f.until) && (!isDay(f.until) || yearOf(f.until) > yearOf(today) + YEARS_AHEAD)) throw problem("Give the last day you have it as a date, like 2027-03-14.");
    set("until", given(f.until) ? f.until as string : undefined);
  }
  if (f.next !== undefined) {
    if (given(f.next) && !upTo(f.next, Number.MAX_SAFE_INTEGER)) throw problem("The place in “Up next” must be a whole number.");
    set("next", given(f.next) ? f.next as number : undefined);
  }
  if (f.lists !== undefined) {
    const all = Array.isArray(f.lists) ? f.lists : [], long = all.find((x) => typeof x === "string" && x.trim().length > LIST_MAX);
    if (long) throw problem(`The name of a list can be at most ${LIST_MAX} characters. This is ${String(long).trim().length}.`);
    if (all.length > LISTS_MAX) throw problem(`A title can be on ${LISTS_MAX} lists. Take it off one first.`);
    const names = listNames(all);
    if (names.length) next.lists = names; else delete next.lists;
  }
  if (f.length !== undefined) set("length", given(f.length) ? choice(LENGTHS, f.length, "How long it is") : undefined);
  for (const [k, max] of COUNTS) {
    if (f[k] === undefined) continue;
    if (given(f[k]) && !upTo(f[k], max)) throw problem(`${COUNT_WORDS[k]} must be a whole number from 1 to ${max}.`);
    set(k, given(f[k]) ? f[k] as number : undefined);
  }
  // A page and a chapter are two ways to say one thing: the one given last stands.
  if (given(f.chapter) && !given(f.page)) delete next.page; else if (given(f.page)) delete next.chapter;
  // The next season has another number of episodes.
  if (f.season !== undefined && f.episodes === undefined && next.season !== base.season) delete next.episodes;
  if (next.episode && next.episodes && next.episode > next.episodes) throw problem(`Episode ${next.episode} is past the last one, ${next.episodes}. Check the two numbers.`);
  if (next.chapter && next.chapters && next.chapter > next.chapters) throw problem(`Chapter ${next.chapter} is past the last one, ${next.chapters}. Check the two numbers.`);
  if (next.page && next.pages && next.page > next.pages) throw problem(`Page ${next.page} is past the last page, ${next.pages}. Check the two numbers.`);
  if (f.added !== undefined) next.added = pastDay(f.added, today, "the day you added it");
  if (f.began !== undefined) set("began", given(f.began) ? pastDay(f.began, today, "the day you started") : undefined);
  if (f.ended !== undefined) set("ended", given(f.ended) ? pastDay(f.ended, today, "the day you finished") : undefined);
  if (f.stopped !== undefined) set("stopped", f.stopped === true || undefined);
  if (f.verdict !== undefined) set("verdict", given(f.verdict) ? choice(VERDICTS, f.verdict, "How it was") : undefined);
  if (f.before !== undefined) set("before", (Array.isArray(f.before) ? f.before : []).map((d) => pastDay(d, today, "each day you finished it before")).sort());
  // Only now: a title that is started again has no last day any more.
  const kept = tidy(next);
  if (kept.began && kept.ended && kept.began > kept.ended) {
    if (f.began !== undefined) throw problem("It cannot be finished before the day you started. Check the two dates.");
    delete kept.began; // finished on an earlier day than anyone thought: the day it was started was the guess
  }
  return kept;
}

export function newTitle(id: string, f: TitleFields, today: string): Title {
  return withFields({ v: 1, id, name: "", kind: "film", state: "waiting", added: today }, { ...f, name: f.name ?? "" }, today);
}

/** The fields that differ, as they are in `to`: what a change must be given to be taken back. */
export function fieldsBack(from: Title, to: Title): TitleFields {
  return asGiven(to, ([...new Set([...Object.keys(from), ...Object.keys(to)])] as (keyof Title)[]).filter((k) => k !== "v" && k !== "id" && k !== "in" && JSON.stringify(from[k]) !== JSON.stringify(to[k])));
}
/** These fields as a change would give them: an empty one is what takes it away. */
export function asGiven(t: Title, keys: readonly string[]): Record<string, unknown> {
  const empty: Record<string, unknown> = { stopped: false, before: [], lists: [], year: 0, next: 0, ...Object.fromEntries(COUNTS.map(([k]) => [k, 0])) };
  return Object.fromEntries(keys.map((k) => [k, t[k as keyof Title] ?? empty[k] ?? ""]));
}

// ---------------------------------------------------------------- from one list to the next

export interface Move { on?: unknown; stopped?: unknown; verdict?: unknown; notes?: unknown }

/** Where somebody who begins stands. A film and a game have no such place. */
const FIRST: Record<Kind, TitleFields> = { film: {}, series: { season: 1, episode: 1 }, book: { chapter: 1 }, podcast: { episode: 1 }, game: {} };
const placed = (t: Title): boolean => COUNTED[t.kind].some((k) => !TOTALS.includes(k) && t[k]);

export function moveTo(t: Title, to: unknown, how: Move, today: string): Title {
  const state = choice(STATES, to, "The list"), day = given(how.on) ? pastDay(how.on, today, "the day") : undefined;
  const more: TitleFields = how.notes === undefined ? {} : { notes: how.notes };
  if (state === "waiting") return withFields(t, { ...more, state, season: 0, episode: 0, chapter: 0, page: 0, ...(t.state === "finished" ? {} : placeOf(t)) }, today);
  if (state === "finished") {
    if (t.state === "finished") return withFields(t, { ...more, ...(day ? { ended: day } : {}), ...(how.stopped === undefined ? {} : { stopped: how.stopped }), ...(how.verdict === undefined ? {} : { verdict: how.verdict }) }, today);
    return withFields(t, { ...more, state, ended: day ?? today, stopped: how.stopped === true, verdict: how.verdict ?? "" }, today);
  }
  if (t.state === "underway") return withFields(t, { ...more, ...(day ? { began: day } : {}) }, today);
  // Going on where they stopped, the next season of a series, or anything else from its beginning.
  const again = t.state === "finished" && !t.stopped, nextSeason = again && t.kind === "series" && t.season;
  const at = nextSeason ? { season: nextSeason + 1, episode: 1 } : again ? { chapter: 0, page: 0, ...FIRST[t.kind] } : placed(t) ? {} : FIRST[t.kind];
  return withFields(t, { ...more, ...at, state, began: day ?? today, ...(again && t.ended ? { before: [...(t.before ?? []), t.ended] } : {}) }, today);
}
const placeOf = (t: Title): TitleFields => Object.fromEntries(COUNTED[t.kind].flatMap((k) => (!TOTALS.includes(k) && t[k] ? [[k, t[k]]] : [])));

/** One on: the next episode, chapter or page, or the first episode of the next season. */
export function nextOne(t: Title, season: boolean, today: string): Title {
  if (t.state === "finished") throw problem(`${quoted(t.name)} is finished. Start it again first.`, "conflict");
  if (t.state === "waiting") return moveTo(t, "underway", {}, today);
  if (!COUNTED[t.kind].length) throw problem(`A ${t.kind} has no episodes or pages. Mark ${quoted(t.name)} as finished when you are done.`, "conflict");
  if (season && t.kind === "series") return withFields(t, { season: (t.season ?? 1) + 1, episode: 1 }, today);
  if (t.kind !== "book") {
    if (t.episode && t.episode === t.episodes) throw problem(`Episode ${t.episode} is the last one${t.season ? ` of season ${t.season}` : ""}. ${t.kind === "series" ? "Go on to the next season, or mark" : "Mark"} ${quoted(t.name)} as finished.`, "conflict");
    return withFields(t, { episode: (t.episode ?? 0) + 1 }, today);
  }
  if (!t.page && t.chapter && t.chapter === t.chapters) throw problem(`Chapter ${t.chapter} is the last one. Mark ${quoted(t.name)} as finished.`, "conflict");
  if (!t.page) return withFields(t, { chapter: (t.chapter ?? 0) + 1 }, today);
  if (t.page === t.pages) throw problem(`Page ${t.page} is the last one. Mark ${quoted(t.name)} as finished.`, "conflict");
  return withFields(t, { page: t.page + 1 }, today);
}

/** Things that go back by themselves, or are the person's own: nothing to carry anywhere. */
const BY_ITSELF = /^(?:kindle|audible|kobo|libby|apple books|google play books|spotify|steam|game pass|xbox game pass|ps plus|playstation plus)$/, BORROWED = /^(?:library|dvd|blu-ray)$/;
/** Whether its last day is one to give it back on: a thing in the hand, not a film that leaves a service. */
export const goesBack = (t: Pick<Title, "kind" | "where">): boolean => { const at = fold(t.where ?? ""); return BORROWED.test(at) || ((t.kind === "book" || t.kind === "game") && !BY_ITSELF.test(at)); };
/** Puts it first or last in "Up next", or takes it out. `all`: what stands there now. */
export function upNext(t: Title, to: unknown, all: readonly Title[], now: number): Title {
  if (to !== "first" && to !== "last" && to !== "off") throw problem("Say where it goes: first, last or off.");
  const { next: _next, ...rest } = t;
  if (to === "off") return t.next ? rest : t;
  if (t.state !== "waiting") throw problem(`${quoted(t.name)} is not waiting to be started, so it cannot be up next.`, "conflict");
  const places = all.filter((x) => x.id !== t.id && x.state === "waiting").flatMap((x) => x.next ?? []);
  return { ...rest, next: to === "first" ? Math.max(1, Math.min(now, ...places) - 1) : Math.max(now, ...places.map((p) => p + 1)) };
}
/** It waits, and has not come out. */
export const notOut = (t: Pick<Title, "state" | "out">, today: string): boolean => t.state === "waiting" && !!t.out && t.out > today;

// ---------------------------------------------------------------- finding

/** Letters without case or accents, so “amelie” finds “Amélie”. */
export const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const compareNames = (a: { name: string; id: string }, b: { name: string; id: string }): number => byText(fold(a.name), fold(b.name)) || byText(a.id, b.id);

/** The title without what people write or leave out: “The Bear” is “bear”, “Dune (Dune Chronicles, #1)” is “dune”. */
const bare = (name: string): string => { const s = fold(name).replace(/\s*\([^()]*#\s*[\d.–-]+[^()]*\)\s*$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return s.replace(/^the (?=.)/, "") || fold(name.trim()); };
type Known = Pick<Title, "name" | "kind" | "year" | "by">;
export const sameKey = (t: Known): string => `${t.kind} ${bare(t.name)}`;
const words = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
/** Two titles with one key are still two when their years or their makers are both known and differ. */
export const sameTitle = (a: Known, b: Known): boolean =>
  sameKey(a) === sameKey(b) && !(a.year && b.year && a.year !== b.year && !(a.kind === "book")) && !(a.by && b.by && !words(a.by).some((w) => words(b.by ?? "").includes(w)));

/** The titles there are, by their key: a long list is compared with another in one pass. */
export class Shelf<T extends Known> {
  private readonly by = new Map<string, T[]>();
  constructor(all: readonly T[]) { for (const t of all) this.add(t); }
  add(t: T): void { const k = sameKey(t), there = this.by.get(k); if (there) there.push(t); else this.by.set(k, [t]); }
  find(t: Known): T | undefined { return this.by.get(sameKey(t))?.find((x) => sameTitle(x, t)); }
}

/** The title a person means by `name`: the exact one, else the only one that holds every word of it. */
export function findByName<T extends Title>(titles: readonly T[], name: unknown): T {
  const q = typeof name === "string" ? fold(name.trim()) : "";
  if (!q) throw problem("Say which title, by its name.");
  const parts = q.split(/\s+/), exact = titles.filter((t) => fold(t.name) === q);
  const hits = exact.length ? exact : titles.filter((t) => { const s = fold(`${t.name} ${t.by ?? ""} ${t.kind}`); return parts.every((w) => s.includes(w)); });
  // What is still open comes before what was finished long ago.
  const open = hits.filter((t) => t.state !== "finished"), fits = open.length ? open : hits, [only] = fits;
  if (only && fits.length === 1) return only;
  const asked = quoted((name as string).trim());
  if (!only) throw problem(titles.length ? `There is nothing called ${asked} in your list.` : "Your list is empty. Add the first title.", "not_found");
  const names = fits.slice(0, 5).map((t) => `${quoted(t.name)} (${[t.kind, t.year].filter(Boolean).join(", ")})`);
  throw problem(`Several titles fit ${asked}: ${names.join(", ")}${fits.length > 5 ? ` and ${fits.length - 5} more` : ""}. Say which one.`, "conflict");
}
