// @vitest-environment happy-dom
// Highlights from books read into notes: made-up files in the shape a Kindle and Readwise write them, from memory of theirs.
import { describe, expect, it } from "vitest";
import { MAX_TEXT } from "../src/core";
import { isClippings, readClippings, readReadwise } from "../src/bring/highlights";
import { addWords, planImport, prepare } from "../src/bring/plan";
import { readNotes } from "../src/bring/read";

const entry = (book: string, about: string, words = "") => `${book}\r\n- ${about}\r\n\r\n${words}\r\n==========\r\n`;
const DATE = "Added on Sunday, 5 January 2025 10:11:12";
const CLIPPINGS = `\ufeff${[
  entry("The Sea (Lee, Ann)", `Your Highlight on page 3 | Location 40-41 | ${DATE}`, "Waves do not # wait."),
  entry("The Sea (Lee, Ann)", `Your Note on page 3 | Location 41 | ${DATE}`, "Quote this"),
  entry("Gardens (2nd edition)", `Your Highlight on Location 9-10 | ${DATE}`, "Dig"),
  entry("The Sea (Lee, Ann)", `Your Bookmark on page 7 | Location 90 | ${DATE}`),
  entry("Gardens (2nd edition)", `Your Highlight on Location 9-12 | ${DATE}`, "Dig deep, and wait."),
  entry("El mar (Ana Ruiz)", "Tu subrayado en la página 5 | posición 60-61 | Añadido el domingo, 5 de enero de 2025 10:11:12", "Las olas"),
].join("")}`;
const file = (name: string, text: string) => ({ file: new File([text], name, { lastModified: 1_736_000_000_000 }), path: name });

describe("a Kindle's clippings", () => {
  it("become one note for each book, with where each passage stands and the person's own words", async () => {
    const r = await readNotes([file("My Clippings.txt", CLIPPINGS)]);
    expect(r.tool).toBe("kindle");
    const { notes } = prepare(r, true);
    expect(notes.map((n) => n.note.text)).toEqual([
      "# The Sea\n\nLee, Ann\n\n> Waves do not # wait.\n>\n> — page 3, location 40-41\n\nQuote this",
      "# Gardens\n\n2nd edition\n\n> Dig deep, and wait.\n>\n> — location 9-12",
      "# El mar\n\nAna Ruiz\n\n> Las olas\n>\n> — página 5, posición 60-61",
    ]);
    expect(addWords(planImport(notes, new Set(), false), r.tool)).toBe("3 notes from Kindle to add.");
  });
  it("are told from a text that only has a line of equals signs", async () => {
    expect(isClippings("A title\n==========\nSome words\n")).toBe(false);
    expect((await readNotes([file("a.txt", "A title\n==========\nSome words\n")])).tool).toBe("files");
    const only = await readNotes([file("My Clippings.txt", entry("The Sea (Lee)", `Your Bookmark on page 7 | ${DATE}`))]);
    expect(only.left).toEqual([{ name: "My Clippings.txt", reason: "There are no highlights in it" }]);
  });
  it("make parts of a book too long for one note, and stand anything", () => {
    const many = Array.from({ length: 300 }, (_, i) => entry("Long (A)", `Your Highlight on page ${i} | ${DATE}`, `${i} ${"word ".repeat(400)}`)).join(""), { books } = readClippings(many);
    expect(books.map((b) => b.title)).toEqual(["Long", "Long (part 2)", "Long (part 3)", "Long (part 4)"].slice(0, books.length));
    expect(books.length).toBeGreaterThan(1);
    for (const b of books) expect(b.text.length).toBeLessThanOrEqual(MAX_TEXT);
    expect(readClippings("==========\n-\n==========\n\n\n-|\n==========").books).toEqual([]);
    expect(readClippings(entry("__proto__", `Your Highlight on page 1 | ${DATE}`, "<script>x</script>")).books[0]?.text).toContain("> <script>x</script>");
  });
});

describe("Readwise", () => {
  const HEAD = "Highlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags";
  it("becomes one note for each book", async () => {
    const r = await readNotes([file("readwise-data.csv", `${HEAD}\n"Waves, and\nwind",The Sea,Ann Lee,,Mine,yellow,,page,3,2025-01-05 10:11:12+00:00,\nDig,Gardens,,,,,,order,1,,\n'=1+1,The Sea,Ann Lee,,,,,location,90,2025-01-06 10:00:00+00:00,\n`)]);
    expect(r.tool).toBe("readwise");
    const { notes } = prepare(r, true);
    expect(notes.map((n) => n.note.text)).toEqual(["# The Sea\n\nAnn Lee\n\n> Waves, and\n> wind\n>\n> — page 3\n\nMine\n\n> =1+1\n>\n> — location 90", "# Gardens\n\n> Dig"]);
    expect(notes[0]?.note.updatedAt).toBe(Date.parse("2025-01-06T10:00:00Z"));
  });
  it("leaves another table alone", async () => {
    expect(readReadwise("Name,Highlight\nA,yes\n")).toBeNull();
    expect((await readNotes([file("a.csv", "Name,Price\nA,1\n")])).left[0]?.reason).toBe("Notes can bring in a table only from a Notion or Readwise export");
  });
});
