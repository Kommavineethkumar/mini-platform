// What Mini's window and Canvas say to each other about a project on a board (`@mini/types/projectBoard`): what is refused first, then that
// only the fields it names come through.
import { describe, expect, it } from "vitest";
import { BOARD_MAX, isOwnBoardId, parseBoardId, parseBoardLay, parseBoardWord } from "@mini/types/projectBoard";

const OWN = "canvas.copy.1f0c-9a";
const page = { app: "dev.mini.browser", appName: "Browser", kind: "tab", id: "t1", title: "Tram 28", url: "https://tram.test/28" };
const note = { app: "dev.mini.notes", appName: "Notes", kind: "item", id: "n1", title: "Packing list" };

describe("which board", () => {
  it("is one of the person's own, never the shared one, a chat's or another room", () => {
    for (const bad of [undefined, null, 4, "", "canvas", "canvas.copy.", "canvas.session.abcdef", "canvas.copy.A", "canvas.copy.a/b", "canvas.copy.a.b", " canvas.copy.a", `canvas.copy.${"a".repeat(60)}`, "personal:local:w1"]) {
      expect(isOwnBoardId(bad)).toBe(false);
      expect(parseBoardId({ board: bad })).toBeNull();
      expect(parseBoardWord({ board: bad, name: "Trip", things: [note] })).toBeNull();
    }
    for (const bad of [undefined, null, OWN, [OWN], {}]) expect(parseBoardId(bad)).toBeNull();
    expect(parseBoardId({ board: OWN, more: 1 })).toBe(OWN);
  });
});

describe("what is in the project", () => {
  it("does not read without a name and things", () => {
    for (const bad of [undefined, null, 3, "x", [], {}, { name: "Trip" }, { name: "", things: [note] }, { name: "  ", things: [note] }, { name: 4, things: [note] }, { name: "Trip", things: {} }, { name: "Trip", things: [] }, { name: "Trip", things: [null, 3, {}] }]) expect(parseBoardLay(bad)).toBeNull();
    // `{}` is how Mini takes it back; a project with nothing else in it is still a project.
    expect(parseBoardWord({})).toBeNull();
    expect(parseBoardWord({ board: OWN, name: "Trip" })).toBeNull();
    expect(parseBoardWord({ board: OWN, name: "Trip", things: [] })).toEqual({ board: OWN, name: "Trip", things: [] });
  });

  it("leaves out a thing that does not read, and one that is there twice", () => {
    const bad = [{ ...page, url: undefined }, { ...page, url: "file:///etc/passwd" }, { ...page, url: "javascript:alert(1)" }, { ...page, url: `https://a.test/${"x".repeat(BOARD_MAX.url)}` }, { ...note, id: "" }, { ...note, id: "a\nb" }, { ...note, id: "x".repeat(BOARD_MAX.id + 1) },
      { ...note, app: 4 }, { ...note, kind: "secret" }, "note", null];
    expect(parseBoardLay({ name: "Trip", things: [...bad, note, note, page] })?.things).toEqual([note, page]);
  });

  it("keeps only the fields it names", () => {
    const more = { env: { vars: [1] }, shareId: "s1", private: true, addedAt: 5 };
    expect(parseBoardLay({ name: "Trip", about: "For\nus", team: "p1", things: [{ ...note, ...more, url: "https://x.test/" }] })).toEqual({ name: "Trip", about: "For us", things: [note] });
    expect(parseBoardWord({ board: OWN, name: "Trip", about: "For us", things: [{ ...page, ...more }] })).toEqual({ board: OWN, name: "Trip", things: [page] });
  });

  it("is bounded, and plain words", () => {
    const many = Array.from({ length: BOARD_MAX.things + 50 }, (_, i) => ({ ...note, id: `n${i}` }));
    expect(parseBoardLay({ name: "Trip", things: many })?.things).toHaveLength(BOARD_MAX.things);
    const [t] = parseBoardLay({ name: "Trip", things: [{ ...note, title: `a\u202e\u0000${"b".repeat(300)}`, appName: "" }] })?.things ?? [];
    expect(t?.title.length).toBe(BOARD_MAX.title);
    expect(t?.title.startsWith("a bbb")).toBe(true);
    expect(t?.appName).toBe("Other");
  });
});
