import { describe, expect, it } from "vitest";
import { endedIn, listCsv, type ListRead, parseCsv, readList, type Said } from "../src/listFile";
import { rowOf } from "../src/rows";
import { newTitle, type TitleFields } from "../src/title";

const TODAY = "2026-12-24";
const read = (text: string, name = "list.csv", said: Said = {}): ListRead => { const r = readList(text, name, said, TODAY); if ("help" in r) throw new Error(r.help); return r; };

describe("CSV", () => {
  it("reads quotes, line breaks, any line end and other separators", () => {
    expect(parseCsv('\ufeffa,b\r\n"x, ""y""","1\n2"\r\n\r\nlast,')).toEqual({ rows: [["a", "b"], ['x, "y"', "1\n2"], ["last", ""]], lines: [1, 2, 5] });
    expect(parseCsv("a;b\r1;2").rows).toEqual([["a", "b"], ["1", "2"]]); expect(parseCsv("a\tb\n1\t2").rows).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv('a,b\n1,2\n"open,3\n4,5')).toEqual({ rows: [["a", "b"], ["1", "2"]], lines: [1, 2], unclosedAt: 3 });
    expect(parseCsv("").rows).toEqual([]);
  });
});

describe("Goodreads", () => {
  const HEAD = "Book Id,Title,Author,ISBN,My Rating,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Exclusive Shelf,My Review";
  it("brings the shelf, the days, the stars as words and the review", () => {
    const r = read(`${HEAD}
1,"Dune (Dune, #1)",Frank Herbert,"=""0441013597""",5,658,2019,1965,2021/05/02,2020/12/01,,read,"Slow,<br/>then <b>great</b>"
2,Circe,Madeline Miller,,3,393,2018,2018,2024/02/11,2023/01/02,,read,
3,The Secret History,Donna Tartt,,0,559,1992,,,2024/08/01,to-read,to-read,
4,Middlemarch,George Eliot,,0,904,1871,1871,,2019/01/01,,currently-reading,
5,Ulysses,James Joyce,,1,783,1922,1922,,2022/02/02,dnf,dnf,
6,Owned one,A,,0,1,2000,2000,,2022/02/02,,owned,`, "goodreads_library_export.csv");
    expect(r).toMatchObject({ source: "Goodreads", kind: "book", asks: { kind: false, state: false }, left: [] });
    expect(r.items).toEqual([
      { name: "Dune (Dune, #1)", kind: "book", by: "Frank Herbert", year: 1965, pages: 658, state: "finished", added: "2020-12-01", ended: "2021-05-02", verdict: "loved", notes: "Slow,\nthen great" },
      { name: "Circe", kind: "book", by: "Madeline Miller", year: 2018, pages: 393, state: "finished", added: "2023-01-02", ended: "2024-02-11", verdict: "fine" },
      { name: "The Secret History", kind: "book", by: "Donna Tartt", pages: 559, state: "waiting", added: "2024-08-01" },
      { name: "Middlemarch", kind: "book", by: "George Eliot", year: 1871, pages: 904, state: "underway", added: "2019-01-01" },
      { name: "Ulysses", kind: "book", by: "James Joyce", year: 1922, pages: 783, state: "finished", stopped: true, added: "2022-02-02", verdict: "notForMe" },
      { name: "Owned one", kind: "book", by: "A", year: 2000, pages: 1, state: "waiting", added: "2022-02-02" },
    ]);
    expect(r.notes).toEqual(["Stars become words: 4 and 5 are “Loved it”, 3 is “Fine”, fewer is “Not for me”.", "1 title is on a shelf called “owned”, so it goes to “To watch or read”."]);
  });
  it("says which rows could not be read", () => expect(read(`${HEAD}\n7,,Nobody,,0,,,,,,,read,\n8,Emma,Jane Austen,,0,,,,,,,read,`).left).toEqual([{ line: 2, text: "7, Nobody, 0, read", why: "It has no title" }]));
});

describe("Letterboxd", () => {
  it("joins the rows of a diary: the last time counts, the others were before", () => {
    const r = read("Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-01-03,Heat,1995,https://boxd.it/1,3,,,2024-01-02\n2025-06-01,Heat,1995,https://boxd.it/2,4.5,Yes,,2025-05-31\n2025-06-01,Dune,1984,https://boxd.it/3,,,,2025-05-30\n2025-06-01,Dune,2021,https://boxd.it/4,2,,,2025-05-29", "diary.csv");
    expect(r).toMatchObject({ source: "Letterboxd", kind: "film", asks: { kind: false, state: false } });
    expect(r.items.map((g) => [g.name, g.year, g.ended, g.verdict, g.before])).toEqual([["Heat", 1995, "2025-05-31", "loved", ["2024-01-02"]], ["Dune", 1984, "2025-05-30", undefined, undefined], ["Dune", 2021, "2025-05-29", "notForMe", undefined]]);
    expect(r.notes[0]).toBe("1 row names a title that is already in this file, so each title is added once.");
  });
  it("tells the watchlist from what was watched by the file's name, and lets the person say", () => {
    const text = "Date,Name,Year,Letterboxd URI\n2024-01-02,Heat,1995,https://boxd.it/1";
    expect(read(text, "watchlist.csv")).toMatchObject({ asks: { state: true }, state: "waiting", items: [{ name: "Heat", state: "waiting", added: "2024-01-02" }] });
    expect(read(text, "watched.csv")).toMatchObject({ state: "finished", items: [{ state: "finished" }] });
    expect(read(text, "watched.csv", { state: "waiting" }).items[0]?.state).toBe("waiting");
  });
});

describe("any other table", () => {
  it("asks for the kind when no column says it, and guesses from the file's name", () => {
    expect(read("Name\nHeat\nTampopo", "films.csv")).toMatchObject({ source: "other", asks: { kind: true, state: true }, kind: "film", items: [{ name: "Heat", kind: "film" }, { name: "Tampopo" }] });
    expect(read("Name\nCatan", "x.csv", { kind: "game" }).items).toEqual([{ name: "Catan", kind: "game", state: "waiting" }]);
  });
  it("reads kinds in other words, ratings out of ten, and leaves a kind it does not know", () => {
    const r = read("Title,Title Type,Your Rating,Year\nHeat,Movie,9,1995\nThe Wire,TV Series,6,2002\nHamilton,Concert,8,2020");
    expect(r.items.map((g) => [g.kind, g.verdict])).toEqual([["film", "loved"], ["series", "fine"]]);
    expect(r.left).toEqual([{ line: 4, text: "Hamilton", why: "Its kind, Concert, is not a film, series, book, podcast or game" }]);
  });
  it("leaves a day empty that can be read two ways or has not come, and says so", () => {
    const r = read("Title,Date Watched\nA,03/12/2025\nB,2025-12-25\nC,2031-01-01");
    expect(r.items.map((g) => g.ended)).toEqual([undefined, "2025-12-25", undefined]); expect(r.notes).toContain("2 days could not be read for certain and are left empty.");
    expect(r.unsure).toEqual({ text: "03/12/2025" });
  });
  it("reads such a day as the other days in the file are written, else as the person says", () => {
    const days = (text: string, dayFirst?: boolean) => read(`Title,Date Watched\n${text}`, "x.csv", dayFirst === undefined ? {} : { dayFirst });
    for (const said of [undefined, false]) expect(days("A,03/12/2025\nB,25/12/2025", said)).toMatchObject({ items: [{ ended: "2025-12-03" }, { ended: "2025-12-25" }], notes: [] });
    expect(days("A,3/12/25\nB,12/25/2025", true).items.map((g) => g.ended)).toEqual(["2025-03-12", "2025-12-25"]);
    expect(days("A,03/12/2025\nB,25/12/2025").unsure).toBeUndefined();
    expect(days("A,03/12/2025", true)).toMatchObject({ items: [{ ended: "2025-12-03" }], unsure: { text: "03/12/2025", dayFirst: true }, notes: [] });
    expect(days("A,03/12/2025", false).items[0]?.ended).toBe("2025-03-12");
  });
  it("says what is wrong with a file that is no list", () => {
    const help = (text: string) => { const r = readList(text, "x.csv", {}, TODAY); return "help" in r ? r.help : ""; };
    expect(help("")).toBe("This file is empty."); expect(help("a,b\n1,2")).toContain("no column named Title or Name"); expect(help("Title,Year")).toContain("no titles under them"); expect(help(`Title,Year\n${"x,1\n".repeat(5001)}`)).toContain("up to 5000 titles");
    expect(read('Title,Year\nHeat,1995\n"open,3').notes).toContain("The file could be read only up to row 3: a quotation mark there never closes.");
  });
});

describe("a list that is exported again", () => {
  it("knows what was finished since, and leaves alone what is finished here, not out yet, or begun once more after it", () => {
    const row = (f: TitleFields, i: number) => rowOf(newTitle(`t${i}`, { kind: "book", ...f }, TODAY), TODAY);
    const rows = [{ name: "Dune" }, { name: "Circe", state: "underway", began: "2026-12-01", before: ["2024-02-29"] }, { name: "Emma", state: "finished", ended: "2020-01-01" }, { name: "Soon", out: "2027-02-01" }, { name: "Ulysses", state: "underway" }].map(row);
    const items = [["Dune", "2025-12-31"], ["Circe", "2024-02-29"], ["Emma", "2026-01-01"], ["Soon", "2026-01-01"], ["Ulysses", ""]].map(([name = "", ended]) => ({ name, kind: "book" as const, state: "finished" as const, ...(ended ? { ended } : { stopped: true as const }) }));
    expect(endedIn(rows, items)).toEqual([{ id: "t0", name: "Dune", fields: { state: "finished", ended: "2025-12-31" } }, { id: "t4", name: "Ulysses", fields: { state: "finished", stopped: true } }]);
    expect(endedIn(rows, [{ name: "Dune", kind: "book", state: "waiting" }])).toEqual([]);
  });
});

describe("its own file", () => {
  it("comes back as it went out", () => {
    const all: TitleFields[] = [
      { name: "=Dune, \"the book\"", kind: "book", by: "Frank Herbert", from: "Ravi", where: "Library", year: 1965, length: "long", state: "underway", page: 143, pages: 412, began: "2026-11-20", notes: "line one\nline two" },
      { name: "The Bear", kind: "series", season: 2, episode: 4, state: "underway", began: "2026-12-03" }, { name: "Heat", kind: "film", state: "finished", ended: "2026-03-12", verdict: "loved", before: ["2024-05-05"] },
      { name: "Ulysses", kind: "book", state: "finished", ended: "2026-02-01", stopped: true, chapter: 3 }, { name: "-Serial", kind: "podcast", length: "short" },
    ];
    const titles = all.map((f, i) => newTitle(`t${i}`, { ...f, added: "2026-01-01" }, TODAY)), r = read(listCsv(titles.map((t) => rowOf(t, TODAY))), "Watch and read.csv");
    expect(r).toMatchObject({ source: "own", left: [], notes: [], asks: { kind: false, state: false } });
    expect(r.items.map((g, i) => newTitle(`t${i}`, g, TODAY))).toEqual(titles);
  });
  it("keeps every day when a spreadsheet saved it again with its own dates", () => {
    const all: TitleFields[] = [{ name: "Heat", kind: "film", state: "finished", began: "2026-12-01", ended: "2026-12-03", before: ["2024-02-29"] }, { name: "Dune", kind: "book", until: "2027-01-05", out: "2026-11-20" }];
    const titles = all.map((f, i) => newTitle(`t${i}`, { ...f, added: "2026-01-02" }, TODAY)), csv = listCsv(titles.map((t) => rowOf(t, TODAY))).replace(/(\d{4})-(\d\d)-(\d\d)/g, (_d, y, m, d) => `${+m}/${+d}/${y}`), r = read(csv);
    expect(csv).toContain("12/3/2026"); expect(r.notes).toEqual([]); expect(r.items.map((g, i) => newTitle(`t${i}`, g, TODAY))).toEqual(titles);
  });
  it("keeps lists as they are named, marks in the notes, a thick book and a day far ahead", () => {
    const all: TitleFields[] = [
      { name: "One", kind: "film", lists: ["book club", "Wishlist", "to-read", "Read; again", "A\\B"], notes: "a <3 b, c > d\n<b>not</b> a page<br>" },
      { name: "Two", kind: "book", state: "underway", began: "2026-12-01", page: 12_345, pages: 40_000 },
      { name: "Three", kind: "film", year: 2044, out: "2044-03-01", until: "2045-01-01" },
    ];
    const titles = all.map((f, i) => newTitle(`t${i}`, { ...f, added: "2026-01-01" }, TODAY)), r = read(listCsv(titles.map((t) => rowOf(t, TODAY))), "Watch and read.csv");
    expect(r.notes).toEqual([]); expect(r.items.map((g, i) => newTitle(`t${i}`, g, TODAY))).toEqual(titles);
    // A file from before, with nothing to mark in a name.
    expect(read("\ufeffTitle,Kind,List,By,Told by,Where,Year,Lists\r\nHeat,film,Finished,,,,,Book club; Halloween\r\n").items[0]?.lists).toEqual(["Book club", "Halloween"]);
  });
  it("brings back what was up next, in its order", () => {
    const titles = [["A", 1_766_000_000_500], ["B", 0], ["C", 1_766_000_000_100], ["D", 3]].map(([name, next], i) => newTitle(`t${i}`, { name, next }, TODAY)), r = read(listCsv(titles.map((t) => rowOf(t, TODAY))));
    expect(r.items.map((g) => [g.name, g.next])).toEqual([["A", 3], ["B", undefined], ["C", 2], ["D", 1]]);
  });
});
