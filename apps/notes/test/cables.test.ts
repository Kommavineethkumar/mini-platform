// Patch cables in Notes, the pure part: what crossed becomes one line, added at the end of the note and taken back out.
import { describe, expect, it } from "vitest";
import { CABLE_MAX, appendLine, cableLine, cableRefusal, cableText, removeLine } from "../src/cables";

const free = { team: false, readOnly: false, conflict: false, trash: false, locked: false };

describe("a cable's line", () => {
  it("is one line, without hidden characters, trimmed and cut", () => {
    expect(cableLine("  first\nsecond‮  third\r\n")).toBe("first second third");
    expect(cableLine(7)).toBe("");
    expect(cableLine("y".repeat(CABLE_MAX + 9)).length).toBe(CABLE_MAX);
    expect(cableText({ text: " hi " })).toBe("hi");
    expect(cableText(null)).toBe("");
  });
  it("goes at the end of the note as a new line", () => {
    expect(appendLine("", "a")).toBe("a");
    expect(appendLine("Plan", "a")).toBe("Plan\na");
  });
  it.each(["Plan\n", "Plan\r\n", "Plan\n\n"])("undo restores the original trailing line breaks in %j", (draft) => {
    const withLine = appendLine(draft, "New line");
    expect(removeLine(withLine, "New line")).toBe(draft);
    expect(withLine).toBe(`${draft}New line${draft.endsWith("\r\n") ? "\r\n" : "\n"}`);
  });
  it("comes back out as the last line that matches exactly, or not at all", () => {
    expect(removeLine("Plan\na\nb\na", "a")).toBe("Plan\na\nb");
    expect(removeLine("Plan\nab", "a")).toBeNull();
    expect(removeLine("Plan", "")).toBeNull();
  });
});

describe("when Notes refuses a cable", () => {
  it("says why: a team workspace first, then view only, Trash, a conflict, a delete", () => {
    expect(cableRefusal(free)).toBeNull();
    expect(cableRefusal({ ...free, team: true, readOnly: true })).toMatch(/team workspace/);
    expect(cableRefusal({ ...free, readOnly: true })).toBe("This note is view only.");
    expect(cableRefusal({ ...free, trash: true })).toBe("Notes is showing Trash.");
    expect(cableRefusal({ ...free, conflict: true })).toMatch(/two versions/);
    expect(cableRefusal({ ...free, locked: true })).toMatch(/deleted/);
  });
});
