import { describe, expect, it } from "vitest";
import { Note, clampLimit, newId, previewOf, requireId, searchNotes, snippetFor, sortNotes, titleOf } from "../src/core";

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...over });

describe("titles and previews", () => {
  it("uses the first non-empty line without markdown markers", () => {
    expect(titleOf("\n\n# Weekly plan\nbody")).toBe("Weekly plan");
    expect(titleOf("- buy milk")).toBe("buy milk");
    expect(titleOf("   ")).toBe("Untitled");
    expect(titleOf("x".repeat(200))).toHaveLength(80);
  });
  it("previews the text after the title", () => {
    expect(previewOf("Title\nline one\n\nline two")).toBe("line one line two");
    expect(previewOf("Only a title")).toBe("");
    expect(previewOf("T\n" + "word ".repeat(100), 20).endsWith("…")).toBe(true);
  });
});

describe("sorting", () => {
  it("pins first, then recency or title", () => {
    const notes = [n("n_a", "Banana", { updatedAt: 5 }), n("n_b", "Apple", { updatedAt: 9 }), n("n_c", "Cherry", { pinned: true, updatedAt: 1 })];
    expect(sortNotes(notes).map((x) => x.id)).toEqual(["n_c", "n_b", "n_a"]);
    expect(sortNotes(notes, "title").map((x) => x.id)).toEqual(["n_c", "n_b", "n_a"]);
    expect(sortNotes([n("n_a", "Banana"), n("n_b", "apple")], "title").map((x) => x.id)).toEqual(["n_b", "n_a"]);
  });
});

describe("search", () => {
  const notes = [
    n("n_1", "Groceries\nmilk, eggs, bread"),
    n("n_2", "Milk run plan\ncall the dairy", { updatedAt: 3 }),
    n("n_3", "Ideas\nsomething about bread and milk and more milk", { pinned: true }),
  ];
  it("requires every word, ranks title matches first", () => {
    expect(searchNotes(notes, "milk").map((h) => h.id)).toEqual(["n_2", "n_3", "n_1"]);
    expect(searchNotes(notes, "milk bread").map((h) => h.id)).toEqual(["n_3", "n_1"]);
    expect(searchNotes(notes, "zzz")).toEqual([]);
    expect(searchNotes(notes, "   ")).toEqual([]);
  });
  it("is case-insensitive, has titles and snippets, honours limit", () => {
    const [hit] = searchNotes(notes, "DAIRY");
    expect(hit).toMatchObject({ id: "n_2", title: "Milk run plan" });
    expect(hit!.snippet).toContain("dairy");
    expect(searchNotes(notes, "milk", 1)).toHaveLength(1);
  });
  it("snippets are centred and ellipsised", () => {
    const s = snippetFor("a".repeat(100) + " needle " + "b".repeat(100), ["needle"]);
    expect(s.startsWith("…") && s.endsWith("…") && s.includes("needle")).toBe(true);
  });
});

describe("validation", () => {
  it("ids", () => {
    expect(newId(1000, () => 0.5)).toMatch(/^n_[a-z0-9]+$/);
    expect(newId(1, () => 0.1)).not.toBe(newId(1, () => 0.2));
    expect(requireId("n_abc1")).toBe("n_abc1");
    for (const bad of ["", "abc", 5, "n_../x", undefined]) expect(() => requireId(bad)).toThrow(/"id"/);
  });
  it("limits", () => {
    expect(clampLimit(undefined, 10, 20)).toBe(10);
    expect(clampLimit(500, 10, 20)).toBe(20);
    expect(clampLimit(3.7, 10, 20)).toBe(3);
    expect(() => clampLimit(0, 10, 20)).toThrow();
    expect(() => clampLimit("3" as any, 10, 20)).toThrow();
  });
});
