// Bold, italic and links in a Markdown file: the marks go round the words that are selected (or the word the cursor is in),
// and the same press takes them off again. Works out an edit from the text alone; cm.ts runs it as one undo step.
import { type ChangeSpec, EditorSelection, type EditorState, type SelectionRange, type StateCommand } from "@codemirror/state";

export type TextMark = "bold" | "italic";

/** What a line starts with that is not its words: a quote, a list or to-do mark, a heading's hashes. */
const LEAD = /^\s*(?:>\s?)*(?:(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?/;

interface Part { from: number; to: number }

/** How many of `c` stand together from `at`, going `dir`. */
function run(text: string, at: number, dir: 1 | -1, c: string): number {
  let n = 0;
  while (text[at + n * dir] === c) n++;
  return n;
}

/** The marks to take off `part` when it has `mark` already, standing round it or selected with it; null when it has not. */
function marked(text: string, part: Part, mark: TextMark): Part[] | null {
  const size = mark === "bold" ? 2 : 1;
  const has = (n: number) => (mark === "bold" ? n >= 2 : n % 2 === 1);
  for (const c of "*_") {
    if (has(Math.min(run(text, part.from - 1, -1, c), run(text, part.to, 1, c)))) {
      return [{ from: part.from - size, to: part.from }, { from: part.to, to: part.to + size }];
    }
    const open = run(text, part.from, 1, c), close = run(text, part.to - 1, -1, c);
    if (open + close < part.to - part.from && has(Math.min(open, close))) {
      return [{ from: part.from, to: part.from + size }, { from: part.to - size, to: part.to }];
    }
  }
  return null;
}

/** The words of a range, line by line: marks do not reach over a line, and a list's or heading's own mark stays outside them. */
function partsOf(state: EditorState, range: SelectionRange): Part[] {
  const out: Part[] = [];
  for (let at = range.from; at <= range.to;) {
    const line = state.doc.lineAt(at);
    const lead = line.from + (LEAD.exec(line.text)?.[0].length ?? 0);
    let from = Math.max(at, lead), to = Math.min(range.to, line.to);
    while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from++;
    while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to--;
    if (to > from) out.push({ from, to });
    at = line.to + 1;
  }
  return out;
}

/** Put `mark` round what is selected, or take it off when all of it has it. */
export const toggleMark = (mark: TextMark): StateCommand => ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const text = state.doc.toString(), sign = mark === "bold" ? "**" : "*";
  const done = state.changeByRange((range) => {
    const parts = range.empty ? [state.wordAt(range.head)].filter((w) => w !== null) : partsOf(state, range);
    const [first] = parts, last = parts[parts.length - 1];
    if (!first || !last) {
      // Nothing to put it round: an empty pair to type in, and pressed again the pair goes.
      const { head } = range, n = sign.length;
      if (range.empty && Math.min(run(text, head - 1, -1, "*"), run(text, head, 1, "*")) === n) {
        return { changes: { from: head - n, to: head + n }, range: EditorSelection.cursor(head - n) };
      }
      return range.empty ? { changes: { from: head, insert: sign + sign }, range: EditorSelection.cursor(head + n) } : { range };
    }
    const off = parts.map((p) => marked(text, p, mark));
    const changes: ChangeSpec[] = off.every((m) => m)
      ? off.flatMap((m) => m ?? [])
      : parts.flatMap((p, i) => (off[i] ? [] : [{ from: p.from, insert: sign }, { from: p.to, insert: sign }]));
    const set = state.changes(changes);
    if (range.empty) return { changes, range: EditorSelection.cursor(set.mapPos(range.head, range.head === last.to ? -1 : 1)) };
    const from = set.mapPos(first.from, 1), to = set.mapPos(last.to, -1);
    return { changes, range: range.anchor > range.head ? EditorSelection.range(to, from) : EditorSelection.range(from, to) };
  });
  if (done.changes.empty) return false;
  dispatch(state.update(done, { scrollIntoView: true, userEvent: "input.mark" }));
  return true;
};

const ADDRESS = /^(?:https?:\/\/|mailto:)\S+$/i;

/**
 * Make a link of the words selected (or the word the cursor is in), the cursor waiting where its address goes; an address
 * waits for its words instead. On a link's own words it takes the link off and leaves them.
 */
export const toggleLink: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const main = state.selection.main, word = main.empty ? state.wordAt(main.head) : partsOf(state, main)[0];
  const from = word?.from ?? main.head, to = word?.to ?? main.head;
  if (!main.empty && state.doc.lineAt(from).number !== state.doc.lineAt(Math.max(from, main.to - 1)).number) return false; // a link stays in its line
  const words = state.sliceDoc(from, to), line = state.doc.lineAt(from);
  const after = /^\]\([^()\n]*\)/.exec(state.sliceDoc(to, line.to));
  let changes: ChangeSpec, selection: SelectionRange;
  if (words && after && state.sliceDoc(from - 1, from) === "[") {
    changes = [{ from: from - 1, to: from }, { from: to, to: to + after[0].length }];
    selection = EditorSelection.range(from - 1, to - 1);
  } else {
    const address = ADDRESS.test(words);
    changes = { from, to, insert: address ? `[](${words})` : `[${words}]()` };
    selection = EditorSelection.cursor(address || !words ? from + 1 : from + words.length + 3);
  }
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input.mark" }));
  return true;
};
