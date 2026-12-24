// What a team shares as templates (labs): what an entry must look like to be read, and what a name is kept as.
import { describe, expect, it } from "vitest";
import { MOST_BYTES, cleanName, fits, hasSame, newSharedId, problemWith, sharer, teamList, type SharedValue } from "../src/templates/team";

const value = (more: object = {}): SharedValue => ({ v: 1, name: "Weekly review", text: "# Week of {Today}\n", by: { id: "usr_asha", name: "Asha" }, at: 5, ...more });
const ID = "abcd1234";

describe("an entry from a teammate", () => {
  it("is read when it is a template, also with something a newer Mini adds", () => {
    expect(problemWith(ID, value())).toBeNull();
    expect(problemWith(newSharedId(), value({ colour: "x" }))).toBeNull();
  });
  it.each([
    ["an odd id", "../x", value()], ["no object", ID, "hello"], ["another version", ID, value({ v: 2 })], ["no name", ID, value({ name: "" })],
    ["a name on two lines", ID, value({ name: "a\nb" })], ["a name that turns the words round", ID, value({ name: "a\u202eb" })], ["a name too long", ID, value({ name: "x".repeat(81) })],
    ["no text", ID, value({ text: "  " })], ["too much text", ID, value({ text: "x".repeat(MOST_BYTES + 1) })], ["nobody", ID, value({ by: null })], ["nobody's id", ID, value({ by: { id: "", name: "A" } })],
    ["no time", ID, value({ at: "now" })], ["a note", ID, { id: ID, text: "x", pinned: false, createdAt: 1, updatedAt: 1 }],
  ])("is left out with %s", (_, id, v) => {
    expect(problemWith(id, v)).toEqual(expect.any(String));
    expect(teamList([{ id, value: v }, { id: "zzzz1111", value: value() }]).map((t) => t.id)).toEqual(["zzzz1111"]);
  });
  it("is in the same place for everyone: by name", () => {
    expect(teamList([{ id: "bbbbbbbb", value: value({ name: "Retro" }) }, { id: "aaaaaaaa", value: value({ name: "Handover" }) }]).map((t) => t.name)).toEqual(["Handover", "Retro"]);
  });
});

it("a name is kept as one line that hides nothing, and what is kept can be read again", () => {
  for (const name of ["  Our\n call \u202e", `${"x".repeat(79)} y`, "Plan"]) expect(problemWith(ID, value({ name: cleanName(name) }))).toBeNull();
  expect(cleanName("  Our\n call \u202e")).toBe("Our call");
});

it("counts bytes, not letters, and knows the same one by its name and its text", () => {
  expect(fits(value({ text: "x".repeat(40_000) }))).toBe(true); expect(fits(value({ text: "字".repeat(30_000) }))).toBe(false);
  const list = teamList([{ id: ID, value: value() }]);
  expect(hasSame(list, { name: "weekly REVIEW", text: value().text })).toBe(true); expect(hasSame(list, { name: "Weekly review", text: "other" })).toBe(false);
  expect(list.map((t) => [sharer(t, "usr_asha"), sharer(t, "usr_ben")])).toEqual([["you", "Asha"]]);
});
