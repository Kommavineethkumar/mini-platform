// Lines you can work with (Labs, `labsLines`): which lines of the open document are meant, and putting the result back as one
// Undo step of its own. Only the lines that differ are replaced, so the rest of the file keeps its marks and its place.
import { isolateHistory } from "@codemirror/commands";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { LineResult } from "./model";

export interface LineRun { doc: Text; lines: string[]; /** 1-based, both in it. */ first: number; last: number; /** Nothing was selected, so the whole file is meant. */ whole: boolean }

/** The lines the selection touches, each in full; with nothing selected, the whole file. */
export function linesAt(view: EditorView): LineRun {
  const { doc, selection: { main } } = view.state;
  let a = doc.lineAt(main.from).number, b = doc.lineAt(main.to).number;
  if (b > a && doc.line(b).from === main.to) b--; // selected up to the start of a line: that line is not in it
  const whole = main.empty;
  if (whole) { a = 1; b = doc.lines; }
  const lines: string[] = [];
  for (let n = a; n <= b; n++) lines.push(doc.line(n).text);
  return { doc, lines, first: a, last: b, whole };
}

export function applyLines(view: EditorView, run: LineRun, next: readonly string[]): void {
  const { doc } = view.state, was = run.lines;
  let head = 0, tail = 0;
  const max = Math.min(was.length, next.length) - 1; // one line at least is replaced, so there is always a place to write to
  while (head < max && was[head] === next[head]) head++;
  while (tail < max - head && was[was.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const from = doc.line(run.first + head).from, to = doc.line(run.last - tail).to;
  const insert = next.slice(head, next.length - tail).join("\n");
  const start = doc.line(run.first).from, end = start + next.reduce((n, l) => n + l.length + 1, -1);
  // An empty line at the end counts as selected only with its line break (see linesAt).
  const upTo = next[next.length - 1] === "" && next.length > 1 && run.last < doc.lines ? end + 1 : end;
  // With nothing selected the caret stays on the line of the same number; the scroll does not move.
  const caret = next.slice(0, Math.min(doc.lineAt(view.state.selection.main.head).number, next.length) - 1).reduce((n, l) => n + l.length + 1, 0);
  view.dispatch({
    changes: { from, to, insert },
    selection: run.whole ? { anchor: caret } : { anchor: start, head: upTo }, // the same lines stay selected, so another command can follow
    annotations: isolateHistory.of("full"), userEvent: "input.lines",
  });
}

const NOW: Record<string, string> = { Sorted: "Sorts", Removed: "Removes", Trimmed: "Trims", Joined: "Joins", Numbered: "Numbers", Changed: "Changes" };
/** What it would do, from the words for what it did. */
export const wordsFor = (r: LineResult): string => r.done.replace(/^\w+/, (w) => NOW[w] ?? w).replace(" went last", " go last");
