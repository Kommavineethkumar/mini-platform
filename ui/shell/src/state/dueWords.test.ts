import { describe, expect, it } from "vitest";
import { hitsFromTasks } from "./crossSearch";
import { dueWords } from "./crossSources";

const NOW = new Date(2026, 11, 24, 23, 30).getTime();
const short = (y: number, m: number, d: number, year = false) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).format(new Date(y, m, d));

describe("dueWords", () => {
  it("says a day as a person does, by this computer's own midnight", () => {
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2026, 11, 28));
    expect(["2026-12-24", "2026-12-25", "2026-12-23", "2026-12-28", "2027-01-09"].map((d) => dueWords(d, NOW))).toEqual(["Due today", "Due tomorrow", "Due yesterday", `Due ${weekday}`, `Due ${short(2027, 0, 9)}`]);
    expect(dueWords("2025-01-09", NOW)).toBe(`Due ${short(2025, 0, 9, true)}`);
    expect(dueWords("someday", NOW)).toBe("Due someday");
  });
  it("is what a board task's row says", () => {
    expect(hitsFromTasks({ tasks: [{ id: "1", title: "Pay", column: "To do", due: "2026-12-25" }] }, "pay", "b", 5, NOW)[0]?.sub).toBe("To do · Due tomorrow");
  });
});
