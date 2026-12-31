// The same word can be stored with its accent in one character or in two: a Mac names the files in a ZIP the second way. A title, a
// link and a tag mean the same either way.
import { describe, expect, it } from "vitest";
import { readNotes } from "../src/bring/read";
import { prepare } from "../src/bring/plan";
import { buildLibrary, readNote, relink } from "../src/connections/model";
import { backlinksFor, extractTags, extractWikiLinks, findNoteByTitle, hasTag, tagCounts, type Note } from "../src/core";
import { rewrite, tagRows, entryOf } from "../src/tags/model";
import { listsOf } from "../src/lists/model";
import { file } from "./bring.files";

const ONE = "Caf\u00e9", TWO = "Cafe\u0301";
const note = (id: string, text: string): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1 });

describe("an accent stored in one piece or in two", () => {
  it("leads a link to its note, both ways", () => {
    const cafe = note("n_c", `# ${TWO} notes`), from = note("n_f", `See [[${ONE} notes]] and [[${TWO} notes]].`), notes = [cafe, from];
    expect(findNoteByTitle(notes, `${ONE} notes`)?.id).toBe("n_c");
    expect(extractWikiLinks(from.text)).toHaveLength(1);
    expect(backlinksFor(cafe, notes).map((n) => n.id)).toEqual(["n_f"]);
    const lib = buildLibrary(notes.map(readNote));
    expect([lib.missing.length, lib.into.get("n_c")?.length]).toEqual([0, 1]);
    expect(relink(from.text, lib.byId.get("n_c")?.key ?? "", "Bar")).toBe("See [[Bar]] and [[Bar]].");
  });
  it("is one tag, and is renamed as one", () => {
    const a = note("n_a", `x #${ONE}`), b = note("n_b", `y #${TWO}/menu #${TWO}`);
    expect(tagCounts([a, b])[0]).toMatchObject({ tag: "caf\u00e9", count: 2 });
    expect([hasTag(b, ONE), hasTag(a, TWO), extractTags(`#${ONE} #${TWO}`).length]).toEqual([true, true, 1]);
    expect(tagRows(new Map([a, b].map((n) => [n.id, entryOf(n)]))).map((r) => [r.tag, r.count])).toEqual([["caf\u00e9", 2], ["caf\u00e9/menu", 1]]);
    expect([a, b].map((n) => rewrite(n.text, { kind: "rename", from: "caf\u00e9", to: "bar", under: true })?.text)).toEqual(["x #bar", "y #bar/menu #bar"]);
  });
  it("is found by a list that was kept with it the other way", () => {
    expect(listsOf({ lists: [{ id: "l", name: "Coffee", at: 1, query: "", tags: [`caf${"e\u0301"}`] }] })[0]?.tags).toEqual(["caf\u00e9"]);
  });
  it("keeps the links of a folder that a Mac packed", async () => {
    const r = await readNotes([file(`${TWO}.md`, "coffee"), file("Trip.md", `[[${ONE}]] and [there](${ONE}.md) and [so](${encodeURI(ONE)}.md)`)]);
    const [cafe, trip] = prepare(r, true).notes.map((n) => n.note.text);
    expect(cafe).toBe(`# ${TWO}\n\ncoffee`);
    // The link stays as it was written: the same file imported before has the same text.
    expect(trip).toBe(`# Trip\n\n[[${ONE}]] and [[${TWO}|there]] and [[${TWO}|so]]`);
  });
});
