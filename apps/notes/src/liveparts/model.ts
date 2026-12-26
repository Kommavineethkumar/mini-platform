// A part of a note, shown in another: a line `![[Title]]` or `![[Title#Heading]]` stands for the words of
// that note, or of the part under that heading, as they are now. Which words those are, and the note with them written out for a
// place that cannot follow (paper, a web page, a page of the organisation). The line is what Obsidian and others write too, so a
// note read elsewhere still says what it shows. Pure; no view.
import { targetOf } from "../connections/peek";
import { linksIn } from "../connections/model";
import { scanLines, titleOf, titleSpan, type Note } from "../core";
import { footnotesOf } from "../facts/footnotes";
import { headingsOf } from "../outline/headings";

/** What the line says: the link, and the words to call it by when it has some of its own. */
export interface Embed { link: string; label?: string }

const LINE = /^\s{0,3}!\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]\s*$/;
/** A line that is nothing but `![[…]]`. A picture's file name is not a note's: `![[photo.png]]` stays as it is written. */
export function embedOf(line: string): Embed | null {
  const m = line.includes("![[") ? LINE.exec(line) : null, link = m?.[1]?.trim();
  if (!link || /\.(?:png|jpe?g|gif|webp|svg|avif|pdf|mp3|m4a|wav|mp4|mov|webm)$/i.test(link)) return null;
  const label = m?.[2]?.trim();
  return { link, ...(label ? { label } : {}) };
}

export const hasEmbeds = (text: string): boolean => text.includes("![[") && scanLines(text).some((l) => !l.code && embedOf(l.text) !== null);
export const embedLine = (title: string, heading?: string): string => `![[${title}${heading ? `#${heading}` : ""}]]`;

const LEVEL = /^\s{0,3}(#{1,6})\s/;
const TITLE_MOST = 80;

/** The words a link stands for. `from`: the line of its note they start on, so a box ticked in them is the box of that line. */
export interface Part<T extends Note> {
  note: T; title: string;
  /** The heading it is under, as the note has it. Absent: the whole note. */
  heading?: string;
  /** The link names a heading the note does not have (any more). The whole note is not shown in its place. */
  lost?: string;
  /** Its words, without the title or heading that is said over them. */
  text: string; from: number;
  empty: boolean;
}

export function partOf<T extends Note>(notes: readonly T[], link: string): Part<T> | null {
  const to = targetOf(notes, link);
  if (!to) return null;
  const { note } = to, lines = note.text.split(/\r?\n/), title = titleOf(note.text), cut = link.indexOf("#");
  const whole = to.line === undefined && !(cut > 0 && titleOf(note.text).trim().toLowerCase() !== link.trim().toLowerCase());
  if (to.line === undefined && !whole) return { note, title, lost: link.slice(cut + 1).replace(/^#+/, "").trim(), text: "", from: 0, empty: true };
  if (to.line !== undefined) {
    const level = LEVEL.exec(lines[to.line] ?? "")?.[1]?.length ?? 1, code = scanLines(note.text);
    let end = to.line + 1;
    while (end < lines.length && (code[end]?.code || (LEVEL.exec(lines[end] ?? "")?.[1]?.length ?? 7) > level)) end++;
    const heading = headingsOf(note.text).find((h) => h.line === to.line)?.title ?? link.slice(cut + 1).trim();
    return { note, title, heading, ...bodyFrom(lines, to.line + 1, end) };
  }
  // The title is said over the words. A first line too long to be one is words of the note and stays.
  const at = titleSpan(note.text), named = at ? note.text.slice(0, at.start).split("\n").length - 1 : -1;
  if (at && at.end - at.start <= TITLE_MOST && !lines[named]?.trimStart().startsWith("!")) {
    return named === 0 || !lines.slice(0, named).some((l) => l.trim()) ? { note, title, ...bodyFrom(lines, named + 1, lines.length) } : { note, title, ...bodyFrom([...lines.slice(0, named), "", ...lines.slice(named + 1)], 0, lines.length) };
  }
  return { note, title, ...bodyFrom(lines, 0, lines.length) };
}

function bodyFrom(lines: readonly string[], first: number, end: number): { text: string; from: number; empty: boolean } {
  let from = first, to = end;
  while (from < to && !lines[from]?.trim()) from++;
  while (to > from && !lines[to - 1]?.trim()) to--;
  return { text: lines.slice(from, to).join("\n"), from, empty: from >= to };
}

const MARK = /\[\^([A-Za-z0-9_-]{1,60})\](?!:)/g;
/** The footnotes a part names and does not hold, from the end of its note: `text` with them after it, each called `name(its name)`. */
export function withFootnotes(text: string, whole: string, name: (n: string) => string = (n) => n): string {
  if (!text.includes("[^")) return text;
  const all = footnotesOf(whole.split(/\r?\n/)), lines = text.split("\n"), own = footnotesOf(lines);
  if (!all) return text;
  const named = [...new Set([...text.matchAll(MARK)].map((m) => m[1] ?? ""))].filter((n) => all.of.has(n));
  const said = lines.map((l, i) => (own?.lines.has(i) ? l.replace(/^\[\^([^\]]+)\]:/, (_, n: string) => `[^${name(n)}]:`) : l.replace(MARK, (m, n: string) => (all.of.has(n) ? `[^${name(n)}]` : m)))).join("\n");
  const more = named.filter((n) => !own?.of.has(n)).map((n) => `[^${name(n)}]: ${all.of.get(n)?.text ?? ""}`);
  return more.length ? `${said}\n\n${more.join("\n")}` : said;
}

/** A part is the same one wherever it is named: its note and where in it. */
export const keyOfPart = (p: Pick<Part<Note>, "note" | "heading" | "from">): string => `${p.note.id}#${p.heading?.toLowerCase() ?? ""}`;
export const wholeKey = (id: string): string => `${id}#`;
/** Parts are shown inside parts this deep; past it a link stands there. */
export const DEEPEST = 3;

const shift = (line: string, by: number): string => line.replace(/^(\s{0,3})(#{1,6})(?=\s)/, (_, s: string, h: string) => s + "#".repeat(Math.max(1, Math.min(6, h.length + by))));

export interface Written { text: string; /** The notes whose words are in it, by title, each once. */ from: string[] }

/**
 * The note with the words of each part written where its line stands, for a place that cannot follow it. Its headings are set one
 * step under the heading they come to stand under; a whole note, and a part, come with their name as a heading. A part that is
 * not there, and one that would hold itself, is its name as a link.
 */
export function writeOut(text: string, notes: readonly Note[], openId?: string | null): Written {
  if (!text.includes("![[")) return { text, from: [] };
  const from = new Map<string, string>();
  let count = 0;
  const run = (body: string, over: number, trail: readonly string[]): string => {
    let level = over;
    return scanLines(body).map(({ text: line, code }) => {
      const marks = line.includes("![[") ? marksOf(line) : "", e = code ? null : embedOf(line.slice(marks.length));
      if (!e) { const h = code ? undefined : LEVEL.exec(line)?.[1]?.length; if (h) level = h; return line; }
      const p = partOf(notes, e.link), name = e.label ?? nameOf(p, e.link);
      if (!p || p.lost !== undefined || trail.includes(keyOfPart(p)) || trail.length > DEEPEST) return `${marks}[[${e.link}${name === e.link ? "" : `|${name}`}]]`;
      from.set(p.note.id, p.title);
      const n = ++count, words = withFootnotes(p.text, p.note.text, (x) => `${x}-p${n}`), head = Math.min(6, level + 1);
      // Its shallowest heading stands right under its name, however deep it was in its own note.
      const least = Math.min(...scanLines(words).map((l) => (l.code ? 7 : LEVEL.exec(l.text)?.[1]?.length ?? 7)));
      const moved = least > 6 ? words : scanLines(words).map((l) => (l.code ? l.text : shift(l.text, head + 1 - least))).join("\n");
      return under(marks, `${"#".repeat(head)} ${e.label ?? p.heading ?? p.title}\n\n${run(moved, head, [...trail, keyOfPart(p)])}`.trimEnd());
    }).join("\n");
  };
  return { text: run(text, 1, openId ? [wholeKey(openId)] : []), from: [...from.values()] };
}

/** What a part is called: "Kitchen › Costs". */
export const nameOf = (p: Pick<Part<Note>, "title" | "heading"> | null, link: string): string => (p ? (p.heading ? `${p.title} › ${p.heading}` : p.title) : link.replace(/#+/, " › "));

/** The words of the line at `n` in place of the line itself, with the same marks as in their own note; null when they are not there. */
export function putHere(text: string, n: number, raw: string, notes: readonly Note[]): string | null {
  const at = lineAt(text, n, raw), lines = text.split("\n"), e = at < 0 ? null : embedOf(raw), p = e && partOf(notes, e.link);
  if (!p || p.empty || p.lost !== undefined) return null;
  const taken = new Set([...text.matchAll(/\[\^([A-Za-z0-9_-]{1,60})\]/g)].map((m) => m[1] ?? "")), clash = (x: string) => (taken.has(x) ? `${x}-${p.note.id.replace(/[^A-Za-z0-9]/g, "").slice(-6)}` : x);
  const marks = marksOf(lines[at] ?? "");
  lines[at] = under(marks, withFootnotes(p.text, p.note.text, clash));
  return marks ? lines.join("\n") : spaced(lines, at);
}

/** Another part in place of the one at `n`, its own name kept off: it was for the other. */
export function putOther(text: string, n: number, raw: string, title: string, heading?: string): string | null {
  const at = lineAt(text, n, raw);
  if (at < 0) return null;
  const lines = text.split("\n");
  lines[at] = marksOf(lines[at] ?? "") + embedLine(title, heading);
  return lines.join("\n");
}
export function takeAway(text: string, n: number, raw: string): string | null {
  const at = lineAt(text, n, raw);
  if (at < 0) return null;
  const lines = text.split("\n");
  // One of the two empty lines around it goes with it.
  lines.splice(at, !lines[at - 1]?.trim() && at + 1 < lines.length && !lines[at + 1]?.trim() ? 2 : 1);
  return lines.join("\n");
}

/** What stands before a line in a quote or a box: its ">" marks. */
const marksOf = (line: string): string => /^(?:\s{0,3}>\s?)*/.exec(line)?.[0] ?? "";
const under = (marks: string, words: string): string => (marks ? words.split("\n").map((l) => (marks + l).trimEnd()).join("\n") : words);
const same = (a: string | undefined, b: string) => a !== undefined && a.replace(/\r$/, "").slice(b.trimStart().startsWith(">") ? 0 : marksOf(a).length) === b;
/** The line that was pressed: at the place it was drawn from, or, when the note moved meanwhile, the one line that says the same. */
function lineAt(text: string, n: number, raw: string): number {
  const lines = text.split("\n");
  if (same(lines[n], raw)) return n;
  const all = lines.flatMap((l, i) => (same(l, raw) ? [i] : []));
  return all.length === 1 ? all[0] ?? -1 : -1;
}
/** `lines`, with an empty line on either side of what now stands at `at`. */
function spaced(lines: string[], at: number): string {
  if (at > 0 && lines[at - 1]?.trim()) lines[at] = `\n${lines[at]}`;
  if (at + 1 < lines.length && lines[at + 1]?.trim()) lines[at] = `${lines[at]}\n`;
  return lines.join("\n");
}

/** The headings a link can name, each once and in order: the first of two alike is the one a link leads to. `depth` from 0. */
export function partsToPick(text: string): { heading: string; depth: number }[] {
  const own = titleOf(text).trim().toLowerCase(), seen = new Set<string>(), all = headingsOf(text);
  const heads = all.flatMap((h, i) => {
    const key = h.title.trim().toLowerCase();
    if ((i === 0 && key === own) || !key || seen.has(key) || /[#[\]|]/.test(h.title)) return [];
    seen.add(key);
    return [{ heading: h.title.trim(), depth: h.depth }];
  });
  const least = Math.min(...heads.map((h) => h.depth));
  return heads.map((h) => ({ ...h, depth: h.depth - least }));
}

/** The notes this one shows a part of, by the titles their lines name: for the words of a window. */
export const shownIn = (text: string): string[] => linksIn(text).filter((l) => text[l.start - 1] === "!").map((l) => l.title);
