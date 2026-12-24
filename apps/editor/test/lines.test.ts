// Lines you can work with (Labs): what each command does, and the words for it.
import { describe, expect, it } from "vitest";
import { doLines, numberIn, sentenceCase } from "../src/lines/model";

const go = (job: Parameters<typeof doLines>[0], text: string, whole = true) => { const r = doLines(job, text.split("\n"), whole); return [r.lines.join("\n"), r.same ?? r.done]; };

describe("each command", () => {
  it("sorts by the words, empty lines last, whatever their case, with numbers in them by value", () => {
    expect(go("sort", "week 10\nWeek 2\n  apple\nBanana\n")).toEqual(["  apple\nBanana\nWeek 2\nweek 10\n", "Sorted 5 lines"]);
    expect(go("sort", "\nb\n\na")[0]).toBe("a\nb\n\n");
    expect(go("sort", "a\nb\n")[1]).toBe("Already in order");
  });
  it("sorts by the first number, lines without one last and in their order", () => {
    expect(go("number-sort", "tables 24\nno number\nchairs 1,200\nfloor -3\nnone\nprice 2.5")).toEqual(["floor -3\nprice 2.5\ntables 24\nchairs 1,200\nno number\nnone", "Sorted 6 lines by number; 2 without one went last"]);
    expect(go("number-sort", "a\nb")[1]).toBe("No line here has a number");
  });
  it("removes repeats and keeps the first of each, and every empty line", () => {
    expect(go("unique", "a\n\nb\na \n\na\n")).toEqual(["a\n\nb\n\n", "Removed 2 repeated lines"]);
    expect(go("unique", "a\nA")[1]).toBe("No line is repeated");
  });
  it("removes empty lines; a file keeps its last line break, a selection is taken as it is", () => {
    expect(go("no-empty", "a\n\n \nb\n")).toEqual(["a\nb\n", "Removed 2 empty lines"]);
    expect(go("no-empty", "a\n", false)).toEqual(["a", "Removed 1 empty line"]);
    expect(go("no-empty", "\n")).toEqual(["\n".slice(1), "Removed 1 empty line"]);
  });
  it("trims, joins and numbers", () => {
    expect(go("trim", "a  \n b\t\nc")).toEqual(["a\n b\nc", "Trimmed 2 lines"]);
    expect(go("join", "  a\n  b \n\nc\n")).toEqual(["  a b c\n", "Joined 3 lines into one"]);
    expect(go("join", "a\n")[1]).toBe("Only one line here");
    expect(go("number", "a\n\nb")).toEqual(["1. a\n\n2. b", "Numbered 2 lines"]);
    expect(go("number", "x\n".repeat(10).trimEnd())[0]?.split("\n").slice(8)).toEqual(["9.  x", "10. x"]);
  });
  it("changes capitals", () => {
    expect(go("upper", "Straße\nOK")).toEqual(["STRASSE\nOK", "Changed 1 line to upper case"]);
    expect(go("lower", "ABC")).toEqual(["abc", "Changed 1 line to lower case"]);
    expect(go("sentence", "HELLO THERE. HOW ARE I?\n- buy THE map")).toEqual(["Hello there. How are I?\n- Buy the map", "Changed 2 lines to sentence case"]);
  });
});
it("sentence case leaves words with full stops or numbers inside alone", () => { expect(sentenceCase("open site.html at 9.30 NOW")).toBe("Open site.html at 9.30 now"); });
it("numberIn reads a dash between words as no minus", () => { expect(["week-2", "-4", "3.75 kg", "−8", "none", "1,5", "12,000"].map(numberIn)).toEqual([2, -4, 3.75, -8, null, 1.5, 12000]); });
