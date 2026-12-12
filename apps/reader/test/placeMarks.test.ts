// Pins as places, the spot marked on a small page (design hub sidebar.html#places, "Works for Notes (a heading), Editor (a
// line) and PDFs (a page and rectangle) the same way"): the Reader tells the shell how far through each pinned PDF its kept
// spots are, a share in twentieths only, only while the PDF is the one the spot was kept in, and only while Gravity is on.
import { describe, expect, it } from "vitest";
import { marksTeller, pdfMarks, shareOfSpot, type GravityWord, type Stamp } from "../src/placeMarks";
import { spotAt, type DocMark, type Places } from "../src/place";

const DOC: DocMark = { size: 4096, mtime: 1700, pages: 10 };
const at = (page: number, y: number, view: "page" | "reflow" = "page") => spotAt({ page, y, view }, { fit: "width", zoom: 1 }, DOC, "Durable queues and the audit write path", 5);
const NOW = { size: DOC.size, mtime: DOC.mtime };

function lab(on = false) {
  const subs = new Set<(on: boolean) => void>();
  const word = {
    on,
    subscribe(fn: (on: boolean) => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    set(next: boolean) { word.on = next; for (const fn of [...subs]) fn(next); },
  };
  return word as GravityWord & { set(next: boolean): void };
}

describe("how far through a PDF a spot is", () => {
  it("counts the pages before it and, in the page view, how far down its page", () => {
    expect(shareOfSpot(at(1, 0))).toBe(0);
    expect(shareOfSpot(at(6, 0))).toBe(0.5);
    expect(shareOfSpot(at(6, 0.5))).toBe(0.55);
    expect(shareOfSpot(at(10, 1))).toBe(1);
  });

  it("marks a reading-view spot at its page's top", () => {
    expect(shareOfSpot(at(6, 0.9, "reflow"))).toBe(0.5);
  });
});

describe("the marks for the pinned PDFs", () => {
  const places: Places = {
    v: 1,
    pins: [
      { path: "papers/spec.pdf", title: "Spec", at: 1, spot: at(6, 0), more: [{ id: "p1", spot: at(9, 0) }] },
      { path: "papers/notes.pdf", title: "Notes", at: 2 },
      { path: "papers/gone.pdf", title: "Gone", at: 3, spot: at(2, 0) },
      { path: "papers/busy.pdf", title: "Busy", at: 4, spot: at(2, 0) },
    ],
  };

  it("marks each kept spot in a PDF that is as it was, by the row id it publishes, and nothing for one gone or unread", () => {
    const stamps = new Map<string, Stamp>([
      ["papers/spec.pdf", NOW], ["papers/notes.pdf", NOW], ["papers/gone.pdf", "missing"], ["papers/busy.pdf", null],
    ]);
    expect(pdfMarks(places, (p) => stamps.get(p))).toEqual([
      { row: "papers/spec.pdf", place: null, at: 0.5 },
      { row: "papers/spec.pdf", place: "p1", at: 0.8 },
    ]);
  });

  it("marks nothing in a PDF that changed since, since where the spot is is not known", () => {
    expect(pdfMarks(places, () => ({ size: 9999, mtime: DOC.mtime }))).toEqual([]);
    expect(pdfMarks(places, () => ({ size: DOC.size, mtime: 1800 }))).toEqual([]);
    expect(pdfMarks(places, () => ({ ...NOW, pages: 12 }))).toEqual([]);
  });

  it("never says the page, the words or the zoom", () => {
    const said = JSON.stringify(pdfMarks(places, () => NOW));
    expect(said).not.toContain("Durable");
    expect(said).not.toContain("page");
    expect(said).not.toContain("zoom");
  });
});

describe("telling the shell", () => {
  it("says nothing while the lab is off, tells the marks when it goes on, then only a change, and nothing once when it goes off", () => {
    const word = lab(false);
    const got: unknown[] = [];
    const t = marksTeller(word, (m) => got.push(m));
    const one = [{ row: "papers/spec.pdf", place: null, at: 0.5 }];
    t.set(one);
    expect(got).toEqual([]);
    word.set(true);
    expect(got).toEqual([{ type: "gravity.spots", marks: one }]);
    t.set([...one]);
    expect(got).toHaveLength(1);
    word.set(false);
    expect(got.at(-1)).toEqual({ type: "gravity.spots", marks: [] });
    t.stop();
    word.set(true);
    expect(got).toHaveLength(2);
  });
});
