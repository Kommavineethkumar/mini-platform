import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { closedAsPlanned, dayName, leftOpen } from "../src/openHours";

const today = "2026-12-24";
const hour = (id: string, date: string, startTime = "09:00", extra: Partial<Row> = {}): Row => ({ id, date, startTime, intention: `Hour ${id}`, status: "planned", ...extra });

describe("hours left open", () => {
  it("are the planned ones of the 14 days before today, the latest first", () => {
    const rows = [
      hour("today", today), hour("ahead", "2026-12-25"), hour("old", "2026-12-09"), hour("edge", "2026-12-10"),
      hour("am", "2026-12-23", "09:00"), hour("pm", "2026-12-23", "14:00"), hour("done", "2026-12-22", "09:00", { status: "completed" }), { id: "x", status: "planned" },
    ];
    expect(leftOpen(rows, today).map(h => h.id)).toEqual(["pm", "am", "edge"]);
    expect(leftOpen([], today)).toEqual([]);
  });
  it("name their day", () => {
    expect(dayName("2026-12-23", today)).toBe("Yesterday");
    expect(dayName("2026-12-22", today)).toBe("Tue, Dec 22");
  });
  it("close as intended, with no output made up", () => {
    expect(closedAsPlanned(hour("a", today, "09:00", { intention: " Draft " }), 4)).toMatchObject({ id: "a", actualActivity: "Draft", score: 4, output: "", interruptions: 0 });
    expect(closedAsPlanned({ id: "b" }, 2).actualActivity).toBe("Untitled");
  });
});
