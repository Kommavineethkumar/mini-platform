import { describe, expect, it } from "vitest";
import { afterComeBack, cameBack, FOLDER_CAP, folderTakenBanner, heldLine, libraryTarget, nextTaken, STORAGE_CAP, storageTakenLine } from "../src/accessTaken";

describe("what the Editor makes of access taken back on the map", () => {
  it("keeps only what the Editor knows, in a stable order, and lets a put-back clear it", () => {
    expect(nextTaken([], { lost: ["net.fetch", STORAGE_CAP, FOLDER_CAP], back: [] })).toEqual([FOLDER_CAP, STORAGE_CAP]);
    expect(nextTaken([FOLDER_CAP, STORAGE_CAP], { lost: [], back: [FOLDER_CAP] })).toEqual([STORAGE_CAP]);
    expect(nextTaken(["vault"], { lost: [], back: [] })).toEqual([]);
  });

  it("picks up again only when what it had lost comes back", () => {
    expect(cameBack([FOLDER_CAP], { lost: [], back: [FOLDER_CAP] }, FOLDER_CAP)).toBe(true);
    expect(cameBack([], { lost: [], back: [FOLDER_CAP] }, FOLDER_CAP)).toBe(false);
    expect(cameBack([FOLDER_CAP], { lost: [], back: [STORAGE_CAP] }, FOLDER_CAP)).toBe(false);
    expect(cameBack([FOLDER_CAP, STORAGE_CAP], { lost: [], back: [STORAGE_CAP] }, STORAGE_CAP)).toBe(true);
  });

  it("shows one calm banner for the folder, saying what stays and what waits", () => {
    expect(folderTakenBanner([STORAGE_CAP])).toBeUndefined();
    const b = folderTakenBanner([FOLDER_CAP]);
    expect(b?.title).toBe("The Editor can no longer reach this folder");
    expect(b?.body).toContain("Your open files stay here; saving waits until access comes back.");
    expect(b?.body).toContain("allow it again on the Editor's page in the Library");
    expect(b?.body).not.toContain("backup");
    expect(b?.held).toBeUndefined();
    expect(folderTakenBanner([FOLDER_CAP, STORAGE_CAP])?.body).toContain("It can't keep a backup of unsaved text either");
    const withSave = folderTakenBanner([FOLDER_CAP], { kind: "save", name: "a.ts" });
    expect(withSave?.held).toBe("a.ts is not saved yet. Your text stays here; save again once access comes back.");
    for (const v of [b, withSave]) expect(`${v?.title} ${v?.body} ${v?.held ?? ""}`).not.toMatch(/—|host\.fs|storage\.kv/);
  });

  it("says why an open waits", () => {
    expect(heldLine({ kind: "open", name: "b.md" })).toBe("b.md can't be opened until access comes back.");
  });

  it("says what lost storage means, but not when the folder is gone too", () => {
    expect(storageTakenLine([STORAGE_CAP])).toContain("can't remember your open files or keep a backup of unsaved text");
    expect(storageTakenLine([FOLDER_CAP, STORAGE_CAP])).toBeUndefined();
    expect(storageTakenLine([])).toBeUndefined();
  });

  it("only opens the Editor's own page in the Library, at what it can reach", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.editor", section: "granted", n: 5 } });
  });

  it("never overwrites unsaved text when the folder comes back", () => {
    expect(afterComeBack("one\r\ntwo", "one\ntwo", true)).toBe("same");
    expect(afterComeBack("one", "one", false)).toBe("same");
    expect(afterComeBack("theirs", "one", true)).toBe("changed");
    expect(afterComeBack("theirs", "one", false)).toBe("reload");
    expect(afterComeBack("one", undefined, true)).toBe("changed");
  });
});
