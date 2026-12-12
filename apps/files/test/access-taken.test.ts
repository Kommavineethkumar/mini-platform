import { describe, expect, it } from "vitest";
import { FOLDER_CAP, folderCameBack, folderTakenView, libraryTarget, nextTaken, STORAGE_CAP, storageTakenLine } from "../src/accessTaken";

describe("what Files makes of access taken back on the map", () => {
  it("keeps only what Files knows, in a stable order, and lets a put-back clear it", () => {
    expect(nextTaken([], { lost: ["net.fetch", STORAGE_CAP, FOLDER_CAP], back: [] })).toEqual([FOLDER_CAP, STORAGE_CAP]);
    expect(nextTaken([FOLDER_CAP, STORAGE_CAP], { lost: [], back: [FOLDER_CAP] })).toEqual([STORAGE_CAP]);
    expect(nextTaken(["vault"], { lost: [], back: [] })).toEqual([]);
  });

  it("reads the folder again only when the folder it had lost comes back", () => {
    expect(folderCameBack([FOLDER_CAP], { lost: [], back: [FOLDER_CAP] })).toBe(true);
    expect(folderCameBack([], { lost: [], back: [FOLDER_CAP] })).toBe(false);
    expect(folderCameBack([FOLDER_CAP], { lost: [], back: [STORAGE_CAP] })).toBe(false);
  });

  it("shows one panel without unsaved changes, and a banner that keeps them", () => {
    expect(folderTakenView([STORAGE_CAP], false)).toBeUndefined();
    const panel = folderTakenView([FOLDER_CAP], false);
    expect(panel?.kind).toBe("panel");
    expect(panel?.body).toContain("stopped watching the folder");
    expect(panel?.body).toContain("allow it again on Files' page in the Library");
    const banner = folderTakenView([FOLDER_CAP], true);
    expect(banner?.kind).toBe("banner");
    expect(banner?.body).toContain("Your unsaved changes stay here");
    for (const v of [panel, banner]) expect(`${v?.title} ${v?.body}`).not.toMatch(/—/);
  });

  it("says what lost storage means, but not when the folder is gone too", () => {
    expect(storageTakenLine([STORAGE_CAP])).toContain("can't keep recent files, bookmarks or checkpoints");
    expect(storageTakenLine([FOLDER_CAP, STORAGE_CAP])).toBeUndefined();
    expect(storageTakenLine([])).toBeUndefined();
  });

  it("only opens Files' own page in the Library, at what it can reach", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.files", section: "granted", n: 5 } });
  });
});
