// A pasted list of cards, one per line, and a deck as text. Pure.
//
// The front and back of a line are split at a tab, a dash with space around it, a colon, a semicolon or a comma. A tab or such a
// dash splits any line that has one. A colon, semicolon or comma is ordinary punctuation too, so one of those counts only when
// the list as a whole is written with it, and a comma only when every line has exactly one. Questions and answers on lines of their
// own ("Q: …" and under it "A: …") are read as they stand.
import { type Pair, pairProblem, TEXT_MAX, tidy } from "./decks";

export type Mark = "tab" | "dash" | "colon" | "semicolon" | "comma";
export const MARK_WORDS: Record<Mark, string> = { tab: "a tab", dash: "a dash", colon: "a colon", semicolon: "a semicolon", comma: "a comma" };

/** Where a line splits. The full-width forms are the ones Chinese and Japanese text is typed with. */
const SPLIT: Record<Mark, RegExp> = {
  tab: /\t/,
  dash: /\s+[-–—]\s+|\s*(?:——|⟶|→|=>)\s*/,
  colon: /\s*[:：]\s*/,
  semicolon: /\s*[;；]\s*/,
  comma: /\s*[,，、]\s*/,
};
/** Said of a line with nothing to split at. */
export const NO_SIDES = "No front and back found.";
const STRONG: readonly Mark[] = ["tab", "dash"];
const WEAK: readonly Mark[] = ["semicolon", "colon", "comma"];
const ORDER: readonly Mark[] = [...STRONG, ...WEAK];

export interface ListRow extends Pair { line: number }
export interface BadRow { line: number; text: string; why: string; /** Of a line that is only a front: what it asks. */ front?: string }
export interface List { rows: ListRow[]; bad: BadRow[]; /** What split most of the lines, or null when nothing did. */ mark: Mark | null; /** The marks that split at least one line: what the person may choose from. */ marks: Mark[] }

/** The first colon that is neither inside a time (10:30) nor in an address (https://). */
function colonIn(text: string): RegExpExecArray | null {
  const every = new RegExp(SPLIT.colon, "g");
  for (let m = every.exec(text); m; m = every.exec(text)) {
    const after = text.slice(m.index + m[0].length);
    if (!(m[0] === ":" && /\d$/.test(text.slice(0, m.index)) && /^\d/.test(after)) && !after.startsWith("//")) return m;
  }
  return null;
}

function split(text: string, mark: Mark): Pair | null {
  // Text from a spreadsheet: the first cell is the front, the others are the back, each on a line of its own.
  if (mark === "tab") {
    const [front = "", ...rest] = text.split("\t").map(tidy);
    const back = rest.filter(Boolean).join("\n");
    return front && back ? { front, back } : null;
  }
  const m = mark === "colon" ? colonIn(text) : SPLIT[mark].exec(text);
  if (!m) return null;
  const front = tidy(text.slice(0, m.index)), back = tidy(text.slice(m.index + m[0].length));
  return front && back ? { front, back } : null;
}

/** One line of a paste; `cells` when its front and back are known already. */
interface Row { line: number; text: string; cells?: string[] }

/** The lines of a paste. A cell in quotes may hold line breaks and tabs, as a spreadsheet copies it (and as `deckText` writes it). */
function linesOf(text: string): Row[] {
  const out: Row[] = [];
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let i = 0, line = 1;
  while (i < src.length) {
    const cell = /"((?:[^"]|"")*)"(?=\t|\n|$)|([^\t\n]*)/y;
    const start = i, first = line;
    const cells: string[] = [];
    let quoted = false;
    for (;;) {
      cell.lastIndex = i;
      const m = cell.exec(src);
      if (!m) break;
      if (m[1] !== undefined) { quoted = true; cells.push(m[1].replace(/""/g, '"')); line += m[1].split("\n").length - 1; } else cells.push(m[2] ?? "");
      i += m[0].length;
      if (src[i] !== "\t") break;
      i++;
    }
    // Quotes round a whole line are the person's own: only a row of cells is read as one.
    if (quoted && cells.length === 1) { const end = src.indexOf("\n", start); i = end < 0 ? src.length : end; line = first; quoted = false; }
    out.push({ line: first, text: src.slice(start, i), ...(quoted ? { cells } : {}) });
    i++;
    line++;
  }
  return out.filter((l) => l.text.trim());
}

/** A bullet or a number in front of the lines belongs to the list, not to the cards. */
const LEAD = /^\s*(?:[-–•*‣◦]|(\d{1,4})[.)])\s+/;

/** Lines without what counts them: when each has a bullet or a number, and also when half of them or more have numbers that go up one by one. */
function withoutLead(lines: readonly Row[]): Row[] {
  const led = lines.filter((l) => !l.cells && LEAD.test(l.text)), numbers = led.map((l) => Number(LEAD.exec(l.text)?.[1]));
  const all = led.length === lines.length, counted = led.length * 2 >= lines.length && numbers.every((n, i) => i === 0 || n === (numbers[i - 1] ?? 0) + 1);
  return led.length > 1 && (all || counted) ? lines.map((l) => (l.cells ? l : { ...l, text: l.text.replace(LEAD, "") })) : [...lines];
}

/** What stands at the end of a line whose back was never written. */
const NO_BACK = /\s+[-–—]$|\s*(?:[:：;；]|——|⟶|→|=>)$/;
/** The front of a row that has nothing else, when it would do as one. */
function onlyFront(l: Row, cells: string[] | undefined): string | undefined {
  const front = cells ? (cells.slice(1).some(Boolean) ? "" : cells[0] ?? "") : tidy(tidy(l.text.replace(/\t/g, " ")).replace(NO_BACK, ""));
  return front && front.length <= TEXT_MAX ? front : undefined;
}
/** A list without those of its lines. */
export function withoutLines(text: string, rows: readonly BadRow[]): string {
  const out = new Set(rows.flatMap((r) => r.text.split("\n").map((_, i) => r.line + i)));
  return text.replace(/\r\n?/g, "\n").split("\n").filter((_, i) => !out.has(i + 1)).join("\n");
}

const ASKS = /^\s*(?:\d{1,4}[.)]\s*)?\**(?:q|question|front)\s*\d*\s*[:：]\**\s*(.*)$/i;
const ANSWERS = /^\s*\**(?:a|answer|back)\s*\d*\s*[:：]\**\s*(.*)$/i;
/** "Q: …" with "A: …" under it as one row of two cells. Lines right under either belong to it. Without such a pair, nothing changes. */
function askedAndAnswered(lines: readonly Row[]): Row[] {
  const out: Row[] = [];
  let paired = false, last = 0, sides: string[] | null = null;
  for (const l of lines) {
    const asks = l.cells ? null : ASKS.exec(l.text), answers = l.cells ? null : ANSWERS.exec(l.text), open = out[out.length - 1], under = l.line === last + 1;
    last = l.line;
    if (asks) { sides = [asks[1] ?? ""]; out.push({ line: l.line, text: l.text, cells: sides }); continue; }
    if (sides && open && answers && sides.length === 1) { sides.push(answers[1] ?? ""); paired = true; }
    else if (sides && open && under && !l.cells) sides.push(`${sides.pop()}\n${l.text}`);
    else { sides = null; out.push(l); continue; }
    open.text += `\n${l.text}`;
  }
  return paired ? out : [...lines];
}

/** Read a pasted list. `use` is the mark the person chose; without it the one that splits most lines is taken. */
export function parseList(text: string, use?: Mark): List {
  const lines = withoutLead(askedAndAnswered(linesOf(text))), plain = lines.filter((l) => !l.cells);
  const hits = new Map(ORDER.map((mark) => [mark, plain.filter((l) => split(l.text, mark)).length]));
  const oneComma = plain.length > 0 && plain.every((l) => l.text.split(SPLIT.comma).length === 2);
  const marks = ORDER.filter((mark) => hits.get(mark));
  let best: Mark | null = null;
  for (const mark of marks) if ((mark !== "comma" || oneComma) && (best === null || (hits.get(mark) ?? 0) > (hits.get(best) ?? 0))) best = mark;
  const mark = use ?? best;
  const rows: ListRow[] = [], bad: BadRow[] = [];
  for (const l of lines) {
    const cells = l.cells?.map(tidy);
    const pair = cells ? { front: cells[0] ?? "", back: cells.slice(1).filter(Boolean).join("\n") }
      : (mark && split(l.text, mark)) || (use ? null : STRONG.map((s) => split(l.text, s)).find(Boolean) ?? null);
    const why = pair ? pairProblem(pair) : NO_SIDES;
    if (pair && !why) rows.push({ line: l.line, ...pair });
    else {
      const front = pair && !cells ? undefined : onlyFront(l, cells);
      bad.push({ line: l.line, text: tidy(l.text.replace(/\t/g, " ")), why: why ?? "", ...(front ? { front } : {}) });
    }
  }
  return { rows, bad, mark, marks };
}

const cell = (s: string) => (/["\t\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** A deck as text a spreadsheet, another flashcards app or "Paste a list" can read: front, tab, back. */
export const deckText = (cards: readonly Pair[]): string => cards.map((c) => `${cell(c.front)}\t${cell(c.back)}`).join("\n");
