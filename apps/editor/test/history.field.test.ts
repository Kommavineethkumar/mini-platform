// @vitest-environment happy-dom
// See how a file got here (Labs, `labsHistory`), the CodeMirror half: which line of the text git was asked about each line is,
// after any edits, and a version put back as one Undo step.
import { expect, it } from "vitest";
import { history, redo, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { historyAsked, historyIn, historyOf, historySays, historySlot, historyTold, historyWordsUp, putLines } from "../src/history/lineField";

const open = (doc: string) => {
  const view = new EditorView({ state: EditorState.create({ doc, extensions: [history(), historySlot.of([])] }) });
  historyIn(view, { onRest: () => {}, onPress: () => {} });
  historyAsked(view, 1); historyTold(view, 1, "git");
  const put = (from: number, to: number, insert: string) => view.dispatch({ changes: { from, to, insert } });
  const lines = () => Array.from({ length: view.state.doc.lines }, (_, i) => historyOf(view, i + 1)?.line ?? null);
  return { view, put, lines };
};

it("a line that was not touched keeps its number, whatever is put in or taken out around it", () => {
  const doc = "one\ntwo\n\nfour\nfive";
  const cases: [string, [number, number, string], (number | null)[]][] = [
    ["a line above", [0, 0, "new\n"], [null, 1, 2, 3, 4, 5]],
    ["Enter at the end of a line", [3, 3, "\n"], [1, null, 2, 3, 4, 5]],
    ["a line below, typed from the end", [7, 7, "\nnew"], [1, 2, null, 3, 4, 5]],
    ["before an empty line", [8, 8, "new\n"], [1, 2, null, 3, 4, 5]],
    ["into an empty line", [8, 8, "new"], [1, 2, null, 4, 5]],
    ["after an empty line", [8, 8, "\nnew"], [1, 2, 3, null, 4, 5]],
    ["inside a line", [1, 1, "X"], [null, 2, 3, 4, 5]],
    ["at its start", [4, 4, "X"], [1, null, 3, 4, 5]],
    ["at its end", [7, 7, "X"], [1, null, 3, 4, 5]],
    ["a whole line taken out", [4, 8, ""], [1, 3, 4, 5]],
    ["the first line taken out", [0, 4, ""], [2, 3, 4, 5]],
    ["the last line taken out", [13, 18, ""], [1, 2, 3, 4]],
    ["two lines joined", [3, 4, ""], [null, 3, 4, 5]],
    ["the same text over itself", [4, 13, "two\n\nfour"], [1, 2, 3, 4, 5]],
    ["most of it replaced", [0, 17, "one\nzwei"], [null, null]],
    ["read again from disk: it is asked about anew", [0, 18, doc], [null, null, null, null, null]],
  ];
  for (const [what, [from, to, text], want] of cases) { const t = open(doc); t.put(from, to, text); expect([what, t.lines()]).toEqual([what, want]); }
});

it("many edits, with Undo and Redo between them: nothing is ever taken for another line", () => {
  let seed = 7;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 60; round++) {
    const was = Array.from({ length: 12 }, (_, i) => (i % 5 === 3 ? "" : `line ${i}`)), t = open(was.join("\n"));
    for (let k = 0; k < 12; k++) {
      const len = t.view.state.doc.length, from = next(len + 1), to = Math.min(len, from + (next(3) ? 0 : next(14)));
      if (next(5) === 0) undo(t.view); else if (next(9) === 0) redo(t.view); else t.put(from, to, ["", "a", "\n", "x\ny", "\n\n"][next(5)] ?? "");
      const got = t.lines(), known = got.filter((n): n is number => n !== null);
      got.forEach((n, i) => { if (n !== null) expect(t.view.state.doc.line(i + 1).text).toBe(was[n - 1]); });
      // Two empty lines side by side can't be told apart; every other line is one line's.
      const full = known.filter((n) => was[n - 1]);
      expect([known, full]).toEqual([[...known].sort((a, b) => a - b), [...new Set(full)]]);
    }
    for (let k = 0; k < 40; k++) undo(t.view);
    expect(t.view.state.doc.toString()).toBe(was.join("\n"));
    expect(t.lines().filter((n) => n === null).length).toBeLessThan(9);
  }
});

it("an answer is about the text it was asked for, also when somebody typed meanwhile; an older question's answer is dropped", () => {
  const { view, put, lines } = open("one\ntwo");
  historyAsked(view, 2); put(0, 0, "new\n"); historyAsked(view, 3); put(0, 0, "newer\n");
  historyTold(view, 2, "late");
  expect(historyOf(view, 1)?.told).toBe("git");
  historyTold(view, 3, "later");
  expect([historyOf(view, 1)?.told, lines()]).toEqual(["later", [null, 1, 2, 3]]);
});

it("the words go with the first key and when the caret leaves the line", () => {
  const { view, put } = open("one\ntwo\n");
  const says = () => historySays(view, view.state.doc.lineAt(view.state.selection.main.head).number, { text: "Priya, yesterday", title: "t" });
  says(); expect([historyWordsUp(view), view.contentDOM.querySelector(".cm-who")?.getAttribute("aria-hidden")]).toEqual([true, "true"]);
  view.dispatch({ selection: { anchor: 2 } }); expect(historyWordsUp(view)).toBe(true);
  view.dispatch({ selection: { anchor: 5 } }); expect(historyWordsUp(view)).toBe(false);
  says(); put(5, 5, "x"); expect(historyWordsUp(view)).toBe(false);
  says(); view.dispatch({ selection: { anchor: 4, head: 6 } }); expect(historyWordsUp(view)).toBe(false);
  historySays(view, 1, { text: "for a line the caret has left", title: "" }); expect(historyWordsUp(view)).toBe(false);
  historyIn(view, null); expect(historyOf(view, 1)).toBeNull();
});

it("another version is put in as one Undo step, and only where it differs", () => {
  const cases: [string, string][] = [["a\nb\nc\nd", "a\nB\nc\nd\ne"], ["a\nb\nc", "a\nb"], ["a", ""], ["", "a\nb\n"], ["a\nb\n", "b\n"], ["x\na\nb\ny", "a\nb"], ["a\nb\nc\nd\ne\nf\n", "0\na\nc\nc2\nd\nf"]];
  for (const [now, then] of cases) {
    const { view } = open(now);
    expect(putLines(view, then.split("\n"))).toBe(true);
    expect(view.state.doc.toString()).toBe(then);
    undo(view);
    expect(view.state.doc.toString()).toBe(now);
    expect(putLines(view, now.split("\n"))).toBe(false);
  }
  const { view, lines } = open("a\nb\nc\nd\ne");
  putLines(view, ["a", "B", "c", "d", "E"]);
  expect(lines()).toEqual([1, null, 3, 4, null]);
});
