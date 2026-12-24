import { newTable } from "@mini/tables/file";
import { describe, expect, it } from "vitest";
import { EXAMPLE_QUESTION, exampleTable } from "../src/example";
import { answer, holdsAnything, read, starters } from "../src/parts";

describe("the example table", () => {
  const now = new Date(2026, 11, 24, 10), made = exampleTable(now);
  const sheet = async () => (await newTable(made)).sheet(0);
  it("has whole rows of days up to today, the same each time", async () => {
    expect(made.rows.length).toBeGreaterThan(35);
    expect(made.rows.every((r) => r.length === made.columns.length)).toBe(true);
    expect(made.rows.at(-1)?.[0]).toBe("2026-12-24");
    expect(exampleTable(new Date(2026, 11, 24, 22))).toEqual(made);
    expect(holdsAnything(await sheet())).toBe(true);
  });
  it("has a first question that is read on this device, with every item in the answer and nothing left out", async () => {
    const s = await sheet(), r = read(s, EXAMPLE_QUESTION, now.getTime());
    expect(r.sure).toBe(true);
    const a = r.question && answer(s, r.question);
    expect(a?.groups.map((g) => g.label).sort()).toEqual(["Carrot cake", "Cinnamon bun", "Croissant", "Lemon cake", "Rye loaf", "Sourdough loaf"]);
    const income = made.rows.reduce((n, x) => n + Number(x[5]), 0);
    expect(a?.groups.reduce((n, g) => n + (g.value ?? 0), 0)).toBe(income);
  });
  it("answers what people ask next, on any day of the year", async () => {
    expect(starters(await sheet()).length).toBeGreaterThan(1);
    for (const day of [new Date(2026, 0, 1), new Date(2028, 1, 29), new Date(2026, 5, 14)]) expect(exampleTable(day).rows.length).toBeGreaterThan(35);
  });
});
