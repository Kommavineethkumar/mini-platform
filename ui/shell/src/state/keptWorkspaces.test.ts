// Flow ACC-08: the pure model of removing a workspace keeping or deleting its data (state/keptWorkspaces.ts).
import { WORKSPACE_NAME_MAX } from "@mini/types/workspace";
import { describe, expect, it } from "vitest";
import {
  KEPT_MAX, addBackName, addedBackText, deleteConfirmed, keptEntry, keptSub, parseKept, removedText, withKept, withoutKept, type KeptWorkspace,
} from "./keptWorkspaces";

const layout = { mode: 1, items: [] } as never;
const entry = (key: string, removedAt = 1, extra: Partial<KeptWorkspace> = {}): KeptWorkspace => ({ key, was: `ws-${key}`, name: `Name ${key}`, layout: null, removedAt, ...extra });

describe("parseKept", () => {
  it("keeps well-formed entries and drops the rest", () => {
    const raw = [
      { key: "a", was: "local:ws_a", name: "Recipes", folder: "/Users/ana/Recipes", layout, removedAt: 5 },
      { key: "b", was: "local:ws_b", name: "Side", removedAt: 4, layout: "not a layout", folder: "" },
      { key: "a", was: "x", name: "Twice", removedAt: 3, layout: null },
      { key: "", was: "x", name: "No key", removedAt: 3 },
      { key: "c", was: "x", name: "   ", removedAt: 3 },
      { key: "d", was: "x", name: "No time" },
      { key: "e", was: 7, name: "Bad was", removedAt: 2 },
      null, "text", [1],
    ];
    expect(parseKept(raw)).toEqual([
      { key: "a", was: "local:ws_a", name: "Recipes", folder: "/Users/ana/Recipes", layout, removedAt: 5 },
      { key: "b", was: "local:ws_b", name: "Side", layout: null, removedAt: 4 },
    ]);
  });

  it("reads anything that is not a list as nothing", () => {
    expect(parseKept(null)).toEqual([]);
    expect(parseKept({ key: "a" })).toEqual([]);
  });

  it("keeps at most KEPT_MAX", () => {
    const raw = Array.from({ length: KEPT_MAX + 5 }, (_, i) => entry(`k${i}`, i));
    expect(parseKept(raw)).toHaveLength(KEPT_MAX);
  });
});

describe("withKept and withoutKept", () => {
  it("puts the new one first, replaces one with the same key and drops the oldest past the limit", () => {
    const list = [entry("a", 3), entry("b", 2), entry("c", 1)];
    expect(withKept(list, entry("d", 4), 3).map((e) => e.key)).toEqual(["d", "a", "b"]);
    expect(withKept(list, { ...entry("b", 9), name: "New" }, 3).map((e) => [e.key, e.name])).toEqual([["b", "New"], ["a", "Name a"], ["c", "Name c"]]);
    expect(withoutKept(list, "b").map((e) => e.key)).toEqual(["a", "c"]);
    expect(withoutKept(list, "zzz")).toEqual(list);
  });
});

describe("keptEntry", () => {
  it("copies the name, folder and layout with a key per removal", () => {
    expect(keptEntry({ id: "local:ws_1", name: "Recipes", folder: "/r" }, layout, 42)).toEqual({ key: "local:ws_1@42", was: "local:ws_1", name: "Recipes", folder: "/r", layout, removedAt: 42 });
    expect(keptEntry({ id: "local:ws_1", name: "Recipes" }, null, 43)).toEqual({ key: "local:ws_1@43", was: "local:ws_1", name: "Recipes", layout: null, removedAt: 43 });
  });
});

describe("addBackName", () => {
  it("is the workspace's own name when no other workspace has it", () => {
    expect(addBackName("Recipes", ["Personal"])).toBe("Recipes");
  });
  it("numbers it when the name is taken, letter case aside", () => {
    expect(addBackName("Recipes", ["Personal", "recipes"])).toBe("Recipes 2");
    expect(addBackName("Recipes", ["Recipes", "Recipes 2", "RECIPES 3"])).toBe("Recipes 4");
  });
  it("stays within the host's limit", () => {
    const long = "x".repeat(WORKSPACE_NAME_MAX);
    const n = addBackName(long, [long]);
    expect(n.length).toBeLessThanOrEqual(WORKSPACE_NAME_MAX);
    expect(n.endsWith(" 2")).toBe(true);
  });
});

describe("deleteConfirmed", () => {
  it("needs the name typed as it is", () => {
    expect(deleteConfirmed("Recipes", "Recipes")).toBe(true);
    expect(deleteConfirmed("  Recipes ", "Recipes")).toBe(true);
    expect(deleteConfirmed("recipes", "Recipes")).toBe(false);
    expect(deleteConfirmed("Recipe", "Recipes")).toBe(false);
    expect(deleteConfirmed("", "Recipes")).toBe(false);
    expect(deleteConfirmed("   ", "   ")).toBe(false);
  });
});

describe("the words", () => {
  it("says what each removal did", () => {
    expect(removedText("keep", "Recipes")).toBe("Removed “Recipes”. Its data is kept on this computer.");
    expect(removedText("delete", "Recipes")).toBe("Removed “Recipes” and deleted its data.");
  });
  it("says how it came back", () => {
    expect(addedBackText("Recipes", "Recipes", undefined)).toBe("Added back “Recipes”.");
    expect(addedBackText("Recipes", "Recipes 2", undefined)).toBe("Added back “Recipes” as “Recipes 2”, since that name is taken.");
    expect(addedBackText("Recipes", "Recipes", "/Users/ana/Recipes")).toBe("Added back “Recipes”. Its folder /Users/ana/Recipes is not there any more, so it has no folder.");
  });
  it("says when a kept one was removed and its folder", () => {
    const now = new Date(2026, 11, 10, 15).getTime();
    expect(keptSub({ folder: "/r", removedAt: new Date(2026, 11, 10, 1).getTime() }, now)).toBe("Removed today · /r");
    expect(keptSub({ removedAt: new Date(2026, 11, 9, 23).getTime() }, now)).toBe("Removed yesterday · No folder");
    expect(keptSub({ removedAt: new Date(2026, 11, 7, 12).getTime() }, now)).toBe("Removed 3 days ago · No folder");
  });
});
