import { describe, expect, it } from "vitest";
import { LOOK_MAX_LINES, foldRows, lookRows, lookState, lookSummary, lookTitle, rewindLookOf, type RewindLook } from "../src/rewindLook";

const TEXT: RewindLook = { noteId: "n_1", kind: "text", revisionId: "r_a", expectedUpdatedAt: 3_000, step: "Edit note", turn: 2 };

describe("Replay's take-back drawn over a note: the ask", () => {
  it("reads a version restore and a move to Trash from view params", () => {
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "text", revisionId: "r_a", expectedUpdatedAt: 3_000, step: "Edit note", turn: 2 } })).toEqual(TEXT);
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: 5, step: "Create note", turn: 1 } }))
      .toEqual({ noteId: "n_1", kind: "trash", expectedUpdatedAt: 5, step: "Create note", turn: 1 });
  });

  it("draws nothing for a malformed ask", () => {
    expect(rewindLookOf({ noteId: "n_1" })).toBeUndefined();
    expect(rewindLookOf({ rewindLook: { kind: "trash", expectedUpdatedAt: 1 } })).toBeUndefined();
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "text", expectedUpdatedAt: 1 } })).toBeUndefined();
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "text", revisionId: "../x", expectedUpdatedAt: 1 } })).toBeUndefined();
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "write", expectedUpdatedAt: 1 } })).toBeUndefined();
    expect(rewindLookOf({ noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: "1" } })).toBeUndefined();
    expect(rewindLookOf({ noteId: "a b", rewindLook: { kind: "trash", expectedUpdatedAt: 1 } })).toBeUndefined();
    expect(rewindLookOf("n_1")).toBeUndefined();
  });

  it("keeps the step's title to one plain line", () => {
    const l = rewindLookOf({ noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: 1, step: `a‮\nb${"x".repeat(200)}` } });
    expect(l?.step.startsWith("a b")).toBe(true);
    expect([...(l?.step ?? "")].length).toBe(80);
    expect(l?.turn).toBe(1);
    expect(lookTitle(TEXT)).toBe("If Replay takes back “Edit note” in turn 2");
  });
});

describe("Replay's take-back drawn over a note: the drawing", () => {
  it("marks the lines that would go and those that come back", () => {
    expect(lookRows("Plan\nnew line\nend", "Plan\nold line\nend")).toEqual([
      { kind: "same", text: "Plan" }, { kind: "back", text: "old line" }, { kind: "gone", text: "new line" }, { kind: "same", text: "end" },
    ]);
    expect(lookRows("a\nb", "a\nb")).toEqual([{ kind: "same", text: "a" }, { kind: "same", text: "b" }]);
    expect(lookRows("a\nb\nc", "a\nc")?.filter((r) => r.kind !== "same")).toEqual([{ kind: "gone", text: "b" }]);
  });

  it("folds long unchanged stretches around the changes", () => {
    const now = Array.from({ length: 20 }, (_, i) => `l${i}`);
    const then = [...now];
    then[10] = "old";
    const folded = foldRows(lookRows(now.join("\n"), then.join("\n")) ?? []);
    expect(folded[0]).toEqual({ kind: "fold", count: 8 });
    expect(folded.at(-1)).toEqual({ kind: "fold", count: 7 });
    expect(folded.filter((r) => r.kind === "same")).toHaveLength(4);
  });

  it("draws the rows and says what would change, with nothing changed here", () => {
    const s = lookState(TEXT, { text: "Plan\nnew", updatedAt: 3_000, saved: true }, "Plan\nold\nmore");
    expect(s.at).toBe("rows");
    expect(lookSummary(s)).toBe("1 line would go, 2 lines would come back. Nothing is changed here; taking it back stays in Replay.");
  });

  it("draws nothing when the take-back would be refused or change nothing", () => {
    expect(lookSummary(lookState(TEXT, { text: "x", updatedAt: 4_000, saved: true }, "y"))).toMatch(/changed since that step/);
    expect(lookSummary(lookState(TEXT, { text: "x", updatedAt: 3_000, saved: false }, "y"))).toMatch(/not saved yet/);
    expect(lookSummary(lookState(TEXT, { text: "x", updatedAt: 3_000, saved: true }, undefined))).toMatch(/no longer keeps the version/);
    expect(lookSummary(lookState(TEXT, { text: "x", updatedAt: 3_000, saved: true }, "x"))).toMatch(/already as that version/);
    expect(lookSummary(lookState(TEXT, undefined, "x"))).toMatch(/not open here/);
    const long = Array.from({ length: LOOK_MAX_LINES + 1 }, (_, i) => `${i}`).join("\n");
    expect(lookSummary(lookState(TEXT, { text: long, updatedAt: 3_000, saved: true }, "x"))).toMatch(/too long to draw/);
  });

  it("says a note the step made would go to Trash", () => {
    const trash: RewindLook = { noteId: "n_1", kind: "trash", expectedUpdatedAt: 3_000, step: "Create note", turn: 1 };
    expect(lookState(trash, { text: "x", updatedAt: 3_000, saved: true }, undefined)).toEqual({ at: "trash" });
    expect(lookState(trash, { text: "x", updatedAt: 3_001, saved: true }, undefined).at).toBe("none");
  });
});
