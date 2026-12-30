import { describe, expect, it } from "vitest";
import { addDays, dateText, daysBetween, fullDate, isDay, localDay, readDay } from "../src/days";
import { atText, compareRows, listText, pickOne, type Row, rowOf, search, summaryText, usedOf, yearsOf } from "../src/rows";
import { fieldsBack, findByName, moveTo, newTitle, nextOne, readTitle, sameTitle, Shelf, type Title, type TitleFields, withFields } from "../src/title";
import { understandLines } from "../src/understand";

const TODAY = "2026-12-24";
let n = 0;
const make = (f: TitleFields): Title => newTitle(`t${String(++n).padStart(4, "0")}`, f, TODAY);
const row = (f: TitleFields): Row => rowOf(make(f), TODAY);

describe("days", () => {
  it("follow the calendar over clock changes, month ends and leap days", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30"); expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29"); expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
    expect(isDay("2027-02-29")).toBe(false); expect(isDay("2028-02-29")).toBe(true); expect(isDay(20261224)).toBe(false);
    expect(localDay(new Date(2026, 11, 24, 0, 1).getTime())).toBe(TODAY); expect(localDay(new Date(2026, 11, 24, 23, 59).getTime())).toBe(TODAY);
  });
  it("read as people say them", () => {
    expect([TODAY, "2026-12-23", "2026-03-02", "2025-12-30"].map((d) => dateText(d, TODAY))).toEqual(["today", "yesterday", "2 Mar", "30 Dec 2025"]);
    expect(fullDate("2026-11-02")).toBe("2 November 2026");
  });
  it("are read from other programs' files only when they are certain", () => {
    expect(["2026/03/12", "2026-3-2", "12 Mar 2026", "March 12, 2026", "12.03.2026", "25/12/2025", "12/25/2025", "2026-03-12 10:20", "05/05/2026"].map(readDay)).toEqual(["2026-03-12", "2026-03-02", "2026-03-12", "2026-03-12", "2026-03-12", "2025-12-25", "2025-12-25", "2026-03-12", "2026-05-05"]);
    expect(readDay("03/12/2026")).toBe("unclear");
    expect(["", "soon", "2026-02-30", "31/31/2026", "2026"].map(readDay)).toEqual([null, null, null, null, null]);
  });
});

describe("what is stored", () => {
  it("leaves junk out and reads the rest", () => {
    for (const v of [null, 3, "x", [], {}, { id: "a" }, { id: "a", name: " ", kind: "film" }, { id: "a", name: "x", kind: "opera" }]) expect(readTitle(v, "waiting")).toBeNull();
    expect(readTitle({ id: "a", name: "Dune", kind: "book", page: -1, chapter: 2.5, year: "1965", from: 3, added: "never", verdict: "bad", before: ["x", "2020-01-01"], length: "huge" }, "waiting")).toEqual({ v: 1, id: "a", name: "Dune", kind: "book", state: "waiting", added: "2000-01-01", before: ["2020-01-01"] });
  });
  it("keeps only what belongs to the kind and the list it is in", () => {
    expect(readTitle({ id: "a", name: "Dune", kind: "film", season: 2, page: 3, began: "2026-01-01", ended: "2026-01-02", verdict: "fine", stopped: true, added: "2025-01-01" }, "waiting")).toEqual({ v: 1, id: "a", name: "Dune", kind: "film", state: "waiting", added: "2025-01-01" });
  });
});

describe("the fields of a title", () => {
  it("are tidied, and an empty one is taken away", () => {
    const t = make({ name: "  The \n Bear ", kind: "series", from: " Tom ", year: 2022, notes: "a\r\nb" });
    expect(t).toMatchObject({ name: "The Bear", from: "Tom", notes: "a\nb" });
    const bare = withFields(t, { from: "", year: 0, notes: null }, TODAY);
    expect("from" in bare || "year" in bare || "notes" in bare).toBe(false);
  });
  it("are refused with a sentence", () => {
    const t = make({ name: "Dune", kind: "book" });
    for (const [f, says] of [[{ name: " " }, "Give the title"], [{ name: "x".repeat(201) }, "at most 200"], [{ name: 4 }, "must be text"], [{ kind: "opera" }, "film, series"], [{ year: 9999 }, "year it came out"], [{ year: 1.5 }, "year it came out"], [{ page: -1 }, "whole number"], [{ page: 9, pages: 5 }, "past the last page, 5"],
      [{ state: "finished", ended: "2027-01-01" }, "has not come yet"], [{ state: "finished", ended: "soon" }, "as a date"], [{ state: "finished", began: "2026-05-02", ended: "2026-05-01" }, "before the day you started"], [{ length: "ages" }, "short, evening, long"], [{ verdict: "bad" }, "loved, fine"]] as [TitleFields, string][]) expect(() => withFields(t, f, TODAY), JSON.stringify(f)).toThrow(says);
  });
  it("count a book by chapter or by page, the one given last", () => {
    const t = make({ name: "Dune", kind: "book", state: "underway", chapter: 7 }), paged = withFields(t, { page: 143, pages: 412 }, TODAY);
    expect(atText(paged)).toBe("Page 143 of 412"); expect(paged.chapter).toBeUndefined();
    expect(atText(withFields(paged, { chapter: 8 }, TODAY))).toBe("Chapter 8");
  });
  it("lose the place that another kind does not have", () => expect(withFields(make({ name: "x", kind: "series", season: 2, episode: 3 }), { kind: "film" }, TODAY)).not.toHaveProperty("season"));
  it("can be put back exactly", () => {
    const before = make({ name: "The Bear", kind: "series", from: "Tom", state: "finished", ended: "2026-10-01", verdict: "loved", season: 2, episode: 10, before: ["2025-01-01"] });
    for (const after of [moveTo(before, "waiting", {}, TODAY), moveTo(before, "underway", {}, TODAY), withFields(before, { name: "Bear", kind: "film", from: "", year: 2022, notes: "x" }, TODAY)]) expect(withFields(after, fieldsBack(after, before), TODAY)).toEqual(before);
  });
});

describe("from one list to the next", () => {
  const start = (f: TitleFields) => moveTo(make(f), "underway", {}, TODAY);
  it("begins at the first episode or chapter, or where the title says", () => {
    expect(start({ name: "a", kind: "series" })).toMatchObject({ state: "underway", began: TODAY, season: 1, episode: 1 });
    expect(start({ name: "a", kind: "series", season: 3 })).toMatchObject({ season: 3 });
    expect(start({ name: "a", kind: "book" })).toMatchObject({ chapter: 1 });
    expect(start({ name: "a", kind: "podcast" })).toMatchObject({ episode: 1 });
    expect(atText(start({ name: "a", kind: "film" }))).toBeUndefined();
  });
  it("moves on by one", () => {
    expect(nextOne(start({ name: "a", kind: "series" }), false, TODAY)).toMatchObject({ season: 1, episode: 2 });
    expect(nextOne(start({ name: "a", kind: "series", season: 2, episode: 10 }), true, TODAY)).toMatchObject({ season: 3, episode: 1 });
    expect(nextOne(start({ name: "a", kind: "book" }), false, TODAY)).toMatchObject({ chapter: 2 });
    expect(nextOne(start({ name: "a", kind: "book", page: 9, pages: 10 }), false, TODAY)).toMatchObject({ page: 10, pages: 10 });
    expect(nextOne(make({ name: "a", kind: "podcast" }), false, TODAY)).toMatchObject({ state: "underway", episode: 1 });
    expect(() => nextOne(start({ name: "a", kind: "book", page: 10, pages: 10 }), false, TODAY)).toThrow("Page 10 is the last one");
    expect(() => nextOne(start({ name: "Heat", kind: "film" }), false, TODAY)).toThrow("Mark “Heat” as finished");
    expect(() => nextOne(make({ name: "a", kind: "series", state: "finished" }), false, TODAY)).toThrow("Start it again first");
  });
  it("finishes with a day, a word and a note, or stops halfway", () => {
    expect(moveTo(start({ name: "a", kind: "film" }), "finished", { verdict: "loved", notes: "the lighthouse" }, TODAY)).toMatchObject({ state: "finished", ended: TODAY, verdict: "loved", notes: "the lighthouse" });
    expect(moveTo(make({ name: "a", kind: "book", page: 40 }), "finished", { on: "2026-11-01", stopped: true }, TODAY)).toMatchObject({ ended: "2026-11-01", stopped: true, page: 40 });
    // Finished before the day it was thought to be started: that day was the guess.
    expect(moveTo(start({ name: "a", kind: "film" }), "finished", { on: "2026-11-01" }, TODAY)).not.toHaveProperty("began");
  });
  it("starts again and remembers the time before; a series goes on with its next season; a stopped one where it was", () => {
    const done = (f: TitleFields) => make({ ...f, state: "finished", ended: "2025-05-01" });
    expect(moveTo(done({ name: "a", kind: "book", chapter: 9, verdict: "loved" }), "underway", {}, TODAY)).toMatchObject({ chapter: 1, before: ["2025-05-01"], began: TODAY });
    expect(moveTo(done({ name: "a", kind: "series", season: 2, episode: 8 }), "underway", {}, TODAY)).toMatchObject({ season: 3, episode: 1 });
    const on = moveTo(done({ name: "a", kind: "book", page: 40, stopped: true }), "underway", {}, TODAY);
    expect(on).toMatchObject({ page: 40 }); expect(on).not.toHaveProperty("before");
  });
  it("goes back to wait with its place, but a finished one from the beginning", () => {
    expect(moveTo(start({ name: "a", kind: "book", page: 40 }), "waiting", {}, TODAY)).toMatchObject({ state: "waiting", page: 40 });
    expect(moveTo(make({ name: "a", kind: "book", page: 40, state: "finished" }), "waiting", {}, TODAY)).not.toHaveProperty("page");
  });
});

describe("the same title", () => {
  const t = (name: string, x: Partial<Title> = {}) => ({ name, kind: "film" as const, ...x });
  it("is known by its name, without case, accents, marks and a leading The", () => {
    expect(sameTitle(t("The Bear"), t("bear"))).toBe(true); expect(sameTitle(t("Amélie"), t("Amelie!"))).toBe(true);
    expect(sameTitle(t("Dune", { kind: "book" }), t("Dune (Dune Chronicles, #1)", { kind: "book" }))).toBe(true);
    expect(sameTitle(t("Dune", { year: 1984 }), t("Dune", { year: 2021 }))).toBe(false); expect(sameTitle(t("Dune", { year: 1984 }), t("Dune"))).toBe(true);
    expect(sameTitle(t("Dune"), t("Dune", { kind: "book" }))).toBe(false);
    expect(sameTitle(t("Emma", { kind: "book", by: "Jane Austen" }), t("Emma", { kind: "book", by: "Austen, Jane" }))).toBe(true);
    expect(sameTitle(t("Home", { kind: "book", by: "Toni Morrison" }), t("Home", { kind: "book", by: "Marilynne Robinson" }))).toBe(false);
    expect(sameTitle(t("!!!"), t("???"))).toBe(false); expect(sameTitle(t("寄生虫"), t("寄生虫"))).toBe(true);
  });
  it("is found on a long shelf at once", () => {
    const shelf = new Shelf(Array.from({ length: 5000 }, (_, i) => t(`Film ${i}`)));
    expect(shelf.find(t("the film 4999"))?.name).toBe("Film 4999"); expect(shelf.find(t("Film 5000"))).toBeUndefined();
  });
  it("is found by a part of its name, with what is open before what is finished", () => {
    const all = [make({ name: "Dune", kind: "book" }), make({ name: "Dune", kind: "film", year: 2021 }), make({ name: "Past Lives" }), make({ name: "Past Lives of a cat", state: "finished" })];
    expect(findByName(all, "past")).toBe(all[2]); expect(findByName(all, "of a cat")).toBe(all[3]); expect(findByName(all, "PAST LIVES")).toBe(all[2]);
    expect(() => findByName(all, "dune")).toThrow("Several titles fit “dune”: “Dune” (book), “Dune” (film, 2021). Say which one.");
    expect(() => findByName(all, "heat")).toThrow("There is nothing called “heat”"); expect(() => findByName([], "heat")).toThrow("Your list is empty"); expect(() => findByName(all, undefined)).toThrow("Say which title");
  });
});

describe("the list", () => {
  const rows = [
    row({ name: "Amélie", kind: "film", from: "Ana", where: "MUBI", length: "evening" }), row({ name: "Dune", kind: "book", from: "ravi", where: "Library", notes: "the desert one" }), row({ name: "Pachinko", kind: "book", from: "Ravi" }),
    row({ name: "The Bear", kind: "series", state: "underway", season: 2, episode: 4, where: "Disney+", began: "2026-12-03" }),
    row({ name: "Heat", kind: "film", state: "finished", ended: "2026-03-12", verdict: "loved", before: ["2026-01-02", "2024-05-05"] }), row({ name: "Emma", kind: "book", state: "finished", ended: "2026-02-01" }),
    row({ name: "Ulysses", kind: "book", state: "finished", ended: "2026-02-01", stopped: true }), row({ name: "Old one", kind: "game", state: "finished" }),
  ];
  const names = (r: readonly Row[]) => r.map((x) => x.name);
  it("says the one line that matters", () => {
    expect(rows.map((r) => r.line)).toEqual(["Film · MUBI · from Ana · an evening", "Book · Library · from ravi", "Book · from Ravi", "Season 2, episode 4 · Disney+", "Film · 12 Mar · Loved it", "Book · 1 Feb", "Book · stopped 1 Feb", "Game"]);
    expect(summaryText(rows)).toBe("3 to watch or read"); expect(summaryText(rows.slice(3))).toBe("1 under way"); expect(summaryText(rows.slice(4))).toBe("4 finished"); expect(summaryText([])).toBe("Nothing yet");
  });
  it("is searched by every word, and narrowed", () => {
    expect(names(search(rows, { query: "amelie" }))).toEqual(["Amélie"]); expect(names(search(rows, { query: "book ravi" }))).toEqual(["Dune", "Pachinko"]); expect(names(search(rows, { query: "desert" }))).toEqual(["Dune"]);
    expect(names(search(rows, { from: "RAVI", where: "library" }))).toEqual(["Dune"]); expect(names(search(rows, { length: "evening" }))).toEqual(["Amélie"]); expect(names(search(rows, { kind: "film", state: "waiting" }))).toEqual(["Amélie"]);
    expect(names(search(rows, { year: 2024 }))).toEqual(["Heat"]); expect(names(search(rows, { year: 2026 }))).toEqual(["Heat", "Emma"]);
  });
  it("offers people and places once each, the most used first", () => { expect(usedOf(rows, "from")).toEqual(["ravi", "Ana"]); expect(usedOf([], "where")).toEqual([]); });
  it("counts each year by kind, a second time too, and nothing that was stopped", () => expect(yearsOf(rows)).toEqual([{ year: 2026, count: 3, text: "2 films, 1 book" }, { year: 2024, count: 1, text: "1 film" }]));
  it("stands in order: newest told, newest begun, last finished, no day last", () => {
    expect(names([...rows].reverse().sort(compareRows))).toEqual(["Pachinko", "Dune", "Amélie", "The Bear", "Heat", "Ulysses", "Emma", "Old one"]);
  });
  it("picks one that was not shown yet, whatever chance says", () => {
    const some = rows.slice(0, 3);
    expect(pickOne(some, [], 0)).toBe(some[0]); expect(pickOne(some, [], 0.999)).toBe(some[2]); expect(pickOne(some, [some[0]?.id ?? "", some[2]?.id ?? ""], 0.5)).toBe(some[1]);
    expect(pickOne(some, some.map((r) => r.id), 0.5)).toBeNull(); expect(pickOne([], [], 0)).toBeNull();
  });
  it("goes out as text that reads well and can be pasted back", () => {
    // A name with a comma or a dash in it goes in quotes where it would be cut there when it is pasted back.
    expect(listText([["Tick, Tick... Boom!", "book"], ["Dune - Part Two", "book"], ["Paris, Texas", "film"], ["Emma", "book"]].map(([name, kind], i) => rowOf(newTitle(`q${i}`, { name, kind }, TODAY), TODAY)), TODAY)).toBe("To watch or read\n“Dune - Part Two”, book\nEmma, book\nParis, Texas, film\n“Tick, Tick... Boom!”, book");
    const text = listText(rows, TODAY);
    expect(text).toBe("To watch or read\nAmélie, film, MUBI, from Ana\nDune, book, Library, from ravi\nPachinko, book, from Ravi\n\nUnder way\nThe Bear, series, Disney+, season 2, episode 4\n\nFinished in 2026\nHeat, film, 12 Mar, Loved it\nUlysses, book, stopped 1 Feb\nEmma, book, 1 Feb\n\nFinished on a day nobody wrote down\nOld one, game");
    expect(understandLines(text.split("\n\nFinished")[0] ?? "", { thisYear: 2026 }).map((l) => l.got)).toEqual([
      { name: "Amélie", kind: "film", where: "MUBI", from: "Ana" }, { name: "Dune", kind: "book", where: "Library", from: "Ravi" }, { name: "Pachinko", kind: "book", from: "Ravi" }, { name: "The Bear", kind: "series", where: "Disney+", season: 2, episode: 4 },
    ]);
  });
});

describe("the last day somebody has it", () => {
  const row = (f: object, day = "2026-12-24") => rowOf(newTitle("t1", { name: "X", ...f }, "2026-12-01"), day);
  it("is one to give back for a thing in the hand, and the day it goes for all else", () => {
    expect(row({ kind: "book", where: "Library", until: "2027-01-03" })).toMatchObject({ hurry: true, line: expect.stringContaining("due back 3 Jan") }); expect(row({ kind: "book", where: "Kindle", until: "2026-12-25" }).line).toContain("until tomorrow"); expect(row({ kind: "film", where: "Netflix", until: "2026-12-24" }).line).toContain("last day today");
    expect(row({ kind: "film", until: "2026-12-20" })).not.toHaveProperty("hurry"); expect(row({ kind: "film", until: "2026-12-20" }).line).toContain("was there until 20 Dec"); expect(row({ kind: "film", until: "2026-10-20" }).line).not.toContain("until"); expect(row({ kind: "book", until: "2026-12-20" })).toMatchObject({ hurry: true, line: expect.stringContaining("was due back 20 Dec") });
    expect(row({ kind: "book", state: "finished", until: "2027-02-20" })).toMatchObject({ back: true }); expect(row({ kind: "film", state: "finished", until: "2027-02-20" })).not.toHaveProperty("back"); expect(() => newTitle("t1", { name: "X", until: "soon" }, "2026-12-01")).toThrow("as a date");
  });
});
