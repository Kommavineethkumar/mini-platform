// Undo for tasks added in one press (undo.ts): what may go again, and the words.
import { describe, expect, it } from "vitest";
import { UNDO_DELETE_MS, addedBack, addedLeft, addedWords, undoFor, undoMessage } from "../src/undo";

describe("tasks added in one press", () => {
  const u = { kind: "added" as const, id: "a", title: "A", to: "To do", made: [{ id: "a", updatedAt: 1 }, { id: "b", updatedAt: 2 }, { id: "c", updatedAt: 3 }, { id: "d", updatedAt: 4 }], expires: 0 };
  it("says how many went where", () => {
    expect(undoMessage(u)).toBe("4 tasks added to To do");
    expect(addedWords({ made: u.made.slice(0, 1), to: "To do" })).toBe("Added to To do");
    expect(undoFor(u)).toBe(UNDO_DELETE_MS);
  });
  it("takes back only what nobody changed, opened, commented on or deleted since", () => {
    const now = [{ id: "a", updatedAt: 1, commentCount: 0 }, { id: "b", updatedAt: 9, commentCount: 0 }, { id: "c", updatedAt: 3, commentCount: 1 }, { id: "x", updatedAt: 1, commentCount: 0 }];
    expect(addedLeft(u, now, null)).toEqual({ go: ["a"], stay: 2 });
    expect(addedLeft(u, now, "a")).toEqual({ go: [], stay: 3 });
    expect(addedBack(5, 0)).toBe("5 tasks taken back");
    expect(addedBack(1, 2)).toBe("1 task taken back; 2 were changed since and stay");
    expect(addedBack(0, 1)).toBe("This task was changed since, so it stays");
    expect(addedBack(0, 3)).toBe("Nothing was taken back: 3 were changed since and stay");
  });
});
