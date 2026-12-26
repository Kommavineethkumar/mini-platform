// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { KEPT_KEY, KEPT_PER_WORKSPACE, forgetSearch, keepSearch, keptAs, keptIn, keptSearches, keptTitle, markOf, marksOf, nameSearch, newOnes, readKept, sawSearch, type KeptSearch } from "./keptSearches";

const kept = (r: KeptSearch | string): KeptSearch => { if (typeof r === "string") throw new Error(r); return r; };
beforeEach(() => { localStorage.clear(); keptSearches.value = []; });

describe("kept searches", () => {
  it("keeps a search once for a workspace and place, whatever its capitals and spaces", () => {
    const k = kept(keepSearch("a", " Budget  2027 ", "notes", 1));
    expect(k).toMatchObject({ q: "Budget 2027", place: "notes", ws: "a" });
    expect(kept(keepSearch("a", "budget 2027", "notes", 2)).id).toBe(k.id);
    kept(keepSearch("a", "budget 2027", undefined, 3));
    kept(keepSearch("b", "budget 2027", "notes", 4));
    expect(keptIn(keptSearches.value, "a").map((x) => x.place)).toEqual([undefined, "notes"]);
    expect(keptAs(keptSearches.value, "a", "BUDGET 2027", "notes")?.id).toBe(k.id);
    expect(readKept(JSON.parse(localStorage.getItem(KEPT_KEY) ?? "null"))).toEqual(keptSearches.value);
  });
  it("says why it cannot keep one", () => {
    expect(keepSearch("a", "  ")).toBe("Type what to look for first, then keep the search.");
    for (let i = 0; i < KEPT_PER_WORKSPACE; i++) kept(keepSearch("a", `word ${i}`));
    expect(keepSearch("a", "one more")).toContain("Remove one first.");
    expect(typeof keepSearch("b", "one more")).toBe("object");
  });
  it("takes a name, gives the words back when it is emptied, and puts a removed one back where it was", () => {
    const a = kept(keepSearch("a", "budget")), b = kept(keepSearch("a", "venue"));
    expect(nameSearch(a.id, "Money")).toBeNull();
    expect(keptTitle(keptSearches.value[0])).toBe("Money");
    nameSearch(a.id, "");
    expect(keptTitle(keptSearches.value[0])).toBe("budget");
    const back = forgetSearch(a.id);
    expect(keptSearches.value.map((k) => k.id)).toEqual([b.id]);
    expect(back?.()).toBe(true);
    expect(keptSearches.value.map((k) => k.id)).toEqual([a.id, b.id]);
    expect(forgetSearch("gone")).toBeNull();
  });
  it("reads only what it can use", () => {
    expect(readKept("no")).toEqual([]);
    expect(readKept([null, { id: "x" }, { id: "1", ws: "a", q: "ok", at: 1, seen: ["m", 3] }, { id: "1", ws: "a", q: "twice", at: 1 }])).toEqual([{ id: "1", ws: "a", q: "ok", at: 1, seen: ["m"] }]);
  });
  it("tells what is new, and calls nothing new it cannot be sure of", () => {
    const was = [{ id: "note:1", kind: "note" as const }, { id: "tab:1", kind: "tab" as const }], now = [...was, { id: "note:2", kind: "note" as const }, { id: "tab:2", kind: "tab" as const }];
    expect(newOnes(undefined, now, 20).size).toBe(0);
    expect([...newOnes(marksOf(was), now, 20)]).toEqual(["note:2"]);
    expect(newOnes(marksOf(was), now, 2).size).toBe(0); // Cut short: one that moved up looks the same as a new one.
    expect(markOf("file:/home/me/secret.txt")).not.toContain("secret");
    const k = kept(keepSearch("a", "budget", undefined, 1));
    sawSearch(k.id, marksOf(was), 9);
    expect(keptSearches.value[0]).toMatchObject({ at: 9, seen: marksOf(was) });
  });
});
