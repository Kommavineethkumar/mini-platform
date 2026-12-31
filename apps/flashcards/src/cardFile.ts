// Files of cards, in and out. In: Mini's own CSV, what Anki writes as "Notes in Plain Text" and "Cards in Plain Text", the text
// Quizlet exports, and any table with a front and a back. Out: that CSV, which also holds how far each card is learned, and a
// text file Anki reads. What a file says becomes cards, with a reason for every row that is left out; where they go and which are
// there already is importPlan.ts. Pure.
//
// Anki's files are read by their first lines ("#separator:tab", "#html:true", "#deck column:3"), as its manual describes them
// under "Text files". Written from that description and from memory of its files, not checked against a running Anki.
import { columnKey, parseCsv, toCsv, unguard } from "@mini/bring/csv";
import { dayOrder, readDay } from "@mini/bring/day";
import { htmlText } from "@mini/bring/html";
import { monthFirst } from "@mini/sdk/days";
import { type Card, cutTo, NAME_MAX, type Pair, pairProblem, tidy, tidyName } from "./decks";
import { gapped } from "./gaps";
import { parseList } from "./paste";
import { cleanPlan, NEW_PLAN, type Plan } from "./schedule";

export const FILE_MAX = 10 * 1024 * 1024;
export const FILE_ROWS_MAX = 20_000;
/** A cell longer than this is no side of a card, so nothing more is done with it. */
const CELL_MAX = 20_000;
const COLUMNS_MAX = 60;

/** Said of an .apkg or .colpkg file: a packed database, which Mini has no reader for. */
export const ANKI_PACKAGE = "Mini cannot read this kind of Anki file. In Anki, choose File, then Export, and pick “Notes in Plain Text (.txt)” as the format. Then import that file here.";
export const isAnkiPackage = (name: string): boolean => /\.(?:apkg|colpkg)$/i.test(name);

export interface CardTable {
  kind: "mini" | "anki" | "table" | "list";
  /** The columns that can be a side, by their place in a row, with a name to show. */
  columns: { at: number; name: string }[];
  rows: { line: number; cells: string[] }[];
  /** Whether the first row was read as column names. Null when the file leaves no doubt. */
  header: boolean | null;
  html: boolean;
  /** Where the likely front and back are. `ALL_OTHERS`: every other column together. */
  front: number;
  back: number;
  deckAt: number;
  tagsAt: number;
  /** The deck that Anki names for the whole file. */
  deck: string;
  /** Set when a quote never closes: the line it is on. What comes after it could not be read. */
  unclosedAt?: number;
  /** Lines with no front and back in them at all. */
  bad: LeftCard[];
}
export const ALL_OTHERS = -1;

export type LeftWhy = "front" | "back" | "long" | "picture";
export interface LeftCard { line: number; text: string; why: LeftWhy }
export interface FileCard extends Pair { line: number; /** The deck the file names, or "". */ deck: string; paused?: true; plan?: Plan }
export interface CardsRead { cards: FileCard[]; left: LeftCard[]; /** Something in the file that Flashcards does not keep. */ pictures: boolean; tags: boolean; /** The file says how far cards are learned. */ progress: boolean }

// ------------------------------------------------------------------ in: the table

const FRONTS = ["front", "term", "question", "word", "expression", "vocabulary", "phrase", "prompt", "side1", "sidea", "q"];
const BACKS = ["back", "definition", "answer", "translation", "meaning", "explanation", "side2", "sideb", "a"];
const DECKS = ["deck", "deckname"], TAGS = ["tags"];
const OWN = ["Deck", "Front", "Back", "Paused", "Stage", "Due", "Days between", "Ease", "Answers", "Forgotten"] as const;

const ownNames = (keys: readonly string[]): boolean => OWN.every((c) => keys.includes(columnKey(c)));

type Row = CardTable["rows"][number];
const SEPARATORS: Record<string, string> = { tab: "\t", comma: ",", semicolon: ";", "\t": "\t", ",": ",", ";": ";" };

/** Rows split at this separator and no other: a first line of nothing but separators settles it for `parseCsv`, and is dropped. */
function split(text: string, separator: string, firstLine = 1): { rows: Row[]; unclosedAt?: number } {
  const { rows, lines, unclosedAt } = parseCsv(`${separator.repeat(500)}\n${text}`);
  const at = (line: number): number => line - 2 + firstLine;
  return { rows: rows.slice(1).map((cells, i) => ({ line: at(lines[i + 1] ?? 0), cells: cells.slice(0, COLUMNS_MAX) })), ...(unclosedAt === undefined ? {} : { unclosedAt: at(unclosedAt) }) };
}

/** Text with tabs and no quoting rules, as Quizlet writes it: a line without a tab goes on with the definition before it. */
function plainTabs(text: string): Row[] {
  const out: Row[] = [];
  text.split("\n").forEach((l, i) => {
    if (!l.trim()) return;
    const cells = l.split("\t").slice(0, COLUMNS_MAX), last = out[out.length - 1];
    if (cells.length === 1 && last && last.cells.length > 1) last.cells.push(`${last.cells.pop() ?? ""}\n${l}`);
    else out.push({ line: i + 1, cells });
  });
  return out;
}
/** Quotes that stand in the words, like `"hola" is a greeting`, not around a cell. */
const LOOSE_QUOTE = /(?:^|[\t\n])"[^"\t\n]*"[^"\t\n]/;

function tabRows(text: string): { rows: Row[] } {
  if (!/(?:^|[\t\n])"/.test(text) || LOOSE_QUOTE.test(text)) return { rows: plainTabs(text) };
  const quoted = split(text, "\t");
  return quoted.unclosedAt === undefined ? quoted : { rows: plainTabs(text) };
}

const columnsOf = (rows: readonly Row[], names: readonly string[] | null, skip: readonly number[] = []): CardTable["columns"] => {
  const width = Math.min(COLUMNS_MAX, rows.reduce((n, r) => Math.max(n, r.cells.length), names?.length ?? 0));
  return Array.from({ length: width }, (_, at) => {
    const name = tidyName(names?.[at] ?? ""), example = cutTo(tidyName(rows.find((r) => r.cells[at]?.trim())?.cells[at]?.slice(0, 200) ?? ""), 30);
    return { at, name: cutTo(name, 40) || (example ? `Column ${at + 1}: ${example}` : `Column ${at + 1}`) };
  }).filter((c) => !skip.includes(c.at));
};

/** Reads a file into rows. `header`: what the person said about the first row; without it the names in it decide. */
export function openCards(name: string, raw: string, header?: boolean): CardTable | { help: string } {
  if (raw.length > FILE_MAX) return { help: "This file is too large to read at once. Export one deck at a time." };
  const whole = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), named = /^"?sep=[,;\t]"?\n/i.exec(whole)?.[0].length ?? 0;
  // Excel's own first line, which names the mark between the cells and is no card. The rows keep the numbers they have in the file.
  if (named) { const t = openCards(name, whole.slice(named), header), down = <T extends { line: number }>(l: T): T => ({ ...l, line: l.line + 1 }); return "help" in t ? t : { ...t, rows: t.rows.map(down), bad: t.bad.map(down), ...(t.unclosedAt === undefined ? {} : { unclosedAt: t.unclosedAt + 1 }) }; }
  const text = whole;
  if (!text.trim()) return { help: "This file is empty." };
  if (/^\s*[[{]/.test(text) && isJson(text)) return { help: "This file is not a list of cards. Choose a CSV or text file with a front and a back in each row." };
  const table = /^#[a-z ]+:/i.test(text) ? ankiTable(text) : anyTable(name, text, header);
  if ("help" in table) return table;
  if (!table.rows.length && !table.bad.length) return { help: "No cards were found in this file. Each row needs a front and a back." };
  if (table.rows.length > FILE_ROWS_MAX) return { help: `This file has more than ${FILE_ROWS_MAX / 1000},000 rows. Export one deck at a time and import the parts.` };
  return table;
}

const isJson = (text: string): boolean => { try { JSON.parse(text); return true; } catch { return false; } };

function ankiTable(text: string): CardTable | { help: string } {
  const meta = new Map<string, string>();
  let from = 0, first = 1;
  while (text.charAt(from) === "#") {
    const end = text.indexOf("\n", from), line = text.slice(from, end < 0 ? text.length : end), colon = line.indexOf(":");
    if (colon > 0) meta.set(line.slice(1, colon).trim().toLowerCase(), line.slice(colon + 1));
    from = end < 0 ? text.length : end + 1;
    first++;
  }
  const said = meta.get("separator") ?? "tab", separator = SEPARATORS[said.trim().toLowerCase()] ?? SEPARATORS[said];
  if (!separator) return { help: "This Anki file separates its columns in a way Mini cannot read. In Anki, export “Notes in Plain Text (.txt)” again and import that file." };
  const { rows, unclosedAt } = split(text.slice(from), separator, first);
  const at = (key: string): number => { const n = Number(meta.get(`${key} column`)); return Number.isInteger(n) && n >= 1 && n <= COLUMNS_MAX ? n - 1 : -1; };
  const deckAt = at("deck"), tagsAt = at("tags"), others = [at("guid"), at("notetype"), deckAt, tagsAt].filter((n) => n >= 0);
  const columns = columnsOf(rows, meta.get("columns")?.split(separator) ?? null, others);
  return {
    kind: "anki", columns, rows, header: null, html: /^\s*true/i.test(meta.get("html") ?? ""), front: columns[0]?.at ?? 0, back: columns[1]?.at ?? ALL_OTHERS,
    deckAt, tagsAt, deck: meta.get("deck") ?? "", bad: [], ...(unclosedAt === undefined ? {} : { unclosedAt }),
  };
}

const NUMBER = /^[\d\s.,#-]+$/;
/** Words on top of a column of numbers can only be its name. */
const namesOnTop = ([first, ...rest]: readonly Row[]): boolean => !!first && rest.length > 0 && first.cells.some((c, i) => c.trim() !== "" && !NUMBER.test(c.slice(0, 200)) && rest.slice(0, 50).every((r) => NUMBER.test(r.cells[i]?.slice(0, 200) ?? "")));

function anyTable(name: string, text: string, header?: boolean): CardTable {
  const lines = text.split("\n", 400).filter((l) => l.trim()), tabs = lines.filter((l) => l.includes("\t")).length;
  let read: { rows: Row[]; unclosedAt?: number };
  // Mini's own file says what it is in its first line. A tab in it is part of a card.
  const ours = ownNames(parseCsv(lines[0] ?? "").rows[0]?.map(columnKey) ?? []) && !lines[0]?.includes("\t");
  if (!ours && tabs * 2 >= lines.length) read = tabRows(text);
  else {
    const { rows, lines: at, unclosedAt } = parseCsv(text), wide = rows.filter((r) => r.length > 1).length;
    // Words in a text file have commas of their own, so there a comma only counts when "Paste a list" would count it too.
    if (!ours && (!/\.csv$/i.test(name) || wide * 2 < rows.length)) return listTable(text);
    read = { rows: rows.map((cells, i) => ({ line: at[i] ?? 0, cells: cells.slice(0, COLUMNS_MAX) })), ...(unclosedAt === undefined ? {} : { unclosedAt }) };
  }
  const names = read.rows[0]?.cells ?? [], keys = names.map(columnKey);
  const find = (wanted: readonly string[]): number => { for (const w of wanted) { const i = keys.indexOf(w); if (i >= 0) return i; } return -1; };
  const f = find(FRONTS), b = find(BACKS), known = f >= 0 && b >= 0 && f !== b, own = ownNames(keys);
  const named = own || (header ?? (known || namesOnTop(read.rows))), rows = named ? read.rows.slice(1) : read.rows, columns = columnsOf(rows, named ? names : null);
  // A column of nothing but numbers counts the rows, or scores them: it is a side only when the person says so.
  const wordy = columns.filter((c) => rows.slice(0, 50).some((r) => { const v = r.cells[c.at]?.slice(0, 200) ?? ""; return v.trim() !== "" && !NUMBER.test(v); })), likely = wordy.length > 1 ? wordy : columns;
  const front = named && f >= 0 ? f : (likely.find((c) => c.at !== (named ? b : -1))?.at ?? 0);
  return {
    kind: own ? "mini" : "table", columns, rows, header: own ? null : named, html: false, front, back: named && b >= 0 ? b : (likely.find((c) => c.at !== front)?.at ?? ALL_OTHERS),
    deckAt: named ? find(DECKS) : -1, tagsAt: named ? find(TAGS) : -1, deck: "", bad: [], ...(read.unclosedAt === undefined ? {} : { unclosedAt: read.unclosedAt }),
  };
}

function listTable(text: string): CardTable {
  const list = parseList(text);
  return {
    kind: "list", columns: [{ at: 0, name: "Front" }, { at: 1, name: "Back" }], rows: list.rows.map((r) => ({ line: r.line, cells: [r.front, r.back] })), header: null, html: false,
    front: 0, back: 1, deckAt: -1, tagsAt: -1, deck: "", bad: list.bad.map((b) => ({ line: b.line, text: cutTo(b.text, 200), why: b.text.length > 1000 ? "long" : "back" })),
  };
}

// ------------------------------------------------------------------ in: the cards

/** "Spanish::Food" is a deck inside a deck in Anki. Mini has one level, so both names stay in one. */
export const deckName = (raw: string): string => cutTo(tidyName(raw.slice(0, 1000)).replace(/\s*::\s*/g, ": "), NAME_MAX).trim();

const SOUND = /\[(?:sound:|anki:play:)[^\][]{1,300}\]/g;
const PICTURE = /<(?:img|audio|video|object)\b|\[(?:sound:|anki:play:)/i;

/** The cards in a table, with these columns as their sides. */
export function readCards(table: CardTable, front = table.front, back = table.back): CardsRead {
  const out: CardsRead = { cards: [], left: [...table.bad], pictures: false, tags: false, progress: false };
  const own = table.kind === "mini", anki = table.kind === "anki";
  const progress = own ? progressReader(table) : null;
  const side = (cell: string): string => {
    if (cell.length > CELL_MAX) return cell;
    if (!anki) return tidy(own ? unguard(cell) : cell);
    const text = cell.replace(SOUND, " ");
    // In "Cards in Plain Text" the back can hold the front again, above a line.
    return tidy(table.html ? htmlText(text.split(/<hr id="?answer"?\s*\/?>/i).pop() ?? "") : text);
  };
  for (const { line, cells } of table.rows) {
    const cell = (i: number): string => cells[i] ?? "";
    const backs = back === ALL_OTHERS ? table.columns.filter((c) => c.at !== front).map((c) => cell(c.at)) : [cell(back)];
    const seen = anki && [cell(front), ...backs].some((c) => PICTURE.test(c.slice(0, CELL_MAX)));
    if (seen) out.pictures = true;
    if (table.tagsAt >= 0 && cell(table.tagsAt).trim()) out.tags = true;
    const pair: Pair = { front: side(cell(front)), back: backs.map(side).filter(Boolean).join("\n") };
    // A sentence with gaps makes one card for each number, as it does in Anki. Mini's own file has the cards as they are.
    const pairs = (!own && pair.front.length <= CELL_MAX && gapped(pair.front, pair.back)?.map(({ front, back }) => ({ front, back }))) || [pair];
    const deck = own ? cutTo(tidyName(unguard(cell(table.deckAt))), NAME_MAX) : deckName(table.deckAt >= 0 ? cell(table.deckAt) : table.deck);
    for (const p of pairs) {
      const problem = pairProblem(p);
      if (!problem) { out.cards.push({ line, deck, ...p, ...progress?.(cells) }); continue; }
      const why: LeftWhy = !p.front ? (seen ? "picture" : "front") : !p.back ? (seen ? "picture" : "back") : "long";
      out.left.push({ line, why, text: cutTo(tidyName(p.front.slice(0, 400) || p.back.slice(0, 400)), 120) });
    }
  }
  out.progress = out.cards.some((c) => c.plan && c.plan.k !== "new");
  out.left.sort((a, b) => a.line - b.line);
  return out;
}

// ------------------------------------------------------------------ how far a card is learned, in Mini's own file

const DAY_MS = 86_400_000;
const STAGES = { new: "New", learn0: "Learning, step 1", learn1: "Learning, step 2", review: "Known" } as const;

const stageOf = (p: Plan): string => (p.k === "learn" ? (p.step === 1 ? STAGES.learn1 : STAGES.learn0) : STAGES[p.k]);
/** A review's calendar day, or the moment a card being learned comes back. */
function dueOf(p: Plan): string {
  const at = p.k === "review" ? p.due * DAY_MS : p.due;
  // Nothing real is due after the year 9999.
  if (p.k === "new" || at > 253_402_300_799_999) return "";
  const text = new Date(at).toISOString();
  return p.k === "review" ? text.slice(0, 10) : text;
}

function progressReader(table: CardTable): (cells: readonly string[]) => Pick<FileCard, "paused" | "plan"> {
  // The names were found by `openCards`; here their places are looked up once more, by name, for a file whose columns were moved.
  const at = new Map(table.columns.map((c) => [columnKey(c.name), c.at]));
  const cell = (cells: readonly string[], name: (typeof OWN)[number]): string => (cells[at.get(columnKey(name)) ?? -1] ?? "").trim();
  // A spreadsheet that saved the file again may have written the days its own way: as they are written where the person is, unless one of them says otherwise.
  const dayFirst = dayOrder(table.rows.map((r) => cell(r.cells, "Due"))).dayFirst ?? !monthFirst();
  return (cells) => {
    const stage = cell(cells, "Stage"), due = cell(cells, "Due"), number = (name: (typeof OWN)[number]): number => Number(cell(cells, name).replace(",", "."));
    const k = stage === STAGES.review ? "review" : stage === STAGES.learn0 || stage === STAGES.learn1 ? "learn" : "new";
    const day = k === "review" ? readDay(due, dayFirst) : null;
    const plan = cleanPlan({ k, step: stage === STAGES.learn1 ? 1 : 0, due: k === "review" ? (day ? Date.parse(day) / DAY_MS : 0) : Date.parse(due) || 0, ivl: number("Days between"), ease: number("Ease") || NEW_PLAN.ease, reps: number("Answers"), lapses: number("Forgotten") });
    return { ...(cell(cells, "Paused").toLowerCase() === "yes" ? { paused: true as const } : {}), plan };
  };
}

// ------------------------------------------------------------------ out

export interface DeckOut { name: string; cards: readonly Card[] }

/** Decks as a CSV file: a spreadsheet opens it, and Mini reads it back with how far each card is learned. */
export const deckCsv = (decks: readonly DeckOut[]): string => toCsv([
  [...OWN],
  ...decks.flatMap((d) => d.cards.map((c) => [d.name, c.front, c.back, c.paused ? "Yes" : "", stageOf(c.plan), dueOf(c.plan), c.plan.ivl, c.plan.ease, c.plan.reps, c.plan.lapses])),
]);

const ankiCell = (s: string): string => (/["\t\n]|^#|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
/** Decks as a text file for Anki's File, Import. Anki decides itself when each card comes back. */
export const deckAnki = (decks: readonly DeckOut[]): string => [
  "#separator:tab", "#html:false", "#columns:Front\tBack\tDeck", "#deck column:3", ...decks.flatMap((d) => d.cards.map((c) => [c.front, c.back, d.name].map(ankiCell).join("\t"))),
].map((line) => `${line}\n`).join("");
