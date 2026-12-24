import { describe, expect, it } from "vitest";
import { columnsFor, daysFor } from "../src/cardDays";
import type { Column } from "../src/core";

const THU = "2026-12-24"; // a Thursday

describe("the menu of a task", () => {
  const cols = (n: number): Column[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}` }));
  it("offers every other column, and on a wide board the nearest and the last", () => {
    expect(columnsFor({ column: "c1" }, cols(4), "c3").map((c) => c.id)).toEqual(["c0", "c2", "c3"]);
    expect(columnsFor({ column: "c0" }, cols(12), "c11").map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c11"]);
  });
  it("offers the days it does not have, and no date only to a task with one", () => {
    expect(daysFor({ due: null }, THU).map((d) => [d.label, d.due])).toEqual([["Due today", THU], ["Due tomorrow", "2026-12-25"], ["Due next week", "2026-12-28"]]);
    expect(daysFor({ due: THU }, THU).map((d) => d.label)).toEqual(["Due tomorrow", "Due next week", "No due date"]);
    // On a Sunday next week starts tomorrow: said once.
    expect(daysFor({ due: null }, "2026-12-27").map((d) => d.label)).toEqual(["Due today", "Due tomorrow"]);
  });
});
