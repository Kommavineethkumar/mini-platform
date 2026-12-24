// @vitest-environment happy-dom
import { openSearchPanel, search, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import { matchCount, matchCountLabel } from "../src/matchCount";

const asked = (doc: string, find: string, opts: { sel?: [number, number]; regexp?: boolean; caseSensitive?: boolean } = {}) => {
  const [anchor, head] = opts.sel ?? [0, 0];
  const start = EditorState.create({ doc, selection: { anchor, head }, extensions: search() });
  return start.update({ effects: setSearchQuery.of(new SearchQuery({ search: find, regexp: opts.regexp, caseSensitive: opts.caseSensitive })) }).state;
};

test("the find bar says how many matches there are, and which one is selected", () => {
  expect(matchCountLabel(asked("one two One", "one"))).toBe("2 matches");
  expect(matchCountLabel(asked("one two One", "one", { caseSensitive: true }))).toBe("1 match");
  expect(matchCountLabel(asked("one two One", "one", { sel: [8, 11] }))).toBe("2 of 2");
  expect(matchCountLabel(asked("one two One", "three"))).toBe("No matches");
  expect(matchCountLabel(asked("a1 b22", "\\d+", { regexp: true }))).toBe("2 matches");
});

test("it says nothing with nothing to look for, or while a pattern is unfinished", () => {
  expect(matchCountLabel(asked("one", ""))).toBe("");
  expect(matchCountLabel(asked("one", "(", { regexp: true }))).toBe("");
});

test("it stops counting at its limit", () => {
  expect(matchCountLabel(asked("a".repeat(8), "a"), 5)).toBe("5+ matches");
  expect(matchCountLabel(asked("a".repeat(5), "a"), 5)).toBe("5 matches");
  expect(matchCountLabel(asked("a".repeat(8), "a", { sel: [1, 2] }), 5)).toBe("2 of 5+");
});

afterEach(() => vi.useRealTimers());
test("the count stands in the open bar and follows an edit", () => {
  vi.useFakeTimers();
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: "sum sum", extensions: [search({ top: true }), matchCount] }) });
  openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "sum" })) });
  vi.runAllTimers();
  expect(view.dom.querySelector(".cm-match-count")?.textContent).toBe("2 matches");
  view.dispatch({ changes: { from: 0, insert: "sum " } });
  vi.runAllTimers();
  expect(view.dom.querySelectorAll(".cm-match-count")).toHaveLength(1);
  expect(view.dom.querySelector(".cm-match-count")?.textContent).toBe("3 matches");
  view.destroy();
});
