// What a line is (words, a heading, a list, a task, a quote) and making it another: the pressed kind goes on, and pressed
// again it comes off. Plain lines in, plain lines out, as lists.ts.
import { type Edit, keepSpot, renumber, type Spot } from "./lists";
import { isBlank, isNumber, type Parts, read, type Row } from "./rows";

export type Heading = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
export type Kind = "text" | Heading | "bullet" | "number" | "task" | "quote";

const UNDER = /^ {0,3}(=+|-{2,})\s*$/;
/** 1 or 2 when the line under `i` makes a heading of it, else 0. */
export function underlined(rows: readonly Row[], i: number): number {
  const p = rows[i] && read(rows[i]), under = rows[i + 1];
  if (!p || !under || under.code || p.mark || p.hashes || p.deep || !p.words.trim() || p.col > 3) return 0;
  const m = UNDER.exec(under.text);
  return m ? (m[1]?.startsWith("=") ? 1 : 2) : 0;
}

export const listOf = (p: Parts): "" | "bullet" | "number" | "task" => (!p.mark ? "" : p.box ? "task" : isNumber(p.mark) ? "number" : "bullet");

function has(rows: readonly Row[], i: number, kind: Kind): boolean {
  const p = read(rows[i] ?? { text: "" });
  if (kind === "quote") return p.deep > 0;
  if (kind === "bullet" || kind === "number" || kind === "task") return listOf(p) === kind;
  const level = p.hashes.trim().length || underlined(rows, i);
  return kind === "text" ? !level && !p.mark && !p.deep : level === Number(kind.slice(1));
}

/** The bullet this text uses already. */
const bulletOf = (rows: readonly Row[]): string => { for (const r of rows) { const { mark } = read(r); if (mark && !isNumber(mark)) return mark; } return "-"; };

/** Make the lines from `from` to `to` this kind, or words again when all of them are. */
export function setKind(given: readonly Row[], from: Spot, to: Spot, kind: Kind): Edit {
  const rows = [...given], picked: number[] = [];
  for (let i = from.line; i <= to.line; i++) if (!rows[i]?.code) picked.push(i);
  const full = picked.filter((i) => !isBlank(read(rows[i] ?? { text: "" })));
  // Empty lines between are left alone, but for a quote, which runs through them; an empty line alone is where one starts.
  const at = !full.length ? picked.slice(0, 1) : kind === "quote" ? picked.filter((i) => i >= (full[0] ?? 0) && i <= (full[full.length - 1] ?? 0)) : full;
  const off = kind !== "text" && at.length > 0 && at.every((i) => has(rows, i, kind)), dash = bulletOf(rows), count = new Map<number, number>(), drop: number[] = [];
  for (const i of at) {
    const row = rows[i], p = read(row ?? { text: "" });
    if (!row) continue;
    let text: string;
    if (kind === "quote") text = off ? row.text.replace(/^ {0,3}> ?/, "") : `> ${row.text}`;
    else if (kind === "bullet" || kind === "number" || kind === "task") {
      for (const col of count.keys()) if (col > p.col) count.delete(col);
      const n = (count.get(p.col) ?? 0) + 1;
      count.set(p.col, n);
      // A box goes in the list that is there; the other two only change its sign.
      const mark = kind === "number" ? `${n}.` : kind === "task" && p.mark ? p.mark : dash;
      text = off ? `${p.quote}${p.words}` : `${p.quote}${p.indent}${mark} ${kind === "task" ? p.box || "[ ] " : ""}${p.words}`;
    } else {
      if (underlined(rows, i)) drop.push(i + 1);
      text = `${kind === "text" ? "" : p.quote}${off || kind === "text" ? "" : `${"#".repeat(Number(kind.slice(1)))} `}${p.words}`;
    }
    rows[i] = { ...row, text };
  }
  const one = at[0];
  if (kind === "number" && !off && one !== undefined) renumber(rows, one);
  const edit = { from: keepSpot(given, rows, from), to: keepSpot(given, rows, to) };
  if (!drop.length) return { rows, ...edit, at: 0, cut: 0, add: 0 };
  // Only the line of dashes under a single heading goes; with several picked, each is taken as an empty line would be.
  const [gone = 0] = drop;
  if (drop.length === 1) { rows.splice(gone, 1); if (edit.to.line >= gone) edit.to = { ...edit.to, line: Math.max(edit.from.line, edit.to.line - 1) }; return { rows, ...edit, at: gone, cut: 1, add: 0 }; }
  for (const i of drop) rows[i] = { text: "" };
  return { rows, ...edit, at: 0, cut: 0, add: 0 };
}
