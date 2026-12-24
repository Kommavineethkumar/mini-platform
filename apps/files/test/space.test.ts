// What takes up space (Labs): what the walk counts, where it stops, which files it calls the same, and the sums and words.
import { describe, expect, it } from "vitest";
import { biggestOf, endedWords, leftOutWords, partsOf, sameWithout, shareWords, totalWords, trailTo, without } from "../src/space/tally";
import { findSame, SAME_LIMITS, walk, WALK_LIMITS, type ListedEntry, type WalkIo } from "../src/space/walk";

type Tree = { [name: string]: number | "link" | Tree };
/** Lists a made-up folder the way Files does: a link is only named, never opened. */
const lister = (tree: Tree, seen: string[] = []): WalkIo => ({
  stopped: () => false,
  list: async (folder) => {
    seen.push(folder);
    let at: Tree | number | "link" | undefined = tree;
    for (const part of folder.split("/").filter(Boolean)) at = typeof at === "object" ? at[part] : undefined;
    if (typeof at !== "object") throw new Error("not a folder");
    return { entries: Object.entries(at).map(([name, value]): ListedEntry => ({
      path: folder ? `${folder}/${name}` : name, name, kind: value === "link" ? "symlink" : typeof value === "number" ? "file" : "dir",
      size: typeof value === "number" ? value : 0, hidden: name.startsWith("."), blocked: name === ".env" || name === "tokens",
    })) };
  },
});
const TREE: Tree = {
  photos: { spring: { "a.jpg": 5000, "b.jpg": 3000 }, "cover.jpg": 2000 }, notes: { "plan.md": 100 }, empty: {}, "big.zip": 9000,
  ".cache": { "x.bin": 99999 }, ".env": 10, tokens: { "k.txt": 5 }, loop: "link",
};

describe("the walk", () => {
  it("adds up files and folders, and counts hidden, blocked and links without going into them", async () => {
    const seen: string[] = [];
    const found = await walk("", lister(TREE, seen));
    expect(found.files.map((f) => f.path).sort()).toEqual(["big.zip", "notes/plan.md", "photos/cover.jpg", "photos/spring/a.jpg", "photos/spring/b.jpg"]);
    expect(found).toMatchObject({ hidden: 1, blocked: 2, links: 1, ended: "all", unread: [], failed: 0 });
    expect(seen.sort()).toEqual(["", "empty", "notes", "photos", "photos/spring"]);
    expect(leftOutWords(found)).toBe("Not counted: 1 hidden item, 2 blocked items and 1 link.");
    expect(endedWords(found)).toBe("");
  });
  it("starts at the folder shown", async () => {
    expect((await walk("photos", lister(TREE))).files.map((f) => f.path)).toEqual(["photos/cover.jpg", "photos/spring/a.jpg", "photos/spring/b.jpg"]);
  });
  it("stops at its limits and says so, with what it did not reach marked", async () => {
    const few = await walk("", lister(TREE), { ...WALK_LIMITS, items: 4, at: 1 });
    expect(few.ended).toBe("items");
    expect(few.unread).toEqual(["photos", "notes", "empty"]);
    expect(endedWords(few)).toContain("so this is not everything");
    expect(partsOf(few, "").filter((p) => p.atLeast).map((p) => p.name)).toEqual(["empty", "notes", "photos"]);
    const shallow = await walk("", lister(TREE), { ...WALK_LIMITS, depth: 2 });
    expect(shallow.unread).toEqual(["photos/spring"]);
    expect(endedWords(shallow)).toBe("1 folder is too deep to look into, so this is not everything.");
    let clock = 0;
    const slow = await walk("", { ...lister(TREE), now: () => (clock += 20_000) }, WALK_LIMITS);
    expect(slow.ended).toBe("time");
  });
  it("stops when asked to and keeps what it found", async () => {
    let calls = 0;
    const io = lister(TREE);
    const found = await walk("", { ...io, stopped: () => calls >= 1, list: async (f) => { const out = await io.list(f); if (f === "") return out; calls++; return out; } });
    expect(found.ended).toBe("stopped");
    expect(found.files.map((f) => f.path)).toEqual(["big.zip"]);
    expect(found.unread).toEqual(["photos", "notes", "empty"]);
  });
  it("goes on past a folder it cannot read, but not when that is the folder asked about", async () => {
    const io = lister(TREE);
    const found = await walk("", { ...io, list: (f) => f === "notes" ? Promise.reject(new Error("no")) : io.list(f) });
    expect(found).toMatchObject({ failed: 1, unread: ["notes"] });
    expect(endedWords(found)).toBe("1 folder could not be read, so this is not everything.");
    await expect(walk("", { ...io, list: () => Promise.reject(new Error("Not allowed.")) })).rejects.toThrow("Not allowed.");
  });
});

describe("the sums", () => {
  it("shows what is directly in a folder, biggest first, folders with all they hold", async () => {
    const found = await walk("", lister(TREE));
    expect(partsOf(found, "").map((p) => [p.name, p.kind, p.size, p.files])).toEqual([["photos", "dir", 10000, 3], ["big.zip", "file", 9000, 1], ["notes", "dir", 100, 1], ["empty", "dir", 0, 0]]);
    expect(partsOf(found, "photos").map((p) => p.name)).toEqual(["spring", "cover.jpg"]);
    expect(totalWords(partsOf(found, "photos"))).toBe("9.8 KB in 3 files");
    expect(biggestOf(found, "photos", 2).map((f) => f.path)).toEqual(["photos/spring/a.jpg", "photos/spring/b.jpg"]);
    expect(partsOf(without(found, "photos/spring"), "").find((p) => p.name === "photos")?.size).toBe(2000);
    expect(trailTo("", "photos/spring")).toEqual(["", "photos", "photos/spring"]);
    expect(trailTo("photos", "photos/spring")).toEqual(["photos", "photos/spring"]);
    expect([shareWords(1, 1000), shareWords(500, 1000), shareWords(0, 0)]).toEqual(["under 1%", "50%", ""]);
  });
});

describe("the same file more than once", () => {
  const io = (content: Record<string, string>, read: string[] = []) => ({ stopped: () => false, read: async (p: string) => { read.push(p); const text = content[p]; if (text === undefined) throw new Error("gone"); return text; } });
  const files = (...list: [string, number][]) => list.map(([path, size]) => ({ path, size }));
  it("reads only files of one size and compares what they hold", async () => {
    const read: string[] = [];
    const same = await findSame(files(["a/x.csv", 2000], ["b/y.csv", 2000], ["c/z.csv", 2000], ["only.csv", 2001], ["t1", 10], ["t2", 10]), io({ "a/x.csv": "1", "b/y.csv": "1", "c/z.csv": "2" }, read));
    expect(same).toEqual({ sets: [{ size: 2000, paths: ["a/x.csv", "b/y.csv"] }], notCompared: 0 });
    expect(read.sort()).toEqual(["a/x.csv", "b/y.csv", "c/z.csv"]);
  });
  it("leaves files that are too big, past the limit or unreadable, and counts them", async () => {
    const read: string[] = [];
    const big = SAME_LIMITS.file + 1;
    const same = await findSame(files(["v1.mov", big], ["v2.mov", big], ["a", 3000], ["b", 3000], ["c", 2000], ["d", 2000]), io({ a: "1", d: "1", c: "1" }, read), { ...SAME_LIMITS, total: 6000 });
    expect(same).toEqual({ sets: [], notCompared: 5 });
    expect(read).toEqual(["a", "b"]);
  });
  it("drops a set once one copy is left", () => {
    const same = { sets: [{ size: 1, paths: ["a/x", "b/x"] }, { size: 1, paths: ["a/y", "b/y", "c/y"] }], notCompared: 0 };
    expect(sameWithout(same, "a").sets).toEqual([{ size: 1, paths: ["b/y", "c/y"] }]);
  });
});
