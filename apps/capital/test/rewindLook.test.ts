// Replay (Agent labs): what taking an Agent step back would do to a planned hour or a backlog item, worked out in Capital
// from the view params Replay opens it with (src/rewindLook.ts). Pure: it only reads the records it is handed.
import { describe, expect, it } from "vitest";
import { lookState, lookSummary, lookTitle, rewindLookOf } from "../src/rewindLook";

const AT = "2026-12-12T10:00:00.000Z";
const HOUR = { id: "h_1", intention: "Write the Q3 summary", date: "2026-12-12", startTime: "14:00", category: "Learning", workMode: "agent", expectedOutput: "", status: "planned", createdAt: AT, updatedAt: AT };
const ITEM = { id: "b_1", title: "Read the paper", category: "Learning", energy: "Low", minutes: 30, expectedOutput: "", status: "open", createdAt: AT, updatedAt: AT };
const params = (l: Record<string, unknown>) => ({ rewindLook: { step: "Plan an hour", turn: 2, workspace: "w", ...l } });

describe("rewindLookOf", () => {
  it("reads a take-off and a put-back, and nothing malformed", () => {
    expect(rewindLookOf(params({ record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT }))).toEqual({ record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT, workspace: "w", step: "Plan an hour", turn: 2 });
    expect(rewindLookOf(params({ record: "item", kind: "restore", id: "b_1", row: ITEM }))?.row).toEqual(ITEM);
    expect(rewindLookOf({})).toBeUndefined();
    expect(rewindLookOf({ id: "h_1" })).toBeUndefined();
    expect(rewindLookOf(params({ record: "hour", kind: "remove", id: "h_1" }))).toBeUndefined();
    expect(rewindLookOf(params({ record: "hour", kind: "remove", id: "../h", expectedUpdatedAt: AT }))).toBeUndefined();
    expect(rewindLookOf(params({ record: "task", kind: "remove", id: "h_1", expectedUpdatedAt: AT }))).toBeUndefined();
    // A put-back is checked as Capital checks it before putting it back, and must be the record named.
    expect(rewindLookOf(params({ record: "hour", kind: "restore", id: "h_1", row: { ...HOUR, workMode: "robot" } }))).toBeUndefined();
    expect(rewindLookOf(params({ record: "hour", kind: "restore", id: "h_2", row: HOUR }))).toBeUndefined();
    // The step's title is one plain line.
    expect(rewindLookOf(params({ record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT, step: "Plan‮\nit", turn: -1 }))).toEqual(expect.objectContaining({ step: "Plan it", turn: 1 }));
  });
});

describe("lookState", () => {
  const remove = rewindLookOf(params({ record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT }));
  it("draws an hour going off the plan, only while it is as the step left it", () => {
    if (!remove) throw new Error("expected a look");
    const s = lookState(remove, [HOUR], "w");
    expect(lookSummary(remove, s)).toBe("It would take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan.");
    expect(s.at === "fields" && s.fields.map((f) => [f.label, f.kind, f.now])).toEqual([
      ["Intention", "gone", "Write the Q3 summary"], ["Date", "gone", "2026-12-12"], ["Start time", "gone", "14:00"], ["Status", "gone", "planned"],
      ["Category", "gone", "Learning"], ["Work mode", "gone", "agent"],
    ]);
    expect(lookSummary(remove, lookState(remove, [{ ...HOUR, updatedAt: "2026-12-12T11:00:00.000Z" }], "w"))).toBe("Nothing is shown: It changed since the step, so Capital would leave it as it is.");
    expect(lookSummary(remove, lookState(remove, [], "w"))).toBe("Nothing is shown: It is not there now, so taking the step back would change nothing.");
    expect(lookSummary(remove, lookState(remove, [HOUR], "other"))).toBe("Nothing is shown: That change was made in another workspace, so nothing is shown here.");
    expect(lookSummary(remove, lookState(remove, undefined, "w"))).toBe("Nothing is shown: Capital has not read its records yet.");
    expect(lookTitle(remove)).toBe("Taking back “Plan an hour” from turn 2 of the chat");
  });

  it("draws a deleted item coming back, unless something has its place", () => {
    const back = rewindLookOf(params({ record: "item", kind: "restore", id: "b_1", row: ITEM }));
    if (!back) throw new Error("expected a look");
    const s = lookState(back, [], "w");
    expect(lookSummary(back, s)).toBe("It would put “Read the paper” back on the backlog.");
    expect(s.at === "fields" && s.fields.every((f) => f.kind === "back")).toBe(true);
    expect(lookSummary(back, lookState(back, [ITEM], "w"))).toBe("Nothing is shown: Something already has its place, so Capital would leave it as it is.");
  });

  it("draws a changed record going back as it was, field by field", () => {
    const later = "2026-12-12T11:00:00.000Z";
    const asWas = rewindLookOf(params({ record: "item", kind: "restore", id: "b_1", row: ITEM, expectedUpdatedAt: later }));
    if (!asWas) throw new Error("expected a look");
    const done = { ...ITEM, status: "completed", updatedAt: later };
    const s = lookState(asWas, [done], "w");
    expect(lookSummary(asWas, s)).toBe("It would put “Read the paper” back as it was: 1 field changes.");
    expect(s.at === "fields" && s.fields.find((f) => f.label === "Status")).toEqual({ label: "Status", kind: "changed", now: "completed", after: "open" });
    expect(lookSummary(asWas, lookState(asWas, [{ ...done, updatedAt: AT }], "w"))).toBe("Nothing is shown: It changed since the step, so Capital would leave it as it is.");
    expect(lookSummary(asWas, lookState(asWas, [], "w"))).toBe("Nothing is shown: It is gone now, so nothing would be put back.");
  });
});
