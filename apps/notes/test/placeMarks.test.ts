// Pins as places, the spot marked on a small page, for Notes (design hub sidebar.html#places, "Works for Notes (a heading),
// Editor (a line) and PDFs (a page and rectangle) the same way"): Notes tells the shell how far down each pinned note its kept
// spots are, a share in twentieths only, and only while Gravity is on.
import { describe, expect, it } from "vitest";
import { addMorePlace, spotAt } from "../src/place";
import { MARKED_NOTES, marksTeller, noteMarks, shareOfPos, type GravityWord, type MarkNote } from "../src/placeMarks";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line number ${i + 1} of the note, with words.`).join("\n");
const TEXT = `# Queue notes\n${lines(20)}`;
const at = (text: string, line: number) => spotAt(text, text.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0), undefined, 1);

function lab(on = false) {
  const subs = new Set<(on: boolean) => void>();
  const word = {
    on,
    subscribe(fn: (on: boolean) => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    set(next: boolean) { word.on = next; for (const fn of [...subs]) fn(next); },
  };
  return word as GravityWord & { set(next: boolean): void };
}

describe("how far down a spot is", () => {
  it("is the share of the note's lines in twentieths, the first line the top and the last the end", () => {
    expect(shareOfPos(TEXT, 0)).toBe(0);
    expect(shareOfPos(TEXT, TEXT.indexOf("Line number 10 "))).toBe(0.5);
    expect(shareOfPos(TEXT, TEXT.length)).toBe(1);
    expect(shareOfPos("one line only", 5)).toBe(0);
    expect(shareOfPos("", 0)).toBe(0);
    expect(shareOfPos(TEXT, Number.NaN)).toBe(0);
    expect(shareOfPos(TEXT, 10_000_000)).toBe(1);
  });
});

describe("the marks for the pinned notes", () => {
  const queue: MarkNote = { id: "n_1", text: TEXT, pinned: true, updatedAt: 3 };
  const spots = new Map<string, unknown>([
    ["n_1", at(TEXT, 11)],
    ["n_2", at(TEXT, 3)],
  ]);
  const more = new Map<string, unknown>([["n_1", addMorePlace(addMorePlace(null, "p1", at(TEXT, 21)), "p2", at(TEXT, 1))]]);

  it("marks each kept spot, the first place then the others, by the note's row id", () => {
    expect(noteMarks([queue], (id) => spots.get(id), (id) => more.get(id))).toEqual([
      { row: "n_1", place: null, at: 0.5 },
      { row: "n_1", place: "p1", at: 1 },
      { row: "n_1", place: "p2", at: 0 },
    ]);
  });

  it("follows the spot when lines are written above it, and marks nothing of a spot the note lost", () => {
    const grown = `# Queue notes\n${Array.from({ length: 20 }, (_, i) => `New line ${i}`).join("\n")}\n${TEXT.split("\n").slice(1).join("\n")}`;
    expect(noteMarks([{ ...queue, text: grown }], (id) => spots.get(id), () => null)).toEqual([{ row: "n_1", place: null, at: 0.75 }]);
    const lost = "# Something else\nentirely different words that were never there\n";
    // Every place lost its words and its heading: the rows say the spot moved, and no page is drawn for any of them.
    expect(noteMarks([{ ...queue, text: lost }], (id) => spots.get(id), (id) => more.get(id))).toEqual([]);
  });

  it("only for pinned notes not in Trash that keep a spot, as many as the sidebar lists, newest first", () => {
    const notes: MarkNote[] = [
      queue,
      { id: "n_2", text: TEXT, pinned: false, updatedAt: 9 },
      { id: "n_3", text: TEXT, pinned: true, updatedAt: 8, trashedAt: 5 },
      { id: "n_4", text: TEXT, pinned: true, updatedAt: 7 },
    ];
    const spotOf = (id: string) => (id === "n_4" ? { malformed: true } : at(TEXT, 11));
    expect(noteMarks(notes, spotOf, () => "not places")).toEqual([{ row: "n_1", place: null, at: 0.5 }]);
    const many: MarkNote[] = Array.from({ length: MARKED_NOTES + 5 }, (_, i) => ({ id: `m_${i}`, text: TEXT, pinned: true, updatedAt: i }));
    const marks = noteMarks(many, () => at(TEXT, 1), () => null);
    expect(marks).toHaveLength(MARKED_NOTES);
    expect(marks[0]?.row).toBe(`m_${MARKED_NOTES + 4}`);
  });

  it("never carries the note's words, its heading or a line number", () => {
    const said = JSON.stringify(noteMarks([queue], (id) => spots.get(id), (id) => more.get(id)));
    expect(said).not.toMatch(/Line|Queue|words|heading/);
  });
});

describe("telling the shell", () => {
  it("says nothing while the lab is off, the marks when it goes on, only a change after, and nothing once it goes off", () => {
    const g = lab(false);
    const posts: unknown[] = [];
    const t = marksTeller(g, (m) => posts.push(m));
    t.set([{ row: "n_1", place: null, at: 0.5 }]);
    expect(posts).toEqual([]);
    g.set(true);
    expect(posts).toEqual([{ type: "gravity.spots", marks: [{ row: "n_1", place: null, at: 0.5 }] }]);
    t.set([{ row: "n_1", place: null, at: 0.5 }]);
    expect(posts).toHaveLength(1);
    t.set([{ row: "n_1", place: null, at: 0.75 }]);
    expect(posts).toHaveLength(2);
    g.set(false);
    expect(posts.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    t.set([{ row: "n_1", place: null, at: 1 }]);
    expect(posts).toHaveLength(3);
    t.stop();
    g.set(true);
    expect(posts).toHaveLength(3);
  });
});
