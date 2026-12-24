import { describe, expect, it } from "vitest";
import { bounded, changesIn, newsIn, newsSaid, readSeen, seenNow, sinceWord, type Change, type PartNow, type SeenPage } from "../src/core/pageSeen";

const part = (id: string, source: string, seq: number, by = "kim", over: Partial<PartNow> = {}): PartNow => ({ id, kind: "text", source, seq, by, at: seq * 1000, pending: false, ...over });
const was = (...parts: [string, string | undefined, number][]): SeenPage => ({ v: 1, at: 5, parts: parts.map(([id, source, seq]) => ({ id, kind: "text", seq, ...(source === undefined ? {} : { source }) })) });
const change = (how: Change["how"], by?: string, at = 1): Change => ({ id: `${how}${by}${at}`, kind: "text", how, ...(by ? { by, at } : {}) });

describe("what is news on a shared page", () => {
  it("is what teammates changed, added or removed, and not what this person wrote", () => {
    const old = was(["a", "one", 1], ["b", "two", 2], ["c", "three", 3], ["d", "four", 4]);
    const now = [part("a", "ONE", 9), part("b", "TWO", 8, "me"), part("d", "four", 11), part("e", "five", 10), part("f", "mine", 12, "me"), part("g", "waits", 4, "lee", { pending: true })];
    const news = new Map(newsIn(old, now, "me"));
    expect([...news.keys()]).toEqual(["a", "e", "c"]);
    expect(changesIn(old, now, news)).toEqual([
      { id: "a", kind: "text", how: "changed", by: "kim", at: 9000, before: "one", after: undefined },
      { id: "e", kind: "text", how: "added", by: "kim", at: 10000, before: undefined, after: "d" },
      { id: "c", kind: "text", how: "removed", before: "three", after: "b" },
    ]);
  });

  it("is nothing for words that are older than what was seen, or changed back", () => {
    const old = was(["a", "one", 5]);
    expect(newsIn(old, [part("a", "zero", 4)], "me")).toEqual([]);
    expect(newsIn(old, [part("a", "one", 7)], "me")).toEqual([]);
    expect(changesIn(old, [part("a", "one", 9)], new Map([["a", { by: "kim", at: 1 }]]))).toEqual([]);
  });

  it("leaves the news as it was last seen, in its place, when the rest is seen", () => {
    const old = was(["a", "one", 1], ["gone", "old", 2], ["c", "three", 3]);
    const now = [part("n", "new", 9), part("a", "ONE", 8), part("c", "THREE", 7), part("m", "mine, on its way", 1, "me", { pending: true })];
    expect(seenNow(old, now, new Map([["a", {}], ["gone", {}], ["n", {}]])).map((p) => [p.id, p.source, p.seq])).toEqual([["a", "one", 1], ["gone", "old", 2], ["c", "THREE", 7]]);
    expect(seenNow(old, now, new Map()).map((p) => p.id)).toEqual(["n", "a", "c"]);
  });
});

describe("what is kept", () => {
  it("is cut to its bound, and then only tells that a snippet changed", () => {
    const big = "x".repeat(60_000), page = bounded(was(...Array.from({ length: 6 }, (_, i): [string, string, number] => [`s${i}`, big, i])));
    expect(page.parts.map((p) => !!p.source)).toEqual([true, true, true, true, false, false]);
    const now = [part("s5", "other", 9)], [only] = changesIn(page, now, new Map(newsIn(page, now, "me").filter(([id]) => id === "s5")));
    expect(only).toMatchObject({ id: "s5", how: "changed", before: undefined });
  });

  it("is not read back when it is something else", () => {
    const ok = was(["a", "one", 1]);
    expect(readSeen(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
    for (const bad of [null, 1, "x", [], {}, { ...ok, v: 2 }, { ...ok, at: "now" }, { ...ok, parts: [null] }, { ...ok, parts: [{ id: 1, kind: "text", seq: 1 }] }, { ...ok, parts: [{ id: "a", kind: "html", seq: 1 }] }, { ...ok, parts: [{ id: "a", kind: "text", seq: 1, source: {} }] }]) expect(readSeen(bad)).toBeNull();
  });
});

describe("the line at the top", () => {
  it("counts what changed, and starts with whoever changed something last", () => {
    expect(newsSaid([change("changed", "kim", 1), change("changed", "kim", 2), change("added", "kim", 3)], "Monday")).toEqual({ who: ["kim"], did: "changed 2 snippets and added 1 since Monday.", gone: "" });
    expect(newsSaid([change("changed", "kim", 1), change("added", "lee", 3), change("removed")], "yesterday")).toEqual({ who: ["lee", "kim"], did: "changed 1 snippet and added 1 since yesterday.", gone: "1 was removed." });
    expect(newsSaid([change("added", "kim")], "Monday").did).toBe("added 1 snippet since Monday.");
    expect(newsSaid([change("removed"), change("removed")], "Monday")).toEqual({ who: [], did: "", gone: "2 snippets were removed since Monday." });
  });

  it("says since when in the shortest words that are clear", () => {
    const now = new Date(2026, 11, 24, 15, 0).getTime(), at = (m: number, d: number, y = 2026) => new Date(y, m, d, 9, 41).getTime();
    expect(sinceWord(at(11, 24), now)).toMatch(/9:41/);
    expect(sinceWord(at(11, 23), now)).toBe("yesterday");
    expect(sinceWord(at(11, 21), now)).toBe(new Date(at(11, 21)).toLocaleDateString(undefined, { weekday: "long" }));
    expect(sinceWord(at(10, 3), now)).not.toContain("2026");
    expect(sinceWord(at(10, 3, 2025), now)).toContain("2025");
  });
});
