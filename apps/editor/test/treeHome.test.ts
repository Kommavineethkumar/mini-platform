// What the file list starts from and what it is called (src/desk/treeHome.ts), and the lists kept apart. Pure.
import { expect, it } from "vitest";
import type { DeskProject } from "@mini/kit";
import { FileLists, foldersTo, homeFiles, homeWords, newFileIn, treeHome } from "../src/desk/treeHome";

// The word a host path starts with, as the manifest and the calls write it.
const WS = "${workspace}";

const project = (folder?: string, name = "Shop", id = "shop"): DeskProject => ({ id, name, color: "", ids: new Set(), ...(folder ? { folder } : {}) });

it("starts at the project's folder, and at the workspace's outside projects or in one with no folder here", () => {
  const none = treeHome(null, false);
  expect(none).toEqual({ key: "", root: "", folder: "", project: null });
  expect([treeHome(project(), false), treeHome(project(), true), treeHome(project("/elsewhere/shop"), false), treeHome(project(WS), false)]).toEqual([none, none, none, none]);
  expect(treeHome(project(`${WS}/apps/shop`), false)).toMatchObject({ root: "apps/shop", folder: "apps/shop" });
  expect(treeHome(project("apps\\shop\\"), false).root).toBe("apps/shop"); // as Windows writes it
  expect(treeHome(project("shop"), true)).toMatchObject({ root: "", folder: "shop" });
  // Every list its own: two projects on one folder, one project's two lists, and a project given another folder.
  expect(new Set([treeHome(project("shop"), false), treeHome(project("shop"), true), treeHome(project("shop", "B", "b"), false), treeHome(project("store"), false), none].map((x) => x.key)).size).toBe(5);
});

it("is called by the project's name, and by none while someone else may be looking", () => {
  const say = (p: DeskProject | null, all: boolean) => Object.values(homeWords(treeHome(p, all)));
  expect(say(null, false).slice(0, 2)).toEqual(["Files", "Files"]);
  expect(say(project("shop"), false)).toEqual(["Shop", "Files in Shop", "Show all", "Show all files"]);
  expect(say(project("shop"), true)).toEqual(["Files", "Files", "Only Shop", "Show only the files in Shop"]);
  expect(say(project("shop", ""), false).slice(0, 2)).toEqual(["A project", "Files in this project"]);
  expect(say(project("shop", ""), true).slice(2)).toEqual(["Only this project", "Show only the files in this project"]);
  expect([newFileIn("", false), newFileIn("shop", false), newFileIn("shop", true)]).toEqual(["in the workspace folder", "in shop/", "in shop/, a folder that will be made"]);
});

it("offers the project's own files to start with", () => {
  const file = (name: string) => ({ name, kind: "file" as const, size: 0, mtime: 0 }), dirs = { "": { entries: [file("top.md")] }, shop: { entries: [file("b.ts"), file("README.md")] } };
  expect(homeFiles(treeHome(project("shop"), true), dirs)).toEqual(["shop/README.md", "shop/b.ts"]);
  expect(homeFiles(treeHome(null, false), dirs)).toEqual(["top.md"]);
  expect(homeFiles(treeHome(project("gone"), false), dirs)).toEqual([]);
});

it("opens only the folders between the list's start and the file", () => {
  expect(foldersTo("apps/shop/src/a/b.ts", "")).toEqual(["apps", "apps/shop", "apps/shop/src", "apps/shop/src/a"]);
  expect(foldersTo("apps/shop/src/a/b.ts", "apps/shop")).toEqual(["apps/shop/src", "apps/shop/src/a"]);
  expect([foldersTo("apps/shop/a.ts", "apps/shop"), foldersTo("apps/shop2/x/a.ts", "apps/shop"), foldersTo("a.ts", "")]).toEqual([[], [], []]);
});

it("keeps each list, follows a move in all of them, and brings the file in front into sight when it is news", () => {
  const lists = new FileLists(), shop = treeHome(project("apps/shop"), false), all = treeHome(project("apps/shop"), true), out = treeHome(null, false);
  const open = (h: typeof shop) => [...lists.of(h.key).expanded];
  lists.reveal(out, "docs/a.md"); lists.reveal(shop, "apps/shop/src/a.ts");
  expect([lists.reveal(shop, "docs/x/a.md"), open(shop), open(out)]).toEqual([[], ["apps/shop/src"], ["docs"]]);
  // Everything, the first time: open around the project's files as they were.
  lists.cross(shop, all, null);
  expect([open(all), lists.of(all.key).place.seek]).toEqual([["apps", "apps/shop", "apps/shop/src"], "apps/shop"]);
  lists.of(all.key).place.seek = null; lists.of(all.key).expanded = new Set();
  // Back and forth with the same file in front changes nothing; a file opened since is shown.
  lists.cross(all, shop, null); lists.cross(shop, all, null);
  expect([open(all), lists.of(all.key).place.seek]).toEqual([[], null]);
  lists.cross(all, shop, null); lists.cross(shop, all, "docs/x/a.md");
  expect([open(all), lists.of(all.key).place.seek]).toEqual([["docs", "docs/x"], "docs/x/a.md"]);
  // The project's list has no place for a file outside it.
  lists.cross(all, shop, "docs/x/a.md");
  expect([open(shop), lists.of(shop.key).place.seek]).toEqual([["apps/shop/src"], null]);
  lists.of(shop.key).dir = "apps/shop/src";
  lists.moved("apps/shop/src", "apps/shop/lib"); lists.moved("docs", "notes");
  expect([open(shop), lists.of(shop.key).dir, open(out), open(all)]).toEqual([["apps/shop/lib"], "apps/shop/lib", ["notes"], ["notes", "notes/x"]]);
  lists.clear();
  expect([open(shop), open(out)]).toEqual([[], []]);
});
