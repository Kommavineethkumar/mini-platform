// "Move part of a note" (labs, `labsMovePart`), without a view: which part a selection or a caret stands for, how it reads in
// the note it goes to, and what stays in its place. Lines are kept as they are (to-dos, ticks, tables, quotes with their source,
// pictures); only list levels, heading levels and the first number of a list are fitted to where they arrive.
import { plainLine, scanLines, titleOf, titleSpan } from "../core";
import { depth, editTo, itemOf, renumber, withChildren } from "../insert/listRules";
import type { Edit } from "../insert/rules";
import { headingsOf, plainTitle, sameHeading, type Heading } from "../outline/headings";

/** A part of a note that can go: `text` is the note from `from` to `to`. `words`: not whole lines, exactly what was selected. */
export interface Part { kind: "words" | "lines" | "section"; label: string; from: number; to: number; text: string }
/** The parts a person can choose between, the narrowest first, and the one meant until they do. */
export interface Offer { parts: Part[]; first: number }

interface Row { at: number; text: string; code: boolean }
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const QUOTED = /^\s{0,3}>/;
/** A quote's source line, as sources/parse.ts reads it. */
const SOURCE = /^\s{0,3}>\s*(?:—|–|--)\s*Source:/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const WORD = /[\p{L}\p{N}]/u;

function rowsOf(text: string): Row[] {
  let at = 0;
  return scanLines(text).map(({ text: line, code }) => {
    const row = { at, text: line, code }, nl = text.indexOf("\n", at);
    at = nl < 0 ? text.length : nl + 1;
    return row;
  });
}
const levelOf = (row: Row | undefined): number => (row && !row.code ? HEADING.exec(row.text)?.[1]?.length ?? 0 : 0);
const blank = (row: Row | undefined): boolean => !row?.text.trim();
/** The row that offset `pos` is on. */
const rowAt = (rows: readonly Row[], pos: number): number => { let i = rows.length - 1; while (i > 0 && (rows[i]?.at ?? 0) > pos) i--; return i; };
/** The last row of the note's title (and of pictures over it): it always stays. */
const titleRow = (text: string, rows: readonly Row[]): number => { const t = titleSpan(text); return t ? rowAt(rows, t.start) : -1; };

/** The list item row `i` is on or belongs to (a line set in under it), or -1. */
function itemRow(rows: readonly Row[], i: number): number {
  let at = i;
  while (at > 0 && !blank(rows[at]) && !rows[at]?.code && !itemOf(rows[at]?.text ?? "") && /^[ \t]/.test(rows[at]?.text ?? "")) at--;
  return !rows[at]?.code && itemOf(rows[at]?.text ?? "") ? at : -1;
}
/** The rows of the table row `i` is in, or null. */
function tableAt(rows: readonly Row[], i: number): [number, number] | null {
  const piped = (r: Row | undefined) => !!r && !r.code && r.text.includes("|");
  if (!piped(rows[i])) return null;
  let a = i, b = i;
  while (piped(rows[a - 1])) a--;
  while (piped(rows[b + 1])) b++;
  return rows.slice(a + 1, b + 1).some((r) => r.text.includes("-") && TABLE_RULE.test(r.text)) ? [a, b] : null;
}

/** Rows `a`..`b` with everything that belongs to them: a whole table, code block or quote, nested items, all under a heading. */
function whole(rows: readonly Row[], a: number, b: number, title: number): [number, number] {
  const lines = rows.map((r) => r.text), quoted = (i: number) => !!rows[i] && !rows[i]?.code && QUOTED.test(rows[i]?.text ?? "");
  for (let was = ""; was !== `${a} ${b}`;) {
    was = `${a} ${b}`;
    while (rows[a]?.code && rows[a - 1]?.code) a--;
    while (rows[b]?.code && rows[b + 1]?.code) b++;
    a = tableAt(rows, a)?.[0] ?? a; b = tableAt(rows, b)?.[1] ?? b;
    while (quoted(a) && quoted(a - 1)) a--;
    while (quoted(b) && quoted(b + 1)) b++;
    // A quote and the line that says where it came from can stand a line apart.
    if (quoted(a) && SOURCE.test(rows[a]?.text ?? "") && blank(rows[a - 1]) && quoted(a - 2)) a -= 2;
    if (quoted(b) && blank(rows[b + 1]) && SOURCE.test(rows[b + 2]?.text ?? "")) b += 2;
    const item = itemRow(rows, a);
    if (item > title) a = item;
    for (let i = a; i <= b; i++) {
      const it = rows[i]?.code ? null : itemOf(lines[i] ?? ""), level = levelOf(rows[i]);
      if (it) b = Math.max(b, withChildren(lines, i, it) - 1);
      if (level) { let end = i + 1; while (end < rows.length && !(levelOf(rows[end]) && levelOf(rows[end]) <= level)) end++; b = Math.max(b, end - 1); }
    }
    a = Math.max(a, title + 1);
    while (a < b && blank(rows[a])) a++;
    while (b > a && blank(rows[b])) b--;
  }
  return [a, b];
}

function labelOf(rows: readonly Row[]): string {
  const first = rows[0], all = (ok: (r: Row) => boolean) => rows.every(ok);
  if (levelOf(first)) return "Section";
  if (all((r) => r.code)) return "Code";
  if (tableAt(rows, 0)?.[1] === rows.length - 1) return "Table";
  if (all((r) => QUOTED.test(r.text) || blank(r))) return "Quote";
  const top = first && itemOf(first.text);
  if (top) return rows.slice(1).some((r) => { const it = itemOf(r.text); return !it ? !/^[ \t]/.test(r.text) : depth(it.indent) <= depth(top.indent); }) ? "Lines" : "List item";
  return rows.length === 1 || all((r) => !blank(r) && !itemOf(r.text)) ? "Paragraph" : "Lines";
}

/** What the selection `from`..`to`, or the caret when they are one, stands for. Null: nothing that can go (the title stays). */
export function offerFor(text: string, from: number, to: number): Offer | null {
  const rows = rowsOf(text), title = titleRow(text, rows);
  const part = (kind: Part["kind"], [a, b]: [number, number]): Part => {
    const last = rows[b], start = rows[a]?.at ?? 0, end = (last?.at ?? 0) + (last?.text.length ?? 0);
    return { kind, label: labelOf(rows.slice(a, b + 1)), from: start, to: end, text: text.slice(start, end) };
  };
  const caret = from === to;
  // The space around a selection holds nothing: one that ends at the start of a line does not hold that line.
  while (from < to && !text[from]?.trim()) from++;
  while (to > from && !text[to - 1]?.trim()) to--;
  if (!caret && from === to) return null;
  let a = rowAt(rows, from), b = rowAt(rows, to);
  if (b <= title) return null;
  a = Math.max(a, title + 1);
  while (a < b && blank(rows[a])) a++;
  const at = a;
  let lines: Part | null = null;
  if (caret && !blank(rows[a]) && itemRow(rows, a) < 0 && !levelOf(rows[a])) {
    // A paragraph can be written over several lines.
    const plain = (i: number) => i > title && !!rows[i] && !blank(rows[i]) && !levelOf(rows[i]) && !itemOf(rows[i]?.text ?? "");
    while (plain(a - 1)) a--;
    while (plain(b + 1)) b++;
  }
  if (!blank(rows[a])) lines = part("lines", whole(rows, a, b, title));
  // The part of the note around it, down to the next heading like its own.
  let head = lines ? rowAt(rows, lines.from) : at;
  while (head > title && !levelOf(rows[head])) head--;
  const around = head > title && !(lines && levelOf(rows[rowAt(rows, lines.from)])) ? part("section", whole(rows, head, head, title)) : null;
  const parts = [lines, around && (!lines || around.to >= lines.to) ? around : null].filter((p): p is Part => !!p);
  if (caret) return parts.length ? { parts, first: lines && (lines.label === "Paragraph" || lines.label === "Quote") && parts[1] ? 1 : 0 } : null;
  if (!lines) return null;
  // Exactly what was selected, without the spaces around it. Half a table or half a code block is no text of its own.
  let s = Math.max(from, rows[title + 1]?.at ?? 0);
  const e = to;
  while (s < e && !text[s]?.trim()) s++;
  if (s === lines.from && e === lines.to) return { parts, first: 0 };
  const words = text.slice(s, e), rough = rows.slice(a, b + 1).some((r) => r.code) || (/[|\n]/.test(words) && (tableAt(rows, a) || tableAt(rows, b)));
  if (!words || rough) return { parts, first: 0 };
  parts.unshift({ kind: "words", label: "Selected words", from: s, to: e, text: words });
  // Whole words chosen inside one plain line were chosen on purpose; anything else was meant as the lines it touches.
  const line = rows[a], clean = !(WORD.test(text[s - 1] ?? "") && WORD.test(text[s] ?? "")) && !(WORD.test(text[e] ?? "") && WORD.test(text[e - 1] ?? ""));
  return { parts, first: a === b && line && clean && lines.label === "Paragraph" ? 0 : 1 };
}

// ---- how it reads where it goes

const lead = (line: string): number => depth(/^[ \t]*/.exec(line)?.[0] ?? "");
/** `line` without its first `cols` columns of space. */
const cut = (line: string, cols: number): string => { let i = 0, n = 0; while (n < cols && (line[i] === " " || line[i] === "\t")) n += line[i++] === "\t" ? 2 : 1; return line.slice(i); };

/** `text` with its list levels from the edge and its highest heading at `level`. */
export function fitted(text: string, level: number): string {
  const rows = rowsOf(text), top = Math.min(...rows.map((r) => levelOf(r) || 9));
  let edge = Number.POSITIVE_INFINITY;
  return rows.map((r) => {
    if (blank(r)) return r.text.trim();
    edge = Math.min(edge, lead(r.text));
    const line = cut(r.text, edge), was = levelOf(r);
    return was ? line.replace(/#{1,6}/, "#".repeat(Math.max(1, Math.min(6, was - top + level)))) : line;
  }).join("\n");
}
/** A numbered list counts from `start`. */
function counted(text: string, start: number): string {
  const lines = text.split("\n"), first = itemOf(lines[0] ?? "");
  if (first?.num == null || first.num === start) return text;
  renumber(lines, 0, first, first.num, start);
  return lines.join("\n");
}

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** `text` without its first line when `title` says it already: a heading, a plain item with what is under it, a line on its own. */
function untitled(text: string, title: string): string {
  const rows = rowsOf(text), first = rows[0];
  if (!first || first.code) return text;
  const rest = text.slice(rows[1]?.at ?? text.length).replace(/^(?:[ \t]*\r?\n)+/, "");
  const heading = levelOf(first) ? HEADING.exec(first.text)?.[2] ?? "" : null;
  if (heading !== null) {
    const said = new Set(wordsOf(title));
    return plainTitle(heading) === heading && wordsOf(heading).every((w) => said.has(w)) ? rest : text;
  }
  const it = itemOf(first.text);
  if (it?.box || (it && labelOf(rows) !== "List item")) return text;
  return (it ? first.text.slice(it.words) : first.text).trim().toLowerCase() === title.trim().toLowerCase() ? rest : text;
}

const TITLE_MOST = 60;
/** A title for the part as a note of its own: its heading, or the first words of it. */
export function titleFor(part: Part): string {
  const rows = rowsOf(part.text);
  const row = rows.find((r) => !(r.code && /^\s*(?:`{3,}|~{3,})/.test(r.text)) && WORD.test(plainLine(r.text)));
  if (!row) return "";
  const said = (levelOf(row) ? plainTitle(HEADING.exec(row.text)?.[2] ?? "") : plainLine(row.text.replace(/\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g, (_m, t: string, l?: string) => l ?? t).replace(/^(\s*)\d+[.)]\s+/, "$1")))
    .replace(/[[\]|]/g, "").replace(/\s+/g, " ").trim();
  if (said.length <= TITLE_MOST) return said.replace(/[\s.,:;–—-]+$/, "");
  const clause = /^.{12,}?(?=[.!?:;,](?:\s|$)|\s[–—-]\s)/.exec(said)?.[0];
  return (clause && clause.length <= TITLE_MOST ? clause : said.slice(0, TITLE_MOST - 12).replace(/\s+\S*$/, "")).replace(/[\s.,:;–—-]+$/, "");
}

/** The part as a note of its own. Its title is what a link to it says. */
export function ownNote(part: Part, title: string): string {
  const head = `# ${title.trim()}`, body = fitted(untitled(part.text, title), 2).trimEnd();
  return body ? `${head}\n\n${counted(body, 1)}` : head;
}

/** The headings of a note the part can go under: all but its title. */
export function placesIn(text: string): Heading[] {
  const rows = rowsOf(text), title = titleRow(text, rows);
  return headingsOf(text).filter((h) => h.line > title);
}

/**
 * `text` with the part put in: at the end of what is right under `under`, or at the end of the note. Null when that heading is
 * not there any more.
 */
export function withPart(text: string, part: Part, under: { heading: Heading; index: number } | null): string | null {
  const rows = rowsOf(text), places = placesIn(text), title = titleRow(text, rows);
  let level = Math.min(...places.map((h) => levelOf(rows[h.line]))), end = rows.length - 1, own = title >= 0 && !places.length ? titleOf(text) : "";
  if (under) {
    const h = sameHeading(places, under.heading, under.index);
    if (h?.title !== under.heading.title) return null;
    level = levelOf(rows[h.line]) + 1; own = h.title; end = h.line + 1;
    while (end < rows.length && !levelOf(rows[end])) end++;
    end--;
  }
  while (end > 0 && blank(rows[end])) end--;
  const said = own ? untitled(part.text, own) : part.text, last = rows[end];
  let piece = fitted(said || part.text, Number.isFinite(level) ? Math.min(6, level) : 2).trimEnd();
  if (!last || blank(last)) return counted(piece, 1);
  // A list goes on from a list like it, and starts right under its heading.
  const next = itemOf(piece.split("\n")[0] ?? ""), above = last.code ? null : itemOf(last.text);
  const joined = !!next && !!above && (next.num === null) === (above.num === null || depth(above.indent) > 0) && !!next.box === !!above.box;
  let count = 1;
  if (joined && next.num !== null) for (let i = end; i > title && !blank(rows[i]); i--) { const it = itemOf(rows[i]?.text ?? ""); if (it && !depth(it.indent)) { count = (it.num ?? 0) + 1; break; } }
  piece = counted(piece, count);
  const stop = last.at + last.text.length;
  return `${text.slice(0, stop)}${joined || (next && levelOf(last)) ? "\n" : "\n\n"}${piece}${text.slice(stop)}`;
}

// ---- what stays

const LABEL_MOST = 60;
const linkable = (words: string): boolean => !!words && !/[[\]|\n]/.test(words);
const linkTo = (title: string, words = ""): string => (linkable(words) && words.toLowerCase() !== title.toLowerCase() ? `[[${title}|${words}]]` : `[[${title}]]`);

/** The link left in the part's place, with the marks its line keeps: a list item stays one, a section keeps its heading. */
export function linkFor(text: string, part: Part, title: string): string {
  if (part.kind === "words") {
    // A few words stay as they read, as the link's own words. In a table a link's own words would end the cell.
    const stop = /[.,:;!?]*$/.exec(part.text)?.[0] ?? "", said = plainTitle(part.text.slice(0, part.text.length - stop.length));
    const rows = rowsOf(text), cell = !!tableAt(rows, rowAt(rows, part.from));
    return `${linkTo(title, said.length <= LABEL_MOST && !cell ? said : "")}${stop}`;
  }
  const rows = rowsOf(part.text), first = rows[0], level = levelOf(first), it = first && itemOf(first.text);
  // Several sections go behind one plain link: no one heading speaks for them.
  if (level) return rows.slice(1).some((r) => { const l = levelOf(r); return l > 0 && l <= level; }) ? linkTo(title) : `${"#".repeat(level)} ${linkTo(title, plainTitle(HEADING.exec(first?.text ?? "")?.[2] ?? ""))}`;
  return `${it && !first?.code ? `${it.indent}${it.bullet} ` : ""}${linkTo(title)}`;
}

const lineCount = (s: string): number => s.split("\n").length - 1;
/** The change to the note the part leaves: `link` in its place, or nothing. */
export function leaving(text: string, part: Part, link: string | null): Edit {
  let before = text.slice(0, part.from), after = text.slice(part.to);
  if (part.kind === "words") {
    if (!link && /(^|\s)$/.test(before) && /^(?:[ \t]|[.,:;!?)]|\r?\n|$)/.test(after)) { if (/^[ \t]/.test(after)) after = after.slice(1); else before = before.replace(/[ \t]$/, ""); }
    const kept = before + (link ?? "");
    return editTo(text, kept + after, kept.length);
  }
  if (!link) {
    const over = /(?:[ \t]*\r?\n)*$/.exec(before)?.[0] ?? "", under = /^(?:[ \t]*(?:\r?\n|$))*/.exec(after)?.[0] ?? "";
    before = before.slice(0, before.length - over.length); after = after.slice(under.length);
    before += after ? "\n".repeat(Math.max(1, lineCount(over), lineCount(under))) : /\n$/.test(text) ? "\n" : "";
  }
  const kept = before + (link ?? ""), first = itemOf(part.text.split("\n")[0] ?? "");
  let now = kept + after;
  if (first?.num != null) {
    // The numbers after it follow on.
    const lines = now.split("\n"), at = lineCount(kept) + (link ? 1 : 0), next = itemOf(lines[at] ?? ""), want = first.num + (link ? 1 : 0);
    if (next?.num != null && next.num > want) { renumber(lines, at, first, next.num, want); now = lines.join("\n"); }
  }
  return editTo(text, now, kept.length);
}

/** `text` after `e`. */
export const applied = (text: string, e: Pick<Edit, "from" | "to" | "insert">): string => text.slice(0, e.from) + e.insert + text.slice(e.to);
/** The part where it stands in a text that changed since, when it is there exactly once. */
export function foundAgain(text: string, part: Part): Part | null {
  const at = text.indexOf(part.text);
  return at >= 0 && text.indexOf(part.text, at + 1) < 0 ? { ...part, from: at, to: at + part.text.length } : null;
}
