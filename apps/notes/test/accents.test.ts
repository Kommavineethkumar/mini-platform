// A search finds a word whatever its accents, and words in quotation marks as they stand together; links read as their titles.
import { expect, it } from "vitest";
import { asWritten, folded, searchTerms, termsPattern } from "../src/accents";
import { excerptFor, plainLine, previewOf, searchNotes, withAccents, type Note } from "../src/core";
import { foundIn } from "../src/find/found";
import { nearQueries } from "../src/find/near";
import { cardOf } from "../src/cards/model";
import { view } from "../src/core";

const note = (id: string, text: string, more: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...more });
const cafe = note("cafe", "Breakfast\nCafé crème in São Paulo, near the Łódź tram"), wall = note("wall", "Kitchen\nPaint the south wall first"), apart = note("apart", "Garden\nThe wall that faces south");
const ids = (query: string, all = [cafe, wall, apart]) => searchNotes(all, query).map((h) => h.id).sort();

it("finds a word with or without its accents", () => {
  for (const q of ["cafe", "CAFÉ", "creme", "sao paulo", "lodz", "Lódz"]) expect(ids(q)).toEqual(["cafe"]);
  expect(ids("wàll")).toEqual(["apart", "wall"]);
  expect(folded("İstanbul Ærø")).toBe("istanbul æro");
});

it("leaves the marks of other scripts alone", () => {
  const all = [note("ta", "தமிழ் குறிப்பு"), note("hi", "हिन्दी की किताब")];
  expect(folded("தமிழ் हिन्दी")).toBe("தமிழ் हिन्दी");
  expect([ids("தமிழ்", all), ids("किताब", all), ids("கதை", all)]).toEqual([["ta"], ["hi"], []]);
});

it("finds an accent that is stored as a mark of its own, and shows the right piece of the note", () => {
  const apartMarks = note("nfd", `Menu\n${"e\u0301te\u0301 ".repeat(20)}and then cre\u0300me bru\u0302le\u0301e for all`);
  expect(ids("brulee", [apartMarks])).toEqual(["nfd"]);
  expect(excerptFor(apartMarks.text, searchTerms("brulee")).normalize("NFC")).toContain("crème brûlée for all");
  const at = foundIn(apartMarks.text, "creme").matches[0];
  expect(at && apartMarks.text.slice(at.from, at.to).normalize("NFC")).toBe("crème");
});

it("keeps words in quotation marks together, also while the second mark is still to come", () => {
  expect(searchTerms('Paint "south  wall" now')).toEqual(["paint", "south wall", "now"]);
  expect([ids("south wall"), ids('"south wall"'), ids("“South wall”"), ids('"south w')]).toEqual([["apart", "wall"], ["wall"], ["wall"], ["wall"]]);
  // An inch mark, or one mark alone, is only itself.
  expect([searchTerms('5\'10"'), searchTerms('"'), searchTerms('""')]).toEqual([['5\'10"'], ['"'], ['""']]);
  const { matches, at } = foundIn(`${apart.text}\n${wall.text}`, '"south wall"');
  expect([matches.length, at]).toEqual([1, 0]);
  expect(nearQueries('"wall south"', [wall.text, apart.text])).toEqual(["wall south"]);
});

it("marks the found letters as they are written", () => {
  expect("Café, CAFÉ, cafe".split(termsPattern(searchTerms("cafe")) ?? /x/)).toEqual(["", "Café", ", ", "CAFÉ", ", ", "cafe", ""]);
  expect("a.b axb".split(new RegExp(`(${asWritten("a.b")})`, "i"))).toEqual(["", "a.b", " axb"]);
  const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
  expect(JSON.stringify(cardOf({ ...view(note("card", `Card\n${lines}\nthe crème`)) }, "creme").blocks[0])).toContain("the crème");
});

it("adds the listed notes that the host's index cannot name, after its own answer", () => {
  const own = searchNotes([note("plain", "The cafe downstairs")], "cafe");
  const all = [cafe, note("plain", "The cafe downstairs"), note("gone", "Café", { deleted: true, trashedAt: 2 } as Partial<Note>), note("other", "A cafe that was only just made")];
  expect(withAccents(own, all, "cafe", null, 100).map((h) => h.id)).toEqual(["plain", "cafe"]);
  expect(withAccents(own, all, "cafe", "clip", 100)).toBe(own);
  expect(withAccents(own, all, "cafe", null, 1)).toBe(own);
});

it("shows a link to a note by its title, or by the words it was given", () => {
  expect(plainLine("Ask Ana, see [[Budget 2027]] and [[Trip|the trip]].")).toBe("Ask Ana, see Budget 2027 and the trip.");
  expect(previewOf("Plan\n- [[Budget 2027]]\n- [ ] [[Trip]]")).not.toContain("[[");
});
