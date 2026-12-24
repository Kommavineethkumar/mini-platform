// Lists you keep (labs): what a kept list is called, which notes it counts, what is stored, and its tags after a rename.
import { describe, expect, it } from "vitest";
import { hasTag, searchNotes, type Note, type NoteKind } from "../src/core";
import { cleanName, factsOf, freeName, inSight, isAnything, listIcon, listsOf, nameOf, nowhere, sameLook, tallier, withTags, type KeptList, type Look } from "../src/lists/model";
import { matchesQuick } from "../src/quickFilters";
import { renamedBy } from "../src/tags/model";

const look = (l: Partial<Look> = {}): Look => ({ query: "", tags: [], kind: null, quick: null, ...l });
const list = (id: string, l: Partial<KeptList> = {}): KeptList => ({ ...look(l), id, name: l.name ?? nameOf(look(l)), at: l.at ?? 0 });
const note = (id: string, text: string, kind?: NoteKind, pinned = false): Note => ({ id, text, pinned, createdAt: 1, updatedAt: 1, ...(kind ? { kind } : {}) });

describe("a name by itself", () => {
  it("says what the list looks for, in the app's own words", () => {
    expect(nameOf(look({ tags: ["work"], quick: "tasks" }))).toBe("#work with to-dos");
    expect(nameOf(look({ query: "invoice", kind: "clip" }))).toBe("“invoice” in clips");
    expect(nameOf(look({ query: "  blue   tiles ", tags: ["home", "2do"] }))).toBe("“blue tiles” in #home and #2do");
    expect(nameOf(look({ query: "x", kind: "clip", tags: ["a"] }))).toBe("“x” in clips tagged #a");
    expect(nameOf(look({ kind: "clip", tags: ["a"] }))).toBe("Clips tagged #a");
    expect(nameOf(look({ quick: "tasks" }))).toBe("Notes with to-dos");
    expect(nameOf(look({ quick: "pinned" }))).toBe("Pinned notes");
    expect(nameOf(look({ kind: "clip", quick: "pinned" }))).toBe("Clips, pinned");
    expect(nameOf(look({ query: "word ".repeat(40) })).length).toBeLessThanOrEqual(60);
  });
  it("is numbered when it is taken, and tidied when typed", () => {
    expect(freeName("Work", [list("a", { name: "work" }), list("b", { name: "Work 2" })])).toBe("Work 3");
    expect(freeName("Work", [list("a", { name: "work" })], "a")).toBe("Work");
    expect(cleanName("  My \n list ")).toBe("My list");
  });
  it("has a picture for what it is", () => {
    expect([look({ query: "a", tags: ["b"] }), look({ tags: ["b"] }), look({ kind: "clip" }), look({ quick: "pinned" }), look({ quick: "tasks" })].map(listIcon)).toEqual(["search", "tag", "globe", "pin", "check"]);
  });
});

describe("the same look", () => {
  it("does not mind the order of tags, capitals or spaces", () => {
    expect(sameLook(look({ query: "Blue  tiles", tags: ["a", "b"] }), look({ query: "blue tiles ", tags: ["b", "a"] }))).toBe(true);
    expect(sameLook(look({ tags: ["a"] }), look({ tags: ["a", "b"] }))).toBe(false);
    expect([isAnything(look({ query: "  " })), isAnything(look({ kind: "note" }))]).toEqual([false, true]);
  });
});

describe("what is stored", () => {
  it("is read back newest change first, and anything else is left out", () => {
    const a = list("a", { tags: ["x"], at: 1 }), b = list("b", { query: "q", at: 5 });
    expect(listsOf({ v: 1, lists: [a, b] }).map((l) => l.id)).toEqual(["b", "a"]);
    for (const bad of [null, 3, {}, { lists: "x" }, { lists: [null, 1, {}, { id: "a" }, { id: "a", name: "Nothing in it" }] }]) expect(listsOf(bad)).toEqual([]);
    expect(listsOf({ lists: [{ id: "a", name: "", tags: ["X", "x", 3], kind: "elephant", quick: "no" }] })).toEqual([{ id: "a", name: "#x", at: 0, query: "", tags: ["x"], kind: null, quick: null }]);
  });
  it("shows ten, and the one in use wherever it stands", () => {
    const many = Array.from({ length: 14 }, (_, i) => list(`l${i}`, { tags: ["a"] }));
    expect(inSight(many, null, false)).toHaveLength(10);
    expect(inSight(many, "l12", false).map((l) => l.id)).toContain("l12");
    expect(inSight(many, null, true)).toHaveLength(14);
    expect(inSight(many.slice(0, 11), null, false)).toHaveLength(11);
  });
});

describe("after a tag got another name", () => {
  const made = (l: KeptList, from: string, to: string, under = true) => { const now = renamedBy({ kind: "rename", from, to, under }); return now ? withTags(l, now) : l; };
  it("the list looks for the new tag, and only a name we gave follows", () => {
    expect(made(list("a", { tags: ["home/garden", "work"] }), "home", "House")).toMatchObject({ tags: ["house/garden", "work"], name: "#house/garden and #work" });
    expect(made(list("a", { tags: ["home"], name: "Around the house" }), "home", "flat")).toMatchObject({ tags: ["flat"], name: "Around the house" });
    expect(made(list("a", { tags: ["todo", "to-do"] }), "to-do", "todo").tags).toEqual(["todo"]);
    const other = list("a", { tags: ["homework"] });
    expect(made(other, "home", "x")).toBe(other);
  });
  it("tags under it stay where the change left them", () => {
    expect(made(list("a", { tags: ["home/garden", "home"] }), "home", "house", false).tags).toEqual(["home/garden", "house"]);
    expect(made(list("a", { tags: ["home/old/x", "home/y"] }), "home", "home/old").tags).toEqual(["home/old/x", "home/old/y"]);
  });
  it("a tag that comes off, or is only spelled another way, gives no new name", () => {
    expect(renamedBy({ kind: "remove", from: "home" })).toBeNull();
    expect(renamedBy({ kind: "rename", from: "home", to: "Home" })).toBeNull();
  });
  it("the tags that no note has are named", () => {
    expect(nowhere(look({ tags: ["work", "gone"] }), [{ text: "a #work" }, { text: "`#gone`x" }])).toEqual(["gone"]);
  });
});

describe("counting", () => {
  const notes = [
    note("1", "# Plan\n- [ ] call #work #urgent"), note("2", "# Done\n- [x] call #work"), note("3", "Invoice from Lisbon #work", "clip"),
    note("4", "invoice, paid", undefined, true), note("5", "`#work` only in code"),
  ];
  const count = (l: Partial<Look>, whole = true, among = notes) => { const t = tallier(look(l), whole); for (const n of among) t.add(factsOf(n)); return t.count(); };
  it("is the number of notes the same filters show", () => {
    for (const l of [{ tags: ["work"] }, { tags: ["work", "urgent"] }, { tags: ["work"], quick: "tasks" as const }, { kind: "clip" as const }, { quick: "pinned" as const }, { query: "invoice" }, { query: "INVOICE lisbon", tags: ["work"] }, { query: "invoice", kind: "clip" as const }]) {
      const all = look(l), base = all.query ? searchNotes(all.kind ? notes.filter((n) => (n.kind ?? "note") === all.kind) : notes, all.query, 100) : notes;
      expect(count(l)).toBe(base.filter((n) => all.tags.every((t) => hasTag(n, t)) && (!all.kind || (n.kind ?? "note") === all.kind) && matchesQuick(n, all.quick)).length);
    }
  });
  it("gives no number for a search it cannot answer: notes it has not got, or more than the search shows", () => {
    expect(count({ query: "invoice" }, false)).toBeUndefined();
    expect(count({ tags: ["work"] }, false)).toBe(3);
    const many = Array.from({ length: 101 }, (_, i) => note(`${i}`, `same words ${i}`));
    expect(count({ query: "same" }, true, many)).toBeUndefined();
    expect(count({ query: "same" }, true, many.slice(1))).toBe(100);
  });
  it("reads a note's words again only when they changed", () => {
    const a = factsOf(notes[0] as Note), b = factsOf({ ...(notes[0] as Note), pinned: true }, a);
    expect(b.tags).toBe(a.tags); expect(b.pinned).toBe(true);
    expect(factsOf({ ...(notes[0] as Note), text: "new" }, a).tags.size).toBe(0);
  });
});
