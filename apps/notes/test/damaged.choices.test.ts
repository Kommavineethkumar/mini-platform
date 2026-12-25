// The choices a person made in Notes (tags kept apart, the note of a day, the note beside a page): what cannot be read of them stays.
import { describe, expect, it, vi } from "vitest";
import { notebooksOver, withNotebook, notebooksOf, type Notebook } from "../src/beside/model";
import { pairsOver } from "../src/tags/nearly";
import { dayBook, dayBookOver } from "../src/today/model";

const NOT_READ = "could not be read. Nothing was changed";
describe("tags kept apart", () => {
  it("are not begun again over what cannot be read, and an odd one among them stays", () => {
    expect(() => pairsOver({ v: 2, apart: { meeting: ["meetings"] } }, () => ["a|b"])).toThrow(NOT_READ);
    const odd = { tags: ["x", "y"] };
    expect(pairsOver({ pairs: ["meeting|meetings", odd] }, (had) => [...had, "a|b", "a|b"])).toEqual({ pairs: ["meeting|meetings", "a|b", odd] });
    expect(pairsOver(null, (had) => [...had, "a|b"])).toEqual({ pairs: ["a|b"] });
  });
});
describe("the notes of the days", () => {
  it("one that cannot be read stays with the others, and a book that cannot be read is left alone", () => {
    const stored = { notes: { "2026-12-20": { id: "n_1", part: 2 }, "2026-12-21": "n_2" }, later: "2026-12-22" };
    expect(dayBookOver(stored, { ...dayBook(stored), notes: { ...dayBook(stored).notes, "2026-12-24": "n_3" } })).toEqual({ notes: { "2026-12-20": { id: "n_1", part: 2 }, "2026-12-21": "n_2", "2026-12-24": "n_3" }, later: "2026-12-22" });
    expect(() => dayBookOver({ v: 2, days: [["2026-12-20", "n_1"]] }, { notes: {}, later: "2026-12-24" })).toThrow(NOT_READ);
    expect(dayBookOver({ later: "2026-12-22" }, { notes: { "2026-12-24": "n_3" } })).toEqual({ notes: { "2026-12-24": "n_3" } });
    expect(dayBookOver(undefined, { notes: {}, later: "2026-12-24" })).toEqual({ notes: {}, later: "2026-12-24" });
  });
});
describe("the note beside a page", () => {
  const one: Notebook = { key: "page:a.example", noteId: "n1", title: "A", at: 1 }, odd = { key: "video:b", notes: ["n2", "n3"] };
  it("a choice that cannot be read stays with the others, and a list that cannot be read is left alone", () => {
    expect(notebooksOver([odd, one], withNotebook(notebooksOf([odd, one]), { ...one, noteId: "n9" }))).toEqual([{ ...one, noteId: "n9" }, odd]);
    expect(() => notebooksOver({ v: 2, byKey: {} }, [one])).toThrow(NOT_READ);
    expect(notebooksOver(null, [one])).toEqual([one]);
  });
});
