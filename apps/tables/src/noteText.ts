// An answer as a note: its title, one plain sentence with the figure, a small table when there is more than one, and the file it
// came from with the day it was worked out. Words only: a note cannot read files, so it says when it was true and never changes.
// A note's own tables are kept in it the same way (apps/notes/src/tablecard/keep.ts). Pure.
import type { Answer, Sheet } from "@mini/tables";
import { answerTable, figureTitle, say } from "./parts";

/** A note is read, not scrolled through: past this many, the first ones hold most of an answer. */
const MOST = 30;
const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
/** Words from a file, on one line: what would read as a link or a heading in a note stays words. */
const plain = (s: string, most = 200): string => { const all = [...s.replace(/[\p{Cc}\s]+/gu, " ").trim().replace(/\]\(/g, "] (").replace(/\[\[/g, "[ [")]; return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : all.join(""); };
/** The same in a cell of a table, which a bar would end. */
const cell = (s: string): string => plain(s).replace(/\|/g, "\\|");
/** "24 Dec 2026", which nobody reads as another day. */
const day = (when: Date): string => when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export interface NoteFrom { file: string; /** The sheet, where the file has several. */ sheet?: string; when: Date; /** What else has to be known about the figures. */ caveat?: string }

export function answerNote(sheet: Sheet, a: Answer, { file, sheet: part, when, caveat }: NoteFrom): { title: string; text: string } {
  const { order: _order, top: _top, ...q } = a.question, m = q.measure, name = m.of === "rows" ? "Number of rows" : figureTitle(sheet, m);
  // The question as it reads on screen, from its "for each" on.
  const parts = say(sheet, q), from = parts.findIndex((p) => !p.slot && /^(?: for each |, )/.test(p.text));
  const rest = from < 0 ? "" : parts.slice(from).map((p) => p.text).join("");
  const adds = m.of === "sum" || m.of === "rows", rows = count(a.rows.length, "row"), missing = m.of === "rows" || m.of === "different" ? 0 : a.left.empty + a.left.other;
  const over = m.of === "rows" ? "" : `${a.groups.length ? (adds ? " in all, from" : " over all") : adds ? " from" : " over"} ${rows}`;
  const source = `Worked out on ${day(when)} from ${plain(file)}${part ? `, ${plain(part, 40)}` : ""}.`;
  const lines = [`${plain(`${name}${rest}`, 400)}: **${plain(a.all.shown)}**${over}.${missing ? ` ${count(missing, "row")} without a figure ${missing === 1 ? "is" : "are"} left out.` : ""}`];
  if (a.groups.length) {
    const [head = [], ...body] = answerTable(sheet, a), total = body.pop() ?? [], row = (r: readonly string[]) => `| ${r.map(cell).join(" | ")} |`;
    lines.push([row(head), "| --- | ---: |", ...body.slice(0, MOST).map(row), ...(body.length > MOST ? [`| ${(body.length - MOST).toLocaleString("en-US")} more | |`] : []), row(total)].join("\n"));
  }
  lines.push([source, caveat].filter(Boolean).join(" "));
  const by = q.by ? ` for each ${sheet.columns[q.by.column]?.name ?? "group"}` : "";
  return { title: plain(`${file.replace(/\.[a-z]+$/i, "")}: ${name}${by}`, 100).replace(/^[#>\-*+\s]+/, "") || "An answer from Tables", text: lines.join("\n\n") };
}
