// "Type / to add" (labs): the rules, without a view. What the characters before the caret ask for, which choices match, and
// the edit a choice makes; and what a paste becomes (spreadsheet cells as a table, a web address over words as a link).
// Every edit is one stretch of the text replaced by another, so one Undo takes it back.

import { folded } from "../accents";
import { newColumns } from "../columns/model";
import { OFFERED } from "../rich/box";

export type AddId = "heading" | "subheading" | "todo" | "bullets" | "numbers" | "table" | "quote" | "code" | "divider" | "date" | "note" | "source" | "drawing" | "recording" | "record" | "box" | "fold" | "columns" | "columns3" | "formula" | "diagram" | "inline" | "part" | "messages" | "pie" | `box-${string}`;
export interface AddChoice { id: AddId; label: string; /** An icon of the kit, or a sign of a character or two drawn in its place. */ icon?: string; glyph?: string; /** The marks it writes, shown at the end of the row. */ hint?: string; /** Other words people look for it by. */ words: string; /** Waits behind "More…" until a word is typed: a menu shows ten rows at most (docs/dev/SIMPLE_FIRST.md). */ later?: true }

export const ADD_CHOICES: readonly AddChoice[] = [
  { id: "heading", label: "Heading", glyph: "H", hint: "##", words: "title section h2" },
  { id: "subheading", label: "Small heading", glyph: "h", hint: "###", words: "subheading subtitle h3", later: true },
  { id: "todo", label: "To-do", icon: "check", hint: "- [ ]", words: "todo task checkbox checklist" },
  { id: "bullets", label: "Bulleted list", icon: "list", hint: "-", words: "bullets unordered points" },
  { id: "numbers", label: "Numbered list", glyph: "1.", hint: "1.", words: "ordered steps" },
  { id: "table", label: "Table", icon: "grid", hint: "| |", words: "columns rows cells" },
  { id: "quote", label: "Quote", glyph: "“", hint: ">", words: "blockquote citation", later: true },
  { id: "box", label: "Box", icon: "info", hint: "> [!note]", words: "callout note coloured colored highlight admonition panel" },
  { id: "fold", label: "Part that folds", icon: "right", hint: "> [!details]", words: "toggle details collapse accordion hide open close", later: true },
  { id: "columns", label: "Two columns", icon: "columns", hint: "> [!columns]", words: "side by side beside split layout" },
  { id: "source", label: "Quote from a source", icon: "bookmark", words: "cite highlight excerpt pdf bookmark kept", later: true },
  { id: "drawing", label: "Drawing", icon: "edit", words: "draw sketch pen highlighter diagram picture shape arrow handwriting ink" },
  { id: "recording", label: "Voice recording", icon: "mic", words: "record audio sound speak microphone memo dictate talk", later: true },
  { id: "record", label: "Record from a team app", icon: "grid", words: "card lead item status builder made app", later: true },
  { id: "code", label: "Code", icon: "code", hint: "```", words: "snippet block", later: true },
  { id: "formula", label: "Formula", glyph: "∑", hint: "$$", words: "math maths equation tex latex", later: true },
  { id: "diagram", label: "Diagram", icon: "branch", hint: "```mermaid", words: "flow flowchart chart graph process steps mermaid", later: true },
  { id: "divider", label: "Divider", icon: "minus", hint: "---", words: "line rule separator", later: true },
  { id: "date", label: "Today's date", icon: "cal", words: "date day calendar", later: true },
  { id: "note", label: "Link to a note", icon: "link", hint: "[[", words: "wiki page reference" },
  { id: "part", label: "Part of another note", icon: "layers", hint: "![[", words: "embed transclude show live include section synced", later: true },
];

/** Offered once a word is typed that asks for them: the menu before that stays short. */
export const MORE_CHOICES: readonly AddChoice[] = [
  ...OFFERED.filter((k) => k.id !== "note").map((k): AddChoice => ({ id: `box-${k.id}`, label: `${k.label} box`, icon: "info", hint: `> [!${k.id}]`, words: k.words })),
  { id: "columns3", label: "Three columns", icon: "columns", words: "side by side beside split layout" },
  { id: "inline", label: "Formula in the line", glyph: "x²", hint: "$ $", words: "math maths equation tex latex inline" },
  { id: "messages", label: "Diagram of messages", icon: "chat", hint: "```mermaid", words: "sequence mermaid conversation" },
  { id: "pie", label: "Pie chart", icon: "chart", hint: "```mermaid", words: "diagram mermaid share parts" },
];

/** `at`: where the "/", "[[" or "@" starts. The token runs from there to the caret. */
export interface Asked { kind: "add" | "note" | "who" | "part"; at: number; query: string; /** A part of a note is asked for ("[[Title#…"): the note, as it is written. `query` is what follows the "#". */ title?: string }

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** Whether offset `pos` is inside a fenced code block, or on one of its fence lines. */
export function inFence(text: string, pos: number): boolean {
  let open: string | null = null;
  for (let ls = 0; ls <= pos; ) {
    let le = text.indexOf("\n", ls);
    if (le < 0) le = text.length;
    const m = FENCE.exec(text.slice(ls, le));
    const mark = m?.[1];
    const here = pos <= le;
    if (mark) {
      if (here) return true;
      if (!open) open = mark;
      else if (mark[0] === open[0] && mark.length >= open.length && !m?.[2]?.trim()) open = null;
    } else if (here) return open !== null;
    ls = le + 1;
  }
  return open !== null;
}

export const lineFrom = (text: string, pos: number) => text.lastIndexOf("\n", pos - 1) + 1;
const lineTo = (text: string, pos: number) => { const i = text.indexOf("\n", pos); return i < 0 ? text.length : i; };
/** Whether `before` (a line up to the caret) leaves a code span open. */
export const inCodeSpan = (before: string) => (before.split("`").length - 1) % 2 === 1;

/** An open to-do up to a name being typed after "@", for "Give a to-do to a teammate" (who/). */
const WHO = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[ \]\s(?:.*[\s(])?@([^\s@{}](?:[^@{}]{0,39})|)$/;
/** The name that the text before the caret asks for: only in an open to-do, and never in code. */
export function askedWho(text: string, caret: number): Asked | null {
  const before = text.slice(lineFrom(text, caret), caret), query = WHO.exec(before)?.[1];
  if (query === undefined || inCodeSpan(before) || inFence(text, caret)) return null;
  return { kind: "who", at: caret - query.length - 1, query };
}
/** The people a typed name leaves, best first: the name's own start, then a later part of it. Two of one name cannot be told apart by it, so neither is offered. */
export function matchPeople<T extends { name: string }>(query: string, people: readonly T[], max = NOTE_ROWS): T[] {
  const q = query.toLocaleLowerCase(), names = people.map((p) => p.name.toLocaleLowerCase());
  const rank = (name: string) => (name.startsWith(q) ? 0 : name.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 9);
  return people.map((p, i) => ({ p, r: names.indexOf(names[i] ?? "") === names.lastIndexOf(names[i] ?? "") ? rank(names[i] ?? "") : 9 })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).slice(0, max).map((x) => x.p);
}

/**
 * What the text just before the caret asks for: "/word" at the start of a line or after a space, or "[[words". Nothing in
 * code, and nothing in "and/or", "https://" or "/usr/bin".
 */
export function asked(text: string, caret: number): Asked | null {
  const ls = lineFrom(text, caret);
  const before = text.slice(ls, caret);
  const link = /\[\[([^[\]|]{0,80})$/.exec(before);
  const add = link ? null : /(?:^|\s)\/((?:[^\s/][^/]{0,23})?)$/.exec(before);
  const hit = link ?? add;
  if (!hit || inCodeSpan(before.slice(0, hit.index)) || inFence(text, caret)) return null;
  const query = hit[1] ?? "";
  return { kind: link ? "note" : "add", at: caret - query.length - (link ? 2 : 1), query };
}

/** Whether the "[[" at `at` is to show the note ("![[") and not only to lead to it. */
export const showsNote = (text: string, at: number): boolean => text[at - 1] === "!";
/** "[[Title#words" with a note's title before the "#": its parts are what is asked for now. A title may hold a "#" of its own. */
export function askedPart(now: Asked | null, isTitle: (title: string) => boolean): Asked | null {
  if (now?.kind !== "note") return null;
  const cut = now.query.lastIndexOf("#"), title = now.query.slice(0, cut).trim();
  return cut > 0 && title && isTitle(title) ? { kind: "part", at: now.at, query: now.query.slice(cut + 1), title } : null;
}
/** The parts whose heading a typed word is in, in the note's own order. */
export const matchParts = <T extends { heading: string }>(query: string, parts: readonly T[]): T[] => { const q = folded(query.trim()); return q ? parts.filter((p) => folded(p.heading).includes(q)) : [...parts]; };

/** The choices a typed word leaves, best first: the label's own start, then a later word of it, then its other names. */
export function matchChoices(query: string, choices: readonly AddChoice[] = ADD_CHOICES): AddChoice[] {
  const q = query.toLowerCase();
  if (!q) return [...choices];
  const rank = (c: AddChoice): number => {
    const label = c.label.toLowerCase();
    if (label.startsWith(q)) return 0;
    if (q.includes(" ")) return 9;
    if (label.split(/[\s-]+/).some((w) => w.startsWith(q))) return 1;
    return c.words.split(" ").some((w) => w.startsWith(q)) ? 2 : 9;
  };
  return choices.map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).map((x) => x.c);
}

export const NOTE_ROWS = 8;
const LINKABLE = /^[^[\]|\n]+$/;
/** Note titles for "[[", in the order given (most recent first) among equals: a title's start, then a word's, then anywhere. */
export function matchTitles(query: string, titles: readonly string[], max = NOTE_ROWS): string[] {
  const q = folded(query.trim());
  const seen = new Set<string>();
  const groups: [string[], string[], string[]] = [[], [], []];
  for (const raw of titles) {
    const title = raw.trim(), key = title.toLowerCase();
    // A title that holds link marks cannot be pointed at by one.
    if (!title || seen.has(key) || !LINKABLE.test(title)) continue;
    seen.add(key);
    const low = folded(title), at = low.indexOf(q);
    if (at < 0) continue;
    groups[at === 0 ? 0 : low.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)) ? 1 : 2].push(title);
    if (groups[0].length >= max) break;
  }
  return groups.flat().slice(0, max);
}

/** Replace `from`..`to` with `insert`, then select `selFrom`..`selTo` of the new text. */
export interface Edit { from: number; to: number; insert: string; selFrom: number; selTo: number }
const edit = (from: number, to: number, insert: string, selFrom = from + insert.length, selTo = selFrom): Edit => ({ from, to, insert, selFrom, selTo });

/** A mark a line can start with: a heading, a quote, a to-do, a bullet or a number. Another one takes its place. */
const LINE_MARK = /^(?:#{1,6}\s+|>\s?|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)/;
const NUMBERED = /^(\s*)(\d{1,8})([.)])\s/;

function markFor(id: AddId, text: string, ls: number, indent: string): string | null {
  switch (id) {
    // The note's first line is its title.
    case "heading": return ls === 0 ? "# " : "## ";
    case "subheading": return "### ";
    case "todo": return "- [ ] ";
    case "bullets": return "- ";
    case "quote": return "> ";
    case "numbers": {
      const prev = ls > 0 ? NUMBERED.exec(text.slice(lineFrom(text, ls - 1), ls - 1)) : null;
      return prev && prev[1] === indent ? `${Number(prev[2]) + 1}${prev[3]} ` : "1. ";
    }
    default: return null;
  }
}

/** What a block needs around it to stand on lines of its own between `left` and `right` (the text before and after it). */
export function gaps(left: string, right: string): [before: string, after: string] {
  const before = !left || left.endsWith("\n\n") || left === "\n" ? "" : left.endsWith("\n") ? "\n" : "\n\n";
  const after = !right ? "" : right.startsWith("\n") ? (right.startsWith("\n\n") || right === "\n" ? "" : "\n") : "\n\n";
  return [before, after];
}

const BLOCKS = {
  table: { text: "| Column 1 | Column 2 |\n| --- | --- |\n|  |  |", sel: [2, 10] },
  code: { text: "```\n\n```", sel: [4, 4] },
  formula: { text: "$$\n\n$$", sel: [3, 3] },
  diagram: { text: "```mermaid\nflowchart TD\n  A[Start] --> B{Question?}\n  B -- Yes --> C[Do this]\n  B -- No --> D[Do that]\n```", sel: [28, 33] },
  messages: { text: "```mermaid\nsequenceDiagram\n  Anna->>Ben: Question?\n  Ben-->>Anna: Answer\n```", sel: [29, 33] },
  pie: { text: "```mermaid\npie title Title\n  \"First\" : 60\n  \"Second\" : 40\n```", sel: [21, 26] },
} as const;

const blockOf = (id: AddId): { text: string; sel: readonly [number, number] } => BLOCKS[id as keyof typeof BLOCKS] ?? BLOCKS.code;

/** A box where the "/" stands: the words already on the line go in it, or are the title of a part that folds. */
function boxFor(id: AddId, text: string, ls: number, le: number, head: string, tail: string): Edit {
  const quote = /^(?:\s{0,3}>\s?)*/.exec(head)?.[0] ?? "", words = `${head.slice(quote.length).trimStart()}${tail}`.replace(LINE_MARK, "").trim(), fold = id === "fold";
  const mark = `${quote}${quote && !quote.endsWith(" ") ? " " : ""}> `, first = fold ? `${mark}[!details]- ${words || "Title"}` : `${mark}[!${id === "box" ? "note" : id.slice(4)}]`;
  const [before, after] = quote ? ["", ""] : gaps(text.slice(0, ls), text.slice(le)), insert = `${before}${first}\n${mark}${fold ? "" : words}${after}`, at = ls + before.length;
  // The title is typed first where there is none; else what is in it.
  return fold && !words ? edit(ls, le, insert, at + first.length - 5, at + first.length) : edit(ls, le, insert, ls + insert.length - after.length);
}

/** The edit choosing `id` makes, for the "/" token at `at`..`caret`. `today` is today's date in words. */
export function editFor(id: AddId, text: string, at: number, caret: number, today: string): Edit {
  if (id === "date") return edit(at, caret, today);
  if (id === "note") return edit(at, caret, "[[");
  if (id === "part") {
    // On a line of its own, clear of the words around it, or it would be read as one of them. In a quote it stays in it.
    const ls = lineFrom(text, at), head = text.slice(ls, at), quote = /^(?:\s{0,3}>\s?)*/.exec(head)?.[0] ?? "", words = head.slice(quote.length).trim();
    if (quote) return edit(at, caret, `${words ? `\n${quote.trimEnd()}\n${quote}` : ""}![[`);
    const from = words ? ls + head.trimEnd().length : ls, rest = text.slice(caret), [before, after] = gaps(text.slice(0, from), rest.trimStart() === rest ? rest : rest.replace(/^[ \t]+/, "")), start = from + before.length + 3;
    return edit(from, caret + (/^[ \t]*/.exec(rest)?.[0].length ?? 0), `${before}![[${after}`, start);
  }
  if (id === "inline") return edit(at, caret, "$x$", at + 1, at + 2);
  // Only the "/" goes: the list of sources (gather/) puts the quote in.
  // So with a drawing: its picture comes once it is made, and with a recording, and a record once it is chosen.
  if (id === "source" || id === "drawing" || id === "recording" || id === "record") return edit(at, caret, "");
  const ls = lineFrom(text, at), le = lineTo(text, caret);
  const head = text.slice(ls, at), tail = text.slice(caret, le);
  const indent = /^[ \t]*/.exec(head)?.[0] ?? "";
  const mark = markFor(id, text, ls, indent);
  if (mark !== null) {
    // The mark goes to the start of the line, in place of the one there, and the words already on it stay.
    const kept = head.slice(indent.length).replace(LINE_MARK, "");
    const words = tail ? kept : kept.replace(/\s+$/, "");
    const start = indent + mark + words;
    return edit(ls, le, start + tail, ls + start.length);
  }
  if (id === "columns" || id === "columns3") {
    const quote = /^(?:\s{0,3}>\s?)*/.exec(head)?.[0] ?? "", words = `${head.slice(quote.length).trimStart()}${tail}`.trim();
    const made = newColumns(id === "columns" ? 2 : 3, words, quote && `${quote.trimEnd()} `), [before, after] = quote ? ["", ""] : gaps(text.slice(0, ls), text.slice(le));
    return edit(ls, le, before + made.text + after, ls + before.length + made.at);
  }
  if (id === "box" || id === "fold" || id.startsWith("box-")) return boxFor(id, text, ls, le, head, tail);
  // In a quote or a box a block of its own is quoted too, or it would end it.
  const quote = /^(?:\s{0,3}>\s?)+/.exec(head)?.[0];
  if (quote && id !== "divider") {
    const block = blockOf(id), mark = quote.endsWith(" ") ? quote : `${quote} `, own = head.slice(quote.length).trim(), after = tail.trim();
    const lead = own ? `${head.trimEnd()}\n${mark.trimEnd()}\n` : "", put = (n: number) => ls + lead.length + n + mark.length * block.text.slice(0, n).split("\n").length;
    return edit(ls, le, `${lead}${block.text.split("\n").map((l) => (mark + l).trimEnd()).join("\n")}${after ? `\n${mark.trimEnd()}\n${mark}${after}` : ""}`, put(block.sel[0]), put(block.sel[1]));
  }
  // A block of its own: under what is already on the line, clear of the lines around it.
  const words = head.trimEnd();
  const from = words ? ls + words.length : ls;
  const rest = tail.trimStart();
  const to = le - rest.length;
  const [before, after] = gaps(text.slice(0, from), text.slice(to));
  if (id === "divider") {
    const more = after || (to < text.length ? "" : "\n");
    const insert = `${before}---${more}`;
    return edit(from, to, insert, from + insert.length + (more ? 0 : 1));
  }
  const block = blockOf(id);
  const start = from + before.length;
  return edit(from, to, before + block.text + after, start + block.sel[0], start + block.sel[1]);
}

/** The edit that finishes "![[Title#…" with the part that was picked, or the whole note; the caret goes on under a line that shows one. */
export function showPart(text: string, at: number, caret: number, title: string, heading?: string): Edit {
  const e = linkNote(text, at, caret, heading ? `${title}#${heading}` : title), end = e.from + e.insert.length;
  if (!showsNote(text, at) || text.slice(e.to).trim() || />/.test(text.slice(lineFrom(text, at), at))) return e;
  return { ...e, to: text.length, insert: `${e.insert}\n\n`, selFrom: end + 2, selTo: end + 2 };
}

/** The edit that finishes "[[" with a note's title; a closing "]]" already after the caret is taken in, not doubled. */
export function linkNote(text: string, at: number, caret: number, title: string): Edit {
  return edit(at, text.startsWith("]]", caret) ? caret + 2 : caret, `[[${title}]]`);
}

// ---- pasting

/** A web address and nothing else. */
const ADDRESS = /^https?:\/\/[^\s<>"]+$/i;
const plain = (s: string) => s.replace(/\r\n?/g, "\n");

/** Cells copied from a spreadsheet: rows split by lines and cells by tabs; a cell in quotes may hold either. */
function cellsOf(raw: string): string[][] {
  const text = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
  const rows: string[][] = [];
  let row: string[] = [], i = 0;
  for (;;) {
    let cell: string;
    const quoted = text[i] === '"' ? /^"((?:[^"]|"")*)"(?=[\t\n]|$)/.exec(text.slice(i)) : null;
    if (quoted) { cell = (quoted[1] ?? "").replace(/""/g, '"'); i += quoted[0].length; }
    else { const m = /[\t\n]/g; m.lastIndex = i; const end = m.exec(text)?.index ?? text.length; cell = text.slice(i, end); i = end; }
    row.push(cell);
    if (text[i] === "\t") { i++; continue; }
    rows.push(row); row = [];
    if (i >= text.length) return rows;
    i++;
  }
}

/** The most text a paste may hold and still be drawn as a table: past it, it stays as pasted. */
export const TABLE_MAX = 200_000;

/** The Markdown table for pasted spreadsheet cells, or null when `raw` is not a grid of at least two columns. */
export function tableFromCells(raw: string): { text: string; rows: number; columns: number } | null {
  const clean = plain(raw);
  if (!clean.includes("\t") || clean.length > TABLE_MAX) return null;
  const rows = cellsOf(clean);
  const columns = rows[0]?.length ?? 0;
  // Every row has the same cells. Lines that merely start with a tab are indented text (code), not a grid.
  if (columns < 2 || rows.some((r) => r.length !== columns) || rows.every((r) => !r[0]?.trim())) return null;
  const line = (r: string[]) => `| ${r.map((c) => c.trim().replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`;
  const [head = [], ...body] = rows;
  return { text: [line(head), `|${" --- |".repeat(columns)}`, ...body.map(line)].join("\n"), rows: rows.length, columns };
}

/** `plain` is the edit an ordinary paste makes; `rich` is made on top of it, so one Undo goes back to the plain one. */
export interface PasteEdits { plain: Edit; rich: Edit; said: string }

/** What pasting `raw` over `from`..`to` becomes, or null when an ordinary paste is right. */
export function pasteFor(text: string, from: number, to: number, raw: string): PasteEdits | null {
  const ls = lineFrom(text, from);
  const line = text.slice(ls, from);
  const table = tableFromCells(raw);
  const address = !table && to > from ? raw.trim() : "";
  if (!table && !ADDRESS.test(address)) return null;
  if (inCodeSpan(line) || inFence(text, from)) return null;
  const pasted = plain(raw);
  if (table) {
    // Inside a table that is already there, the cells are the person's to place.
    if (/^\s*\|/.test(line)) return null;
    const [before, after] = gaps(text.slice(0, from), text.slice(to));
    return {
      plain: edit(from, to, pasted),
      rich: edit(from, from + pasted.length, before + table.text + after, from + before.length + table.text.length),
      said: `Pasted as a table with ${table.columns} columns and ${table.rows} ${table.rows === 1 ? "row" : "rows"}. Undo to keep the plain text.`,
    };
  }
  const chosen = text.slice(from, to), words = chosen.trim();
  // Words that hold link marks, more than one line, an address, or the address part of a link already there stay an ordinary paste.
  if (!words || /[[\]\n]/.test(words) || ADDRESS.test(words) || line.endsWith("](")) return null;
  const lead = chosen.slice(0, chosen.indexOf(words)), trail = chosen.slice(lead.length + words.length);
  const url = address.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return { plain: edit(from, to, pasted), rich: edit(from, from + pasted.length, `${lead}[${words}](${url})${trail}`), said: "Pasted as a link. Undo to keep the plain address." };
}
