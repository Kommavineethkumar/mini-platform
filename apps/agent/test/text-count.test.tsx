// @vitest-environment happy-dom
// A long message shows its word count in the message box; a short one shows nothing.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { TextCount, countLine, wordCount } from "../src/ui/TextCount";

describe("message length", () => {
  it("counts words", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("  one  two\nthree ")).toBe(3);
  });

  it("stays quiet for short messages", () => {
    expect(countLine("short note")).toBeUndefined();
    const root = document.createElement("div");
    render(<TextCount text="short note" />, root);
    expect(root.innerHTML).toBe("");
  });

  it("shows words, with characters in the tooltip, for long ones", () => {
    const text = "hello ".repeat(60);
    const root = document.createElement("div");
    render(<TextCount text={text} />, root);
    const el = root.querySelector(".ag-text-count")!;
    expect(el.textContent).toBe("60 words");
    expect(el.getAttribute("title")).toBe(`${text.length} characters · 60 words`);
  });
});
