// @vitest-environment happy-dom
// Code help: a file full of mistakes costs a key next to nothing. The list is only worked out again when it is asked for.
import { expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { baseExtensions } from "../../src/cm";
import type { Problem } from "../../src/problems/list";
import { problemsShown, showProblems } from "../../src/problems/problemsField";

it("types as fast with two thousand problems as with none", () => {
  const cb = { onChange: () => {}, onSelection: () => {}, onSave: () => {}, onQuickOpen: () => {} };
  const doc = Array.from({ length: 4000 }, (_, i) => `const name${i} = value${i};`).join("\n");
  const view = new EditorView({ state: EditorState.create({ doc, extensions: baseExtensions(cb) }), parent: document.body });
  const list: Problem[] = Array.from({ length: 2000 }, (_, i) => { const l = view.state.doc.line(i * 2 + 1); return { from: l.from, to: l.from + 5, words: `Problem ${i}`, program: true as const }; });
  const type = () => { const t = performance.now(); for (let i = 0; i < 300; i++) view.dispatch({ changes: { from: 20, insert: "x" }, userEvent: "input.type" }); return performance.now() - t; };
  type();
  const without = type();
  showProblems(view, list, { onShow: vi.fn(), onFixed: vi.fn(), onStep: vi.fn(), onNothing: vi.fn(), key: "", buttonsKey: "" });
  const withAll = type();
  console.log(`300 keys: ${without.toFixed(0)} ms without, ${withAll.toFixed(0)} ms with 2000 problems`);
  expect((withAll - without) / 300).toBeLessThan(2);
  expect(problemsShown(view)[1999]?.from).toBe((list[1999]?.from ?? 0) + 300);
  view.destroy();
});
