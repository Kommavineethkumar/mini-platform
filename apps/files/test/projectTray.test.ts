// The project's tray, its rules: which papers lie on it, and what is known to be gone (src/project/tray.ts).
import { describe, expect, it, vi } from "vitest";
import { byFolder, goneFrom, MAX_LOOKS, papersOf } from "../src/project/tray";

const ids = (...list: string[]) => ({ ids: new Set(list) });

describe("the papers of a project", () => {
  it("are its files and folders, the last put in first, and only what Files has rows for", () => {
    expect(papersOf(null)).toEqual([]);
    expect(papersOf(ids("open:a.md", "open:trips/", "open:trips/plan.md", "found:x", "open:", "open:../out.md", "open:.ssh/id", "open:.env"))).toEqual([
      { kind: "file", path: "trips/plan.md" }, { kind: "folder", path: "trips" }, { kind: "file", path: "a.md" },
    ]);
  });
  it("start with the folder its work is in, once, when that is a folder of this workspace", () => {
    expect(papersOf({ ...ids("open:app/", "open:a.md"), folder: "app/" })).toEqual([{ kind: "folder", path: "app", own: true }, { kind: "file", path: "a.md" }]);
    for (const folder of ["/somewhere/else", "../up", "C:\\work", ".aws", "", "."]) expect(papersOf({ ...ids("open:a.md"), folder })).toEqual([{ kind: "file", path: "a.md" }]);
  });
});

describe("what is gone", () => {
  it("is asked with one listing a folder, not of the top one, and of a bounded number", () => {
    expect(byFolder(["a.md", "x/1", "x/2", "y/z/3"])).toEqual([["x", ["x/1", "x/2"]], ["y/z", ["y/z/3"]]]);
    expect(byFolder(Array.from({ length: 40 }, (_, i) => `f${i}/a`))).toHaveLength(MAX_LOOKS);
  });
  it("is said only when the listing, or the missing folder, says so", async () => {
    const list = vi.fn(async () => ({ entries: [{ path: "x/1" }] }));
    expect(await goneFrom("x", ["x/1", "x/2"], list)).toEqual(["x/2"]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(await goneFrom("x", ["x/1"], async () => { throw Object.assign(new Error("no"), { code: "not_found" }); })).toEqual(["x/1"]);
    expect(await goneFrom("x", ["x/1"], async () => { throw Object.assign(new Error("no"), { code: "forbidden" }); })).toEqual([]);
  });
});
