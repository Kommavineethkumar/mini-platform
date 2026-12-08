// @vitest-environment happy-dom
// Visual pass at 390×800: a Markdown sentence ran past the pane edge (no soft wrap anywhere). Prose files wrap; code doesn't.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { baseExtensions } from "../src/cm";
import { wrapsLines } from "../src/paths";

const cb = { onChange: () => {}, onSelection: () => {}, onSave: () => {}, onQuickOpen: () => {} };
const wraps = (wrap: boolean) => {
  const view = new EditorView({ state: EditorState.create({ doc: "x", extensions: baseExtensions(cb as never, { wrap }) }) });
  try { return view.contentDOM.classList.contains("cm-lineWrapping"); } finally { view.destroy(); }
};

describe("soft wrap", () => {
  it("wraps prose files and keeps code lines whole", () => {
    expect(["notes/a.md", "README.markdown", "x.MDX", "todo.txt"].map(wrapsLines)).toEqual([true, true, true, true]);
    expect(["src/a.ts", "main.rs", "x.py", "Makefile", "a.json"].map(wrapsLines)).toEqual([false, false, false, false, false]);
  });
  it("turns CodeMirror's line wrapping on only when asked", () => {
    expect(wraps(true)).toBe(true);
    expect(wraps(false)).toBe(false);
  });
});
