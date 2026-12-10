// One surface in Notes, the words: when a note cannot be on a canvas, how long a sticky may be, and what Delete says of the others.
import { describe, expect, it } from "vitest";
import { SURFACE_TEXT_MAX } from "@mini/types/oneSurface";
import { deleteWords, listOf, separateWords, surfaceRefusal, takeRefusal, takenWords, tooLongForSticky } from "../src/surface";

const ok = { onDevice: true, readOnly: false, conflict: false, trash: false, locked: false };

describe("One surface in Notes", () => {
  it("only a note on this device that can be changed now goes on a canvas", () => {
    expect(surfaceRefusal(ok)).toBeNull();
    expect(surfaceRefusal({ ...ok, onDevice: false })).toMatch(/on this device/);
    expect(surfaceRefusal({ ...ok, readOnly: true })).toMatch(/view only/);
    expect(surfaceRefusal({ ...ok, trash: true })).toMatch(/Trash/);
    expect(surfaceRefusal({ ...ok, conflict: true })).toMatch(/which version/);
    expect(surfaceRefusal({ ...ok, locked: true })).toMatch(/being deleted/);
  });

  it("a sticky holds at most SURFACE_TEXT_MAX characters, and longer text is never cut", () => {
    expect(tooLongForSticky("x".repeat(SURFACE_TEXT_MAX))).toBe(false);
    expect(tooLongForSticky("x".repeat(SURFACE_TEXT_MAX + 1))).toBe(true);
  });

  it("Delete says the other places stay and stop following", () => {
    expect(deleteWords([])).toBe("");
    expect(deleteWords(["Launch canvas"])).toBe("It stays on Launch canvas, which no longer follows this note.");
    expect(deleteWords(["Launch canvas", "Q3 board"])).toBe("It stays on Launch canvas and Q3 board, which no longer follow this note.");
    expect(listOf(["A", "B", "C"])).toBe("A, B and C");
  });

  it("'Make a separate copy' says which places keep their words", () => {
    expect(separateWords(["Launch canvas"])).toBe("Separate now: Launch canvas keeps its own copy and no longer follows this note.");
    expect(separateWords(["Launch canvas", "Personal board"])).toBe("Separate now: Launch canvas and Personal board keep their own copy and no longer follow this note.");
  });

  it("takes a sticky or a card only as a note on this device: never a team's notes, never view-only notes", () => {
    const can = { onDevice: true, readOnly: false, loaded: true };
    expect(takeRefusal(can)).toBeNull();
    expect(takeRefusal({ ...can, onDevice: false })).toBe("These are your team's notes, and a linked note stays on this device. Only notes on this device can hold one.");
    expect(takeRefusal({ ...can, readOnly: true })).toBe("These notes are view only.");
    expect(takeRefusal({ ...can, loaded: false })).toBe("Notes is not open yet.");
    expect(takenWords("Plan")).toBe("Plan is in Notes now, the same as on its board, not a copy. Edit it in either place.");
    expect(takenWords("")).toMatch(/^A new note is in Notes now/);
  });
});
