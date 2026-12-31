import { describe, expect, it } from "vitest";
import { understand, understandLines, type Understood } from "../src/understand";

const known = { thisYear: 2026, from: ["Ravi"], where: ["My shelf"] };
const read = (line: string) => understand(line, known);
const all = (table: [string, Understood][]) => expect(table.map(([line]) => [line, read(line)])).toEqual(table);

describe("one line", () => {
  it("takes the kind, who told, the place and the year out of the title", () => all([
    ["Dune book from Ravi", { name: "Dune", kind: "book", from: "Ravi" }],
    ["The Bear series on Disney+", { name: "The Bear", kind: "series", where: "Disney+" }],
    ["Perfect Days, film, 2023", { name: "Perfect Days", kind: "film", year: 2023 }],
    ["Severance, Apple TV+", { name: "Severance", where: "Apple TV+" }],
    ["Dune (2021)", { name: "Dune", year: 2021 }],
    ["Dune 2021 film", { name: "Dune", kind: "film", year: 2021 }],
    ["dune from ravi on netflix", { name: "Dune", from: "Ravi", where: "Netflix" }],
    ["Film: Paris, Texas", { name: "Paris, Texas", kind: "film" }],
    ["Fleabag - series - from the book club", { name: "Fleabag", kind: "series", from: "The book club" }],
    ["Dune, Ravi said", { name: "Dune", from: "Ravi" }],
    ["Girl from Nowhere from my sister", { name: "Girl from Nowhere", from: "My sister" }],
  ]));
  it("knows some places are for one kind, and a maker means a book", () => all([
    ["Hades on Steam", { name: "Hades", kind: "game", where: "Steam" }],
    ["Serial podcast", { name: "Serial", kind: "podcast" }],
    ["Circe from the library", { name: "Circe", kind: "book", where: "Library" }],
    ["Sleep No More at the cinema", { name: "Sleep No More", kind: "film", where: "Cinema" }],
    ["Normal People by Sally Rooney", { name: "Normal People", kind: "book", by: "Sally Rooney" }],
    ["Dune, Frank Herbert, book, 1965", { name: "Dune", kind: "book", by: "Frank Herbert", year: 1965 }],
    ["Pachinko on my shelf", { name: "Pachinko", where: "My shelf" }],
  ]));
  it("takes the name after a title in quotes as who made it, unless it is a place or a kind", () => all([
    ["“The Covenant of Water” - Abraham Verghese", { name: "The Covenant of Water", kind: "book", by: "Abraham Verghese" }],
    ['"Tomorrow, and Tomorrow, and Tomorrow" by Gabrielle Zevin, from Ravi', { name: "Tomorrow, and Tomorrow, and Tomorrow", kind: "book", by: "Gabrielle Zevin", from: "Ravi" }],
    ["“Past Lives” – Celine Song, film, 2023", { name: "Past Lives", kind: "film", by: "Celine Song", year: 2023 }],
    ["“Ted Lasso” - Apple TV+", { name: "Ted Lasso", where: "Apple TV+" }],
    ["“Tick, Tick... Boom!”, book", { name: "Tick, Tick... Boom!", kind: "book" }],
    ["\"Dune - Part Two\", book, by Jo March, 2020", { name: "Dune - Part Two", kind: "book", by: "Jo March", year: 2020 }],
    ["“Fleabag” - Series", { name: "Fleabag", kind: "series" }],
  ]));
  it("reads how long it takes and the season somebody is at", () => all([
    ["Past Lives film, 105 min", { name: "Past Lives", kind: "film", length: "evening" }],
    ["Inside, 55 min", { name: "Inside", length: "short" }],
    ["Satantango, film, 7 h 19", { name: "Satantango", kind: "film", length: "long" }],
    ["The Bear season 3", { name: "The Bear", kind: "series", season: 3 }],
    ["Severance S2E4 on Apple TV", { name: "Severance", kind: "series", season: 2, episode: 4, where: "Apple TV+" }],
  ]));
  it("keeps what is left over as a note, and links out of the title", () => all([
    ["Dune, book, great worldbuilding, from Ravi", { name: "Dune", kind: "book", from: "Ravi", notes: "great worldbuilding" }],
    ["Silo season 2 on Apple TV+, great sets, from Dad", { name: "Silo", kind: "series", season: 2, where: "Apple TV+", from: "Dad", notes: "great sets" }],
    ["Dune film https://example.com/dune", { name: "Dune", kind: "film", notes: "https://example.com/dune" }],
  ]));
  it("finds the title in a link that holds it, and keeps the link", () => {
    const found = (link: string) => { const { notes, ...rest } = read(link); expect(notes, link).toContain("https://"); return rest; };
    for (const [link, want] of [
      ["https://letterboxd.com/ana_k/film/heat-1995/", { name: "Heat", kind: "film", year: 1995 }],
      ["https://www.rottentomatoes.com/m/1000617-alien", { name: "Alien", kind: "film" }], ["https://www.rottentomatoes.com/m/2012", { name: "2012", kind: "film" }],
      ["https://letterboxd.com/film/perfect-days-2023/", { name: "Perfect Days", kind: "film", year: 2023 }],
      ["https://letterboxd.com/film/blade-runner-2049/", { name: "Blade Runner 2049", kind: "film" }],
      ["https://www.goodreads.com/book/show/50202953-piranesi", { name: "Piranesi", kind: "book" }],
      ["https://www.goodreads.com/en/book/show/77566.Hyperion?from_search=true", { name: "Hyperion", kind: "book" }],
      ["https://www.rottentomatoes.com/tv/the_bear", { name: "The Bear", kind: "series" }],
      ["https://www.themoviedb.org/movie/120-the-lord-of-the-rings-the-fellowship-of-the-ring", { name: "The Lord of the Rings the Fellowship of the Ring", kind: "film" }],
      ["https://www.justwatch.com/in/movie/kantara", { name: "Kantara", kind: "film" }],
      ["https://store.steampowered.com/app/1145360/Hades/", { name: "Hades", kind: "game" }],
      ["https://en.wikipedia.org/wiki/Dune_(novel)", { name: "Dune", kind: "book" }],
      ["https://en.wikipedia.org/wiki/Dune_(2021_film)", { name: "Dune", kind: "film", year: 2021 }],
      ["https://letterboxd.com/film/past-lives/ from Ravi", { name: "Past Lives", kind: "film", from: "Ravi" }],
    ] as const) expect(found(link), link).toEqual(want);
    // A number says nothing, and a title that was typed is the title.
    for (const link of ["https://www.imdb.com/title/tt1375666/", "https://en.wikipedia.org/wiki/File:Dune.jpg", "https://www.netflix.com/title/80100172"]) expect(read(link).name).toBe(link);
    expect(read("From Russia with Love https://letterboxd.com/film/from-russia-with-love/").name).toBe("From Russia with Love");
    expect(read("Dune part one https://letterboxd.com/film/dune-2021/").name).toBe("Dune part one");
  });
  it("leaves titles alone that only look like facts", () => {
    for (const title of ["Letters from Iwo Jima", "Murder on the Orient Express", "Stand by Me", "The Truman Show", "Wonder Woman 1984", "Blade Runner 2049", "The Good, the Bad and the Ugly", "Eat, Pray, Love", "1917", "Film", "Notes from Underground", "Attack on Titan",
      "In the Mood for Love", "Squid Game", "The Lego Movie", "Once Upon a Time in Hollywood", "127 Hours", "Far from the Madding Crowd", "2001: A Space Odyssey"]) expect(read(title), title).toEqual({ name: title });
    for (const [line, name] of [["Letters from Iwo Jima film", "Letters from Iwo Jima"], ["Murder on the Orient Express book from the library", "Murder on the Orient Express"], ["Blade Runner 2049 film", "Blade Runner 2049"], ["Man on Fire film on DVD", "Man on Fire"], ["The Lion, the Witch and the Wardrobe, book", "The Lion, the Witch and the Wardrobe"]] as const) expect(read(line).name).toBe(name);
  });
  it("takes list marks and quotation marks away", () => {
    expect(read("- [ ] Past Lives").name).toBe("Past Lives");
    expect(read("12. “Tomorrow, and Tomorrow, and Tomorrow” book")).toEqual({ name: "Tomorrow, and Tomorrow, and Tomorrow", kind: "book" });
  });
  it("answers something for anything", () => { for (const junk of ["", " ", ",,,", "from", "on", "()", "((((", "from Ravi", "a".repeat(5000), "- - -"]) expect(typeof read(junk).name).toBe("string"); });
});

describe("many lines", () => {
  const lines = (text: string) => understandLines(text, known).map((l) => l.got);
  it("reads one title on each, under headings that say the kind or who told", () => {
    expect(lines("Films to watch:\nParis, Texas\n\nTampopo, 1985\nBooks\nStoner\nThe Bear series\nFrom Ravi:\nDune")).toEqual([
      { name: "Paris, Texas", kind: "film" }, { name: "Tampopo", kind: "film", year: 1985 }, { name: "Stoner", kind: "book" }, { name: "The Bear", kind: "series" }, { name: "Dune", from: "Ravi" },
    ]);
  });
  it("a single line is a title, whatever it says", () => expect(lines("Books")).toEqual([{ name: "Books" }]));
  it("is quick with a long list", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `Title number ${i}, film, 1999, on Netflix, from Ravi`).join("\n"), from = performance.now();
    expect(lines(text)).toHaveLength(2000);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});

it("reads the day something comes out, also without its year, and leaves “out” in a title", () => {
  const at = (line: string) => understand(line, { ...known, thisYear: 2026, today: "2026-12-24" });
  expect(at("Dune Three film, out 18 Dec 2027")).toMatchObject({ name: "Dune Three", kind: "film", out: "2027-12-18" });
  expect(at("Hamnet film comes out on 9 Jan")).toMatchObject({ name: "Hamnet", kind: "film", out: "2027-01-09" }); expect(at("Emma book, released 2026-03-01")).toMatchObject({ name: "Emma", out: "2026-03-01" });
  expect(at("Get Out, film, 2017")).toMatchObject({ name: "Get Out", year: 2017 }); expect(at("Get Out").name).toBe("Get Out"); expect(at("Inside Out 2").name).toBe("Inside Out 2"); expect(at("Out of Africa film").name).toBe("Out of Africa"); expect(at("Far Out 3 film").out).toBeUndefined();
});

it("reads a list from a word with a mark, and leaves a number in the title", () => {
  const at = (line: string) => understand(line, { ...known, lists: ["Book club"] });
  expect(at("Dune book from Ravi #bookclub")).toEqual({ name: "Dune", kind: "book", from: "Ravi", lists: ["Book club"] }); expect(at("Heat film #date_night")).toMatchObject({ kind: "film", lists: ["Date night"] });
  expect(at("Dune #2 book").lists).toBeUndefined(); expect(at("https://example.org/a#part Heat").lists).toBeUndefined();
});

describe("a last day", () => {
  const on = (l: string) => { const { name, until, where } = understand(l, { thisYear: 2026, today: "2026-12-24" }); return [name, until, where]; };
  it("is read from the words people use for a day that is near, and 29 February from the next year that has one", () => {
    // 24 December 2026 is a Thursday.
    for (const [line, day] of [["Dune until tomorrow", "2026-12-25"], ["Dune due today", "2026-12-24"], ["Dune until Friday", "2026-12-25"], ["Dune due back Thursday", "2026-12-31"], ["Dune due in 3 weeks", "2027-01-14"], ["Dune leaves in 10 days", "2027-01-03"], ["Dune until 29 Feb", "2028-02-29"]] as const) expect(on(line)).toEqual(["Dune", day, undefined]);
    expect(understand("Dune film out tomorrow", { thisYear: 2026, today: "2026-12-31" })).toMatchObject({ name: "Dune", out: "2027-01-01" });
    for (const title of ["The Day After Tomorrow", "Get Out", "Freaky Friday", "In 3 Days"]) expect(understand(title, { thisYear: 2026, today: "2026-12-24" }).name).toBe(title);
  });
  it("is read from the end or between commas, and a title that begins like one stays", () => {
    expect(on("Dune book, library, due back 9 Jan")).toEqual(["Dune", "2027-01-09", "Library"]); expect(on("Heat film on Netflix leaves 31 Dec")).toEqual(["Heat", "2026-12-31", "Netflix"]); expect(on("Emma until 2027-02-01")).toEqual(["Emma", "2027-02-01", undefined]);
    for (const l of ["Until Dawn", "Wait Until Dark", "Till", "Due Date", "Falling Leaves"]) expect(on(l)).toEqual([l, undefined, undefined]);
  });
});
