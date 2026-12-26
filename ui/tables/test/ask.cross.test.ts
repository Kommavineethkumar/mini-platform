// Figures put together two ways, each held against the answer to the same thing asked in words: every cell, every total, every part,
// and the rows that are kept when one is pressed.
import { describe, expect, it } from "vitest";
import { answer, type By, cross, type CrossLine, keep, MOST_ACROSS } from "../src/ask";
import type { Filter, Measure, Sheet } from "../src/types";
import { date, type Head, money, number, sheetOf, yesno } from "./askSheet";

let seed = 7;
const roll = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const pick = <T,>(list: readonly T[]): T => list[roll(list.length)] as T;
const pad = (n: number): string => String(n).padStart(2, "0");
const HEADS: Head[] = ["Category", "Item", date("Date"), money("Amount"), number("Score"), yesno("Paid"), { name: "Rate", kind: "number", percent: true, adds: false }];
const table = (n: number): Sheet => sheetOf(HEADS, Array.from({ length: n }, () => [
  pick(["Travel", "travel ", "Food", "Rent", ""]), pick(["A", "B", "C", "item 2", "item 10"]), roll(12) ? `2026-${pad(1 + roll(5))}-${pad(1 + roll(28))}` : pick(["", "soon"]),
  roll(15) ? `${roll(900)}.${pad(roll(100))}` : pick(["", "free"]), String(roll(60)), pick(["yes", "no", "Y", "", "maybe"]), `${roll(100)}%`,
]));
const MEASURES: Measure[] = [{ of: "rows" }, { of: "sum", column: 3 }, { of: "average", column: 3 }, { of: "lowest", column: 3 }, { of: "highest", column: 2 }, { of: "different", column: 1 }, { of: "different", column: 3 }, { of: "different", column: 5 }, { of: "average", column: 6 }, { of: "middle", column: 3 }];

function check(sheet: Sheet, rows: By[], across: By | undefined, only: Filter[] = []): number {
  const kept = keep(sheet, only), x = cross(sheet, { rows, across, figures: MEASURES.map((measure) => ({ measure })) }, [...kept].reverse()), lines: CrossLine[] = [x.all, ...x.first.flatMap((l) => [l, ...x.within(l.a)])];
  let seen = 0;
  for (const line of lines) {
    const own = [...only, ...x.filters(line, -1)];
    expect(keep(sheet, own)).toHaveLength(line.n);
    MEASURES.forEach((measure, i) => {
      const side = answer(sheet, { measure, only: own }).all, there = x.cell(line, -1, i);
      if (line.n) expect([there.value, there.shown, there.n]).toEqual([side.value, side.shown, side.rows.length]);
      if (!across) return;
      const groups = new Map(answer(sheet, { measure, only: own, by: across }).groups.map((g) => [g.label, g]));
      for (const c of x.across) {
        const cell = x.cell(line, c, i), g = groups.get(x.acrossLabel(c));
        expect([cell.n, cell.n ? cell.shown : ""]).toEqual([g?.rows.length ?? 0, g?.rows.length ? g.shown : ""]);
        if (g && cell.n) { expect(cell.value).toBe(g.value); if (!i) expect(keep(sheet, [...only, ...x.filters(line, c)])).toEqual(g.rows); seen++; }
      }
    });
  }
  return seen;
}

describe("figures two ways", () => {
  const sheet = table(400);
  it("say what an answer about the same rows says, in every cell and every total", () => {
    expect(check(sheet, [{ column: 0 }, { column: 1 }], { column: 2, every: "month" })).toBeGreaterThan(800);
    check(sheet, [{ column: 2, every: "week" }], { column: 5 });
    check(sheet, [{ column: 5 }], { column: 2, every: "weekday" });
    check(sheet, [{ column: 4 }], { column: 0 });
    check(sheet, [{ column: 1 }], undefined);
    check(sheet, [{ column: 0 }], { column: 1 }, [{ column: 5, is: "any", values: ["yes"] }]);
  });
  it("add to the cent, and past what a double holds", () => {
    const s = sheetOf(["Who", money("Amount")], [["a", "0.10"], ["a", "0.20"], ["b", "9007199254740.99"], ["b", "9007199254740.99"], ["b", "0.02"]]), x = cross(s, { rows: [{ column: 0 }], figures: [{ measure: { of: "sum", column: 1 } }] }, [0, 1, 2, 3, 4]);
    expect(x.first.map((l) => [l.label, x.cell(l, -1, 0).value])).toEqual([["b", answer(s, { measure: { of: "sum", column: 1 }, only: [{ column: 0, is: "any", values: ["b"] }] }).all.value], ["a", 0.3]]);
  });
  it("are parts of everything, of their row or of their column", () => {
    const m: Measure = { of: "sum", column: 3 }, x = cross(sheet, { rows: [{ column: 0 }], across: { column: 1 }, figures: [{ measure: m, part: "all" }, { measure: m, part: "row" }, { measure: m, part: "column" }] }, keep(sheet, []));
    const whole = answer(sheet, { measure: m, only: [], by: { column: 0 }, share: true });
    for (const l of x.first) expect(x.cell(l, -1, 0).part).toBe(whole.groups.find((g) => g.label === l.label)?.part);
    for (const l of x.first) for (const c of x.across) {
      const inRow = answer(sheet, { measure: m, only: x.filters(l, -1), by: { column: 1 }, share: true }), inColumn = answer(sheet, { measure: m, only: x.filters(x.all, c), by: { column: 0 }, share: true });
      expect(x.cell(l, c, 1).part).toBe(inRow.groups.find((g) => g.label === x.acrossLabel(c))?.part);
      expect(x.cell(l, c, 2).part).toBe(inColumn.groups.find((g) => g.label === l.label)?.part);
    }
    expect([x.cell(x.all, -1, 0).shown, x.cell(x.first[0], -1, 1).shown, x.cell(x.all, x.across[0], 2).shown]).toEqual(["100%", "100%", "100%"]);
    const both = sheetOf(["Way", money("Amount")], [["in", "50"], ["out", "-20"], ["in", "5"]]), y = cross(both, { rows: [{ column: 0 }], figures: [{ measure: { of: "sum", column: 1 }, part: "all" }] }, keep(both, []));
    expect([y.mixed(0), y.cell(y.first[0], -1, 0).part]).toEqual([true, undefined]);
  });
  it("draw no more than so many columns across, the latest days of many, and still count all of them", () => {
    const days = sheetOf(["Who", date("Date")], Array.from({ length: 200 }, (_, i) => ["a", new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)])), x = cross(days, { rows: [{ column: 0 }], across: { column: 1, every: "day" }, figures: [{ measure: { of: "rows" } }] }, keep(days, []));
    expect([x.across.length, x.acrossAll, x.cell(x.all, -1, 0).value]).toEqual([MOST_ACROSS, 200, 200]);
    expect(x.across.map((c) => x.filters(x.all, c)[0]).at(-1)).toMatchObject({ from: Date.UTC(2026, 0, 200) });
  });
  it("are quick over 200,000 rows", () => {
    const n = 200_000, who = Array.from({ length: n }, () => `Name ${roll(3000)}`), day = Array.from({ length: n }, () => Date.UTC(2025, roll(24), 1 + roll(28))), amount = Array.from({ length: n }, () => roll(100_000) / 100);
    const big: Sheet = { columns: sheetOf(["Who", date("Date"), money("Amount")], []).columns, rows: n, text: (r, c) => (c === 0 ? who[r] : c === 1 ? new Date(day[r]).toISOString().slice(0, 10) : String(amount[r])), key: (r, c) => (c === 1 ? day[r] : c === 2 ? amount[r] : null) };
    const all = keep(big, []);
    cross(big, { rows: [{ column: 0 }], figures: [{ measure: { of: "sum", column: 2 } }] }, all);
    const from = performance.now(), x = cross(big, { rows: [{ column: 0 }], across: { column: 1, every: "month" }, figures: [{ measure: { of: "sum", column: 2 } }, { measure: { of: "average", column: 2 } }] }, all), took = performance.now() - from;
    expect(x.first).toHaveLength(3000);
    expect(took).toBeLessThan(1500);
  });
});
