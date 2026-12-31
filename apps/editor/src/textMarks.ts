// Bold, italic and links in a Markdown file: the marks go round the words that are selected (or the word the cursor is in),
// and the same press takes them off again. Works out an edit from the text alone; cm.ts runs it as one undo step.
import { isolateHistory } from "@codemirror/commands";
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

const WORDY = /[\p{L}\p{N}]/u;
const wordy = (c: string | undefined): boolean => c !== undefined && WORDY.test(c);

/** The pairs of `mark` that open and close between two places, as a page reads them: not in code, and no `_` inside a word. */
function pairsIn(text: string, from: number, to: number, mark: TextMark): [Part, Part][] {
  const n = mark === "bold" ? 2 : 1, out: [Part, Part][] = [], runs: { at: number; c: string; len: number }[] = [];
  for (let i = from; i < to;) {
    const c = text[i] ?? "";
    if (c === "\\") i += 2;
    else if (c === "`") { const len = run(text, i, 1, "`"), shut = text.indexOf("`".repeat(len), i + len); i = shut < 0 || shut >= to ? i + len : shut + len; }
    else if (c === "*" || c === "_") { const len = Math.min(to - i, run(text, i, 1, c)); if (mark === "bold" ? len > 1 : len % 2) runs.push({ at: i, c, len }); i += len; }
    else i++;
  }
  for (let i = 0; i < runs.length; i++) {
    const a = runs[i];
    if (!a || /\s|^$/.test(text[a.at + a.len] ?? "") || (a.c === "_" && wordy(text[a.at - 1]))) continue;
    const j = runs.findIndex((b, k) => k > i && b.c === a.c && !/\s/.test(text[b.at - 1] ?? "") && !(b.c === "_" && wordy(text[b.at + b.len]))), b = runs[j];
    if (b) { out.push([{ from: a.at, to: a.at + n }, { from: b.at, to: b.at + n }]); i = j; }
  }
  return out;
}

/** The marks to take off when the words of `part` have `mark` already, selected with it or standing round it; null when they have not. */
function marked(text: string, part: Part, mark: TextMark): [Part, Part] | null {
  const isMark = (at: number) => text[at] === "*" || text[at] === "_";
  let { from, to } = part;
  while (from < to && isMark(from)) from++;
  while (to > from && isMark(to - 1)) to--;
  let start = from, end = to;
  while (isMark(start - 1)) start--;
  while (isMark(end)) end++;
  const before = text.slice(start, from), after = text.slice(to, end);
  // "**one** and **two**": the first and the last are not of one pair, and what is between has no mark.
  if (pairsIn(text, start, end, mark).some(([open, close]) => open.from < from && close.from < to)) return null;
  for (const c of "*_") {
    const sign = mark === "bold" ? c + c : c, open = before.lastIndexOf(sign), close = after.indexOf(sign);
    if (from === to || open < 0 || close < 0) continue;
    if (c === "_" && (wordy(text[start - 1]) || wordy(text[end]))) continue; // snake_case has none
    // One mark is italic, two are bold and three are both, so italic goes by the odd one.
    if (mark === "italic" && (before.split(c).length % 2 || after.split(c).length % 2)) continue;
    return [{ from: start + open, to: start + open + sign.length }, { from: to + close, to: to + close + sign.length }];
  }
  return null;
}

/** For words in the middle of a longer pair: what ends it before them and opens it again after them. Null when they stand in none. */
function parted(state: EditorState, text: string, part: Part, mark: TextMark): ChangeSpec[] | null {
  const line = state.doc.lineAt(part.from), c = (at: number) => text[at];
  const pair = pairsIn(text, line.from, line.to, mark).find(([open, close]) => open.to <= part.from && close.from >= part.to);
  if (!pair) return null;
  const [open, close] = pair, sign = text.slice(open.from, open.to);
  // Three together are two marks in one: which of them ends here is not for this to say.
  if ([open, close].some((m) => c(m.from - 1) === sign[0] || c(m.to) === sign[0])) return null;
  let { from, to } = part;
  while (/\s/.test(c(from - 1) ?? "")) from--;
  while (/\s/.test(c(to) ?? "")) to++;
  return [from === open.to ? open : { from, insert: sign }, to === close.from ? close : { from: to, insert: sign }];
}

/** The same marks inside words that get them as a whole: they go, because a page would end the outer pair at the first of them. */
function within(text: string, part: Part, mark: TextMark): Part[] {
  let { from, to } = part;
  while (text[from - 1] === "*" || text[from - 1] === "_") from--;
  while (text[to] === "*" || text[to] === "_") to++;
  return pairsIn(text, from, to, mark).flat();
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
    const off = parts.map((p): ChangeSpec[] | null => marked(text, p, mark) ?? parted(state, text, p, mark));
    const changes: ChangeSpec[] = off.every((m) => m)
      ? off.flatMap((m) => m ?? [])
      : parts.flatMap((p, i) => (off[i] ? [] : [{ from: p.from, insert: sign }, ...within(text, p, mark), { from: p.to, insert: sign }]));
    const set = state.changes(changes);
    if (range.empty) return { changes, range: EditorSelection.cursor(set.mapPos(range.head, range.head === last.to ? -1 : 1)) };
    const from = set.mapPos(first.from, 1), to = set.mapPos(last.to, -1);
    return { changes, range: range.anchor > range.head ? EditorSelection.range(to, from) : EditorSelection.range(from, to) };
  });
  if (done.changes.empty) return false;
  dispatch(state.update(done, { scrollIntoView: true, userEvent: "input.mark", annotations: isolateHistory.of("full") }));
  return true;
};

/** A link or a picture as it is written, with one pair of brackets allowed inside its address. */
const WRITTEN = /(!?)\[((?:[^[\]\\]|\\.)*)\]\((?:[^()]|\([^()]*\))*\)/g;
const ADDRESS = /^(?:https?:\/\/|mailto:)\S+$/i;

/**
 * Make a link of the words selected (or the word the cursor is in), the cursor waiting where its address goes; an address
 * waits for its words instead. On a link's own words, or some of them, it takes the link off and leaves them.
 */
export const toggleLink: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const main = state.selection.main, word = main.empty ? state.wordAt(main.head) : partsOf(state, main)[0];
  const from = word?.from ?? main.head, to = word?.to ?? main.head;
  if (!main.empty && state.doc.lineAt(from).number !== state.doc.lineAt(Math.max(from, main.to - 1)).number) return false; // a link stays in its line
  const words = state.sliceDoc(from, to), line = state.doc.lineAt(from);
  // Words of the link it stands in: one link inside another is none on a page.
  const on = [...line.text.matchAll(WRITTEN)].find((m) => { const at = line.from + m.index + (m[1] ?? "").length + 1; return from >= at && to <= at + (m[2] ?? "").length; });
  if (on?.[1]) return false; // a picture's words
  let changes: ChangeSpec, selection: SelectionRange;
  if (on) {
    const open = line.from + on.index, shut = open + 1 + (on[2] ?? "").length;
    changes = [{ from: open, to: open + 1 }, { from: shut, to: open + on[0].length }];
    selection = words ? EditorSelection.range(open, shut - 1) : EditorSelection.cursor(from - 1);
  } else {
    const address = ADDRESS.test(words);
    changes = { from, to, insert: address ? `[](${words})` : `[${words}]()` };
    selection = EditorSelection.cursor(address || !words ? from + 1 : from + words.length + 3);
  }
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input.mark", annotations: isolateHistory.of("full") }));
  return true;
};
