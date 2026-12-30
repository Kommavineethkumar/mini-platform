// How far somebody is, a goal for the year, and the year looked back on.
import { describe, expect, it } from "vitest";
import { goalNow, readGoals, standsOf, withGoals } from "../src/goals";
import { leftText, onLast, paceDay, progressOf } from "../src/progress";
import { type Row, rowOf } from "../src/rows";
import { newTitle, nextOne, type TitleFields } from "../src/title";
import { reviewYears, yearReview, yearText } from "../src/year";

const TODAY = "2026-07-02";
let n = 0;
const row = (name: string, f: TitleFields): Row => rowOf(newTitle(`t${String(++n).padStart(3, "0")}`, { name, ...f }, TODAY), TODAY);
const done = (name: string, kind: string, ended: string, f: TitleFields = {}) => row(name, { kind, state: "finished", ended, ...f });

describe("how far", () => {
  it("counts pages as read, and the episode or chapter they are at as left", () => {
    expect(progressOf({ page: 100, pages: 400 })).toMatchObject({ done: 100, left: 300 });
    expect(progressOf({ season: 2, episode: 4, episodes: 10 })).toMatchObject({ done: 3, left: 7 });
    expect([leftText({ episode: 4, episodes: 10 }), leftText({ chapter: 20, chapters: 20 }), leftText({ page: 399, pages: 400 }), leftText({ page: 400, pages: 400 }), leftText({ chapter: 3 })]).toEqual(["7 episodes left", "Last chapter", "1 page left", "Last page", undefined]);
    expect(onLast({ episode: 9, episodes: 10 })).toBe(false);
  });
  it("says when they would be done only when that can be told", () => {
    const at = (f: object) => paceDay({ state: "underway", began: "2026-06-22", ...f }, TODAY);
    expect(at({ page: 100, pages: 200 })).toBe("2026-07-12");
    expect(at({ page: 100 })).toBeNull(); expect(at({ season: 2, episode: 4, episodes: 10 })).toBeNull();
    expect(at({ chapter: 1, chapters: 10 })).toBeNull(); expect(at({ page: 100, pages: 200, began: "2026-07-01" })).toBeNull(); expect(at({ page: 1, pages: 2000 })).toBeNull();
  });
  it("stops at the last one and says what to do; another season has an end of its own", () => {
    const bear = newTitle("b", { name: "The Bear", kind: "series", state: "underway", season: 1, episode: 8, episodes: 8 }, TODAY);
    expect(() => nextOne(bear, false, TODAY)).toThrow("Episode 8 is the last one of season 1. Go on to the next season, or mark “The Bear” as finished.");
    const two = nextOne(bear, true, TODAY); expect(two).toMatchObject({ season: 2, episode: 1 }); expect(two.episodes).toBeUndefined();
    expect(() => newTitle("c", { name: "Dune", kind: "book", state: "underway", chapter: 9, chapters: 8 }, TODAY)).toThrow("past the last one, 8");
  });
});

describe("goals", () => {
  const rows = [done("A", "book", "2026-01-10"), done("B", "book", "2026-03-01"), done("C", "film", "2026-03-02"), done("D", "book", "2025-03-01"), done("E", "book", "2026-04-01", { stopped: true })];
  it("counts what was finished in the year, by kind or all of it, and says how it goes", () => {
    const [all, film, book] = standsOf({ all: 20, book: 2, film: 6 }, rows, 2026, TODAY);
    expect(all).toMatchObject({ kind: "all", done: 3, words: "20 titles", line: "17 to go, about one every 2 weeks", reached: false });
    expect(film).toMatchObject({ done: 1, line: "5 to go, about one every 5 weeks" }); expect(book).toMatchObject({ done: 2, line: "Reached", reached: true });
    expect(standsOf({ book: 3 }, rows, 2026, TODAY)[0]?.line).toBe("1 to go");
    expect(standsOf({ film: 1 }, [...rows, done("F", "film", "2026-05-01")], 2026, TODAY)[0]?.line).toBe("Reached, and 1 more");
    expect(standsOf({ book: 5 }, [...rows, done("G", "book", "2026-06-01"), done("H", "book", "2026-06-02")], 2026, TODAY)[0]?.line).toBe("1 ahead of plan. 1 to go");
    expect(standsOf({ book: 5 }, rows, 2025, TODAY)[0]?.line).toBe("1 of 5 by the end of the year");
    expect(standsOf({ film: 60 }, rows, 2026, "2026-12-30")[0]?.line).toBe("59 to go by the end of the year");
  });
  it("reads only what is a goal, and changes only what is given", () => {
    expect(readGoals({ v: 1, years: { 2026: { book: 24, film: 0, game: "x", tv: 3 }, soon: { book: 2 }, 2025: {} } })).toEqual({ 2026: { book: 24 } });
    expect(readGoals(null)).toEqual({});
    expect(withGoals({ 2026: { book: 24 } }, 2026, { film: 10 })).toEqual({ 2026: { book: 24, film: 10 } }); expect(withGoals({ 2026: { book: 24 } }, 2026, { book: 0 })).toEqual({});
    expect(() => withGoals({}, 2026, { book: 1.5 })).toThrow("whole number");
    expect(goalNow({ book: 24 }, rows, "book", 2026)).toBe("2 of 24 books"); expect(goalNow({ book: 2 }, rows, "book", 2026)).toBe("Goal reached, 2 books"); expect(goalNow({ book: 2 }, rows, "film", 2026)).toBeUndefined(); expect(goalNow({ all: 9 }, rows, "film", 2026)).toBe("3 of 9 titles");
  });
});

describe("a year", () => {
  const rows = [
    done("Dune", "book", "2026-03-20", { began: "2026-01-20", pages: 612, from: "Ravi", verdict: "loved", where: "Kindle" }), done("Circe", "book", "2026-03-05", { began: "2026-03-01", pages: 400, from: "Ravi", by: "Madeline Miller" }),
    done("Heat", "film", "2026-02-11", { before: ["2024-05-05", "2026-01-02"], where: "Netflix", verdict: "loved" }), done("Silo", "series", "2026-03-09", { where: "Apple TV" }),
    done("Ulysses", "book", "2026-04-01", { stopped: true }), done("Emma", "book", "2025-04-01"), row("Later", { kind: "book" }),
  ];
  const r = yearReview(rows, 2026, { book: 4 }, TODAY);
  it("holds every finish by its month, a second time too, and nothing stopped halfway", () => {
    expect(r).toMatchObject({ count: 5, text: "2 films, 1 series, 2 books", beside: "4 more than in 2025", kinds: [{ kind: "film", count: 2 }, { kind: "series", count: 1 }, { kind: "book", count: 2 }] });
    expect(r.months.map((m) => m.endings.map((e) => e.row.name))).toEqual([["Heat"], ["Heat"], ["Circe", "Silo", "Dune"], ...Array.from({ length: 9 }, () => [])]);
    expect(r.loved.map((x) => x.name)).toEqual(["Heat", "Dune"]); expect(r.goals).toMatchObject([{ kind: "book", done: 2, target: 4 }]);
  });
  it("tells what stands out, and leaves out what does not", () => {
    expect(r.facts.map((f) => [f.label, f.value, f.note])).toEqual([
      ["Busiest month", "March", "1 series, 2 books"], ["Quickest", "Circe", "5 days"], ["Took the longest", "Dune", "60 days"], ["Most tips from", "Ravi", "2 titles, 1 you loved"],
      ["Pages read", "1,012", "In 2 books"], ["Not for the first time", "Heat", "Finished 3 times"], ["Stopped halfway", "1 title", undefined],
    ]);
    expect(yearReview(rows, 2025, undefined, TODAY)).toMatchObject({ count: 1, facts: [], goals: [], beside: "As many as in 2024" });
    // In 2024 it was the first time: what came after it is not of that year.
    expect(yearReview(rows, 2024, undefined, TODAY)).toMatchObject({ count: 1, facts: [] });
    expect(yearReview([done("Emma", "book", "2026-02-01", { before: ["2024-01-01", "2024-06-01"] })], 2024, undefined, TODAY).facts).toMatchObject([{ label: "Not for the first time", value: "Emma", note: "Finished 2 times" }]);
    expect(yearReview([], 2026, undefined, TODAY)).toMatchObject({ count: 0, text: "", facts: [], loved: [] });
  });
  it("goes back through the years there are, and is told without who told of a title", () => {
    expect(reviewYears(rows, { 2023: { book: 2 } }, TODAY)).toEqual([2026, 2025, 2024, 2023]); expect(reviewYears([], {}, TODAY)).toEqual([2026]);
    const text = yearText(r); expect(text).toContain("2026: 2 films, 1 series, 2 books\n\nLoved\n- Heat\n- Dune"); expect(text).toContain("March\n- Circe (book)\n- Silo (series)\n- Dune (book)"); expect(text).not.toContain("Ravi");
  });
});
