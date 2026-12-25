import { describe, expect, it } from "vitest";
import { findTables, type Listed } from "../src/walk";

const MINUTE = 60_000;
type Tree = { [name: string]: Tree | number };
const listOf = (tree: Tree, asked: string[] = []) => async (folder: string): Promise<Listed[]> => {
  asked.push(folder);
  let at: Tree | number = tree;
  for (const p of folder.split("/").filter(Boolean)) at = (at as Tree)[p];
  return Object.entries(at as Tree).map(([name, v]) => (typeof v === "number" ? { name, kind: "file", size: 1, mtime: v * MINUTE } : { name, kind: "dir", size: 0, mtime: 0 }));
};

describe("looking for table files", () => {
  it("finds them newest first and stays out of hidden folders, packages and places for keys", async () => {
    const asked: string[] = [];
    const tree = { "a.csv": 1, "notes.txt": 9, ".secret.csv": 9, "~$b.xlsx": 9, work: { "B.XLSX": 5, "c.tsv": 3 }, node_modules: { "x.csv": 9 }, ".git": { "y.csv": 9 }, tokens: { "z.csv": 9 }, ".ssh": { "k.csv": 9 } };
    const r = await findTables(listOf(tree, asked));
    expect(r).toEqual({ files: [{ path: "work/B.XLSX", size: 1, mtime: 5 * MINUTE }, { path: "work/c.tsv", size: 1, mtime: 3 * MINUTE }, { path: "a.csv", size: 1, mtime: MINUTE }], part: false });
    expect(asked).toEqual(["", "work"]);
  });

  it("lists files saved in the same minute by name, as people count", async () => {
    const tree = { "list-10.csv": 5.2, "list-2.csv": 5.1, "list-1.csv": 5.9, "new.csv": 6, "old.csv": 1 };
    expect((await findTables(listOf(tree))).files.map((f) => f.path)).toEqual(["new.csv", "list-1.csv", "list-2.csv", "list-10.csv", "old.csv"]);
  });

  it("stops at its limits and says that it did", async () => {
    const wide: Tree = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, { "t.csv": i }]));
    const asked: string[] = [];
    expect((await findTables(listOf(wide, asked), { limits: { folders: 10 } })).part).toBe(true);
    expect(asked).toHaveLength(10);
    const r = await findTables(listOf(wide), { limits: { files: 3 } });
    expect([r.files.map((f) => f.mtime / MINUTE), r.part]).toEqual([[49, 48, 47], true]);
    const deep: Tree = { a: { b: { c: { "t.csv": 1 } } } };
    expect(await findTables(listOf(deep), { limits: { depth: 2 } })).toEqual({ files: [], part: true });
    let t = 0;
    expect((await findTables(listOf(wide), { now: () => (t += 1000), limits: { ms: 3000 } })).part).toBe(true);
  });

  it("goes on past a folder that will not open, and fails when the workspace itself will not", async () => {
    const list = listOf({ "a.csv": 1, shut: { "b.csv": 2 } });
    const r = await findTables(async (f) => { if (f === "shut") throw new Error("no"); return list(f); });
    expect([r.files.length, r.part]).toEqual([1, true]);
    await expect(findTables(async () => { throw new Error("no folder"); })).rejects.toThrow("no folder");
  });
});
