// What is marked in a project's PDFs (shelf/marks.ts): the flags on a book's edge, the words, and the one note.
import { describe, expect, it } from "vitest";
import { FLAG_GAP, flagsOf, inOrder, marksLine, marksTitle, MAX_FLAGS, projectChoice } from "../src/shelf/marks";
import { booksOf, bookName, whereIn } from "../src/shelf/model";
import type { PdfExcerpts } from "../src/study/library";
import type { Excerpt, Hue } from "../src/study/model";
import { notesCapture, shareDoc } from "../src/study/share";
import { citesOf } from "../../notes/src/sources/parse";
import { must } from "./labs-kit";

let made = 0;
const mark = (page: number, quote = `Words on ${page}`, hue: Hue = "amber"): Excerpt => ({ id: `x${(made++).toString(36).padStart(10, "0")}`, page, quote, rects: [], rot: 0, note: "", parent: null, chapter: "", hue, at: made });
const doc = (path: string, ...excerpts: Excerpt[]): PdfExcerpts => ({ path, title: path.replace(".pdf", ""), excerpts });

describe("flags", () => {
  it("stand at the middle of their page, in the passage's colour, in page order", () => {
    expect(flagsOf([mark(8, "b", "rose"), mark(1, "a", "green")], 10)).toEqual([{ at: 0.05, n: 1, hue: "green" }, { at: 0.75, n: 1, hue: "rose" }]);
  });
  it("are one when they are close: the same page always, neighbours in a long book, not in a short one", () => {
    expect(flagsOf([mark(3), mark(3), mark(3)], 4)).toEqual([{ at: 0.625, n: 3, hue: "amber" }]);
    expect(flagsOf([mark(10), mark(12)], 300)).toMatchObject([{ n: 2 }]);
    expect(flagsOf([mark(1), mark(2)], 4)).toHaveLength(2);
  });
  it("are never more than 12, never touch, and lose no passage", () => {
    const flags = flagsOf(Array.from({ length: 200 }, (_, i) => mark(i + 1)), 200);
    expect(flags.length).toBeLessThanOrEqual(MAX_FLAGS);
    expect(flags.reduce((n, f) => n + f.n, 0)).toBe(200);
    flags.slice(1).forEach((f, i) => { expect(f.at - (flags[i]?.at ?? 0)).toBeGreaterThanOrEqual(FLAG_GAP); });
  });
  it("stay on the spine when the PDF got shorter, and are none while its length is not known", () => {
    expect(flagsOf([mark(90)], 10)[0]?.at).toBe(0.95);
    expect(flagsOf([mark(2)], 0)).toEqual([]);
  });
});

it("says how many are marked, beside where the person is and under the shelf", () => {
  const [b, fresh] = booksOf(["a.pdf", "n.pdf"], new Map([["a.pdf", { path: "a.pdf", title: "A", page: 12, pages: 80, progress: 0.1, updatedAt: 1 }]]));
  if (!b || !fresh) throw new Error("expected two books");
  expect([whereIn(b, 5), whereIn(b), whereIn(fresh, 1)]).toEqual(["Page 12 of 80 · 5 passages marked", "Page 12 of 80", "No page saved yet · 1 passage marked"]);
  expect(bookName(b, 5)).toBe("A, reading, page 12 of 80, 15%, 5 passages marked");
  expect([marksLine([]), marksLine([doc("a.pdf", mark(1))]), marksLine([doc("a.pdf", mark(1), mark(2)), doc("b.pdf", mark(1))])]).toEqual(["", "1 passage marked in 1 PDF", "3 passages marked in 2 PDFs"]);
});

it("lists the project's PDFs in its order, and names a long project shortly", () => {
  const a = doc("a.pdf", mark(1)), b = doc("b.pdf", mark(1)), other = doc("z.pdf", mark(1));
  expect(inOrder([other, a, b], ["b.pdf", "none.pdf", "a.pdf"])).toEqual([b, a]);
  const named = (name: string) => projectChoice({ name, color: "", ids: new Set(), pages: [] });
  expect([named("Trip"), named("The long way round the world")]).toEqual(["In Trip", "In The long way round…"]);
});

describe("the project as one note", () => {
  const capture = (...docs: PdfExcerpts[]) => must(notesCapture(docs.map((d) => shareDoc(d, d.excerpts)), marksTitle("Trip"))).target.params.capture;
  it("is named after the project, by PDF, each passage with its page and a source line Notes reads back", () => {
    const got = capture(doc("visa.pdf", mark(7, "Bring the form."), mark(2, "Ninety days.")), doc("docs/lease.pdf", mark(4, "No pets.")));
    expect(got).toMatchObject({ title: "Trip: what I marked", quoted: true, prefer: "clip" });
    expect(got).not.toHaveProperty("path");
    expect(got.selection).toBe([
      "## visa", "> Ninety days.", "> — Source: visa · visa.pdf, page 2 · via Reader", "> Bring the form.", "> — Source: visa · visa.pdf, page 7 · via Reader",
      "## docs/lease", "> No pets.", "> — Source: docs/lease · docs/lease.pdf, page 4 · via Reader",
    ].join("\n\n"));
    expect(citesOf(String(got.selection))).toHaveLength(3);
  });
  it("still names the PDF when one passage in one PDF is all there is", () => {
    const got = capture(doc("visa.pdf", mark(2, "Ninety days.")));
    expect(got).toMatchObject({ title: "Trip: what I marked", selection: "## visa\n\n> Ninety days.\n\n> — Source: visa · visa.pdf, page 2 · via Reader" });
    expect(got).not.toHaveProperty("path");
  });
});
