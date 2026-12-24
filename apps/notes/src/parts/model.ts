// "Move and split parts of a note" (labs): a note as its parts, and what can be done with them. A part is a heading and what
// is under it, up to the next heading; its own parts are the deeper headings after it (outline/headings.ts reads them, so a
// code block is never cut). Nothing here writes: `write` answers the whole note as it would be.
//
// The empty lines between parts belong to the places, not to the parts. Two neighbours that change places leave the lines
// between them, and the ones after them, where they were. So a step up and a step down give back the very same text.
import { extractActionItemLines, plainLine, withoutPictures, wordCount } from "../core";
import { headingsOf } from "../outline/headings";

export interface Part {
  id: number;
  /** One to six, as it is now, and as the note has it. */
  level: number; was: number;
  title: string;
  /** The heading's line and its own text, without the empty lines after it. */
  body: string;
  /** What stands between this part and the next: the line's end and the empty lines. */
  gap: string;
  words: number; open: number; first: string;
  /** This part leaves the note: these become a note of their own, and a line with a link stands here. */
  took?: readonly Part[];
}

export interface Doc {
  /** What stays at the top: the text before the first part, with the note's own title. */
  lead: { body: string; gap: string };
  parts: readonly Part[];
  eol: string;
}

const LEVEL = /^(\s{0,3})(#{1,6})/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const DEEPEST = 6, FIRST_WORDS = 140, NAME_MOST = 72;

/** `raw` without the empty lines at its end, and those: the line end after its last words belongs to them. */
function cut(raw: string): { body: string; gap: string } {
  const words = raw.trimEnd().length;
  if (!words) return { body: "", gap: raw };
  const nl = raw.indexOf("\n", words);
  if (nl < 0) return { body: raw, gap: "" };
  const at = nl > words && raw[nl - 1] === "\r" ? nl - 1 : nl;
  return { body: raw.slice(0, at), gap: raw.slice(at) };
}

const levelAt = (text: string, at: number): number => LEVEL.exec(text.slice(at, at + 9))?.[2]?.length ?? 1;
/** Where a heading's own line ends in `body`. */
const headEnd = (body: string): number => { const nl = body.indexOf("\n"); return nl < 0 ? body.length : body[nl - 1] === "\r" ? nl - 1 : nl; };

function firstWords(rest: string): string {
  for (const line of rest.split("\n", 40)) {
    const said = plainLine(withoutPictures(line));
    if (said) return said.length > FIRST_WORDS ? `${said.slice(0, FIRST_WORDS - 1)}…` : said;
  }
  return "";
}

/** The mark of a code block that `body` opens and never closes. */
export function openFence(body: string): string | null {
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const m = FENCE.exec(line);
    if (!m?.[1]) continue;
    if (!fence) fence = m[1];
    else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2]?.trim()) fence = null;
  }
  return fence;
}

/** The headings of `text` with their levels. `alone`: the first is the note's own title, over every other. */
export function levelsOf(text: string): { heads: { at: number; line: number; title: string; level: number }[]; alone: boolean } {
  const heads = headingsOf(text).map(({ at, line, title }) => ({ at, line, title, level: levelAt(text, at) }));
  const top = heads[0];
  return { heads, alone: !!top && !text.slice(0, top.at).trim() && heads.every((h, i) => i === 0 || h.level > top.level) };
}

export function readParts(text: string): Doc {
  const { heads, alone } = levelsOf(text), own = alone ? heads.slice(1) : heads;
  const parts = own.map((h, i): Part => {
    const { body, gap } = cut(text.slice(h.at, own[i + 1]?.at ?? text.length)), rest = body.slice(headEnd(body));
    return { id: i, level: h.level, was: h.level, title: h.title, body, gap, words: Math.max(0, wordCount(body) - 1), open: extractActionItemLines(body).length, first: firstWords(rest) };
  });
  return { lead: cut(text.slice(0, own[0]?.at ?? text.length)), parts, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

/** Whether a note has enough headings to arrange. */
export const canArrange = (text: string): boolean => text.includes("#") && headingsOf(text).length > 1;

export interface Step { doc: Doc; pick: number; said: string }
/** An arrangement under way: kept while the note stays open, so closing the sheet loses nothing. */
export interface Work { base: string; steps: readonly Step[] }
export const startWork = (base: string): Work => { const doc = readParts(base); return { base, steps: [{ doc, pick: doc.parts[0]?.id ?? 0, said: "" }] }; };

// ---------------------------------------------------------------- the tree

/** Where the part at `i` ends, with everything under it. */
export function endOf(parts: readonly Part[], i: number): number {
  const p = parts[i];
  let j = i + 1;
  if (p && !p.took) while (j < parts.length && (parts[j]?.level ?? 0) > p.level) j++;
  return j;
}

export interface Row {
  depth: number; parent: number; end: number;
  /** Which of its parent's parts it is, from 1, and how many there are. */
  pos: number; size: number;
  /** Counted with everything under it. */
  words: number; open: number;
}

export function rowsOf(parts: readonly Part[]): Row[] {
  const rows: Row[] = [], up: number[] = [], counts = new Map<number, number>();
  const close = (level: number, at: number) => {
    for (let top = up[up.length - 1]; top !== undefined && (parts[top]?.level ?? 0) >= level; top = up[up.length - 1]) {
      const row = rows[top], over = row && rows[row.parent];
      if (row) row.end = at;
      if (row && over) { over.words += row.words; over.open += row.open; }
      up.pop();
    }
  };
  parts.forEach((p, i) => {
    close(p.level, i);
    const parent = up[up.length - 1] ?? -1, pos = (counts.get(parent) ?? 0) + 1;
    counts.set(parent, pos);
    const all = p.took ?? [p];
    rows.push({ depth: up.length, parent, end: i + 1, pos, size: 0, words: all.reduce((n, x) => n + x.words, 0), open: all.reduce((n, x) => n + x.open, 0) });
    up.push(i);
  });
  close(0, parts.length);
  for (const r of rows) r.size = counts.get(r.parent) ?? 1;
  return rows;
}

/**
 * Where the part at `i` can stand, as places in `parts` ("before the one at"), its own included, in order. It goes nowhere
 * that would put other parts under it, or itself under one that left the note.
 */
export function placesFor(parts: readonly Part[], i: number): number[] {
  const p = parts[i];
  if (!p) return [];
  const j = endOf(parts, i), out: number[] = [];
  let underLink = false;
  for (let k = 0; k <= parts.length; k++) {
    if (k === i) { out.push(i); k = j - 1; continue; }
    const next = parts[k];
    if (k !== j && (!next || next.level <= p.level) && !underLink) out.push(k);
    if (next && next.level < p.level) underLink = !!next.took;
  }
  return out;
}

/** The neighbours [a, b) and [b, c) change places; the empty lines after each stay where they were. */
function swap(parts: readonly Part[], a: number, b: number, c: number): Part[] {
  const x = parts.slice(a, b), y = parts.slice(b, c), endX = x[x.length - 1], endY = y[y.length - 1];
  if (!endX || !endY) return [...parts];
  y[y.length - 1] = { ...endY, gap: endX.gap };
  x[x.length - 1] = { ...endX, gap: endY.gap };
  return [...parts.slice(0, a), ...y, ...x, ...parts.slice(c)];
}

export interface Moved { parts: readonly Part[]; at: number }

/** The part at `i`, with everything under it, put at `to` (one of `placesFor`): one place at a time, so any way there is the same. */
export function moveTo(parts: readonly Part[], i: number, to: number): Moved | null {
  const places = placesFor(parts, i), long = endOf(parts, i) - i, want = places.indexOf(to);
  let step = places.indexOf(i), at = i, now = parts;
  if (want < 0 || want === step) return null;
  while (step > want) { const next = places[--step] ?? 0; now = swap(now, next, at, at + long); at = next; }
  while (step < want) { const next = places[++step] ?? parts.length; now = swap(now, at, at + long, next); at = next - long; }
  return { parts: now, at };
}

/** One place up (-1) or down (1). Null at the end of the way. */
export function moveBy(parts: readonly Part[], i: number, by: -1 | 1): Moved | null {
  const places = placesFor(parts, i), to = places[places.indexOf(i) + by];
  return to === undefined ? null : moveTo(parts, i, to);
}

const shifted = (parts: readonly Part[], i: number, j: number, by: number): Part[] => parts.map((p, k) => (k >= i && k < j ? { ...p, level: p.level + by } : p));

/**
 * One level in: under the part before it. Null when there is none, or when a heading would be deeper than headings go.
 * One level out: beside the part it is under, after everything that part holds, so no other part changes what it is under.
 */
export function moveLevel(parts: readonly Part[], i: number, way: "in" | "out"): Moved | null {
  const rows = rowsOf(parts), p = parts[i], row = rows[i];
  if (!p || !row || p.took) return null;
  const j = row.end;
  if (way === "in") {
    let before = i - 1;
    while (before >= 0 && rows[before]?.parent !== row.parent) before--;
    const over = parts[before];
    if (!over || over.took) return null;
    const by = over.level + 1 - p.level;
    if (parts.slice(i, j).some((x) => x.level + by > DEEPEST)) return null;
    return { parts: shifted(parts, i, j, by), at: i };
  }
  const over = parts[row.parent], end = rows[row.parent]?.end ?? j;
  if (!over) return null;
  const now = shifted(parts, i, j, over.level - p.level);
  return end > j ? { parts: swap(now, i, j, end), at: i + end - j } : { parts: now, at: i };
}

/** The part at `i` leaves for a note of its own; a link stands where it was. */
export function takeOut(parts: readonly Part[], i: number): readonly Part[] {
  const p = parts[i], j = endOf(parts, i), took = parts.slice(i, j), last = took[took.length - 1];
  if (!p || p.took || !last) return parts;
  return [...parts.slice(0, i), { ...p, took, gap: last.gap }, ...parts.slice(j)];
}

/** The part that was to leave stays after all, as it was. */
export function keepHere(parts: readonly Part[], i: number): readonly Part[] {
  const p = parts[i];
  if (!p?.took) return parts;
  const back = p.took.map((x, k, all) => (k === all.length - 1 ? { ...x, gap: p.gap } : x));
  return [...parts.slice(0, i), ...back, ...parts.slice(i + 1)];
}

/** Without the part at `i` and everything under it. How the note ends stays as it is. */
export function drop(doc: Doc, i: number): Doc {
  const j = endOf(doc.parts, i), gone = doc.parts[j - 1];
  if (!gone) return doc;
  const parts = [...doc.parts.slice(0, i), ...doc.parts.slice(j)];
  if (j < doc.parts.length) return { ...doc, parts };
  const last = parts[parts.length - 1];
  if (last) { parts[parts.length - 1] = { ...last, gap: gone.gap }; return { ...doc, parts }; }
  return { ...doc, parts, lead: doc.lead.body ? { ...doc.lead, gap: gone.gap } : { body: "", gap: "" } };
}

/** Where a part stands now, in words: "after “Dates”", "first under “Plan”", "first". */
export function placeWords(parts: readonly Part[], i: number): string {
  const rows = rowsOf(parts), row = rows[i];
  let before = i - 1;
  while (before >= 0 && rows[before]?.parent !== row?.parent) before--;
  if (before >= 0) return `after “${parts[before]?.title}”`;
  const over = parts[row?.parent ?? -1];
  return over ? `first under “${over.title}”` : "first";
}

// ---------------------------------------------------------------- the note, and the new notes

export interface NewNote { id: number; name: string; text: string; words: number; open: number; first: string }
export interface Written {
  text: string;
  /** Where each part's line starts in it. */
  at: ReadonlyMap<number, number>;
  notes: readonly NewNote[];
}

const headed = (p: Part, level: number): string => (level === p.was ? p.body : p.body.replace(LEVEL, (_, before: string) => before + "#".repeat(level)));

/** Gives each new note a name that a `[[link]]` finds, and that no other note has. */
export function namer(taken: Iterable<string>): (title: string) => string {
  const used = new Set([...taken].map((t) => t.trim().toLowerCase()));
  return (title) => {
    let base = title.replace(/[[\]|]/g, "").replace(/\s+/g, " ").trim() || "Untitled part";
    if (base.length > NAME_MOST) base = `${base.slice(0, NAME_MOST).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    return name;
  };
}

/** `out` with an empty line at its end, so that what comes next stands on its own. */
const spaced = (out: string, eol: string): string => { let now = out; while (now && !/\n[^\S\n]*\n$/.test(now.slice(-80))) now += eol; return now; };

/** The parts from `parts` one after the other, their levels changed by `by`. A new note is put in `notes` for each that leaves. */
function join(start: string, parts: readonly Part[], by: number, eol: string, name: (title: string) => string, notes: NewNote[], at?: Map<number, number>): string {
  let out = start;
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    if (p.took) {
      // The link is a line of its own, whatever stood before the part.
      out = spaced(out, eol);
      at?.set(p.id, out.length);
      out += `[[${newNote(p.took, eol, name, notes)}]]`;
    } else {
      at?.set(p.id, out.length);
      out += headed(p, p.level + by);
      // A code block that ran to the end of the note is closed when something comes after it now.
      const fence = last ? null : openFence(p.body);
      if (fence) out += eol + fence;
    }
    if (!last) out += p.gap || eol;
  });
  return out;
}

/** `took` as a note: its heading is the title, and what is under it moves up with it. Answers the title. */
function newNote(took: readonly Part[], eol: string, name: (title: string) => string, notes: NewNote[]): string {
  const [root, ...rest] = took;
  if (!root) return "";
  const title = name(root.title), end = headEnd(root.body), head = root.body.slice(0, end);
  // A link in the heading, words past the length of a title and signs a link cannot hold would be lost: it goes first in the text too.
  const kept = /\]\(|\[\[/.test(head) || !title.startsWith(root.title.replace(/\s+/g, " ").trim()) ? eol + eol + head.replace(LEVEL, "").trim() + (root.body.length > end ? eol : "") : "";
  const spot = notes.length;
  const own: NewNote = { id: root.id, name: title, text: "", words: took.reduce((n, p) => n + p.words, 0), open: took.reduce((n, p) => n + p.open, 0), first: root.first };
  notes.push(own);
  const start: Part = { ...root, was: 1, body: `# ${title}${kept}${root.body.slice(end)}` };
  notes[spot] = { ...own, text: join("", [start, ...rest], 1 - root.level, eol, name, notes) };
  return title;
}

/** The note as `doc` has it, and the notes that leave it. `taken`: the titles there are already. */
export function write(doc: Doc, taken: Iterable<string> = []): Written {
  const notes: NewNote[] = [], at = new Map<number, number>(), last = doc.parts[doc.parts.length - 1];
  const start = doc.lead.body + doc.lead.gap;
  return { text: last ? join(start, doc.parts, 0, doc.eol, namer(taken), notes, at) + last.gap : start, at, notes };
}

/** Every part of the top level as a note, and the note as what stood before them and a list of links. */
export function writeSplit(doc: Doc, taken: Iterable<string> = []): Written {
  const name = namer(taken), notes: NewNote[] = [], links: string[] = [], { eol, lead } = doc;
  for (let i = 0; i < doc.parts.length; i = endOf(doc.parts, i)) links.push(`- [[${newNote(doc.parts[i]?.took ?? doc.parts.slice(i, endOf(doc.parts, i)), eol, name, notes)}]]`);
  const [first, second] = links.map((l) => l.slice(4, -2));
  // Without words of its own at the top, the note takes a name from its parts: a list of links is no title.
  let out = lead.body ? lead.body + lead.gap : `# ${links.length > 2 ? `${first} and ${links.length - 1} more` : `${first} and ${second}`}${eol}${eol}`;
  out = spaced(out, eol);
  return { text: out + links.join(eol) + (doc.parts[doc.parts.length - 1]?.gap ?? ""), at: new Map(), notes };
}

/** How many notes `writeSplit` makes of its top level. */
export function topCount(parts: readonly Part[]): number { let n = 0; for (let i = 0; i < parts.length; i = endOf(parts, i)) n++; return n; }

/** The Markdown of the part at `i`, as the note has it. */
export const partText = (doc: Doc, i: number): string => write({ ...doc, lead: { body: "", gap: "" }, parts: doc.parts.slice(i, endOf(doc.parts, i)) }).text.trimEnd();

/** The one stretch that makes `after` of `before`, never through the middle of a character. */
export function changeOf(before: string, after: string): { from: number; to: number; insert: string } {
  const most = Math.min(before.length, after.length);
  let from = 0, back = 0;
  while (from < most && before[from] === after[from]) from++;
  if (from && /[\uD800-\uDBFF]/.test(before[from - 1] ?? "")) from--;
  while (back < most - from && before[before.length - 1 - back] === after[after.length - 1 - back]) back++;
  if (back && /[\uDC00-\uDFFF]/.test(before[before.length - back] ?? "")) back--;
  return { from, to: before.length - back, insert: after.slice(from, after.length - back) };
}

const quoted = (names: readonly string[]): string => (names.length < 3 ? names.map((n) => `“${n}”`).join(" and ") : `${names.length} parts`);
/** What was done to the note, once it is. */
export function doneWords(before: Doc, after: Doc, notes: readonly NewNote[]): string {
  if (!notes.length) return before.parts.length > after.parts.length ? "Arranged the note without the parts you deleted." : "Arranged the parts of this note.";
  return `Made ${quoted(notes.map((n) => n.name))} ${notes.length === 1 ? "its own note" : "their own notes"}, with ${notes.length === 1 ? "a link" : "links"} here.`;
}
export const wordsOf = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "word" : "words"}`;
export const todosOf = (n: number): string => `${n.toLocaleString()} open ${n === 1 ? "to-do" : "to-dos"}`;
