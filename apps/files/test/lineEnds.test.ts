// A save from the text box changes the lines a person changed, and no other byte of the file.
import { describe, expect, it } from "vitest";
import { keepLineEnds, sameText } from "../src/lineEnds";

const box = (text: string) => text.replace(/\r\n?/g, "\n");
describe("the ends of lines on a save", () => {
  it.each(["a\r\nb\r\n", "a\r\nb\nc", "\r\n\r\n", "x\r\n", "a\rb\r", "a\n\r\nb", "no end", ""])("gives back %j as it was when nothing changed", (file) => {
    expect(keepLineEnds(box(file), file)).toBe(file);
    expect(sameText(box(file), file)).toBe(true);
  });
  it("keeps CRLF, and the old Mac's CR, in changed, added and removed lines", () => {
    expect(keepLineEnds("a\nB\nnew\nc\n", "a\r\nb\r\nc\r\n")).toBe("a\r\nB\r\nnew\r\nc\r\n");
    expect(keepLineEnds("a\nc\n", "a\r\nb\r\nc\r\n")).toBe("a\r\nc\r\n");
    expect(keepLineEnds("a\nB\nc", "a\rb\rc")).toBe("a\rB\rc");
  });
  it("leaves each line of a mixed file with its own end", () => {
    expect(keepLineEnds("a\nb\nX\nd\n", "a\r\nb\nc\r\nd\n")).toBe("a\r\nb\nX\r\nd\n");
  });
  it("adds or takes the end of the last line only when the person did", () => {
    expect(keepLineEnds("a\nb", "a\r\nb\r\n")).toBe("a\r\nb");
    expect(keepLineEnds("a\nb\n", "a\r\nb")).toBe("a\r\nb\r\n");
  });
  it("puts no CR in a file that has none", () => expect(keepLineEnds("a\nB\n", "a\nb\n")).toBe("a\nB\n"));
});
