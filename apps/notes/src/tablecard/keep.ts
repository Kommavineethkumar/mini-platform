// An answer as words of the note: one plain sentence with the figure and the day it was worked out, and a small table when it
// has more than one figure. Nothing in it is live, so it reads the same everywhere the note goes. Pure.
import type { Answer, Sheet } from "@mini/tables";
import { say } from "@mini/tables/ask";
import { answerTable, figureTitle } from "@mini/tables/view";
import type { Edit } from "../insert/rules";

/** A note is read, not scrolled through: past this many the largest part of an answer is in the first ones. */
const MOST = 30;
const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
export const dayWords = (when: Date): string => when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Words from cells, on one line: what would read as a link stays words. */
const plain = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/\]\(/g, "] (").replace(/\[\[/g, "[ [");
/** The same in a cell, which a bar would end. */
const cell = (s: string): string => plain(s).replace(/\|/g, "\\|");

export function answerWords(sheet: Sheet, a: Answer, when: Date): string {
  const { order: _order, top: _top, ...q } = a.question, m = q.measure;
  // The question as it reads on screen, from its "for each" on: what is worked out is said as a name, not as an order.
  const parts = say(sheet, q), from = parts.findIndex((p) => !p.slot && /^(?: for each |, )/.test(p.text));
  const rest = from < 0 ? "" : parts.slice(from).map((p) => p.text).join("");
  const missing = m.of === "rows" || m.of === "different" ? 0 : a.left.empty + a.left.other;
  const adds = m.of === "sum" || m.of === "rows", over = `${a.groups.length ? (adds ? " in all, from" : " over all") : adds ? " from" : " over"} ${count(a.rows.length, "row")}`;
  const line = `${plain(`${m.of === "rows" ? "Number of rows" : figureTitle(sheet, m)}${rest}`)}: **${plain(a.all.shown)}**${m.of === "rows" ? "" : over}.${missing ? ` ${count(missing, "row")} without a figure ${missing === 1 ? "is" : "are"} left out.` : ""} Worked out on ${dayWords(when)}.`;
  if (!a.groups.length) return line;
  const [head = [], ...rows] = answerTable(sheet, a), total = rows.pop() ?? [], shown = rows.length > MOST ? rows.slice(0, MOST) : rows;
  const row = (r: readonly string[]) => `| ${r.map(cell).join(" | ")} |`;
  const table = [row(head), "| --- | ---: |", ...shown.map(row), ...(rows.length > MOST ? [`| ${(rows.length - MOST).toLocaleString("en-US")} more | |`] : []), row(total)];
  return `${line}\n\n${table.join("\n")}`;
}

/** `block` put under line `last` of `text` as a block of its own, with an empty line on both sides. */
export function under(text: string, last: number, block: string): Edit {
  let from = -1;
  for (let i = 0; i <= last; i++) { from = text.indexOf("\n", from + 1); if (from < 0) { from = text.length; break; } }
  if (text[from - 1] === "\r") from--;
  const after = text.slice(from), insert = `\n\n${block}${/^\r?\n[ \t]*\r?\n/.test(after) || !after.trim() ? "" : "\n"}`;
  return { from, to: from, insert, selFrom: from + insert.length, selTo: from + insert.length };
}
