import { expect, it } from "vitest";
import { parseCsv, unguard } from "@mini/bring/csv";
import { blocksCsv } from "../src/blocksCsv";
import type { Spent } from "../src/spentTime";

it("writes a row for each block, and what is read back is the same", () => {
  const spent: Spent[] = [
    { title: 'Write "Q3", part 2', category: "Work", planned: 50, minutes: 45, at: new Date(2026, 5, 10, 9, 5).getTime() },
    { title: "=SUM(A1)", minutes: 25, at: new Date(2026, 5, 9, 17, 30).getTime() },
    { title: "लेख", minutes: 0, at: new Date(2026, 0, 2, 0, 0).getTime() },
  ];
  const text = blocksCsv(spent);
  expect(text).not.toMatch(/(^|,)"?=SUM/m);
  const [head, ...rows] = parseCsv(text).rows.map((r) => r.map(unguard));
  expect(head).toEqual(["Date", "Finished", "Title", "Category", "Focused minutes", "Planned minutes"]);
  expect(rows).toEqual([
    ["2026-06-10", "09:05", 'Write "Q3", part 2', "Work", "45", "50"],
    ["2026-06-09", "17:30", "=SUM(A1)", "", "25", ""],
    ["2026-01-02", "00:00", "लेख", "", "0", ""],
  ]);
});
