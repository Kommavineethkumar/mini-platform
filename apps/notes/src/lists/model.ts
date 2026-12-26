// Lists you keep (labs): a search and its filters under a name. Pure: which notes a kept list finds, what it is called by
// itself, and what is stored. Nothing of the notes is kept in a list, so a note that matches later simply shows up.
import { folded, searchTerms } from "../accents";
import { extractTags, hasTag, kindOf, words, type Note, type NoteKind } from "../core";
import { KIND_ICON, KIND_PLURAL, kindParam } from "../kinds";
import { hasOpenTasks, quickParam, type QuickFilter } from "../quickFilters";

/** What the notes list is showing: the search, every tag asked for (a note has all of them), a kind, a quick filter. */
export interface Look { query: string; tags: readonly string[]; kind: NoteKind | null; quick: QuickFilter | null }
/** A look under a name. `at`: when the person last kept, renamed or updated it. */
export interface KeptList extends Look { id: string; name: string; at: number }

/** Lists in sight before "Show all". */
export const IN_SIGHT = 10;
const MOST_LISTS = 100, NAME_MAX = 60, QUERY_MAX = 200, TAGS_MAX = 12;
/** The search answers with its best 100 notes, so past that a number of ours would not be the number shown. */
const SEARCH_MOST = 100;

export const isAnything = (l: Look): boolean => !!l.query.trim() || l.tags.length > 0 || !!l.kind || !!l.quick;
const same = (a: Look) => JSON.stringify([words(a.query), [...a.tags].sort(), a.kind, a.quick]);
export const sameLook = (a: Look, b: Look): boolean => same(a) === same(b);

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const tagWords = (tags: readonly string[]) => tags.map((t) => `#${t}`).join(" and ");

/** What a look is called until the person says otherwise: "#work with to-dos", "“invoice” in clips". */
export function nameOf(l: Look): string {
  const q = l.query.trim().replace(/\s+/g, " "), tags = tagWords(l.tags), kind = l.kind && KIND_PLURAL[l.kind];
  const what = q
    ? `“${cut(q, 32)}”${kind ? ` in ${kind.toLowerCase()}` : ""}${tags ? `${kind ? " tagged" : " in"} ${tags}` : ""}`
    : kind ? `${kind}${tags ? ` tagged ${tags}` : ""}` : tags || (l.quick === "pinned" ? "" : "Notes");
  if (l.quick === "tasks") return cut(`${what} with to-dos`, NAME_MAX);
  if (l.quick === "pinned") return cut(!what ? "Pinned notes" : `${what}, pinned`, NAME_MAX);
  return cut(what, NAME_MAX);
}
/** `name`, or `name 2` when another list already has it. */
export function freeName(name: string, lists: readonly KeptList[], but?: string): string {
  const taken = new Set(lists.filter((l) => l.id !== but).map((l) => l.name.toLowerCase()));
  for (let n = 1; ; n++) { const s = n === 1 ? name : `${name} ${n}`; if (!taken.has(s.toLowerCase())) return s; }
}
export const cleanName = (name: string): string => cut(name.trim().replace(/\s+/g, " "), NAME_MAX);

export const listIcon = (l: Look): string => (l.query.trim() ? "search" : l.tags.length ? "tag" : l.kind ? KIND_ICON[l.kind] : l.quick === "pinned" ? "pin" : "check");

/** What is stored, or nothing for anything that is not a list of ours. */
export function listsOf(v: unknown): KeptList[] {
  const rows = (v as { lists?: unknown } | null)?.lists;
  if (!Array.isArray(rows)) return [];
  const out: KeptList[] = [];
  for (const r of rows.slice(0, MOST_LISTS)) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.name !== "string" || out.some((l) => l.id === r.id)) continue;
    const tags = Array.isArray(r.tags) ? [...new Set((r.tags as unknown[]).filter((t): t is string => typeof t === "string" && !!t).map((t) => t.toLowerCase()))].slice(0, TAGS_MAX) : [];
    const look: Look = { query: typeof r.query === "string" ? r.query.slice(0, QUERY_MAX) : "", tags, kind: kindParam(r.kind), quick: quickParam(r.quick) };
    if (isAnything(look)) out.push({ id: r.id, name: cleanName(r.name) || nameOf(look), at: Number.isFinite(r.at) ? r.at : 0, ...look });
  }
  return newestFirst(out);
}
/**
 * What is stored once `make` has changed the lists in it. A list that cannot be read here (one a newer Notes keeps) stays with
 * the rest, and when none of it can be read it throws, so that nothing is written over it.
 */
export function changedLists(stored: unknown, make: (lists: readonly KeptList[]) => readonly KeptList[]): { v: 1; lists: unknown[] } {
  const rows = (stored as { lists?: unknown } | null | undefined)?.lists;
  if (stored !== undefined && stored !== null && !Array.isArray(rows)) throw new Error("The kept lists could not be read.");
  const now = listsOf(stored), read = new Set<unknown>(now.map((l) => l.id));
  return { v: 1, lists: [...newestFirst(make(now)), ...(Array.isArray(rows) ? rows : []).filter((r) => !read.has((r as { id?: unknown } | null)?.id))] };
}
export const newestFirst = (lists: readonly KeptList[]): KeptList[] => [...lists].sort((a, b) => b.at - a.at);
/** The first ten, and the one in use wherever it stands. */
export const inSight = (lists: readonly KeptList[], on: string | null, all: boolean): readonly KeptList[] =>
  (all || lists.length <= IN_SIGHT + 1 ? lists : lists.filter((l, i) => i < IN_SIGHT || l.id === on));

/** Tags have other names now (`now` says which): the list looks for those, and a name we gave it follows. */
export function withTags(l: KeptList, now: (tag: string) => string): KeptList {
  const tags = [...new Set(l.tags.map(now))];
  if (tags.join() === l.tags.join()) return l;
  const next = { ...l, tags };
  return l.name === nameOf(l) ? { ...next, name: nameOf(next) } : next;
}

/** The tags a list asks for that no note has: why it finds nothing. */
export const nowhere = (l: Look, notes: readonly Pick<Note, "text">[]): string[] => l.tags.filter((t) => !notes.some((n) => hasTag(n, t)));

/** What is worked out once for a note and used for every list. */
export interface Facts { text: string; tags: ReadonlySet<string>; tasks: boolean; kind: NoteKind; pinned: boolean; has: Map<string, boolean> }
export function factsOf(n: Pick<Note, "text" | "pinned" | "kind">, was?: Facts): Facts {
  if (was?.text === n.text) return { ...was, kind: kindOf(n), pinned: n.pinned };
  return { text: n.text, tags: new Set(extractTags(n.text)), tasks: hasOpenTasks(n.text), kind: kindOf(n), pinned: n.pinned, has: new Map() };
}
/** Whether the search would find the note: every word of the query is in it, as `searchNotes` asks (core.ts). */
function found(f: Facts, query: string): boolean {
  const known = f.has.get(query);
  if (known !== undefined) return known;
  const low = folded(f.text), yes = searchTerms(query).every((w) => low.includes(w));
  f.has.set(query, yes);
  return yes;
}

/** Counts one list over the notes, a note at a time. `whole`: every note there is is counted. */
export function tallier(l: Look, whole: boolean) {
  let hits = 0, n = 0;
  const query = l.query.trim();
  return {
    add(f: Facts) {
      if ((l.kind && f.kind !== l.kind) || (query && !found(f, query))) return;
      hits++;
      if (l.tags.every((t) => f.tags.has(t)) && (l.quick !== "pinned" || f.pinned) && (l.quick !== "tasks" || f.tasks)) n++;
    },
    /** How many notes the list shows; undefined where only the search itself could say. */
    count: (): number | undefined => (query && (!whole || hits > SEARCH_MOST) ? undefined : n),
  };
}
