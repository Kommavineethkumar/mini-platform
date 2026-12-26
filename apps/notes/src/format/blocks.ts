// "Turn into" on the format bar (labs): the lines the selection touches as headings, a list, to-dos, a quote or plain text.
// The words of a line are never changed, only what stands before them. No view.
import type { Edit } from "../insert/rules";
import { isRichBlock, richBlockOf, turnRich, type RichBlock } from "../rich/turn";
import { isTitle, join, rowsIn, type Change, type Row } from "./lines";

export type Block = "plain" | "h1" | "h2" | "h3" | "bullets" | "numbers" | "todo" | "quote" | RichBlock;
export const BLOCKS: readonly { id: Block; label: string; key?: string }[] = [
  { id: "plain", label: "Plain text" },
  { id: "h1", label: "Heading 1" }, { id: "h2", label: "Heading 2" }, { id: "h3", label: "Heading 3" },
  { id: "bullets", label: "Bulleted list", key: "Mod+Shift+8" }, { id: "numbers", label: "Numbered list", key: "Mod+Shift+7" }, { id: "todo", label: "To-do list", key: "Mod+Shift+9" },
  { id: "quote", label: "Quote" }, { id: "box", label: "Box" }, { id: "fold", label: "Part that folds" }, { id: "columns", label: "Columns" }, { id: "formula", label: "Formula" },
];

/** What a line is, its quote aside; null for a heading smaller than the menu has. */
const inner = (r: Row): Block | null =>
  r.heading ? (r.heading === 1 ? "h1" : r.heading === 2 ? "h2" : r.heading === 3 ? "h3" : null) : !r.item ? "plain" : r.item.box ? "todo" : r.item.num === null ? "bullets" : "numbers";
const kindOf = (r: Row): Block | null => { const k = inner(r); return k === "plain" && r.quote ? "quote" : k; };
/** The lines to turn. A heading that is the note's title stays one while the lines under it become a list. */
const wordy = (text: string, rows: readonly Row[]) => { const all = rows.filter((r) => r.kind === "words"), first = all[0]; return first?.heading && all.length > 1 && isTitle(text, first) ? all.slice(1) : all; };

/** What every chosen line is, or null when they differ; "none" where there is no line to turn into anything (code, a table). */
export function blockOf(text: string, from: number, to: number): Block | null | "none" {
  const kinds = new Set(wordy(text, rowsIn(text, from, to)).map(kindOf));
  if (!kinds.size) return "none";
  const one = kinds.size === 1 ? [...kinds][0] ?? null : null;
  // A list in a box is still a list; its words and its first line are the box.
  return one === "quote" || one === "plain" || kinds.size > 1 ? richBlockOf(text, from, to) ?? one : one;
}

/** The number a list at `indent` carries on with after the line above `row`, or 1 for a new one. */
function nextNumber(text: string, row: Row): { num: number; delim: string } {
  const above = row.from ? rowsIn(text, row.from - 1, row.from - 1)[0] : undefined, it = above?.kind === "words" ? above.item : null;
  return it && it.num !== null && it.indent === (row.item?.indent ?? "") && above?.quote === (row.item ? row.quote : "") ? { num: it.num + 1, delim: it.delim } : { num: 1, delim: "." };
}

/** Turn the chosen lines into `block`. Lines that are all that already go back to plain text. */
export function turnInto(text: string, from: number, to: number, want: Block): Edit | null {
  if (isRichBlock(want)) return blockOf(text, from, to) === "none" ? null : turnRich(text, from, to, want);
  // Plain text and a quote take a whole box apart, and not one line out of it.
  if ((want === "plain" || want === "quote") && isRichBlock(blockOf(text, from, to) ?? "")) return turnRich(text, from, to, want);
  const rows = rowsIn(text, from, to), mine = wordy(text, rows), first = mine[0], end = mine[mine.length - 1];
  if (!first || !end) return null;
  const block = want !== "plain" && mine.every((r) => kindOf(r) === want) ? "plain" : want;
  const changes: Change[] = [], counts = new Map<string, { num: number; delim: string }>();
  let shift = 0, selFrom = from, selTo = to;
  for (const r of rows) {
    const words = r.pieces[0]?.from ?? r.to;
    let head = "";
    if (r.kind === "blank") {
      // The empty lines between quoted ones belong to the same quote.
      if (block !== "quote" || r.quote || r.from < first.from || r.from > end.to) continue;
      changes.push({ from: r.from, to: r.to, insert: ">" });
      shift += 1 - (r.to - r.from);
      continue;
    }
    if (r.kind !== "words" || r.from < first.from) continue;
    const indent = r.item?.indent ?? "", quote = kindOf(r) === "quote" ? "" : r.quote, listed = `${quote}${indent}`;
    if (block === "quote") head = r.quote ? text.slice(r.from, words) : `> ${text.slice(r.from, words).trimStart()}`;
    else if (block === "bullets") head = `${listed}- `;
    else if (block === "todo") head = `${listed}- ${r.item?.box ? r.item.box.trim() : "[ ]"} `;
    else if (block === "numbers") {
      const next = counts.get(listed) ?? nextNumber(text, r);
      counts.set(listed, { ...next, num: next.num + 1 });
      // A list further out ends the ones that were inside it.
      for (const k of [...counts.keys()]) if (k.length > listed.length) counts.delete(k);
      head = `${listed}${next.num}${next.delim} `;
    } else if (block !== "plain") head = `${quote}${"#".repeat(Number(block[1]))} `;
    changes.push({ from: r.from, to: words, insert: head });
    // The selection stays on its letters; one that starts among the marks of a line starts at its words.
    if (from >= r.from && from <= r.to) selFrom = Math.max(words, from) - words + r.from + shift + head.length;
    shift += head.length - (words - r.from);
    if (to >= r.from && to <= r.to) selTo = Math.max(words, to) + shift;
    else if (to > r.to) selTo = r.to + shift;
  }
  // The numbers that follow go on from the last one.
  const last = counts.get(`${end.quote && kindOf(end) !== "quote" ? end.quote : ""}${end.item?.indent ?? ""}`);
  if (block === "numbers" && last) {
    const own = end.item?.indent ?? "";
    let { num } = last;
    for (const r of end.to < text.length ? rowsIn(text, end.to + 1, text.length) : []) {
      if (r.kind !== "words" || !r.item || r.item.indent.length < own.length) break;
      if (r.item.indent !== own) continue;
      if (r.item.num === null) break;
      const digits = r.from + r.quote.length + own.length;
      changes.push({ from: digits, to: digits + String(r.item.num).length, insert: String(num++) });
    }
  }
  return join(text, changes, { from: selFrom, to: Math.max(selFrom, selTo) });
}
