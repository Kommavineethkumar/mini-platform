// Labs, Ask from where it asked, round thirty-nine: the words of the file request card (core/askCells.ts).
import { describe, expect, it } from "vitest";
import { FILE_UNDO_CELL, fileCostCell, fileKinds, fileWhatCell } from "./askCells";

describe("file request cells", () => {
  it("names what is asked, for whom, and the kinds the page accepts, kept short", () => {
    expect(fileWhatCell(false, [], "photos.example")).toBe("A file you pick, for photos.example");
    expect(fileWhatCell(true, [".png", ".jpg"], "photos.example")).toBe("Files you pick, for photos.example (.png, .jpg)");
    expect(fileWhatCell(false, [], "")).toBe("A file you pick, for this page");
    expect(fileKinds(["a", "b", "c", "d", "e", " a "])).toBe(" (a, b, c, d, …)");
    expect(fileKinds([" ", ""])).toBe("");
  });

  it("says the page gets only what is picked, and that Mini can't take a file back", () => {
    expect(fileCostCell(false, "photos.example")).toBe("photos.example gets only what you pick in the next window, and can upload it.");
    expect(fileCostCell(true, "")).toBe("This page gets only what you pick in the next window, and can upload them.");
    expect(FILE_UNDO_CELL).toContain("Cancel sends nothing");
    expect(FILE_UNDO_CELL).not.toContain("—");
  });
});
