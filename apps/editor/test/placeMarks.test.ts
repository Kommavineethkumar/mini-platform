// Pins as places, the spot marked on a small page (design hub sidebar.html#places, "Works for Notes (a heading), Editor (a
// line) and PDFs (a page and rectangle) the same way"): the Editor tells the shell how far down each pinned file its kept
// spots are, a share in twentieths only, and only while Gravity is on.
import { describe, expect, it } from "vitest";
import { fileMarks, marksTeller, shareOfLine, type GravityWord } from "../src/placeMarks";
import { offsetOf, spotAt, type Places } from "../src/place";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line number ${i + 1} of the file`).join("\n");
const TEXT = lines(21);
const spotOn = (text: string, line: number) => spotAt(text, offsetOf(text, line, 1), undefined, 1);

function lab(on = false) {
  const subs = new Set<(on: boolean) => void>();
  const word = {
    on,
    subscribe(fn: (on: boolean) => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    set(next: boolean) { word.on = next; for (const fn of [...subs]) fn(next); },
  };
  return word as GravityWord & { set(next: boolean): void };
}

describe("how far down a line is", () => {
  it("is a share of the file in twentieths, the first line the top and the last the end", () => {
    expect(shareOfLine(1, 21)).toBe(0);
    expect(shareOfLine(11, 21)).toBe(0.5);
    expect(shareOfLine(21, 21)).toBe(1);
    expect(shareOfLine(2, 1000)).toBe(0);
    expect(shareOfLine(7, 21)).toBe(0.3);
    expect(shareOfLine(1, 1)).toBe(0);
    expect(shareOfLine(5, 3)).toBe(1);
    expect(shareOfLine(Number.NaN, 10)).toBe(0);
  });
});

describe("the marks for the pinned files", () => {
  const places: Places = {
    v: 1,
    pins: [
      { path: "src/util.ts", at: 1, spot: spotOn(TEXT, 11), more: [{ id: "p1", spot: spotOn(TEXT, 21) }, { id: "p2", spot: spotOn(TEXT, 1) }] },
      { path: "docs/plan.md", at: 2 },
      { path: "big.log", at: 3, spot: spotOn(TEXT, 5) },
    ],
  };

  it("marks each kept spot in a file it read, first place then the others, by the row id it publishes", () => {
    const marks = fileMarks(places, (p) => (p === "src/util.ts" ? TEXT : null));
    expect(marks).toEqual([
      { row: "src/util.ts", place: null, at: 0.5 },
      { row: "src/util.ts", place: "p1", at: 1 },
      { row: "src/util.ts", place: "p2", at: 0 },
    ]);
  });

  it("follows the spot when lines are added above it, and marks nothing of a spot the file lost", () => {
    const grown = `${lines(10)}\n${TEXT}`;
    expect(fileMarks({ v: 1, pins: [places.pins[0]] }, () => grown)[0]).toEqual({ row: "src/util.ts", place: null, at: 0.65 });
    const lost = "something else entirely\nand nothing that was there\n";
    // The first place and the one near the end are gone; the one kept at the very top is still the top.
    expect(fileMarks({ v: 1, pins: [places.pins[0]] }, () => lost)).toEqual([{ row: "src/util.ts", place: "p2", at: 0 }]);
  });

  it("says nothing of a file it did not read, a pin with no spot, or never the file's words or its line", () => {
    expect(fileMarks(places, () => undefined)).toEqual([]);
    expect(fileMarks({ v: 1, pins: [places.pins[1]] }, () => TEXT)).toEqual([]);
    const said = JSON.stringify(fileMarks(places, () => TEXT));
    expect(said).not.toContain("line number");
    expect(said).not.toContain("\"line\"");
  });

  it("reads Windows line ends as the file's lines", () => {
    const crlf = TEXT.replace(/\n/g, "\r\n");
    expect(fileMarks({ v: 1, pins: [places.pins[0]] }, () => crlf)[0]?.at).toBe(0.5);
  });

  it("leaves out a place with an id the shell would not take", () => {
    const odd: Places = { v: 1, pins: [{ path: "a.ts", at: 1, more: [{ id: "not ok!", spot: spotOn(TEXT, 3) }] }] };
    expect(fileMarks(odd, () => TEXT)).toEqual([]);
  });
});

describe("telling the shell", () => {
  it("says nothing while the lab is off, tells the marks when it goes on, then only a change, and nothing once when it goes off", () => {
    const word = lab(false);
    const got: unknown[] = [];
    const t = marksTeller(word, (m) => got.push(m));
    const one = [{ row: "a.ts", place: null, at: 0.5 }];
    t.set(one);
    expect(got).toEqual([]);
    word.set(true);
    expect(got).toEqual([{ type: "gravity.spots", marks: one }]);
    t.set([...one]);
    expect(got).toHaveLength(1);
    t.set([{ row: "a.ts", place: null, at: 0.75 }]);
    expect(got).toHaveLength(2);
    word.set(false);
    expect(got.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    t.set(one);
    expect(got).toHaveLength(3);
    t.stop();
    word.set(true);
    expect(got).toHaveLength(3);
  });

  it("tells at once when the lab is already on", () => {
    const got: unknown[] = [];
    const t = marksTeller(lab(true), (m) => got.push(m));
    t.set([{ row: "a.ts", place: null, at: 0 }]);
    expect(got).toEqual([{ type: "gravity.spots", marks: [{ row: "a.ts", place: null, at: 0 }] }]);
  });
});
