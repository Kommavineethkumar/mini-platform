import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TIE_GRACE_MS, TRAIL_CHARS_MAX, TRAIL_ROWS_MAX, addRows, cutPages, cutSince, emptyTrail, newestVisits, readTrail, storeTrail, tabInProject, tie, trailKey, type Trail, type TrailRow } from "./projectTrail";

const trail = (rows: Record<string, TrailRow>, used = 1): Trail => ({ used, rows: new Map(Object.entries(rows)) });
const keys = (t: Trail) => [...t.rows.keys()];

describe("a page's address in a note", () => {
  it("is one for the same page, however it is written", () => {
    const k = trailKey("https://tram.example/line/28?day=fri");
    expect(k).toBe("tram.example/line/28?day=fri");
    for (const same of ["http://www.tram.example/line/28?day=fri", "https://tram.example/line/28?day=fri#stops", "https://tram.example/line/28/?day=fri"]) expect(trailKey(same)).toBe(k);
    expect(trailKey("https://tram.example/line/28?day=sat")).not.toBe(k);
  });
  it("carries no name, password or sign-in part, and is the same with and without them", () => {
    expect(trailKey("https://ana:pw@a.example/x?id=4&access_token=abc&sessionId=9#access_token=q")).toBe("a.example/x?id=4");
    expect(trailKey("https://a.example/x?id=4&code=99")).toBe(trailKey("https://a.example/x?id=4"));
  });
  it("is nothing for what is not a web page, or too long", () => {
    for (const u of ["", "mini://history", "file:///a", "blob:https://a.example/1", "javascript:1", `https://a.example/${"x".repeat(3000)}`]) expect(trailKey(u)).toBeNull();
  });
  it("leaves out the same parts as the shell does for a page in a project", () => {
    const shell = readFileSync(resolve(import.meta.dirname, "../../../../ui/shell/src/state/projects.ts"), "utf8");
    const mine = readFileSync(resolve(import.meta.dirname, "projectTrail.ts"), "utf8");
    for (const name of ["SECRET", "CAMEL_SECRET"]) {
      const line = new RegExp(`^const ${name} = .*$`, "m");
      expect(mine.match(line)?.[0]).toBeTruthy();
      expect(mine.match(line)?.[0]).toBe(shell.match(line)?.[0]);
    }
  });
});

describe("a stored note", () => {
  it("comes back as it was, and says nothing when empty", () => {
    const t = trail({ a: { at: 5 }, b: { at: 9, saved: true } }, 9);
    expect(storeTrail(t)).toEqual({ v: 1, used: 9, rows: [["b", 9, 1], ["a", 5]] });
    expect(readTrail(storeTrail(t))).toEqual({ used: 9, rows: new Map([["b", { at: 9, saved: true }], ["a", { at: 5 }]]) });
    expect(storeTrail(emptyTrail())).toBeUndefined();
    expect(readTrail(undefined)).toEqual(emptyTrail());
  });
  it("is left alone when a newer Mini wrote it, and loses only the rows that do not read", () => {
    for (const raw of [{ v: 2, rows: [] }, { v: 1 }, [], "x", 4]) expect(readTrail(raw)).toBeUndefined();
    expect(keys(readTrail({ v: 1, used: "x", rows: [["a", 1], ["a", 2], ["", 1], ["b", 0], [3, 1], null, "c", ["d", 2]] }) as Trail)).toEqual(["a", "d"]);
  });
  it("keeps the newest pages, by number and by weight", () => {
    const many = addRows(emptyTrail(), new Map(Array.from({ length: TRAIL_ROWS_MAX + 50 }, (_, i) => [`a.example/${i}`, { at: i + 1 }])));
    const out = storeTrail(many)?.rows ?? [];
    expect(out).toHaveLength(TRAIL_ROWS_MAX);
    expect(out[0]).toEqual([`a.example/${TRAIL_ROWS_MAX + 49}`, TRAIL_ROWS_MAX + 50]);
    const long = addRows(emptyTrail(), new Map(Array.from({ length: 900 }, (_, i) => [`a.example/${"é".repeat(1500)}${i}`, { at: i + 1 }])));
    expect(new TextEncoder().encode(JSON.stringify(storeTrail(long))).length).toBeLessThan(1024 * 1024);
    expect(JSON.stringify(storeTrail(long)).length).toBeLessThanOrEqual(TRAIL_CHARS_MAX);
  });
  it("adds the later time, and once saved stays saved", () => {
    const t = addRows(trail({ a: { at: 5, saved: true } }), new Map([["a", { at: 9 }], ["b", { at: 3 }]]));
    expect(t).toEqual({ used: 9, rows: new Map([["a", { at: 9, saved: true }], ["b", { at: 3 }]]) });
  });
});

describe("which tabs count", () => {
  const tab = (id: string, parentId?: string, openedAt = 100, o: { private?: boolean; agent?: boolean } = {}) => ({ id, parentId, openedAt, private: false, agent: false, ...o });
  const here = { ids: new Set(["own"]), opened: new Set<string>(), since: 50 };
  it("the project's own, and what was opened from them since the person came in", () => {
    const own = tab("own"), child = tab("c", "own"), grand = tab("g", "c");
    const all = [own, child, grand];
    for (const t of all) expect(tabInProject(t, all, here)).toBe(true);
    expect(tabInProject(tab("orphan", "own"), [], here)).toBe(true); // its parent is closed by now
    expect(tabInProject(tab("later", "gone"), [], { ...here, opened: new Set(["gone"]) })).toBe(true);
  });
  it("never one the person opened by itself, before coming in, in private or by an agent", () => {
    expect(tabInProject(tab("new"), [tab("own")], here)).toBe(false);
    expect(tabInProject(tab("old", "own", 10), [tab("own")], here)).toBe(false);
    expect(tabInProject(tab("p", "own", 100, { private: true }), [], here)).toBe(false);
    expect(tabInProject(tab("a", "own", 100, { agent: true }), [], here)).toBe(false);
    const agent = tab("a", "own", 100, { agent: true });
    expect(tabInProject(tab("fromAgent", "a"), [agent], here)).toBe(false);
    const loop = [tab("x", "y"), tab("y", "x")];
    expect(tabInProject(loop[0], loop, here)).toBe(false);
  });
});

describe("forgetting", () => {
  it("a time takes the pages last there since then", () => {
    const { trail: t, taken } = cutSince(trail({ a: { at: 5 }, b: { at: 10, saved: true }, c: { at: 11 } }), 10);
    expect(keys(t)).toEqual(["a"]);
    expect(taken).toEqual(new Map([["b", { at: 10, saved: true }], ["c", { at: 11 }]]));
    expect(addRows(t, taken).rows.size).toBe(3);
    const same = trail({ a: { at: 5 } });
    expect(cutSince(same, 6).trail).toBe(same);
  });
  it("visits take a page with none left, and leave an older visit its own time", () => {
    const { trail: t } = cutPages(trail({ a: { at: 9 }, b: { at: 9 }, c: { at: 9 } }), new Set(["a", "b"]), new Map([["b", 4]]));
    expect(t.rows).toEqual(new Map([["b", { at: 4 }], ["c", { at: 9 }]]));
  });
  it("finds the newest visit to each page over several lists", () => {
    const at = (url: string, visitedAt: number) => ({ url, visitedAt });
    expect(newestVisits([at("https://a.example/", 4), at("http://www.a.example", 7)], [at("https://a.example/#x", 6), at("mini://history", 1)])).toEqual(new Map([["a.example", 7]]));
  });
  it("lets go of what no list has any more", () => {
    const now = 1_000_000, old = now - TIE_GRACE_MS;
    const t = trail({ here: { at: 10 }, deleted: { at: 10 }, partly: { at: 10 }, kept: { at: 10, saved: true }, removed: { at: 10, saved: true }, fresh: { at: old + 1 } });
    const visits = new Map([["here", 10], ["partly", 3]]);
    expect(keys(tie(t, { visits, full: false, oldest: 3, saved: new Set(["kept"]) }, now))).toEqual(["here", "kept", "fresh"]);
    // History is full: the visit may only have aged out. A list that could not be read says nothing.
    expect(keys(tie(trail({ aged: { at: 2 }, s: { at: 9, saved: true } }), { visits, full: true, oldest: 3, saved: null }, now))).toEqual(["aged", "s"]);
  });
});
