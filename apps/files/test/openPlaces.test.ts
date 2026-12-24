import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { draftKey, draftValue, readDraft } from "../src/draftKeep";
import { placeOfKey, placeParams, sharedRows, shownPlace, stillThere } from "../src/openPlaces";

describe("open places", () => {
  it("tells a file's key from a folder's, and turns each into the params that open it", () => {
    expect(placeOfKey("docs/a.md")).toEqual({ kind: "file", path: "docs/a.md" });
    expect(placeOfKey("docs/")).toEqual({ kind: "folder", path: "docs" });
    for (const bad of ["", "/", "../secret", "/etc/passwd"]) expect(placeOfKey(bad)).toBeNull();
    expect(placeParams("docs/a.md")).toEqual({ path: "docs/a.md" });
    expect(placeParams("docs/")).toEqual({ folder: "docs" });
  });

  it("has a row for a chosen file or folder, none at home, and waits while a folder is read", () => {
    expect(shownPlace({ file: "docs/a.md", folder: "", settled: false })).toEqual({ key: "docs/a.md", title: "a.md", subtitle: "docs" });
    expect(shownPlace({ file: null, folder: "docs", settled: true })).toEqual({ key: "docs/", title: "docs", subtitle: "Workspace" });
    expect(shownPlace({ file: null, folder: "docs", settled: false })).toBeUndefined();
    expect(shownPlace({ file: null, folder: "", settled: true })).toBeNull();
  });

  it("says a place is gone only when its folder says so", async () => {
    const list = async (folder: string) => {
      if (folder === "gone") throw Object.assign(new Error("gone"), { code: "not_found" });
      if (folder === "shut") throw new Error("no access");
      return { entries: [{ path: "docs" }] };
    };
    expect(await stillThere("docs", list)).toBe(true);
    expect(await stillThere("other", list)).toBe(false);
    expect(await stillThere("gone/a.md", list)).toBe(false);
    expect(await stillThere("shut/a.md", list)).toBe(true);
  });

  it("leaves the row of a place another view shows too, but closes it when the person asks", async () => {
    const removed: string[][] = [], left = new Set(["open:docs/"]);
    const rows = sharedRows({
      upsert: async () => 0, on: () => () => {},
      list: async () => [{ id: "open:docs/", kind: "item", title: "docs", ownerInstance: "v2" }],
      remove: async (ids) => { removed.push(ids); return ids.length; },
    }, "v1", left, () => undefined);
    await rows.remove(["open:docs/"]);
    expect(removed).toEqual([]);
    await rows.remove(["open:docs/"]);
    expect(removed).toEqual([["open:docs/"]]);
  });

  it("asks for private rows with a named plus", () => {
    expect(manifest.capabilities.find((c) => c.id === "shell.sidebar")).toMatchObject({ privacy: "private", create: "Open another folder" });
  });
});

describe("kept drafts", () => {
  it("reads back only a draft of the same file", () => {
    const kept = { path: "a.md", text: "new", base: "old", revision: "r" };
    expect(readDraft(kept, "a.md")).toEqual(kept);
    for (const bad of [null, "text", { ...kept, path: "b.md" }, { path: "a.md" }]) expect(readDraft(bad, "a.md")).toBeNull();
    expect(draftKey("x".repeat(5000)).length).toBeLessThan(60);
  });

  it("gives up the text a long file began with before the edit", () => {
    const text = "x".repeat(600_000);
    expect(draftValue({ path: "a", text, base: text, revision: "r" })).toEqual({ path: "a", text, revision: "r" });
    expect(draftValue({ path: "a", text: "b", base: "c" }).base).toBe("c");
  });
});
