// The table of mind map keys and the outline sniffing (mindmap.tsx), without a board.
import { describe, expect, it } from "vitest";
import { looksLikeOutline, mindKey } from "../src/mindmap";

const k = (key: string, o: Partial<{ altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) =>
  mindKey({ key, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...o });

describe("mind map keys", () => {
  it("adds, walks, edits, removes, reorders and folds", () => {
    expect(k("Tab")).toEqual({ do: "child" });
    expect(k("Enter")).toEqual({ do: "sibling", where: "after" });
    expect(k("Enter", { shiftKey: true })).toEqual({ do: "sibling", where: "before" });
    expect(k("ArrowLeft")).toEqual({ do: "go", arrow: "left" });
    expect(k("F2")).toEqual({ do: "edit" });
    expect(k("a")).toEqual({ do: "edit", text: "a" });
    expect(k("É", { shiftKey: true })).toEqual({ do: "edit", text: "É" });
    expect(k("Delete")).toEqual({ do: "remove" });
    expect(k("Backspace")).toEqual({ do: "remove" });
    expect(k("ArrowUp", { altKey: true })).toEqual({ do: "reorder", by: -1 });
    expect(k("ArrowDown", { altKey: true })).toEqual({ do: "reorder", by: 1 });
    expect(k(".", { ctrlKey: true })).toEqual({ do: "fold" });
    expect(k(".", { metaKey: true })).toEqual({ do: "fold" });
  });

  it("leaves the board's own shortcuts alone", () => {
    // Undo, select all, duplicate, zoom; Alt+arrows sideways (quick add) and with Shift (tidy); Shift+arrow (big nudge); Space (pan).
    for (const key of ["z", "a", "d", "0", "y"]) expect(k(key, { ctrlKey: true })).toBeNull();
    expect(k("ArrowLeft", { altKey: true })).toBeNull();
    expect(k("ArrowUp", { altKey: true, shiftKey: true })).toBeNull();
    expect(k("ArrowUp", { shiftKey: true })).toBeNull();
    expect(k("Tab", { shiftKey: true })).toBeNull();
    expect(k(" ")).toBeNull();
    expect(k("Escape")).toBeNull();
    expect(k("a", { isComposing: true })).toBeNull();
  });
});

describe("text pasted onto the board", () => {
  it("is an outline when it is a Markdown list, under a title or not", () => {
    expect(looksLikeOutline("- Plan\n  - Build")).toBe(true);
    expect(looksLikeOutline("Plan\n- Build\n- Ship")).toBe(true);
    expect(looksLikeOutline("# Plan\n## Build\n1. Parser")).toBe(true);
  });
  it("is not when it is only indented: that is as likely code, and the command menu takes it", () => {
    expect(looksLikeOutline("Plan\n  Build\n  Ship")).toBe(false);
    expect(looksLikeOutline("flowchart LR\n  a --> b")).toBe(false);
  });
  it("is not when it is one line, or plain paragraphs", () => {
    expect(looksLikeOutline("just some words")).toBe(false);
    expect(looksLikeOutline("First paragraph.\nSecond paragraph.")).toBe(false);
    expect(looksLikeOutline("")).toBe(false);
  });
});
