import { describe, expect, it } from "vitest";
import { LINES_KEPT, LINE_MAX, NO_LINES, readLines, storedLines, withLine } from "../src/dayLines";

describe("a line for a day", () => {
  it("is kept by its day, on one line, and an empty one takes it away", () => {
    const one = withLine(NO_LINES, "2026-12-26", "  Finish\n the draft ");
    expect(one.get("2026-12-26")).toBe("Finish the draft");
    expect(withLine(one, "2026-12-26", "Finish the draft")).toBe(one);
    expect(withLine(one, "2026-12-26", "   ").size).toBe(0);
    expect(withLine(NO_LINES, "2026-12-26", "x".repeat(200)).get("2026-12-26")).toHaveLength(LINE_MAX);
  });

  it("reads back what it stored, and nothing that is no day or has no words", () => {
    const lines = withLine(withLine(NO_LINES, "2026-12-26", "Rest"), "2026-12-24", "Fly home");
    expect(readLines(storedLines(lines))).toEqual(lines);
    for (const odd of [null, 7, "x", [], {}, { days: [] }, { days: { "2026-13-40": "a", today: "b", "2026-12-26": 5, "2026-12-27": " " } }]) expect(readLines(odd).size).toBe(0);
  });

  it("lets the earliest days go when there are too many", () => {
    const many = new Map(Array.from({ length: LINES_KEPT + 5 }, (_, i) => { const d = new Date(2020, 0, 1 + i); return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, "x"] as const; }));
    const kept = readLines(storedLines(many));
    expect(kept.size).toBe(LINES_KEPT);
    expect(kept.has("2020-01-01")).toBe(false);
  });
});
