// Folders: the pure rules (src/folders.ts).
import { describe, expect, it } from "vitest";
import { MAX_FOLDERS, MAX_FOLDER_DEPTH, addFolder, changeFolder, childFolders, dropFolder, folderCounts, folderName, folderOf, folderPath, folderTree, readFolders, withDescendants, type Folder } from "../src/folders";

const tree: Folder[] = [
  { id: "f_work", name: "Work" },
  { id: "f_q3", name: "Q3", parent: "f_work" },
  { id: "f_plans", name: "Plans", parent: "f_q3" },
  { id: "f_home", name: "Home" },
];

describe("folders", () => {
  it("folders nest: a folder is made inside another and reads as a path", () => {
    const a = addFolder([], { name: "  Work " }, "f_a");
    expect(a.folder).toEqual({ id: "f_a", name: "Work" });
    const b = addFolder(a.folders, { name: "Q3", parent: "f_a" }, "f_b");
    expect(b.folder).toEqual({ id: "f_b", name: "Q3", parent: "f_a" });
    expect(folderPath(b.folders, "f_b")).toBe("Work / Q3");
    expect(folderTree(b.folders)).toEqual([
      { id: "f_a", name: "Work", path: "Work", depth: 1 },
      { id: "f_b", name: "Q3", parent: "f_a", path: "Work / Q3", depth: 2 },
    ]);
  });

  it("lists a level A to Z and the tree top to bottom", () => {
    expect(childFolders(tree, undefined).map((f) => f.name)).toEqual(["Home", "Work"]);
    expect(folderTree(tree).map((f) => f.path)).toEqual(["Home", "Work", "Work / Q3", "Work / Q3 / Plans"]);
  });

  it("refuses a name that is empty, too long, or already used in the same place", () => {
    expect(() => folderName("   ")).toThrow("A folder needs a name.");
    expect(() => folderName(7)).toThrow("A folder needs a name.");
    expect(() => folderName("x".repeat(61))).toThrow(/at most 60 characters/);
    expect(folderName("a\n b\t c")).toBe("a b c");
    expect(() => addFolder(tree, { name: "work" })).toThrow("There is already a folder named “work”.");
    expect(() => addFolder(tree, { name: "q3", parent: "f_work" })).toThrow("There is already a folder named “q3” in “Work”.");
    // The same name in another place is fine.
    expect(addFolder(tree, { name: "Q3", parent: "f_home" }, "f_x").folder.parent).toBe("f_home");
  });

  it("refuses a parent that is gone or not a folder id", () => {
    expect(() => addFolder(tree, { name: "A", parent: "f_gone" })).toThrow("That folder is no longer there.");
    expect(() => addFolder(tree, { name: "A", parent: "../x" })).toThrow(/"parent" must be a folder id/);
  });

  it("bounds how deep and how many", () => {
    let folders: Folder[] = [];
    let parent: string | undefined;
    for (let i = 0; i < MAX_FOLDER_DEPTH; i++) { folders = addFolder(folders, { name: `L${i}`, parent }, `f_l${i}`).folders; parent = `f_l${i}`; }
    expect(() => addFolder(folders, { name: "deeper", parent })).toThrow("Folders can sit at most 5 deep.");
    const many: Folder[] = Array.from({ length: MAX_FOLDERS }, (_, i) => ({ id: `f_${i}`, name: `F${i}` }));
    expect(() => addFolder(many, { name: "one more" })).toThrow(/at most 200 folders/);
  });

  it("moving a folder takes the folders inside it along, and never into itself", () => {
    const moved = changeFolder(tree, "f_q3", { parent: "f_home" });
    expect(moved.changed).toBe(true);
    expect(folderPath(moved.folders, "f_plans")).toBe("Home / Q3 / Plans");
    expect(changeFolder(tree, "f_q3", { parent: null }).folder).toEqual({ id: "f_q3", name: "Q3" });
    expect(() => changeFolder(tree, "f_work", { parent: "f_work" })).toThrow("A folder cannot be moved into itself.");
    expect(() => changeFolder(tree, "f_work", { parent: "f_plans" })).toThrow("A folder cannot be moved into a folder inside it.");
    expect(changeFolder(tree, "f_q3", { parent: "f_work" }).changed).toBe(false);
  });

  it("a move that would nest too deep is refused", () => {
    const deep: Folder[] = [
      { id: "f_a", name: "A" }, { id: "f_b", name: "B", parent: "f_a" }, { id: "f_c", name: "C", parent: "f_b" }, { id: "f_d", name: "D", parent: "f_c" },
      { id: "f_x", name: "X" }, { id: "f_y", name: "Y", parent: "f_x" },
    ];
    expect(() => changeFolder(deep, "f_x", { parent: "f_d" })).toThrow("Folders can sit at most 5 deep.");
    expect(changeFolder(deep, "f_y", { parent: "f_d" }).changed).toBe(true);
  });

  it("renames, refusing a name its neighbour has", () => {
    expect(changeFolder(tree, "f_home", { name: "House" }).folder).toEqual({ id: "f_home", name: "House" });
    expect(() => changeFolder(tree, "f_home", { name: "WORK" })).toThrow("There is already a folder named “WORK”.");
    // Its own name in another case is a rename, not a clash.
    expect(changeFolder(tree, "f_home", { name: "HOME" }).folder.name).toBe("HOME");
    expect(() => changeFolder(tree, "f_gone", { name: "x" })).toThrow("That folder is no longer there.");
  });

  it("dropping a folder drops the folders inside it", () => {
    const out = dropFolder(tree, "f_work");
    expect([...out.removed].sort()).toEqual(["f_plans", "f_q3", "f_work"]);
    expect(out.folders).toEqual([{ id: "f_home", name: "Home" }]);
    expect([...withDescendants(tree, "f_gone")]).toEqual([]);
  });

  it("a note in a folder that is gone is in no folder", () => {
    expect(folderOf({ folder: "f_q3" }, tree)).toBe("f_q3");
    expect(folderOf({ folder: "f_gone" }, tree)).toBeUndefined();
    expect(folderOf({}, tree)).toBeUndefined();
  });

  it("counts a folder's notes with the notes of the folders inside it", () => {
    const counts = folderCounts([{ folder: "f_plans" }, { folder: "f_q3" }, { folder: "f_home" }, {}, { folder: "f_gone" }], tree);
    expect(Object.fromEntries(counts)).toEqual({ f_work: 2, f_q3: 2, f_plans: 1, f_home: 1 });
  });

  it("reads stored folders defensively: junk dropped, a lost parent or a loop cut", () => {
    expect(readFolders(null)).toEqual([]);
    expect(readFolders([{ id: "f_a", name: "A", parent: "f_gone" }, { id: "nope", name: "B" }, { id: "f_c", name: " " }, 7, { id: "f_a", name: "twin" }])).toEqual([{ id: "f_a", name: "A" }]);
    const loop = readFolders([{ id: "f_a", name: "A", parent: "f_b" }, { id: "f_b", name: "B", parent: "f_a" }]);
    expect(folderTree(loop).map((f) => f.name).sort()).toEqual(["A", "B"]);
  });
});
