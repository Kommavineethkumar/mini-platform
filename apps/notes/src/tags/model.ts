// Tidy your tags (labs), the pure part: where the real #tags of a note are, what a change makes of each line, and every tag of a
// library with how often it is used. No host here.
//
// A tag is what `extractTags` (core.ts) reads, with three kinds left out so that a rewrite never touches them: a "#" inside a link
// or an address, one that belongs to a path or a host name, and a word that goes on in letters the tag rule does not know (`#café`
// is read as "caf" there; changing it would leave "é" behind).
import { TAG_BODY, WIKI_LINK, extractWikiLinks, scanLines, titleOf, type Note } from "../core";

const TAG = new RegExp(`(^|[^\\w&/#])#(${TAG_BODY})`, "g");
/** What the preview draws as code or as a link, in its own order (markdown.tsx `INLINE`): nothing in there is a tag. */
const COVERED = new RegExp(`(\`+)[\\s\\S]*?\\1|${WIKI_LINK}|!?\\[[^\\]\\n]*\\]\\([^)\\s]+\\)|https?:\\/\\/[^\\s<>\\]]+`, "g");
const WORDY = /[\p{L}\p{M}\p{N}]/u;
const LETTER = /\p{L}/u;
/** An address written without its scheme, or a path, runs up to the "#". */
const ADDRESS = /(?:\w\.\w|\/)\S*$/;

/** One tag in a line: `at` is its "#", `end` the end of its name (a trailing "/" or "-" is not part of it, and ends at `tail`). */
export interface Spot { at: number; end: number; tail: number; spelled: string; tag: string }

/** The real tags of one line that is not in a code block, in order. */
export function lineTags(line: string): Spot[] {
  if (line.indexOf("#") < 0) return [];
  const clean = /[`[:]/.test(line) ? line.replace(COVERED, (m) => " ".repeat(m.length)) : line;
  const out: Spot[] = [];
  for (const m of clean.matchAll(TAG)) {
    const at = m.index + (m[1] ?? "").length, body = m[2] ?? "", spelled = body.replace(/[/-]+$/, "");
    const before = m[1] ?? "", tail = at + 1 + body.length;
    if (!spelled || WORDY.test(before) || WORDY.test(charAt(clean, tail)) || (before && !/\s/.test(before) && ADDRESS.test(clean.slice(0, at)))) continue;
    out.push({ at, end: at + 1 + spelled.length, tail, spelled, tag: spelled.toLowerCase() });
  }
  return out;
}
const charAt = (s: string, i: number): string => { const c = s.codePointAt(i); return c === undefined ? "" : String.fromCodePoint(c); };

/** The tags of a note, each with the ways it is written there and how often. */
export function noteTags(text: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  if (text.indexOf("#") < 0) return out;
  for (const line of scanLines(text)) {
    if (line.code) continue;
    for (const s of lineTags(line.text)) {
      const ways = out.get(s.tag) ?? new Map<string, number>();
      ways.set(s.spelled, (ways.get(s.spelled) ?? 0) + 1);
      out.set(s.tag, ways);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the whole library

/** What is kept of a note to list its tags: never its text. */
export interface Entry { id: string; title: string; updatedAt: number; tags: Map<string, Map<string, number>>; /** Titles it links to that have a "#" in them, lower-cased. */ links: string[] }
export type Library = ReadonlyMap<string, Entry>;

export const entryOf = (n: Pick<Note, "id" | "text" | "updatedAt">): Entry => ({
  id: n.id, title: titleOf(n.text), updatedAt: n.updatedAt, tags: noteTags(n.text),
  links: n.text.includes("[[") && n.text.includes("#") ? extractWikiLinks(n.text).map((l) => l.toLowerCase()).filter((l) => l.includes("#")) : [],
});

/** One tag of the library. `name` is the way it is written most often; `ways` holds every way, most used first. */
export interface TagRow { tag: string; name: string; count: number; last: number; ways: { name: string; count: number }[] }

export function tagRows(library: Library): TagRow[] {
  const all = new Map<string, { count: number; last: number; ways: Map<string, number> }>();
  for (const e of library.values()) {
    for (const [tag, ways] of e.tags) {
      const row = all.get(tag) ?? { count: 0, last: 0, ways: new Map<string, number>() };
      row.count++;
      row.last = Math.max(row.last, e.updatedAt);
      for (const [name, n] of ways) row.ways.set(name, (row.ways.get(name) ?? 0) + n);
      all.set(tag, row);
    }
  }
  return [...all].map(([tag, r]) => {
    const ways = [...r.ways].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || byName(a.name, b.name));
    return { tag, name: ways[0]?.name ?? tag, count: r.count, last: r.last, ways };
  });
}

export type SortBy = "count" | "name";
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const sortTags = (rows: readonly TagRow[], by: SortBy): TagRow[] =>
  [...rows].sort((a, b) => (by === "count" ? b.count - a.count : 0) || byName(a.tag, b.tag));
/** The tags whose name holds what was typed ("#" or not), the ones that start with it first. */
export function filterTags(rows: readonly TagRow[], query: string): TagRow[] {
  const q = query.trim().replace(/^#+/, "").toLowerCase();
  if (!q) return [...rows];
  const hit = rows.filter((r) => r.tag.includes(q));
  return [...hit.filter((r) => r.tag.startsWith(q)), ...hit.filter((r) => !r.tag.startsWith(q))];
}
/** The notes that have `tag`, the one changed last first. */
export const notesWith = (library: Library, tag: string): Entry[] =>
  [...library.values()].filter((e) => e.tags.has(tag)).sort((a, b) => b.updatedAt - a.updatedAt || byName(a.id, b.id));
/** The tags under `tag`: `#work/q3` is under `#work`. */
export const tagsUnder = (rows: readonly TagRow[], tag: string): TagRow[] => rows.filter((r) => r.tag.startsWith(`${tag}/`));

// ---------------------------------------------------------------- a new name

export const NAME_MOST = 60;
/** What was typed as a tag's name: the name it makes (spaces become hyphens), or why it makes none. */
export function readName(typed: string): { name: string } | { error: string } {
  const name = typed.trim().replace(/^#+\s*/, "").replace(/\s+/g, "-").replace(/[/-]+$/, "");
  if (!name) return { error: "" };
  if (name.length > NAME_MOST) return { error: `A tag has at most ${NAME_MOST} characters.` };
  if (/[^\w/-]/.test(name)) return { error: "A tag uses the letters A to Z, numbers, hyphens, underscores and slashes." };
  if (!/^[A-Za-z]/.test(name)) return { error: "A tag starts with a letter from A to Z." };
  return { name };
}

// ---------------------------------------------------------------- the change

/** `under`: the tags under it go along (`#work/q3` with `#work`). `to` is written exactly as given. */
export type Change = { kind: "rename"; from: string; to: string; under?: boolean } | { kind: "remove"; from: string };
type Span = [start: number, end: number];
/** One line of the review: as it is and as it will be, each with the places that differ. `after` null: the line goes. */
export interface LineChange { line: number; before: string; after: string | null; was: Span[]; now: Span[] }
export interface Rewritten { text: string; lines: LineChange[]; /** Words left in a sentence without their "#". */ kept: number }

/** What `spot` becomes: its new name, null when it comes off, undefined when it stays as it is. */
function becomes(spot: Spot, change: Change): string | null | undefined {
  if (change.kind === "remove") return spot.tag === change.from ? null : undefined;
  const to = change.to.toLowerCase();
  if (spot.tag === change.from) return spot.spelled === change.to ? undefined : change.to;
  if (!change.under || !spot.tag.startsWith(`${change.from}/`)) return undefined;
  // `#work` to `#work/old`: what already is under the new name stays there.
  if (to.startsWith(`${change.from}/`) && (spot.tag === to || spot.tag.startsWith(`${to}/`))) return undefined;
  const next = change.to + spot.spelled.slice(change.from.length);
  return next === spot.spelled ? undefined : next;
}

/** The name every tag has once `change` is made; null when none gets another one (it comes off, or only its spelling changes). */
export function renamedBy(change: Change): ((tag: string) => string) | null {
  if (change.kind === "remove" || change.from === change.to.toLowerCase()) return null;
  return (tag) => (becomes({ at: 0, end: 0, tail: 0, spelled: tag, tag }, change) ?? tag).toLowerCase();
}

/** What opens a line before its words: quote marks, a heading's marks, a list's mark and box. */
const PREFIX = /^\s*(?:>\s?)*(?:#{1,6}\s+)?(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)?/;
/** A line with nothing left to say. */
const BARE = /^\s*(?:>\s?)*(?:#{1,6}\s*)?(?:(?:[-*+]|\d{1,9}[.)])\s*(?:\[[ xX]\]\s*)?)?$/;

/** Whether the tag stands inside a sentence: words that are no tags on both sides of it, in its own table cell. */
function inSentence(line: string, spot: Spot, all: readonly Spot[]): boolean {
  let bare = "", from = 0;
  for (const s of all) { bare += line.slice(from, s.at) + (s === spot ? "\u0000" : ""); from = s.tail; }
  bare += line.slice(from);
  const [before = "", after = ""] = bare.replace(PREFIX, "").split("\u0000");
  return LETTER.test(before.split("|").pop() ?? "") && LETTER.test(after.split("|")[0] ?? "");
}

const AROUND = [["(", ")"], ["[", "]"], ["**", "**"], ["~~", "~~"], ["*", "*"]] as const;
/** What goes with a tag that comes off: its brackets, the marks that were on it alone, one comma of a list, and one of the gaps around it. */
function takeOut(line: string, spot: Spot): Span {
  let at = spot.at, end = spot.tail;
  for (let pair: (typeof AROUND)[number] | undefined; ;) {
    pair = AROUND.find(([a, b]) => at >= a.length && line.startsWith(a, at - a.length) && line.startsWith(b, end));
    if (!pair) break;
    at -= pair[0].length; end += pair[1].length;
  }
  const start = PREFIX.exec(line)?.[0].length ?? 0;
  const head = line.slice(start, Math.max(start, at)), rest = line.slice(end);
  const comma = /\s*,\s*$/.exec(head), next = /^\s*,\s*/.exec(rest);
  if (comma && (next || /^\s*(?:[.;:!?)\]]|$)/.test(rest))) return [at - comma[0].length, end];
  if (next && /(?:^|[:([])\s*$/.test(head)) return [at, end + next[0].length];
  const gap = /\s+$/.exec(head)?.[0].length ?? 0;
  if (gap && !/^[\p{L}\p{N}]/u.test(rest)) return [at - gap, end];
  return [at, end + (/^\s+/.exec(rest)?.[0].length ?? 0)];
}

/**
 * `line` with the change made. A tag that would stand on it twice stands once: the one that was there stays. A tag that comes off
 * from the middle of a sentence leaves its word there (`keepWords`), so the sentence still reads.
 */
export function changeLine(line: string, change: Change, keepWords = true): (Omit<LineChange, "line"> & { kept: number }) | null {
  const spots = lineTags(line);
  const next = spots.map((s) => becomes(s, change));
  if (next.every((n) => n === undefined)) return null;
  const there = new Set(spots.filter((_, i) => next[i] === undefined).map((s) => s.tag));
  const edits: { spot: Spot; word: string | null; tag: boolean }[] = [];
  let kept = 0;
  spots.forEach((spot, i) => {
    const to = next[i];
    if (to === undefined) return;
    const twice = to !== null && there.has(to.toLowerCase());
    if (to !== null && !twice) { there.add(to.toLowerCase()); edits.push({ spot, word: to, tag: true }); return; }
    const word = keepWords && inSentence(line, spot, spots) ? to ?? spot.spelled : null;
    if (word !== null) kept++;
    edits.push({ spot, word, tag: false });
  });
  // From the right, so that the places still to be changed stay where they are.
  let after = line, now: Span[] = [];
  for (const { spot, word, tag } of [...edits].reverse()) {
    const [at, end] = word === null ? takeOut(after, spot) : [spot.at, spot.end];
    const put = word === null ? "" : tag ? `#${word}` : word;
    after = after.slice(0, at) + put + after.slice(end);
    const by = put.length - (end - at);
    now = [...(put ? [[at, at + put.length] as Span] : []), ...now.map(([a, b]): Span => [a + by, b + by])];
  }
  const gone = BARE.test(after) && !BARE.test(line);
  return { before: line, after: gone ? null : after, was: edits.map(({ spot }): Span => [spot.at, spot.end]), now: gone ? [] : now, kept };
}

/** The whole note with the change made, and each line it changes. Null when nothing in it changes. */
export function rewrite(text: string, change: Change, keepWords = true): Rewritten | null {
  if (text.indexOf("#") < 0) return null;
  const raw = text.split("\n"), scanned = scanLines(text), lines: LineChange[] = [];
  const gone = new Set<number>();
  let kept = 0;
  scanned.forEach((l, i) => {
    if (l.code) return;
    const next = changeLine(l.text, change, keepWords);
    if (!next) return;
    const { kept: words, ...rest } = next;
    kept += words;
    lines.push({ line: i, ...rest });
    if (next.after === null) gone.add(i); else raw[i] = next.after + (raw[i]?.endsWith("\r") ? "\r" : "");
  });
  if (!lines.length) return null;
  // A line that goes takes one of the two empty lines it stood between with it.
  for (const i of [...gone]) {
    const blank = (n: number) => scanned[n] !== undefined && !scanned[n]?.code && !scanned[n]?.text.trim() && !gone.has(n);
    if (blank(i + 1) && (i === 0 || blank(i - 1))) gone.add(i + 1);
  }
  let out = raw.filter((_, i) => !gone.has(i)).join("\n");
  // The last line went: the note does not end in the break that led to it, unless it always ended in one.
  if (gone.has(raw.length - 1) && !text.endsWith("\n")) out = out.replace(/\r$/, "");
  return { text: out, lines, kept };
}

// ---------------------------------------------------------------- the review

/** One note of a change, as it was read: the write happens only while the note still says `before`. */
export interface Item { id: string; title: string; updatedAt: number; before: string; after: string; lines: LineChange[]; kept: number; /** Why it is left out unless the person puts it in. */ caution?: string; /** Why it cannot be changed at all. */ stuck?: string }

/** What each note becomes. Notes the change does not touch are left out. `linked`: how many notes link to a title. */
export function reviewOf(notes: readonly Pick<Note, "id" | "text" | "updatedAt">[], change: Change, { keepWords = true, linked = () => 0, most }: { keepWords?: boolean; linked?: (title: string) => number; most: number }): Item[] {
  const items: Item[] = [];
  for (const n of notes) {
    const next = rewrite(n.text, change, keepWords);
    if (!next || next.text === n.text) continue;
    const title = titleOf(n.text), links = titleOf(next.text) === title ? 0 : linked(title);
    items.push({
      id: n.id, title, updatedAt: n.updatedAt, before: n.text, after: next.text, lines: next.lines, kept: next.kept,
      ...(links ? { caution: `This is the note’s title, and ${links === 1 ? "a note links" : `${links} notes link`} to it by that title. ${links === 1 ? "That link" : "Those links"} would stop working.` } : {}),
      ...(!next.text.trim() ? { stuck: "The tag is all this note says." } : next.text.length > most ? { stuck: "The note would be too long." } : {}),
    });
  }
  return items.sort((a, b) => b.updatedAt - a.updatedAt || byName(a.id, b.id));
}

/** How many notes link to each title with a "#" in it. */
export function linksTo(library: Library): (title: string) => number {
  const count = new Map<string, number>();
  for (const e of library.values()) for (const l of new Set(e.links)) count.set(l, (count.get(l) ?? 0) + 1);
  return (title) => count.get(title.trim().toLowerCase()) ?? 0;
}

/** A long line cut to what is around its marks, at `most` characters or so: the parts to draw, with the marked ones named. */
export function pieces(line: string, marks: readonly (readonly [number, number])[], most = 220): { text: string; mark: boolean }[] {
  let from = 0, to = line.length;
  if (line.length > most) {
    const first = marks[0]?.[0] ?? 0, last = marks[marks.length - 1]?.[1] ?? 0;
    from = Math.max(0, first - Math.floor(most / 2));
    to = Math.min(line.length, Math.max(last, from) + Math.floor(most / 2));
    if (from > 0) from = line.indexOf(" ", from) + 1 || from;
    if (from > first) from = first;
    if (to < line.length) to = Math.max(last, line.lastIndexOf(" ", to));
  }
  const out: { text: string; mark: boolean }[] = [];
  const add = (text: string, mark: boolean) => { if (text) out.push({ text, mark }); };
  let at = from;
  if (from > 0) add("…", false);
  for (const [a, b] of marks) { if (a < at) continue; add(line.slice(at, a), false); add(line.slice(a, b), true); at = b; }
  add(line.slice(at, Math.max(at, to)), false);
  if (to < line.length) add("…", false);
  return out;
}

export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : more}`;
