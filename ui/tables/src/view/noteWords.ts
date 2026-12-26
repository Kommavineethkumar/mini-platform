// An answer as words of a note: a sentence with the figure, the day it was worked out and from what, and a small table under it when
// there is more than one figure. The sentence leads with what the screen leads with (headline.ts). Words only: a note cannot read
// files, so it says when it was true and never changes. Tables puts an answer in a new note with it, Notes under one of its tables.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import { say } from "../ask";
import { telling } from "../ask/telling";
import type { Answer, Question, Sheet } from "../types";
import { headline, isRowList, toldRows } from "./headline";
import { answerTable, answerTitle, figureTitle, groupNoun, everyOf } from "./words";

/** A note is read, not scrolled through: past this many lines, the first ones hold most of an answer. */
const MOST = 30;
/** Columns that a page still has room for, when the rows themselves are the answer. */
const WIDE = 6;

/** Words from a file on one line: what would read as a link, a heading or a table in a note stays words. */
const plain = (s: string, most = 200): string => {
  const all = [...s.replace(/[\p{Cc}\s]+/gu, " ").trim().replace(/\]\(/g, "] (").replace(/\[\[/g, "[ [")];
  return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : all.join("");
};
/** The same in a cell, which a bar would end. */
const cell = (s: string): string => plain(s).replace(/\|/g, "\\|");
/** Stars of its own would end the bold early. */
const bold = (s: string): string => `**${plain(s).replace(/\*/g, "\\*")}**`;
/** "24 Dec 2026", "Dec 24, 2026": with the month as a word, nobody reads it as another day. */
const day = (when: Date): string => sayDate(when.getDate(), SHORT_MONTHS[when.getMonth()] ?? "", when.getFullYear());

/** The question as the screen words it, from after what is worked out: " for each Category, only where Month is March". */
function after(sheet: Sheet, { measure, by, pick, only }: Pick<Question, "measure" | "by" | "pick" | "only">): string {
  const parts = say(sheet, { measure, only, ...(by ? { by } : {}), ...(pick ? { pick } : {}) }), from = parts.findIndex((p) => !p.slot && !p.also && /^(?: for each |, )/.test(p.text));
  return from < 0 ? "" : parts.slice(from).map((p) => p.text).join("");
}

/** What the answer says first. */
function lead(sheet: Sheet, a: Answer, now: number): string {
  const q = a.question, m = q.measure, h = headline(sheet, a, now), where = after(sheet, { measure: { of: "rows" }, only: q.only });
  const name = m.of === "rows" ? "Number of rows" : figureTitle(sheet, m), line = (title: string, rest: string): string => `${plain(title, 400)}: ${rest}`;
  // "None of the rows" follows a comma here, and stands on its own there.
  const from = h.from && h.from.charAt(0).toLowerCase() + h.from.slice(1);
  if (!a.rows.length) return line(`${isRowList(a) ? "Rows" : name}${where}`, `${h.from.charAt(0).toLowerCase()}${plain(h.from.slice(1))}.`);
  if (a.change) return line(`${name}${where}`, plain(a.change.words).replace(plain(a.change.shown), bold));
  if (h.named) return line(`${h.title}${where}`, `${bold(h.big)}, ${plain(h.from)}.`);
  if (a.mean) return line(`${h.title.replace(/^Rows\b/, name)}${where}`, `${bold(h.big)} ${plain(h.from)}.`);
  if (isRowList(a) && q.pick && m.of === "rows") {
    // As many as there are, not as many as were asked for.
    const rows = say(sheet, { measure: { of: "rows" }, only: q.only, pick: { ...q.pick, top: a.rows.length } }).slice(2).map((p) => p.text).join(""), [first] = toldRows(sheet, a);
    if (!first) return "";
    const what = `${bold(first.name)}, ${plain(first.shown)}`, title = plain(rows.charAt(0).toUpperCase() + rows.slice(1), 400);
    return a.rows.length === 1 ? `${title}: ${what}${first.more ? ` (${plain(first.more)})` : ""}.` : `${title}, starting with ${what}.`;
  }
  // The one that was asked about, as a part of the whole.
  if (q.share && !a.unshared && q.mark?.length) return line(`${h.title}${after(sheet, { measure: m, only: q.only, pick: q.pick })}`, `${bold(h.big)}, ${plain(from)}.`);
  const title = `${name}${after(sheet, { ...q, measure: m })}`;
  if (a.kept) {
    const { of } = a.kept, noun = groupNoun(sheet, a, everyOf(sheet, a), of), results = h.title.slice(h.title.indexOf(" with ") + 6);
    return line(title, `${bold(h.big)} ${noun} ${of === 1 ? "has" : "have"} ${plain(results)}.`);
  }
  if (m.of === "rows") return line(title, `${bold(h.big)} ${from}.`);
  // The figure of all of it, where the table has one for each.
  const all = !a.groups.length ? "" : m.of === "sum" ? " in all" : " overall";
  return line(title, `${bold(h.big)}${all}${q.pick ? "" : `, ${from}`}.`);
}

/** An answer in lines and columns: its headings, what it is made of, and the lines that stand under all of that. */
function tableOf(sheet: Sheet, a: Answer): { head: string[]; body: string[][]; under: string[][]; right: boolean[] } | null {
  const p = a.question.pick, number = (c: number): boolean => sheet.columns[c]?.kind === "number";
  if (isRowList(a) && p) {
    // One row is all in the sentence.
    if (a.rows.length < 2) return null;
    // Of a table too wide for a page, the columns that say what a row is.
    const { name, more } = telling(sheet, p.column), keep = sheet.columns.length <= WIDE ? sheet.columns.map((_, c) => c) : [...(name === null ? [] : [name]), ...more, p.column];
    return { head: keep.map((c) => sheet.columns[c]?.name ?? ""), body: a.rows.map((r) => keep.map((c) => sheet.text(r, c))), under: [], right: keep.map(number) };
  }
  if (!a.rows.length || !a.groups.length) return null;
  const [head = [], ...body] = answerTable(sheet, a), n = a.groups.length;
  return { head, body: body.slice(0, n), under: body.slice(n), right: head.map((_, c) => c > 0) };
}

function drawn(sheet: Sheet, a: Answer): string {
  const t = tableOf(sheet, a);
  if (!t) return "";
  const line = (r: readonly string[]): string => `| ${r.map(cell).join(" | ")} |`, more = t.body.length - MOST;
  return [line(t.head), `| ${t.right.map((r) => (r ? "---:" : "---")).join(" | ")} |`, ...t.body.slice(0, MOST).map(line),
    ...(more > 0 ? [line(t.head.map((_, c) => (c ? "" : `${more.toLocaleString("en-US")} more`)))] : []), ...t.under.map(line)].join("\n");
}

export interface NoteFrom {
  when: Date;
  /** The file it was worked out from. Left out where the table stands right above. */
  file?: string;
  /** The sheet, where the file has several. */
  sheet?: string;
  /** What else has to be known about the figures, in whole sentences. */
  caveat?: string;
}

/** The answer in Markdown: a paragraph, and a table after an empty line where it has more than one figure. */
export function answerWords(sheet: Sheet, a: Answer, { when, file, sheet: part, caveat }: NoteFrom): string {
  const now = when.getTime(), worked = `Worked out on ${day(when)}${file ? ` from ${plain(file)}${part ? `, ${plain(part, 40)}` : ""}` : ""}.`;
  const words = [lead(sheet, a, now), ...(a.rows.length ? headline(sheet, a, now).lines.map((l) => plain(l, 400)) : []), ...(caveat ? [plain(caveat, 600)] : []), worked].join(" "), table = drawn(sheet, a);
  return table ? `${words}\n\n${table}` : words;
}
/** Whether a line of a note is the paragraph above: the table under it is an answer somebody kept, not one more to add up. */
export const isAnswerLine = (line: string): boolean => /(?:^|\. )Worked out on (?:\d{1,2} \p{L}+\.?|\p{L}+ \d{1,2},) \d{4}(?: from .+)?\.\s*$/u.test(line);

/** An answer as a note of its own: "Budget: Cost added up for each Category", and the words. */
export function answerNote(sheet: Sheet, a: Answer, from: NoteFrom & { file: string }): { title: string; text: string } {
  const title = plain(`${from.file.replace(/\.[a-z]+$/i, "")}: ${answerTitle(sheet, a)}`, 100).replace(/^[#>\-*+\s]+/, "");
  return { title: title || "An answer from Tables", text: answerWords(sheet, a, from) };
}
