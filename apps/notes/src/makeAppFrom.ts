// "Make an app from this…": what Builder is handed for the open note, as the person sees it. A note that is one table goes as a
// table with typed columns, one that is mostly a list goes as its items, and its words go along. Pure: the row that sends it
// is makeAppThis.ts, and the SDK's `makeAppRequest` cuts it all to its limits.
import type { AppSeedInput, SeedColumn, SeedItem, SeedSheet, SeedTable } from "@mini/sdk";
import { isPictureLine, plainLine, scanLines, titleOf, titleSpan } from "./core";
import { spotAt, type Table } from "./tables/model";
import { noteName, plainWords } from "./todos/model";

const HEADING = /^\s*#{1,6}\s+\S/;
/** A line that only draws. "- - -" would otherwise read as a list item. */
const DRAWN = /^\s*(?:(?:[-*_]\s*){3,}|={3,})$/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\](?:\s+|$))?(.*)$/;
/** The ruled line under a table's heading row. */
const RULED = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** A first line that is part of a list, a quote, a table or code is more than a title: taking it out would lose a piece of the note. */
const PART_OF_BODY = /^\s*(?:[-*+>]\s|\d{1,9}[.)]\s|\||`{3,}|~{3,})/;

/** The note without the line its title came from, unless that line says more than the title does. */
function bodyOf(text: string): string {
  const at = titleSpan(text);
  if (!at) return text;
  const start = text.lastIndexOf("\n", at.start - 1) + 1, next = text.indexOf("\n", at.end);
  const end = next < 0 ? text.length : next, line = text.slice(start, end);
  const heads = RULED.test(text.slice(end + 1).split("\n", 1)[0] ?? "") && line.includes("|");
  if (heads || PART_OF_BODY.test(line) || isPictureLine(line) || titleOf(text) !== text.slice(at.start, at.end)) return text;
  return text.slice(0, start) + text.slice(end + 1);
}

/** The lines that say something: not empty, not a heading, not only drawn, not only pictures. */
const saying = (lines: readonly string[]) => lines.filter((l) => l.trim() && !HEADING.test(l) && !DRAWN.test(l) && !isPictureLine(l));

/** The items, when they are most of what the note says. */
function listIn(body: string): SeedItem[] | null {
  const items: SeedItem[] = [];
  let others = 0;
  for (const { text, code } of scanLines(body)) {
    if (!saying([text]).length) continue;
    const m = code ? null : text.match(ITEM);
    if (!m) { others++; continue; }
    const words = (m[2] ?? "").trim();
    if (words) items.push({ text: plainWords(words), ...(m[1] ? { done: m[1] !== " " } : {}) });
  }
  return items.length >= 2 && items.length > others ? items : null;
}

// ------------------------------------------------------------------ a table

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const DATE = new RegExp(`^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?,?\\s+)?(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}(?:[T ]\\d{1,2}:\\d{2}.*)?|\\d{1,2}[-/.]\\d{1,2}[-/.](?:\\d{4}|\\d{2})|${DAY}[ -]${MONTH}(?:,?[ -]\\d{2,4})?|${MONTH} ${DAY}(?:,? \\d{4})?)$`, "i");
/** A number as people write one, with its currency or percent sign. One that starts with 0 is a code, such as a post code. */
const NUMBER = /^[-+−]?\s?[$€£₹¥]?\s?(?:0|[1-9][\d,]*|0?[.,]\d+|0[.,]\d+)(?:\.\d+)?\s?[%€]?$/;
const YES_NO = /^(?:yes|no|y|n|true|false|x|✓|✔|✗|✘|✅|❌|\[[ xX]\])$/i;
const LINK = /^(?:<?https?:\/\/\S+>?|www\.\S+|\[[^\]]*\]\(https?:\/\/[^)\s]+\))$/i;
const EMAIL = /^(?:mailto:)?[^\s@|]+@[^\s@|]+\.[^\s@|.]+$/;
/** What stands in a cell with nothing to say. */
const NOTHING = /^(?:[-–—]|n\/a)?$/i;
const CHOICES_MOST = 8;

/** What a column holds, guessed from every cell that says something: the first type that all of them are. */
function columnOf(name: string, cells: readonly string[]): SeedColumn {
  const said = cells.filter((c) => !NOTHING.test(c));
  const all = (r: RegExp) => said.length > 0 && said.every((c) => r.test(c));
  if (all(NUMBER)) return { name, type: "number" };
  if (all(DATE)) return { name, type: "date" };
  if (all(YES_NO)) return { name, type: "yesno" };
  if (all(LINK)) return { name, type: "link" };
  if (all(EMAIL)) return { name, type: "email" };
  const choices = [...new Set(said.map(plainWords))];
  if (choices.length >= 2 && choices.length <= CHOICES_MOST && choices.length < said.length) return { name, type: "choice", choices };
  return { name, type: "text" };
}

/** Where a link goes. An app keeps that and not the words on it, which are all that is shown. */
const addressOf = (cell: string): string => cell.match(/^<(.+)>$|\]\(([^)\s]+)\)$/)?.slice(1).find(Boolean) ?? cell;

/** A table as it reads, and whole for an app that keeps its rows; null when no column has a name. The SDK cuts what a model is shown. */
function seedTable({ rows: [head = [], ...under] }: Pick<Table, "rows">): { table: SeedTable; sheet: SeedSheet } | null {
  if (!head.some((h) => h.trim())) return null;
  const cellOf = (row: readonly string[], i: number) => (row[i] ?? "").replace(/\\\|/g, "|");
  const rows = under.filter((r) => r.some((c) => c.trim())).map((r) => head.map((_h, i) => cellOf(r, i)));
  const columns = head.map((_h, i) => columnOf(plainWords(cellOf(head, i)), rows.map((r) => r[i] ?? "")));
  const read = (cell: (c: string, i: number) => string) => ({ columns, rows: rows.map((r) => r.map(cell)), count: rows.length });
  return { table: read((c) => plainWords(c)), sheet: read((c, i) => (columns[i]?.type === "link" ? addressOf(c) : plainWords(c))) };
}

/** The note's one table, when it is most of what the note says, and the words around it. */
function tableIn(body: string): { table: SeedTable; sheet: SeedSheet; around: string } | null {
  const lines = scanLines(body);
  const starts: number[] = [];
  // The body's own line starts: `scanLines` takes the "\r" off.
  for (let i = 0, at = 0; i < lines.length; i++) { starts.push(at); const n = body.indexOf("\n", at); at = n < 0 ? body.length : n + 1; }
  let found: ReturnType<typeof spotAt> = null;
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i]?.code || !lines[i]?.text.includes("|") || !RULED.test(lines[i + 1]?.text ?? "") || (found && (starts[i] ?? 0) <= found.table.to)) continue;
    const spot = spotAt(body, starts[i] ?? 0);
    if (!spot) continue;
    // Two tables are two things: neither is the note.
    if (found) return null;
    found = spot;
  }
  if (!found) return null;
  const { from, to, lines: own } = found.table;
  const around = body.slice(0, from) + body.slice(to);
  if (saying(around.split(/\r?\n/)).length > own.length) return null;
  const seed = seedTable(found.table);
  return seed && { ...seed, around };
}

/**
 * One table of a note, from its own menu. It goes alone: none of the words around it. A heading right over it is its name, so that a note
 * with several tables gives each its own app.
 */
export function makeAppFromTable(text: string, table: Pick<Table, "rows" | "from">, noteId?: string): AppSeedInput | null {
  const seed = seedTable(table);
  if (!seed) return null;
  const over = text.slice(0, table.from).trimEnd().split("\n").pop() ?? "", name = HEADING.test(over) ? plainLine(plainWords(over.replace(/^\s*#+\s+/, ""))) : "";
  return { kind: "note", title: plainLine(plainWords(noteName(text))), table: seed.table, sheet: { ...(name ? { name } : {}), ...seed.sheet }, ...backTo(noteId) };
}
const backTo = (noteId?: string): Pick<AppSeedInput, "back"> => (noteId ? { back: { view: "main", params: { noteId } } } : {});

/**
 * The open note, as Builder is to have it. `noteId`: only when Notes opens this very note again by its id. A table goes in `table`
 * alone, not a second time in `text`: a model is shown a few rows of it, and `text` would bring all the others.
 */
export function makeAppFrom(text: string, noteId?: string): AppSeedInput {
  const body = bodyOf(text);
  const found = tableIn(body), list = found ? null : listIn(body);
  const words = (found ? found.around : body).trim();
  return {
    kind: "note", title: plainLine(plainWords(noteName(text))),
    ...(words ? { text: words } : {}), ...(list ? { list } : {}), ...(found ? { table: found.table, sheet: found.sheet } : {}),
    ...backTo(noteId),
  };
}
