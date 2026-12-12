// The kinds as the list and the editor show them (src/kinds.ts): a name, a plural and a kit icon for every kind, and
// which kinds are offered as filters.
import { describe, expect, it } from "vitest";
import { ICONS } from "../../../ui/kit/src/icons";
import { NOTE_KINDS } from "../src/core";
import { ALL_KINDS_LABEL, KIND_ICON, KIND_LABEL, KIND_PLURAL, kindFilters, kindParam } from "../src/kinds";

describe("kind names and icons", () => {
  it("names every kind, in sentence case, singular and plural", () => {
    expect(ALL_KINDS_LABEL).toBe("All");
    expect(NOTE_KINDS.map((k) => KIND_PLURAL[k])).toEqual(["Notes", "Clips", "Bookmarks", "Transcripts", "Recipes", "Notebooks"]);
    expect(NOTE_KINDS.map((k) => KIND_LABEL[k])).toEqual(["Note", "Clip", "Bookmark", "Transcript", "Recipe", "Notebook"]);
    expect(Object.keys(KIND_LABEL).sort()).toEqual([...NOTE_KINDS].sort());
    expect(Object.keys(KIND_PLURAL).sort()).toEqual([...NOTE_KINDS].sort());
  });

  it("gives every kind its own icon from the kit's set", () => {
    expect(Object.keys(KIND_ICON).sort()).toEqual([...NOTE_KINDS].sort());
    for (const k of NOTE_KINDS) expect(ICONS[KIND_ICON[k]], `${k}: ${KIND_ICON[k]}`).toBeTypeOf("string");
    expect(new Set(Object.values(KIND_ICON)).size).toBe(NOTE_KINDS.length);
  });
});

describe("kindParam", () => {
  it("reads a kind, and anything else as every kind", () => {
    for (const k of NOTE_KINDS) expect(kindParam(k)).toBe(k);
    for (const v of ["all", "", "Clip", "podcast", "toString", 3, null, undefined, {}]) expect(kindParam(v)).toBeNull();
  });
});

describe("kindFilters", () => {
  const plain = [{}, { kind: "note" }, { kind: "podcast" }, { kind: undefined }];

  it("offers nothing for a library of plain notes, or an empty one", () => {
    expect(kindFilters([])).toEqual([]);
    expect(kindFilters(plain)).toEqual([]);
    expect(kindFilters(plain, "note")).toEqual([]);
  });

  it("offers plain notes and each other kind the library holds, in the kinds' order, with counts", () => {
    expect(kindFilters([...plain, { kind: "recipe" }, { kind: "clip" }, { kind: "clip" }])).toEqual([
      { kind: "note", label: "Notes", icon: KIND_ICON.note, count: 4 },
      { kind: "clip", label: "Clips", icon: KIND_ICON.clip, count: 2 },
      { kind: "recipe", label: "Recipes", icon: KIND_ICON.recipe, count: 1 },
    ]);
    expect(kindFilters([{ kind: "notebook" }]).map((f) => [f.kind, f.count])).toEqual([["note", 0], ["notebook", 1]]);
  });

  it("always offers the filter in use, so it can be switched off", () => {
    expect(kindFilters(plain, "bookmark").map((f) => [f.kind, f.count])).toEqual([["note", 4], ["bookmark", 0]]);
    expect(kindFilters([{ kind: "clip" }], "clip").map((f) => f.kind)).toEqual(["note", "clip"]);
  });
});
