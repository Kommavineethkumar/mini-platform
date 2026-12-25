// Finding across the projects of a workspace (Labs, src/desk/finding.ts), the pure half: which files are a project's, what comes first
// in Quick open, and that a search of a project looks at that project alone.
import { describe, expect, it, vi } from "vitest";
import { parseProjectDesk } from "@mini/kit";
import { besideFolder, filesOf, projectsOf } from "../src/desk/finding";
import { fsx, walkFiles } from "../src/files";
import { PROJECT_BOOST, rankFiles } from "../src/fuzzy";
import { filesFirst, findFiles } from "../src/lineRef";
import { NameIndex } from "../src/names/index";
import { findNames } from "../src/names/names";
import { WORKSPACE } from "../src/paths";
import { searchWorkspace, type SearchDeps } from "../src/search";

const word = parseProjectDesk({ workspace: "w", here: "shop", projects: [
  { id: "shop", name: "Shop", color: "#0a84ff", folder: `${WORKSPACE}/shop`, ids: ["notes/shop.md"] },
  { id: "api", name: "Api", color: "#34c759", folder: "shop/api", ids: [] },
  { id: "trip", name: "Trip", color: "#ff9f0a", folder: "trip", ids: ["shop/lent.ts"] },
] });
const of = projectsOf(word), mine = filesOf(word?.here ?? null, of);

describe("whose a file is", () => {
  it("is the project's by hand or by its folder, the deepest one, and by hand first", () => {
    expect(["shop/a.ts", "notes/shop.md", "shop/api/a.ts", "shop/lent.ts", "trip/a.ts", "shopping/a.ts", "a.ts"].map((p) => of(p)?.name ?? null)).toEqual(["Shop", "Shop", "Api", "Trip", "Trip", null, null]);
    expect(["shop/a.ts", "notes/shop.md", "shop/api/a.ts", "shop/lent.ts", "trip/a.ts", "shopping/a.ts"].filter(mine)).toEqual(["shop/a.ts", "notes/shop.md"]);
    expect(filesOf(null, of)("shop/a.ts")).toBe(false);
    expect(word?.here && besideFolder(word.here, "shop")).toEqual(["notes/shop.md"]);
  });
});

describe("what Quick open lists first", () => {
  const files = ["package.json", "shop/deep/down/in/here/package.json", "trip/package.json"];
  it("the project's among equals, however deep it is", () => {
    expect(rankFiles(files, "package.json").map((m) => m.path)[0]).toBe("package.json");
    expect(rankFiles(files, "package.json", 50, mine).map((m) => m.path)).toEqual(["shop/deep/down/in/here/package.json", "package.json", "trip/package.json"]);
    expect(findFiles(["trip/src/a.ts", "shop/more/src/a.ts"], "src/a.ts:12", undefined, 40, mine).map((m) => [m.path, m.line])).toEqual([["shop/more/src/a.ts", 12], ["trip/src/a.ts", 12]]);
  });
  it("a clearly better match elsewhere still wins", () => {
    // The whole name and its beginning, against letters that are only somewhere in a name of the project.
    for (const [q, best, near] of [["cart.ts", "trip/cart.ts", "shop/chart.test.ts"], ["cart", "trip/cart.ts", "shop/old-cart.ts"]] as const)
      expect(rankFiles([near, best], q, 50, mine).map((m) => m.path), q).toEqual([best, near]);
    // The very letters of the name, not of the folder.
    expect(rankFiles(["shop/index.ts", "trip/shop.ts"], "shop", 50, mine)[0]?.path).toBe("trip/shop.ts");
    expect(PROJECT_BOOST).toBeLessThan(7);
  });
  it("with nothing typed: the open files, the project's, the rest", () => {
    const all = ["a.ts", "shop/a.ts", "shop/b.ts", "trip/a.ts"];
    expect(filesFirst(all, ["trip/a.ts"], 30, mine)).toEqual(["trip/a.ts", "shop/a.ts", "shop/b.ts", "a.ts"]);
    expect(filesFirst(all, ["trip/a.ts"], 2, mine)).toEqual(["trip/a.ts", "shop/a.ts", "shop/b.ts"]);
    expect(filesFirst(all, ["trip/a.ts"])).toEqual(["trip/a.ts", "a.ts", "shop/a.ts", "shop/b.ts"]);
  });
});

describe("a search of a project", () => {
  const texts: Record<string, string> = { "shop/a.ts": "stall", "trip/a.ts": "stall", "notes/shop.md": "stall", "a.ts": "stall" };
  const deps = (over: Partial<SearchDeps> = {}): SearchDeps => ({
    remote: async () => null, walk: async (within) => ({ files: Object.keys(texts).filter((p) => !within || p.startsWith(`${within}/`)).map((path) => ({ path, size: 5 })), truncated: false }),
    read: async (p) => { const t = texts[p]; if (t === undefined) throw new Error("gone"); return t; }, buffers: new Map(), ...over,
  });
  const found = async (d: SearchDeps, within = "shop") => { const r = await searchWorkspace("stall", { ...(within ? { within } : {}), keepTexts: true }, d); return [r?.groups.map((g) => g.path), [...r?.texts?.keys() ?? []].sort(), r?.truncated]; };
  it("asks for its folder, and lists nothing from outside it: no open file, nor what an older Files answers all the same", async () => {
    const remote = vi.fn(async () => ({ paths: ["shop/a.ts", "trip/a.ts"], truncated: false })), buffers = new Map([["trip/a.ts", "stall, edited"], ["shop/b.ts", "stall, edited"]]);
    expect(await found(deps({ remote, buffers }))).toEqual([["shop/a.ts", "shop/b.ts"], ["shop/a.ts", "shop/b.ts"], false]);
    expect(remote).toHaveBeenCalledExactlyOnceWith("stall", "shop");
    expect(await found(deps({ buffers }))).toEqual([["shop/a.ts", "shop/b.ts"], ["shop/a.ts", "shop/b.ts"], false]);
  });
  it("takes in the project's files from elsewhere, and passes over one that is gone", async () => {
    expect(await found(deps({ also: ["notes/shop.md", "notes/gone.md"] }))).toEqual([["notes/shop.md", "shop/a.ts"], ["notes/shop.md", "shop/a.ts"], false]);
    expect((await found(deps({ also: ["notes/gone.md"] }), ""))[0]).toEqual(["a.ts", "notes/shop.md", "shop/a.ts", "trip/a.ts"]);
  });
  it("walks its folder alone, so a large one elsewhere uses up no limit", async () => {
    const tree: Record<string, { name: string; kind: string; size: number }[]> = {
      "": [{ name: "big", kind: "dir", size: 0 }, { name: "shop", kind: "dir", size: 0 }], big: Array.from({ length: 50 }, (_, i) => ({ name: `${i}.ts`, kind: "file", size: 1 })),
      shop: [{ name: "a.ts", kind: "file", size: 1 }, { name: "in", kind: "dir", size: 0 }], "shop/in": [{ name: "b.ts", kind: "file", size: 1 }],
    };
    const list = vi.spyOn(fsx, "list").mockImplementation(async (dir) => (tree[dir] ?? []) as never);
    try {
      expect((await walkFiles(10)).files.some((f) => f.path.startsWith("shop/"))).toBe(false);
      list.mockClear();
      expect(await walkFiles(10, 10, undefined, "shop")).toEqual({ files: [{ path: "shop/a.ts", size: 1 }, { path: "shop/in/b.ts", size: 1 }], truncated: false });
      expect(list.mock.calls.map((c) => c[0])).toEqual(["shop", "shop/in"]);
    } finally { list.mockRestore(); }
  });
});

it("a name is looked for in the project before the best are cut off", async () => {
  const files = new Map([...Array.from({ length: 40 }, (_, i) => [`trip/f${i}.ts`, `export function cart${i}() {}\n`] as const), ["shop/a.ts", "export function myOldCartThing() {}\n"]]);
  const index = new NameIndex({ list: async (dir) => (dir ? [...files].filter(([p]) => p.startsWith(`${dir}/`)).map(([p, t]) => ({ name: p.slice(dir.length + 1), kind: "file", size: t.length, mtime: 1 })) : ["trip", "shop"].map((name) => ({ name, kind: "dir", size: 0, mtime: 1 }))), read: async (p) => files.get(p) ?? "", skipDir: () => false, now: () => performance.now(), rest: async () => {} });
  await index.build();
  expect(findNames(index, "cart", "", 5).map((f) => f.path).some((p) => p.startsWith("shop/"))).toBe(false);
  expect(findNames(index, "cart", "", 5, (p) => p.startsWith("shop/")).map((f) => [f.name, f.path])).toEqual([["myOldCartThing", "shop/a.ts"]]);
});
