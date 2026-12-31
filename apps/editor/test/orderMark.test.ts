// @vitest-environment happy-dom
// A file that begins with a byte order mark (from Visual Studio, Excel, Notepad) still begins with it after an edit at its top.
import { moveLineDown, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { baseExtensions } from "../src/cm";

const made = (doc: string) => new EditorView({ doc, extensions: baseExtensions({ onChange: () => {}, onSelection: () => {}, onSave: () => {}, onQuickOpen: () => {} }) });
const text = (v: EditorView) => v.state.doc.toString();

describe("a byte order mark", () => {
  it("stays first when a line is written above the first one, with the cursor after what was typed", () => {
    const v = made("\ufeffusing A;\nusing B;");
    v.dispatch({ ...v.state.replaceSelection("using C;\n"), userEvent: "input.paste" });
    expect(text(v)).toBe("\ufeffusing C;\nusing A;\nusing B;");
    expect(v.state.selection.main.head).toBe(10);
    undo(v);
    expect(text(v)).toBe("\ufeffusing A;\nusing B;");
  });

  it("stays first when the first line moves down, and when the whole text is typed over", () => {
    const v = made("\ufeffa\nb");
    moveLineDown(v);
    expect(text(v)).toBe("\ufeffb\na");
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "x" }, userEvent: "input.type" });
    expect(text(v)).toBe("\ufeffx");
  });

  it("goes when it is deleted, or gone from the disk, and never comes to a file without one", () => {
    const v = made("\ufeffa");
    v.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });
    expect(text(v)).toBe("a");
    v.dispatch({ changes: { from: 0, insert: "b" }, userEvent: "input.type" });
    expect(text(v)).toBe("ba");
    const w = made("\ufeffa\nb");
    w.dispatch({ changes: { from: 0, to: 2, insert: "c" } });
    expect(text(w)).toBe("c\nb");
  });
});
