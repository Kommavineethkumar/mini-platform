// Text side by side, as a note writes it: a box (rich/box.ts) called "columns", with a line of three dashes between one column
// and the next. Where nobody knows the form it reads as a quote with a rule in it, in the right order.
//
//   > [!columns]              > [!columns|2:1]
//   > What went well          > The first is twice as wide.
//   >
//   > ---
//   >
//   > What to change
//
// Pure: no view.
import type { BoxHead } from "../rich/box";
import type { Edit } from "../insert/rules";

/** More than this cannot be read side by side: the rest goes into the last. */
export const MOST = 4;
const RULE = /^\s{0,3}(?:-[ \t]*){3,}$/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const MARKS = /^(?:\s{0,3}>\s?)+/;

export const isColumnsWord = (word: string): boolean => /^(?:columns|cols|multi-column)$/.test(word);

/** For each line whether it is in a block of code, its fences too: a rule or an empty line there is only code. */
function coded(lines: readonly string[]): boolean[] {
  let open = "";
  return lines.map((l) => {
    const m = FENCE.exec(l), mark = m?.[1] ?? "";
    if (!open) { open = mark; return !!mark; }
    if (mark.startsWith(open) && !m?.[2]?.trim()) open = "";
    return true;
  });
}

/** `body` cut into its columns: where each starts and ends (not counted in). Always at least one. */
export function columnsIn(body: readonly string[]): { from: number; to: number }[] {
  const code = coded(body), out = [{ from: 0, to: body.length }];
  body.forEach((l, i) => {
    const last = out.at(-1);
    if (!last || code[i] || !RULE.test(l) || out.length === MOST) return;
    last.to = i;
    out.push({ from: i + 1, to: body.length });
  });
  return out;
}
export const columnLines = (body: readonly string[]): string[][] => columnsIn(body).map((c) => body.slice(c.from, c.to));

/** How wide each of `n` columns is against the others: 1 each, unless the box says so for all of them. */
export function widthsOf(head: Pick<BoxHead, "more">, n: number): number[] {
  const said = (head.more ?? "").split(/[:\-/ ]/).map((w) => Math.min(6, Number.parseInt(w, 10) || 0));
  return said.length === n && said.every((w) => w > 0) ? said : Array.from({ length: n }, () => 1);
}

/** The first line of columns with other widths; all the same is not written. Null where it is not such a line. */
export function withWidths(line: string, widths: readonly number[]): string | null {
  const m = /^((?:\s{0,3}>\s?)+\s*\[![^\]|]+)(?:\|[^\]]*)?(\].*)$/.exec(line);
  return m && `${m[1]}${widths.every((w) => w === widths[0]) ? "" : `|${widths.join(":")}`}${m[2]}`;
}

/** What the last line of the columns becomes when one more is added after them. `first` says how deep they stand: the last line can be in a box of its own. */
export function withOneMore(first: string, last: string): string {
  const mark = (MARKS.exec(first)?.[0] ?? "> ").trimEnd();
  return [last, ...(last.trim() === mark ? [] : [mark]), `${mark} ---`, mark, `${mark} New column`].join("\n");
}

/** What is in the columns, one under the other: what a reader without them gets. */
export function underEach(body: readonly string[]): string[] {
  const all = columnLines(body).map(trimmed).filter((c) => c.length);
  return all.flatMap((c, i) => (i ? ["", ...c] : c));
}
function trimmed(lines: readonly string[]): string[] {
  let a = 0, b = lines.length;
  while (a < b && !lines[a]?.trim()) a++;
  while (b > a && !lines[b - 1]?.trim()) b--;
  return lines.slice(a, b);
}

/** `lines` of a note as columns: one for each heading where there are a few of the same size, else two halves cut between blocks. */
export function sideBySide(lines: readonly string[]): string[][] {
  const code = coded(lines), own = trimmed(lines), skip = lines.indexOf(own[0] ?? ""), at = (i: number) => code[i + Math.max(0, skip)] ?? false;
  const level = (l: string) => /^\s{0,3}(#{1,6})\s/.exec(l)?.[1]?.length ?? 0;
  const top = level(own[0] ?? ""), heads = top ? own.flatMap((l, i) => (!at(i) && level(l) === top ? [i] : [])) : [];
  if (heads.length > 1 && heads.length <= MOST) return heads.map((h, i) => trimmed(own.slice(h, heads[i + 1] ?? own.length)));
  const cuts = own.flatMap((l, i) => (i && !at(i) && l.trim() && !own[i - 1]?.trim() ? [i] : []));
  // One block with nothing to cut between: it is the first column, and the second waits to be written.
  if (!cuts.length) return [own, []];
  const half = own.length / 2, cut = cuts.reduce((best, c) => (Math.abs(c - half) < Math.abs(best - half) ? c : best));
  return [trimmed(own.slice(0, cut)), trimmed(own.slice(cut))];
}

const quoted = (mark: string, columns: readonly (readonly string[])[]): string[] =>
  [`${mark} [!columns]`, ...columns.flatMap((c, i) => [...(i ? [mark, `${mark} ---`, mark] : []), ...(c.length ? c.map((l) => (l.trim() ? `${mark} ${l}` : mark)) : [`${mark} `])])];

/** The lines `from`..`to` touch, put side by side. */
export function wrapColumns(text: string, from: number, to: number): Edit {
  const end = to > from && text[to - 1] === "\n" ? to - 1 : to, stop = text.indexOf("\n", end);
  const a = text.lastIndexOf("\n", from - 1) + 1, b = stop < 0 ? text.length : stop;
  const before = a && text[a - 2] !== "\n" ? "\n" : "", after = b < text.length && text[b + 1] !== "\n" ? "\n" : "";
  const made = quoted(">", sideBySide(text.slice(a, b).split("\n"))).join("\n");
  return { from: a, to: b, insert: before + made + after, selFrom: a + before.length, selTo: a + before.length + made.length };
}

/** `n` new columns where a "/" stood, in the quote `mark` if it was in one. The caret goes into the first that is empty. */
export function newColumns(n: number, words: string, mark = ""): { text: string; at: number } {
  const lines = quoted(`${mark}>`, Array.from({ length: n }, (_, i) => (i === 0 && words ? [words] : []))), empty = `${mark}> `;
  const line = lines.indexOf(empty);
  return { text: lines.join("\n"), at: lines.slice(0, line).reduce((k, l) => k + l.length + 1, 0) + empty.length };
}
