import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { CoreDoc } from "./coreRooms";
import { patchEntries } from "./itemDiscussionsLogic";
import { SHELF_NOTE_MAX, cleanNote, firstPos, moved, parseShelfEntry, retitled, shelfOrder, shelfValue, type ShelfEntry } from "./teamShelfLogic";

const APP = "dev.mini.canvas";
const raw = (key: string, over: Record<string, unknown> = {}, id = discussionEntryId((over.app as string) ?? APP, key)) =>
  ({ id, seq: 1, value: { v: 1, app: APP, view: "main", key, title: "Plan", by: "u_priya", byName: "Priya", at: 5, pos: 0, ...over } });
const entry = (key: string, pos: number, at = 5): ShelfEntry => { const e = parseShelfEntry(raw(key, { pos, at })); if (!e) throw new Error("not an entry"); return e; };
const keys = (l: Iterable<ShelfEntry>) => shelfOrder(l).map((e) => e.key);
/** The order after the entries `moved` wrote. */
const stepped = (l: ShelfEntry[], id: string, step: -1 | 1) => { const w = moved(shelfOrder(l), id, step); return { wrote: w.length, keys: keys([...l.filter((e) => !w.some((x) => x.id === e.id)), ...w]) }; };

describe("an entry a teammate wrote", () => {
  it("is read back as it was written", () => {
    const e = parseShelfEntry(raw("a", { note: "For Friday" }));
    expect(e).toEqual({ id: discussionEntryId(APP, "a"), app: APP, view: "main", key: "a", title: "Plan", by: { id: "u_priya", name: "Priya" }, at: 5, pos: 0, note: "For Friday", seq: 1 });
    expect(shelfValue(e as ShelfEntry)).toEqual(raw("a", { note: "For Friday" }).value);
  });

  it("keeps the agent that put it there, and drops a name that is none", () => {
    const e = parseShelfEntry(raw("a", { via: "Cl\u202eaude" })) as ShelfEntry;
    expect([e.via, shelfValue(e).via]).toEqual(["Claude", "Claude"]);
    for (const via of [4, " ", null]) expect(parseShelfEntry(raw("a", { via }))).not.toHaveProperty("via");
  });

  it("counts for nothing when a part that matters is wrong", () => {
    const bad: [string, ReturnType<typeof raw>][] = [
      ["another version", raw("a", { v: 2 })], ["no app", raw("a", { app: 3 }, "x")], ["an app id with a slash", raw("a", { app: "../x" })],
      ["Mini itself", raw("a", { app: "core" })], ["another item's id", raw("a", {}, discussionEntryId(APP, "b"))], ["no key", raw("", {})],
      ["a key with a line break", raw("a\nb")], ["a key past the limit", raw("k".repeat(121))], ["an empty title", raw("a", { title: " \u200b " })],
      ["no time", raw("a", { at: "now" })], ["nobody", raw("a", { by: "<b>" })], ["no place", raw("a", { pos: null })], ["a place past all others", raw("a", { pos: 1e300 })],
      ["not an object", { ...raw("a"), value: "a" as never }],
    ];
    for (const [why, e] of bad) expect(parseShelfEntry(e), why).toBeNull();
  });

  it("keeps words to one plain line of a set length, and leaves out what it does not know", () => {
    const e = parseShelfEntry(raw("a", { title: "Pl\u202ean\n<b>x</b>", note: "n".repeat(500), byName: 4, view: "../v", params: { url: "https://x.example" } }));
    expect(e).toMatchObject({ title: "Plan <b>x</b>", by: { name: "A teammate" } });
    expect(e?.note).toHaveLength(SHELF_NOTE_MAX);
    expect(e).not.toHaveProperty("view");
    expect(e).not.toHaveProperty("params");
    expect(cleanNote("  a \n b ")).toBe("a b");
    expect(cleanNote("   ")).toBeUndefined();
  });

  it("never replaces a newer entry with an older one, and a whole read drops what is gone", () => {
    const e = raw("a"), cur = new Map([[e.id, { ...entry("a", 0), seq: 9 }]]);
    const doc = (over: Partial<CoreDoc>): CoreDoc => ({ head: 9, entries: [], gone: [], whole: false, ...over });
    expect(patchEntries(cur, doc({ entries: [{ ...e, by: "", at: 0 }] }), parseShelfEntry).get(e.id)?.seq).toBe(9);
    expect(patchEntries(cur, doc({ whole: true }), parseShelfEntry).size).toBe(0);
    expect(patchEntries(cur, doc({ gone: [e.id] }), parseShelfEntry).size).toBe(0);
  });
});

describe("a renamed item", () => {
  it("changes the title alone, and only while the shelf still says the old one", () => {
    const e = { ...entry("a", 2), note: "For Friday", seq: 7 };
    expect(retitled(e, "Plan", "Launch")).toEqual([{ ...e, title: "Launch" }]);
    expect(retitled(e, "Budget", "Launch")).toEqual([]);
    expect(retitled(e, "Plan", "Plan")).toEqual([]);
    expect(retitled(undefined, "Plan", "Launch")).toEqual([]);
  });
});

describe("the order", () => {
  it("goes by place, then the newest, the same on every computer", () => {
    const l = [entry("a", 2), entry("b", 1, 5), entry("c", 1, 9)];
    expect(keys(l)).toEqual(["c", "b", "a"]);
    expect(keys([...l].reverse())).toEqual(["c", "b", "a"]);
    expect(firstPos(shelfOrder(l))).toBe(0);
    expect(firstPos([])).toBe(0);
  });

  it("has a place in front that everyone reads, also before one at the very edge", () => {
    const edge = entry("a", -1e12, 5), pos = firstPos([edge]), kept = parseShelfEntry({ ...raw("b", { pos, at: 9 }) });
    expect(kept).not.toBeNull();
    expect(keys([edge, kept as ShelfEntry])).toEqual(["b", "a"]);
  });

  it("moves one step by writing one entry", () => {
    const l = [entry("a", 0), entry("b", 1), entry("c", 2)], id = (k: string) => entry(k, 0).id;
    expect(stepped(l, id("c"), -1)).toEqual({ wrote: 1, keys: ["a", "c", "b"] });
    expect(stepped(l, id("a"), 1)).toEqual({ wrote: 1, keys: ["b", "a", "c"] });
    expect(stepped(l, id("b"), -1)).toEqual({ wrote: 1, keys: ["b", "a", "c"] });
    expect(stepped(l, id("b"), 1)).toEqual({ wrote: 1, keys: ["a", "c", "b"] });
    expect(moved(shelfOrder(l), id("a"), -1)).toEqual([]);
    expect(moved(shelfOrder(l), id("c"), 1)).toEqual([]);
    expect(moved(shelfOrder(l), "gone", 1)).toEqual([]);
  });

  it("gives every entry a place of its own when there is no room between two", () => {
    const same = [entry("a", 1, 3), entry("b", 1, 2), entry("c", 1, 1)];
    expect(stepped(same, same[2].id, -1).keys).toEqual(["a", "c", "b"]);
    const edge = [entry("a", -1e12), entry("b", 0)];
    expect(stepped(edge, edge[1].id, -1).keys).toEqual(["b", "a"]);
    // The same two swapped for as long as anyone likes.
    let l = [entry("a", 0), entry("b", 1), entry("c", 2)];
    for (let i = 0; i < 200; i++) { const o = shelfOrder(l), w = moved(o, o[2].id, -1); expect(w.length).toBeGreaterThan(0); l = [...l.filter((e) => !w.some((x) => x.id === e.id)), ...w]; expect(shelfOrder(l)[1].id).toBe(o[2].id); }
  });
});
