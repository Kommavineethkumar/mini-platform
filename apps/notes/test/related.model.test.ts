// "Notes that belong together" (labs): which notes are clearly related, what they are said to share, and the link at the end.
import { describe, expect, it } from "vitest";
import { extractTags, extractWikiLinks, titleOf } from "../src/core";
import { digestOf, linkAtEnd, relatedTo, whyWords, type Known } from "../src/related/model";

const know = (id: string, text: string, updatedAt = 1): Known => ({ id, updatedAt, digest: digestOf({ title: titleOf(text), text, tags: extractTags(text), links: extractWikiLinks(text) }) });
const LIBRARY = [
  know("tiles", "# Tile supplier\n\nThe supplier we met in Lisbon can send forty square metres by ship.\nAsk about the blue glaze."),
  know("trip", "# Lisbon trip\n\nTwo days in Lisbon. See the supplier on Tuesday, then the tile museum."),
  know("budget", "# Studio budget\n\nRent, power and paint, month by month. Maya keeps the sheet."),
  know("launch", "# Launch checklist\n\n- [ ] Book the photographer\n- [ ] Draft the invitation\n\nMaya and Theo decide. #launch"),
  know("letter", "# Letter to neighbours\n\nTheo writes it, Maya reads it. The photographer comes at noon. #launch"),
  know("books", "# Books to read\n\nThe one about gardens, and the one about bridges."),
  know("garden", "# Garden\n\nWater the beds. Order seeds. Ask Maya for the key."),
  know("menu", "# Supper menu\n\nSoup, bread, plums. Theo cooks."),
];
const near = (id: string, all = LIBRARY) => { const k = all.find((n) => n.id === id); if (!k) throw new Error(id); return relatedTo(id, k.digest, all); };

describe("what belongs together", () => {
  it("suggests notes that share the unusual words they are about, and says which", () => {
    expect(near("tiles")).toEqual([{ id: "trip", title: "Lisbon trip", why: expect.stringMatching(/^Both mention: /) }]);
    expect(near("tiles")[0]?.why.split(": ")[1]?.split(", ").sort()).toEqual(["Lisbon", "Tile", "supplier"].sort());
    expect(near("trip").map((r) => r.id)).toEqual(["tiles"]);
  });
  it("suggests nothing for common words, one shared word, or the names of the people in most notes", () => {
    for (const id of ["budget", "books", "garden", "menu"]) expect(near(id)).toEqual([]);
    expect(relatedTo("x", know("x", "# Weekly meeting\n\nNotes and action items for the week. What we should do next and who will take each thing.").digest, LIBRARY)).toEqual([]);
    expect(relatedTo("x", know("x", "").digest, LIBRARY)).toEqual([]);
  });
  it("the same two people in two notes are not enough", () => {
    const all = [know("a", "# Paint\n\nWhite for the hall, says Priya to Omar."), know("b", "# Stairs\n\nThe rail is loose, so Omar asks Priya."), ...LIBRARY];
    expect(near("a", all)).toEqual([]);
  });
  it("a shared tag needs a shared word beside it", () => {
    expect(near("launch")).toEqual([{ id: "letter", title: "Letter to neighbours", why: "Both tagged #launch and mention: photographer" }]);
    const others = [...LIBRARY.filter((n) => n.id !== "letter"), know("price", "# Prices\n\nTen each. #launch")];
    expect(near("launch", others)).toEqual([]);
  });
  it("leaves out what is linked either way, copies of the title, and titles a link cannot say", () => {
    const swap = (id: string, text: string) => LIBRARY.map((n) => (n.id === id ? know(id, text) : n));
    const trip = "# Lisbon trip\n\nTwo days in Lisbon. See the supplier on Tuesday, then the tile museum.";
    expect(near("tiles", swap("trip", `${trip} [[Tile supplier]]`))).toEqual([]);
    expect(near("trip", swap("trip", `${trip}\n[[tile supplier]]`))).toEqual([]);
    expect(near("tiles", swap("trip", trip.replace("Lisbon trip", "Lisbon [trip]")))).toEqual([]);
    expect(near("tiles", swap("trip", trip.replace("Lisbon trip", "Tile supplier")))).toEqual([]);
    expect(near("tiles", [...LIBRARY, know("trip2", trip)])).toEqual([]);
  });
  it("does not read code or addresses, and takes one word in its forms as one", () => {
    const d = know("x", "# Oven\n\nThe suppliers' list, a supplier. https://example.com/walnut\n\n```\nwalnut\n```\n`chestnut` [hazel](https://example.com/oak)\n").digest;
    expect([...d.words.keys()].sort()).toEqual(["hazel", "oven", "supplier"]);
    expect(d.words.get("supplier")).toEqual({ shown: "suppliers", strong: true, about: true });
  });
  it("reads what a kept passage says and what its source is called, not where the file is", () => {
    const d = know("x", "# Lease\n\n> The deposit is due.\n>\n> — Source: Tenancy rules · scans/Old rules.pdf, page 3 · via Reader\n\n| Source | Rent |\n| --- | --- |\n| [Flat](<scans/Old flat.pdf>) | 700 |\n").digest;
    expect([...d.words.keys()].sort()).toEqual(["deposit", "flat", "lease", "rent", "rule", "tenancy"]);
  });
  it("shows no more than three, and is quick in a large library", () => {
    const many = [...LIBRARY, ...Array.from({ length: 6 }, (_, i) => know(`t${i}`, `# Lisbon tile ${i}\n\nThe supplier in Lisbon, once more.`, i))];
    expect(near("tiles", [...many, ...Array.from({ length: 40 }, (_, i) => know(`f${i}`, `# Plain ${i}\n\nSoup.`))]).length).toBe(3);
    const filler = Array.from({ length: 2000 }, (_, i) => know(`g${i}`, `# Page ${i}\n\n${Array.from({ length: 60 }, (_, j) => `word${String.fromCharCode(97 + ((i * 7 + j) % 26))}${String.fromCharCode(97 + (j % 26))}`).join(" ")}`));
    const t0 = performance.now(); near("tiles", [...LIBRARY, ...filler]);
    expect(performance.now() - t0).toBeLessThan(150);
  });
});

describe("the words and the link", () => {
  it("says what is shared in plain words", () => {
    expect(whyWords(["supplier", "Lisbon", "tile", "glaze"], [])).toBe("Both mention: supplier, Lisbon, tile");
    expect(whyWords([], ["launch", "studio"])).toBe("Both tagged #launch #studio");
  });
  it("adds the link at the end: on its own line, or beside the links there", () => {
    const put = (text: string) => { const e = linkAtEnd(text, "Trip"); return text.slice(0, e.from) + e.insert + text.slice(e.to); };
    expect(put("Words.\n")).toBe("Words.\n\n[[Trip]]");
    expect(put("Words.\n\n[[One]] [[Two]]\n")).toBe("Words.\n\n[[One]] [[Two]] [[Trip]]");
    expect(put("See [[One]]")).toBe("See [[One]]\n\n[[Trip]]");
    expect(put("")).toBe("[[Trip]]");
  });
});
