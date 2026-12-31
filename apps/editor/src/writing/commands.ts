// The writing tools as commands on the text: each reads the lines around the caret, has the plain-line models work out what
// they become (lists.ts, blocks.ts, table.ts, contents.ts), and puts in only what differs, as one step to undo.
import { isolateHistory } from "@codemirror/commands";
import { type ChangeSpec, EditorSelection, type EditorState, type Line, type SelectionRange, type StateCommand, type Text, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { tickLine } from "../beside/model";
import { shapeNow } from "../indent/indentField";
import { type Kind, listOf, setKind, underlined } from "./blocks";
import { codeLines, inCode } from "./codeLines";
import { contentsAt, contentsNow } from "./contents";
import { type Edit, enter, pass, shift, type Spot, takeOut } from "./lists";
import { read, type Row } from "./rows";
import { type Align, type Cell, canStep, cellSpan, columnAt, newTable, readTable, type Table, tableLines, type TableStep, stepTable, writeTable } from "./table";

/** How many lines around the caret a list is looked for in. */
const FAR = 5_000;

/** The lines around a stretch of the text that can be of one list with it, and the number of the first. */
function around(state: EditorState, a: number, b: number): { first: number; rows: Row[] } {
  const { doc } = state, code = codeLines(doc);
  // A heading, or a fence that is not of an item, is where a list ends whichever way it is read.
  const ends = (n: number) => (code[n] ? /^\S/.test(doc.line(n).text) : /^ {0,3}#{1,6}\s/.test(doc.line(n).text));
  let first = a, last = b;
  while (first > 1 && a - first < FAR && !ends(first - 1)) first--;
  while (last < doc.lines && last - b < FAR && !ends(last + 1)) last++;
  const rows: Row[] = [];
  for (let n = first; n <= last; n++) rows.push(code[n] ? { text: doc.line(n).text, code: true } : { text: doc.line(n).text });
  return { first, rows };
}

/** What turns one line into another, as small as it can be, so marks and other people's carets stay where they are. */
function lineChange(from: number, was: string, now: string): ChangeSpec | null {
  if (was === now) return null;
  const max = Math.min(was.length, now.length);
  let head = 0, tail = 0;
  while (head < max && was[head] === now[head]) head++;
  while (tail < max - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return { from: from + head, to: from + was.length - tail, insert: now.slice(head, now.length - tail) };
}

function editSpec(state: EditorState, first: number, was: readonly Row[], edit: Edit, back: boolean): TransactionSpec {
  const { doc } = state, changes: ChangeSpec[] = [], { at, cut, add, rows } = edit;
  for (let i = 0; i < was.length; i++) {
    if (cut && i >= at && i < at + cut) continue;
    const now = rows[i < at || !cut ? i : i - cut + add]?.text ?? "", c = lineChange(doc.line(first + i).from, was[i]?.text ?? "", now);
    if (c) changes.push(c);
  }
  if (cut) {
    const a = doc.line(first + at), b = doc.line(first + at + cut - 1), put = rows.slice(at, at + add).map((r) => r.text).join("\n");
    // Lines that go take the break after them along, or the one before at the end of the text.
    if (!add) changes.push(b.to < doc.length ? { from: a.from, to: b.to + 1 } : { from: Math.max(0, a.from - 1), to: b.to });
    else { const c = lineChange(a.from, doc.sliceString(a.from, b.to), put); if (c) changes.push(c); }
  }
  const set = state.changes(changes), next = set.apply(doc);
  const pos = (s: Spot) => { const l = next.line(Math.min(next.lines, first + s.line)); return Math.min(l.to, l.from + s.ch); };
  const [from, to] = [pos(edit.from), pos(edit.to)];
  return { changes: set, selection: back ? EditorSelection.range(to, from) : EditorSelection.range(from, to), scrollIntoView: true };
}

type Work = (rows: Row[], from: Spot, to: Spot, state: EditorState) => Edit | null;
/** The last line a selection means: one that ends before the first letter of a line does not mean that line. */
const lastOf = (doc: Text, r: SelectionRange): Line => { const end = doc.lineAt(r.to); return !r.empty && r.to === end.from && r.from < end.from ? doc.line(end.number - 1) : end; };
/** A command that works on the lines the selection touches. `own`: a step to undo by itself, not joined to typing. */
const onLines = (event: string, own: boolean, work: Work): StateCommand => ({ state, dispatch }) => {
  if (state.readOnly || state.selection.ranges.length !== 1) return false;
  const { main } = state.selection, { doc } = state, a = doc.lineAt(main.from), b = lastOf(doc, main);
  const { first, rows } = around(state, a.number, b.number);
  const edit = work(rows, { line: a.number - first, ch: main.from - a.from }, { line: b.number - first, ch: Math.min(main.to, b.to) - b.from }, state);
  if (!edit) return false;
  dispatch(state.update({ ...editSpec(state, first, rows, edit, main.anchor > main.head), userEvent: event, ...(own ? { annotations: isolateHistory.of("full") } : {}) }));
  return true;
};

const listEnter: StateCommand = (target) => {
  const { state } = target, { main } = state.selection;
  if (state.doc.lineAt(main.from).number !== state.doc.lineAt(main.to).number || inCode(state.doc, state.doc.lineAt(main.from).number)) return false;
  return onLines("input", false, (rows, from, to) => {
    const row = rows[from.line];
    if (!row) return null;
    if (from.ch === to.ch) return enter(rows, from);
    const cut = [...rows];
    cut[from.line] = { text: row.text.slice(0, from.ch) + row.text.slice(to.ch) };
    return enter(cut, from);
  })(target);
};
const listShift = (dir: 1 | -1): StateCommand => onLines("input.indent", false, (rows, from, to, state) => shift(rows, from, to, dir, shapeNow(state).indent.tabs));
const listPass = (dir: 1 | -1): StateCommand => onLines("move.line", false, (rows, from, to) => pass(rows, from, to, dir));
export const listDelete: StateCommand = onLines("delete.line", false, (rows, from, to) => takeOut(rows, from.line, to.line));

export const makeKind = (kind: Kind): StateCommand => onLines("input.format", true, (rows, from, to) => setKind(rows, from, to, kind));

/** Tick or clear the tasks of the lines picked; words that are no task yet become one. */
export const tickHere: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { doc } = state, changes: ChangeSpec[] = [], lines = new Set<number>();
  for (const r of state.selection.ranges) for (let n = doc.lineAt(r.from).number, to = lastOf(doc, r).number; n <= to; n++) if (!inCode(doc, n) && read({ text: doc.line(n).text }).box) lines.add(n);
  if (!lines.size) return makeKind("task")({ state, dispatch });
  const all = [...lines].map((n) => doc.line(n)), on = all.some((l) => tickLine(l.text, true) !== null);
  for (const l of all) { const next = tickLine(l.text, on), c = next === null ? null : lineChange(l.from, l.text, next); if (c) changes.push(c); }
  dispatch(state.update({ changes, userEvent: "input.format", annotations: isolateHistory.of("full") }));
  return true;
};

// ---------------------------------------------------------------- code

/** Fences round the lines picked, or off again; on an empty line, a new block with the caret in it. */
export const toggleCode: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { doc } = state, { main } = state.selection, code = codeLines(doc), a = doc.lineAt(main.from), b = lastOf(doc, main);
  const send = (spec: TransactionSpec) => { dispatch(state.update({ ...spec, scrollIntoView: true, userEvent: "input.format", annotations: isolateHistory.of("full") })); return true; };
  if (code[a.number] === 3) return false;
  if (code[a.number]) {
    let top = a.number, end: number;
    if (code[top] === 2 && code[top + 1] !== 1) top--;
    while (top > 1 && code[top] === 1) top--;
    // Its own closing fence, also for a selection that goes on past it: that fence left behind would open a block of all that follows.
    end = top + 1;
    while (end < doc.lines && code[end] === 1) end++;
    if (code[top] !== 2 || end > doc.lines) return false;
    const x = doc.line(top), y = doc.line(end), inner = code[end] === 2 && end > top + 1 ? doc.sliceString(x.to + 1, y.from - 1) : code[end] === 2 ? "" : doc.sliceString(x.to + 1, y.to);
    return send({ changes: { from: x.from, to: y.to, insert: inner }, selection: { anchor: Math.min(x.from + inner.length, Math.max(x.from, main.head - (x.length + 1))) } });
  }
  const text = doc.sliceString(a.from, b.to), lead = /^(?:[ \t]|> ?)*/.exec(a.text)?.[0] ?? "", fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  const own = text.trim() ? text : lead;
  return send({ changes: { from: a.from, to: b.to, insert: `${lead}${fence}\n${own}\n${lead}${fence}` }, selection: { anchor: a.from + lead.length + fence.length + 1 + (text.trim() ? main.head - a.from : lead.length) } });
};

// ---------------------------------------------------------------- tables

export interface TableHere extends Cell { from: number; to: number; rows: number; cols: number; align: Align; /** On the line of dashes. */ rule: boolean }
const lineOf = (state: EditorState) => { const { doc } = state, code = codeLines(doc); return (n: number) => (n < 1 || n > doc.lines || code[n] ? undefined : doc.line(n).text); };
const isTable = (state: EditorState, pos: number) => { const { doc } = state, at = doc.lineAt(pos); return at.text.includes("|") ? tableLines(lineOf(state), at.number) : null; };
const linesFrom = (state: EditorState, from: number, to: number): string[] => { const out: string[] = []; for (let n = from; n <= to; n++) out.push(state.doc.line(n).text); return out; };

/** The table the caret is in, and the cell. */
export function tableHere(state: EditorState): TableHere | null {
  const { doc } = state, pos = state.selection.main.head, at = doc.lineAt(pos), span = isTable(state, pos);
  if (!span || at.number < span.from) return null;
  const table = readTable(linesFrom(state, span.from, span.to)), cols = table.align.length, col = columnAt(at.text, pos - at.from, cols), n = at.number - span.from;
  return { ...span, row: n < 2 ? 0 : n - 1, col, rows: table.rows.length, cols, align: table.align[col] ?? "", rule: n === 1 };
}

/** The table written again, with the caret in a cell. `whole`: what stands in its place when it goes. */
function writeSpec(state: EditorState, here: { from: number; to: number }, table: Table | null, at: Cell): TransactionSpec {
  const { doc } = state, a = doc.line(here.from), b = doc.line(here.to);
  if (!table) {
    // With the empty line after it, or the one before at the end of the text.
    const to = b.number < doc.lines && !doc.line(b.number + 1).text.trim() ? doc.line(b.number + 1).to : b.to;
    return { changes: { from: a.from, to: Math.min(doc.length, to) }, selection: { anchor: a.from }, scrollIntoView: true };
  }
  const was = linesFrom(state, here.from, here.to), now = writeTable(table), changes: ChangeSpec[] = [];
  if (was.length === now.length) now.forEach((text, i) => { const c = lineChange(doc.line(here.from + i).from, was[i] ?? "", text); if (c) changes.push(c); });
  else changes.push({ from: a.from, to: b.to, insert: now.join("\n") });
  const line = at.row ? at.row + 1 : 0;
  return { changes, selection: { anchor: a.from + now.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + cellSpan(now[line] ?? "", at.col).to }, scrollIntoView: true };
}

export const tableStep = (step: TableStep): StateCommand => ({ state, dispatch }) => {
  const here = tableHere(state);
  if (!here || state.readOnly || !canStep(step, here, here.rows, here.cols)) return false;
  const made = stepTable(readTable(linesFrom(state, here.from, here.to)), here, step);
  dispatch(state.update({ ...writeSpec(state, here, made?.table ?? null, made?.at ?? here), userEvent: "input.table", annotations: isolateHistory.of("full") }));
  return true;
};

/** Tab, Shift+Tab and Enter in a table: on to another cell, with the columns in line; past the last one there is a new row. */
const tableGo = (way: "next" | "back" | "down"): StateCommand => ({ state, dispatch }) => {
  if (state.readOnly || state.selection.ranges.length !== 1) return false;
  const { main } = state.selection, here = tableHere(state);
  if (!here || state.doc.lineAt(main.anchor).number !== state.doc.lineAt(main.head).number) return false;
  const lines = linesFrom(state, here.from, here.to), table = readTable(lines), send = (spec: TransactionSpec) => { dispatch(state.update({ ...spec, userEvent: "input.table" })); return true; };
  let { row, col } = here;
  if (way === "down") {
    // An empty last row is the way out, as an empty item is of a list.
    if (row > 0 && row === table.rows.length - 1 && table.rows[row]?.every((c) => !c)) {
      const l = state.doc.line(here.to), lead = table.lead.trimEnd() ? table.lead : "";
      return send({ changes: { from: l.from, to: l.to, insert: `${lead.trimEnd()}\n${lead}` }, selection: { anchor: l.from + lead.trimEnd().length + 1 + lead.length }, scrollIntoView: true });
    }
    row++;
  } else if (way === "next") { if (++col >= here.cols) { col = 0; row++; } }
  else if (--col < 0) { if (!row) return true; col = here.cols - 1; row--; }
  if (row >= table.rows.length) table.rows.push(table.align.map(() => ""));
  return send(writeSpec(state, here, table, { row, col }));
};
/** Alt+Up and Alt+Down keep a row inside its table: the heading row stays on top. */
const tablePass = (step: "rowUp" | "rowDown"): StateCommand => (target) => {
  const here = tableHere(target.state);
  return !!here && (tableStep(step)(target) || true);
};

/** A new table, set apart from the words around it, with the caret in its first cell. */
export const insertTable = (cols: number, body: number): StateCommand => ({ state, dispatch }) => {
  const lines = writeTable(newTable(cols, body));
  return insertBlock(lines, { line: 0, ch: 2 })({ state, dispatch });
};

/** Put lines in after the ones the caret is in, with an empty line on both sides; in place of an empty line. */
export const insertBlock = (lines: readonly string[], caret: Spot): StateCommand => ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const { doc } = state, here = tableHere(state), code = codeLines(doc);
  let line = here ? doc.line(here.to) : doc.lineAt(state.selection.main.to);
  while (code[line.number] && line.number < doc.lines && !(code[line.number] === 2 && !code[line.number + 1])) line = doc.line(line.number + 1);
  const empty = !line.text.trim(), above = empty ? line.number > 1 && doc.line(line.number - 1).text.trim() : true, below = line.number < doc.lines && doc.line(line.number + 1).text.trim();
  const before = empty ? (above ? "\n" : "") : "\n\n", from = empty ? line.from : line.to;
  const insert = before + lines.join("\n") + (below ? "\n" : "");
  const anchor = from + before.length + lines.slice(0, caret.line).reduce((n, l) => n + l.length + 1, 0) + caret.ch;
  dispatch(state.update({ changes: { from, to: line.to, insert }, selection: { anchor }, scrollIntoView: true, userEvent: "input.format", annotations: isolateHistory.of("full") }));
  return true;
};

// ---------------------------------------------------------------- contents

/** Build the list of the headings where the caret is, or build the one that is there again. "none": there are no headings. */
export function buildContents(view: EditorView): "built" | "again" | "same" | "none" {
  const { state } = view, { doc } = state, now = contentsNow(doc), at = contentsAt(doc);
  if (!now || state.readOnly) return "none";
  if (!at) { insertBlock(now, { line: now.length - 1, ch: (now[now.length - 1] ?? "").length })(view); return "built"; }
  // Its two notes stay as they are written.
  const from = doc.line(at.from).to, to = doc.line(at.to).from, put = `\n${now.slice(1, -1).join("\n")}\n`;
  if (doc.sliceString(from, to) === put) return "same";
  view.dispatch({ changes: { from, to, insert: put }, userEvent: "input.format", annotations: isolateHistory.of("full") });
  return "again";
}

// ---------------------------------------------------------------- what the caret is in

export interface Look {
  /** The style of the line: "text", "h1" to "h6", "quote" or "code". */
  style: string;
  list: "" | "bullet" | "number" | "task";
  table: TableHere | null;
}
export function lookAt(state: EditorState): Look {
  const { doc } = state, line = doc.lineAt(state.selection.main.head), code = codeLines(doc)[line.number] ?? 0;
  if (code) return { style: code === 3 ? "settings" : "code", list: "", table: null };
  const p = read({ text: line.text }), next = line.number < doc.lines ? [{ text: line.text }, { text: doc.line(line.number + 1).text }] : [];
  const level = p.hashes.trim().length || underlined(next, 0);
  return { style: level ? `h${level}` : p.deep ? "quote" : "text", list: listOf(p), table: tableHere(state) };
}

// ---------------------------------------------------------------- keys

const either = (...commands: StateCommand[]): StateCommand => (target) => commands.some((c) => c(target));
export const onEnter = either(tableGo("down"), listEnter);
export const onTab = either(tableGo("next"), listShift(1));
export const onShiftTab = either(tableGo("back"), listShift(-1));
export const onUp = either(tablePass("rowUp"), listPass(-1));
export const onDown = either(tablePass("rowDown"), listPass(1));
