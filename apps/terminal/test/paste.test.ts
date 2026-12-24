import { describe, expect, it } from "vitest";
import { lineCount, needsPasteConfirm, pastePreview, sanitizePaste } from "../src/paste";

describe("paste safety", () => {
  it("counts lines the way a shell would run them", () => {
    expect(lineCount("")).toBe(0);
    expect(lineCount("ls")).toBe(1);
    expect(lineCount("ls\n")).toBe(1);
    expect(lineCount("a\nb")).toBe(2);
    expect(lineCount("a\r\nb\r\nc\r\n")).toBe(3);
    expect(lineCount("a\rb")).toBe(2);
  });
  it("asks for several lines only when the program has not asked for bracketed paste", () => {
    expect(needsPasteConfirm("rm -rf x\nls", { guard: true, bracketed: false })).toBe(true);
    expect(needsPasteConfirm("rm -rf x\nls", { guard: true, bracketed: true })).toBe(false);
    expect(needsPasteConfirm("rm -rf x\nls", { guard: false, bracketed: false })).toBe(false);
    expect(needsPasteConfirm("ls\n", { guard: true, bracketed: false })).toBe(false);
    expect(needsPasteConfirm("ls", { guard: true, bracketed: false })).toBe(false);
  });
  it("removes escape sequences and other control characters but keeps tabs and newlines", () => {
    expect(sanitizePaste("a\x1b[201~rm -rf /\x1b[200~b")).toBe("a[201~rm -rf /[200~b");
    expect(sanitizePaste("x\u0000y\u0007z\u007f")).toBe("xyz");
    expect(sanitizePaste("a\tb\nc\rd")).toBe("a\tb\nc\rd");
    expect(sanitizePaste("é日本語😀")).toBe("é日本語😀");
    expect(sanitizePaste("a\u009bb")).toBe("ab");
  });
  it("previews line by line, and says how many lines are not shown", () => {
    expect(pastePreview("a\r\nb\n")).toEqual({ lines: ["a", "b"], more: 0 });
    expect(pastePreview("a\nb\nc", 2)).toEqual({ lines: ["a", "b"], more: 1 });
    expect(pastePreview("x".repeat(1000), 5, 10).lines).toEqual(["xxxxxxxxxx…"]);
  });
});
