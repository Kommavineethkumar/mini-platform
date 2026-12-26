// Lists, tasks and quotes that carry on by themselves: Enter starts the next one or ends the list, Tab and Shift+Tab take an
// item with everything under it in or out, Alt+Up and Alt+Down take it past its neighbour, and the numbers follow. Plain lines
// in, plain lines out; commands.ts puts the difference into the text as one step.
import { inside, isBlank, isNumber, kindOf, type Parts, read, type Row } from "./rows";

export interface Spot { line: number; ch: number }
/** The lines as they become. `cut` and `add`: at `at`, how many of the old lines went and how many new ones stand there. */
export interface Edit { rows: Row[]; from: Spot; to: Spot; at: number; cut: number; add: number }

const stay = (rows: Row[], from: Spot, to: Spot = from): Edit => ({ rows, from, to, at: 0, cut: 0, add: 0 });
const partsAt = (rows: Row[], i: number): Parts | null => { const row = rows[i]; return row ? read(row) : null; };

/** Whether the words of line `i` run on from the paragraph above it, not indented as they should be. */
function runsOn(rows: Row[], i: number, p: Parts): boolean {
  const above = partsAt(rows, i - 1);
  return !p.mark && !p.hashes && !rows[i]?.code && !!above && !isBlank(above) && !above.hashes;
}

/** The items of the list line `at` is an item of, in their order. */
export function siblings(rows: Row[], at: number): number[] {
  const me = partsAt(rows, at), out = [at];
  if (!me?.mark) return [];
  for (const dir of [-1, 1] as const) {
    for (let i = at + dir; i >= 0 && i < rows.length; i += dir) {
      const p = partsAt(rows, i);
      if (!p) break;
      if (!p.words.trim() && !p.mark && !p.hashes) { if (p.deep < me.deep) break; continue; }
      if (p.deep !== me.deep) break;
      if (p.col > me.col) continue;
      if (p.mark && p.col === me.col && kindOf(p.mark) === kindOf(me.mark)) { if (dir < 0) out.unshift(i); else out.push(i); continue; }
      if (!runsOn(rows, i, p)) break;
    }
  }
  return out;
}

/** The last line that belongs to the item at `at`: what is under it, and words that run on. */
export function endOf(rows: Row[], at: number): number {
  const me = partsAt(rows, at);
  let end = at;
  if (!me) return end;
  for (let i = at + 1; i < rows.length; i++) {
    const p = partsAt(rows, i);
    if (!p || p.deep !== me.deep && !(isBlank(p) && !p.deep)) break;
    if (isBlank(p)) { if (p.deep < me.deep) break; continue; }
    if (p.col <= me.col && !runsOn(rows, i, p)) break;
    end = i;
  }
  return end;
}

/** The item that the one at `at` stands under, or -1. */
export function parentOf(rows: Row[], at: number): number {
  const me = partsAt(rows, at);
  if (!me) return -1;
  for (let i = at - 1; i >= 0; i--) {
    const p = partsAt(rows, i);
    if (!p || isBlank(p)) continue;
    if (p.deep !== me.deep) return -1;
    if (p.mark && p.col < me.col) return i;
    if (!p.mark && p.col < me.col && !runsOn(rows, i, p)) return -1;
  }
  return -1;
}

/** Another mark for the item at `i`. What is under it moves along with its words. */
function remark(rows: Row[], i: number, mark: string, upTo = rows.length): void {
  const p = partsAt(rows, i), row = rows[i];
  if (!p || !row || p.mark === mark) return;
  const by = mark.length - p.mark.length, was = inside(p), last = by ? Math.min(upTo, endOf(rows, i)) : i;
  rows[i] = { ...row, text: `${p.quote}${p.indent}${mark}${p.gap || " "}${p.box}${p.hashes}${p.words}` };
  for (let k = i + 1; k <= last; k++) {
    const q = partsAt(rows, k), under = rows[k];
    if (!q || !under || isBlank(q) || q.col < was || q.indent.includes("\t")) continue;
    rows[k] = { ...under, text: q.quote + (by > 0 ? " ".repeat(by) : "") + under.text.slice(q.quote.length + Math.max(0, -by)) };
  }
}

/** Count the list line `at` is in, from `start` or the number it starts with. One that says "1." every time goes on doing so (`alike`, seen from the list where not given). */
export function renumber(rows: Row[], at: number, start?: number, alike?: boolean): void {
  const me = partsAt(rows, at);
  if (!me || !isNumber(me.mark)) return;
  const all = siblings(rows, at), n = all.map((i) => Number.parseInt(partsAt(rows, i)?.mark ?? "", 10)), first = start ?? n[0] ?? 1;
  const same = alike ?? (all.length > 2 && n.filter((x) => x === n[0]).length >= all.length - 1);
  all.forEach((i, k) => { remark(rows, i, `${same ? first : first + k}${kindOf(me.mark)}`); });
}

const nextMark = (mark: string): string => (isNumber(mark) ? `${Number.parseInt(mark, 10) + 1}${kindOf(mark)}` : mark);
const startOf = (rows: Row[], i: number): Spot => ({ line: i, ch: partsAt(rows, i)?.at ?? 0 });
/** The quote marks without the innermost. */
const lessQuote = (quote: string): string => quote.slice(0, quote.lastIndexOf(">")).replace(/ {1,3}$/, " ");

/** Enter at `at`, or null where it only starts a new line. */
export function enter(given: readonly Row[], at: Spot): Edit | null {
  const rows = [...given], row = rows[at.line], p = partsAt(rows, at.line), i = at.line;
  if (!row || !p || row.code || at.ch < p.at || p.hashes && !p.mark) return null;
  if (!p.mark) {
    if (!p.deep) return null;
    if (isBlank(p)) {
      // An empty line of a quote ends it. The empty line kept between makes sure that what comes is not read as more of it.
      const out = lessQuote(p.quote);
      rows.splice(i, 1, { text: out.trimEnd() }, { text: out });
      return { rows, from: { line: i + 1, ch: out.length }, to: { line: i + 1, ch: out.length }, at: i, cut: 1, add: 2 };
    }
    const lead = p.quote + p.indent;
    rows.splice(i, 1, { text: row.text.slice(0, at.ch).trimEnd() }, { text: lead + row.text.slice(at.ch).trimStart() });
    return { rows, from: { line: i + 1, ch: lead.length }, to: { line: i + 1, ch: lead.length }, at: i, cut: 1, add: 2 };
  }
  if (!p.words.trim() && !p.hashes) {
    const up = parentOf(rows, i), parent = partsAt(rows, up);
    if (parent) {
      // An empty item under another goes one step out, as the next item there.
      rows[i] = { text: `${p.quote}${parent.indent}${nextMark(parent.mark)} ${parent.box ? "[ ] " : ""}` };
      renumber(rows, i);
      return stay(rows, startOf(rows, i));
    }
    const list = siblings(rows, i), next = list[list.indexOf(i) + 1], above = partsAt(rows, i - 1), apart = !above || isBlank(above), start = Number.parseInt(partsAt(rows, list[0] ?? i)?.mark ?? "", 10);
    rows.splice(i, 1, ...(apart ? [] : [{ text: p.quote.trimEnd() }]), { text: p.quote });
    const by = apart ? 0 : 1, here = { line: i + by, ch: p.quote.length };
    if (next !== undefined) renumber(rows, next + by, list[0] === i ? start : undefined);
    return { rows, from: here, to: here, at: i, cut: 1, add: by + 1 };
  }
  // An item with others under it: the new one is the first of those, so none of them changes hands.
  const child = partsAt(rows, i + 1);
  if (!row.text.slice(at.ch).trim() && child?.mark && child.deep === p.deep && child.col > p.col) {
    const same = siblings(rows, i + 1).map((k) => partsAt(rows, k)?.mark);
    rows.splice(i, 1, { text: row.text.slice(0, at.ch).trimEnd() }, { text: `${child.quote}${child.indent}${child.mark}${child.gap || " "}${child.box ? "[ ] " : ""}` });
    renumber(rows, i + 1, undefined, same.length > 1 && same.every((m) => m === child.mark));
    return { rows, from: startOf(rows, i + 1), to: startOf(rows, i + 1), at: i, cut: 1, add: 2 };
  }
  // The next item. A list with an empty line between its items keeps one.
  const list = siblings(rows, i), before = list[list.indexOf(i) - 1], above = partsAt(rows, i - 1), loose = before !== undefined && !!above && isBlank(above);
  const next: Row = { text: `${p.quote}${p.indent}${nextMark(p.mark)}${p.gap.length > 4 ? " " : p.gap}${p.box ? "[ ] " : ""}${row.text.slice(at.ch).trimStart()}` };
  const add: Row[] = [{ text: row.text.slice(0, at.ch).trimEnd() }, ...(loose ? [{ text: p.quote.trimEnd() }] : []), next];
  rows.splice(i, 1, ...add);
  const to = i + add.length - 1;
  renumber(rows, to);
  return { rows, from: startOf(rows, to), to: startOf(rows, to), at: i, cut: 1, add: add.length };
}

/** Keep a spot on the same letter of its words when the line's marks changed. */
export function keepSpot(was: readonly Row[], now: readonly Row[], s: Spot, line = s.line): Spot {
  const old = was[s.line]?.text.length ?? 0, fresh = now[line];
  if (!fresh) return s;
  return { line, ch: Math.min(fresh.text.length, Math.max(read(fresh).at, fresh.text.length - (old - s.ch))) };
}

/** The lines from the item at `a` to the end of the last one `b` is in. */
const block = (rows: Row[], a: number, b: number): number => { let k = b; while (k > a && !partsAt(rows, k)?.mark) k--; return Math.max(b, endOf(rows, k)); };

/** Tab (`dir` 1) and Shift+Tab (-1) on the lines from `from` to `to`; null when they are not of a list. `tabs`: the file is indented with tabs. */
export function shift(given: readonly Row[], from: Spot, to: Spot, dir: 1 | -1, tabs = false): Edit | null {
  const rows = [...given], a = from.line, me = partsAt(rows, a);
  if (!me?.mark) return null;
  const end = block(rows, a, to.line);
  let indent: string, like: Parts | null = null, left = -1;
  if (dir > 0) {
    // Under the item before it; the first one of a list has nothing to go under.
    let prev = -1;
    for (let i = a - 1; i >= 0; i--) {
      const p = partsAt(rows, i);
      if (!p || isBlank(p)) continue;
      if (p.deep !== me.deep || p.col < me.col && !runsOn(rows, i, p)) break;
      if (p.mark && p.col === me.col) { prev = i; break; }
      if (p.mark && p.col > me.col) like = p;
    }
    const over = partsAt(rows, prev);
    if (!over) return stay(rows, from, to);
    indent = like ? like.indent : over.indent + (tabs ? "\t" : " ".repeat(inside(over) - over.col));
    left = prev;
  } else {
    if (!me.col) return stay(rows, from, to);
    const up = parentOf(rows, a);
    like = partsAt(rows, up);
    indent = like?.indent ?? "";
  }
  const by = indent.length - me.indent.length, top: number[] = [];
  for (let i = a; i <= end; i++) {
    const p = partsAt(rows, i), row = rows[i];
    if (!p || !row || isBlank(p)) continue;
    if (p.mark && p.col === me.col) top.push(i);
    const rest = row.text.slice(p.quote.length + p.indent.length);
    const own = p.indent.startsWith(me.indent) ? indent + p.indent.slice(me.indent.length) : by > 0 ? " ".repeat(by) + p.indent : p.indent.slice(Math.min(p.indent.length, -by));
    rows[i] = { ...row, text: p.quote + own + rest };
  }
  // They join the list that is there: its sign, or its count.
  for (const i of top) if (like) remark(rows, i, nextMark(like.mark), end);
  if (siblings(rows, a)[0] === a) renumber(rows, a, dir > 0 ? 1 : undefined); else renumber(rows, a);
  if (left >= 0) renumber(rows, left);
  const after = partsAt(rows, end + 1);
  if (dir < 0 && after?.mark && after.col === me.col && isNumber(after.mark)) renumber(rows, end + 1, 1);
  return stay(rows, keepSpot(given, rows, from), keepSpot(given, rows, to));
}

/** Alt+Up (-1) and Alt+Down (1): the item, with what is under it, past the one before or after it. Null when there is none. */
export function pass(given: readonly Row[], from: Spot, to: Spot, dir: 1 | -1): Edit | null {
  const rows = [...given], a = from.line, me = partsAt(rows, a);
  if (!me?.mark) return null;
  const end = block(rows, a, to.line), list = siblings(rows, a), start = Number.parseInt(partsAt(rows, list[0] ?? a)?.mark ?? "", 10);
  const other = dir < 0 ? list[list.indexOf(a) - 1] : list.find((i) => i > end);
  if (other === undefined) return null;
  const [p, pEnd, q, qEnd] = dir < 0 ? [other, endOf(rows, other), a, end] : [a, end, other, endOf(rows, other)];
  const first = rows.slice(p, pEnd + 1), gap = rows.slice(pEnd + 1, q), second = rows.slice(q, qEnd + 1);
  rows.splice(p, qEnd - p + 1, ...second, ...gap, ...first);
  const by = dir < 0 ? p - a : second.length + gap.length;
  renumber(rows, p, start);
  return stay(rows, keepSpot(given, rows, from, from.line + by), keepSpot(given, rows, to, to.line + by));
}

/** Take the lines from `a` to `b` out of a numbered list, the rest counted again. Null when they are not of one. */
export function takeOut(given: readonly Row[], a: number, b: number): Edit | null {
  const rows = [...given], me = partsAt(rows, a);
  if (!me || !isNumber(me.mark)) return null;
  const list = siblings(rows, a), start = Number.parseInt(partsAt(rows, list[0] ?? a)?.mark ?? "", 10), next = list.find((i) => i > b), had = list.find((i) => i < a);
  if (next === undefined) return null;
  rows.splice(a, b - a + 1);
  renumber(rows, next - (b - a + 1), had === undefined ? start : undefined);
  const spot = { line: Math.min(a, rows.length - 1), ch: 0 };
  return { rows, from: spot, to: spot, at: a, cut: b - a + 1, add: 0 };
}
