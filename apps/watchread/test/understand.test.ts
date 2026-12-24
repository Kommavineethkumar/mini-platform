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
