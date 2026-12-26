// The charts of a table: round steps, the first chart picked from the columns, figures that are those of an answer, and the conditions
// that leave exactly the rows of a part.
import { answer, keep } from "@mini/tables/ask";
import { openTable } from "@mini/tables/file";
import type { Question } from "@mini/tables";
import { describe, expect, it } from "vitest";
import { figures, finished, narrowed } from "../src/views/charts/figures";
import { called, type Chart, chartOf, itemsOf, kindsFor, mend, offers, pack, splittable, suggest, unpack, withMore } from "../src/views/charts/model";
import { apart, around, barPath, dates, fitted, linePath, widthOf } from "../src/views/charts/scales";
import { pictureName } from "../src/views/charts/picture";
import { renamed } from "../src/views/look";

const sheetOf = async (csv: string) => (await openTable(new TextEncoder().encode(csv), "a.csv", { dayFirst: true })).sheet(0);
const KINDS = ["Food", "Travel", "Rent", "", "Gifts", "Books", "Sport", "Music"], WHO = ["Ann", "Lin", "Sam", "Lee"];
const lines = Array.from({ length: 120 }, (_, i) => `${String((i % 28) + 1).padStart(2, "0")}/${String((i % 11) + 1).padStart(2, "0")}/2025,${KINDS[(i * 7) % 8]},${WHO[(i * i) % 4]},$${((i * 37) % 90) - 12}.${(i * 13) % 10}5,${i % 3 ? "yes" : "no"},${(i * 7) % 60}`);
const CSV = `Date,Category,Who,Amount,Paid,Hours\n${lines.join("\n")}\n`;
const chart = (c: Partial<Chart> & { q: Question }): Chart => ({ id: "a", kind: "bars", ...c });

describe("scales", () => {
  it("takes round steps, from nought only where the numbers come near it", () => {
    expect(around([980, 1003, 1021]).ticks).toEqual([980, 1000, 1020, 1040]);
    expect(around([3, 40, 97]).ticks[0]).toBe(0);
    expect(around([-4, 6]).ticks).toContain(0);
    expect(around([5, 5]).high).toBeGreaterThan(5);
    expect(around([]).ticks).toEqual([0, 1]);
  });
  it("marks dates on the first of a day, a month or a round year", () => {
    const at = (s: string) => Date.parse(`${s}T00:00:00Z`);
    const year = dates([at("2025-01-20"), at("2025-12-03")]);
    expect(year.ticks.map((t) => new Date(t).toISOString().slice(5, 10)).every((d) => d.endsWith("-01"))).toBe(true);
    expect(year.low).toBeLessThanOrEqual(at("2025-01-20"));
    expect(year.high).toBeGreaterThanOrEqual(at("2025-12-03"));
    expect(dates([at("1991-05-05"), at("2024-05-05")]).labels.slice(0, 2)).toEqual(["1990", "2000"]);
    expect(dates([at("2025-03-04")]).ticks.length).toBeGreaterThan(1);
  });
  it("cuts names to their room, breaks a line at a gap and keeps names at line ends apart", () => {
    expect(fitted("Office supplies and stationery", 60, 11)).toMatch(/^Office.*…$/);
    expect(fitted("Food", 60, 11)).toBe("Food");
    expect(widthOf("WWW", 10)).toBeGreaterThan(widthOf("ill", 10));
    expect(linePath([{ x: 0, y: 1 }, null, { x: 2, y: 3 }, { x: 4, y: 5 }])).toBe("M0 1M2 3L4 5");
    expect(barPath(0, 0, 10, 0, "up")).toBe("");
    expect(apart([10, 12, 50], 10, 0, 100)).toEqual([10, 20, 50]);
    expect(apart([10, 10, 10, 10], 12, 0, 30)).toBeNull();
  });
});

describe("what fits a table", () => {
  it("starts with one good chart, and offers others that are not on the page", async () => {
    const s = await sheetOf(CSV), all = suggest(s);
    expect(called(s, all[0])).toBe("Amount by Who");
    expect(all[0].q.measure).toEqual({ of: "sum", column: 3 });
    expect(new Set(all.map((c) => c.kind)).size).toBeGreaterThan(2);
    const page = itemsOf(s, {});
    expect(page).toHaveLength(1);
    expect(offers([all[0]], all).map((c) => called(s, c))).not.toContain("Amount by Who");
    expect(offers([all[0]], all)).toHaveLength(3);
  });
  it("has nothing for a table with nothing to draw, and counts rows where there are no numbers", async () => {
    expect(suggest(await sheetOf("Name\nAnn\n"))).toEqual([]);
    const s = await sheetOf("Name,State\nA,Open\nB,Done\nC,Open\nD,Open\n");
    expect(suggest(s)[0]).toMatchObject({ kind: "bars", q: { measure: { of: "rows" }, by: { column: 1 } } });
  });
  it("offers only kinds that make sense and mends the rest", async () => {
    const s = await sheetOf(CSV), avg = chart({ q: { measure: { of: "average", column: 3 }, by: { column: 1 }, only: [] } });
    expect(kindsFor(s, avg)).toEqual(["bars", "lying", "dots", "figure"]);
    expect(mend(s, { ...avg, kind: "donut" }).kind).toBe("bars");
    expect(mend(s, { ...avg, kind: "line" }).kind).toBe("bars");
    expect(mend(s, chart({ kind: "line", q: { measure: { of: "rows" }, by: { column: 0 }, only: [], top: 5, order: "most" } })).q).toEqual({ measure: { of: "rows" }, by: { column: 0, every: "month" }, only: [], order: "own" });
    expect(mend(s, chart({ kind: "donut", split: 2, q: { measure: { of: "sum", column: 3 }, by: { column: 1 }, only: [] } }))).toMatchObject({ kind: "donut", split: undefined, q: { top: 5 } });
    expect(splittable(s, 1)).toEqual([2, 4]);
  });
  it("makes a chart of an answer's question, and none of one that no picture helps", async () => {
    const s = await sheetOf(CSV);
    expect(chartOf(s, { measure: { of: "sum", column: 3 }, by: { column: 2 }, only: [{ column: 4, is: "any", values: ["yes"] }], first: true, order: "most" })).toMatchObject({ kind: "bars", q: { by: { column: 2 }, order: "most" } });
    expect(chartOf(s, { measure: { of: "rows" }, only: [], pick: { column: 3, down: true, top: 5 } })).toBeNull();
    expect(chartOf(s, { measure: { of: "sum", column: 3 }, only: [] })?.kind).toBe("figure");
  });
});

describe("how it is kept", () => {
  it("names columns, follows their new names, and waits while one is gone", async () => {
    const s = await sheetOf(CSV), c = mend(s, chart({ kind: "lying", name: "Spending", split: 2, tall: 2, half: true, q: { measure: { of: "sum", column: 3 }, by: { column: 1 }, only: [{ column: 4, is: "any", values: ["yes"] }] } })), raw = pack(s, c);
    expect(JSON.stringify(raw)).not.toMatch(/"column":\d/);
    expect(unpack(s, raw)).toEqual(c);
    const other = await sheetOf(CSV.replace("Category", "Kind")), look = renamed({ kind: "charts", sets: { charts: { list: [raw] } } }, s, other, (i) => i);
    expect(itemsOf(other, look.sets.charts)[0].chart).toEqual(c);
    expect(itemsOf(other, { list: [raw] })[0]).toMatchObject({ id: "a", chart: null });
    expect(itemsOf(s, { list: [raw, raw, 4, { id: "../x" }, { id: "b", kind: "cake" }] }).map((i) => [i.id, !!i.chart])).toEqual([["a", true], ["b", false]]);
    expect(withMore([], { x: "y".repeat(20_000) })).toBeNull();
  });
});

describe("figures", () => {
  it("are those of an answer, for every step and every value of the second column", async () => {
    const s = await sheetOf(CSV);
    for (const q of [{ measure: { of: "sum", column: 3 }, by: { column: 1 }, only: [], top: 4 }, { measure: { of: "average", column: 5 }, by: { column: 0, every: "month" }, only: [{ column: 4, is: "any", values: ["yes"] }] }, { measure: { of: "rows" }, by: { column: 0, every: "weekday" }, only: [] }] as Question[]) {
      const c = mend(s, chart({ q, split: 2 })), f = finished(figures(s, null, c)), a = answer(s, c.q);
      expect(f.steps.map((x) => [x.label, x.value, x.shown])).toEqual(a.groups.map((g) => [g.label, g.value, g.shown]));
      expect([...f.series.map((x) => x.label)].sort()).toEqual(["Ann", "Lin"]); // squares end in 0 or 1 of 4
      const top = a.groups.filter((g) => !g.rest).map((g) => s.text(g.rows[0], c.q.by?.column ?? 0));
      f.series.forEach((x, j) => { for (const step of f.steps) {
        const rows = step.rows.filter((r) => s.text(r, 2) === x.label), own = answer(s, { measure: c.q.measure, by: c.q.by, only: [...c.q.only, { column: 2, is: "any", values: [x.label] }], order: "own" }).groups.find((g) => g.label === step.label);
        expect(step.cells[j].rows).toEqual(rows);
        if (!step.rest && rows.length) expect(step.cells[j].shown).toBe(own?.shown);
        if (step.rest) expect(rows.every((r) => !top.includes(s.text(r, 1)))).toBe(true);
      } });
      if (q.measure.of !== "average") for (const step of f.steps) expect(step.cells.reduce((n, x) => n + (x.value ?? 0), 0)).toBeCloseTo(step.value ?? 0, 6);
    }
  });
  it("tells a value that reads like the name of the empty cells from them", async () => {
    const s = await sheetOf("Shop,Who,Amount\nNo Shop,Ann,1\n,Ann,20\nRail,Lin,300\n,Lin,4000\nRail,Ann,5\nNo Shop,Lin,60\n"), f = finished(figures(s, null, mend(s, chart({ q: { measure: { of: "sum", column: 2 }, by: { column: 0 }, only: [] }, split: 1 }))));
    expect(f.steps.map((x) => [x.label, x.value, x.cells.reduce((n, c) => n + (c.value ?? 0), 0)])).toEqual([["No Shop", 4020, 4020], ["Rail", 305, 305], ["No Shop", 61, 61]]);
  });
  it("count only the rows that Find and the conditions leave, and name them by their place in the table", async () => {
    const s = await sheetOf(CSV), rows = keep(s, [{ column: 2, is: "any", values: ["Lin"] }]), c = mend(s, chart({ q: { measure: { of: "sum", column: 3 }, by: { column: 1 }, only: [] } })), f = finished(figures(s, rows, c)), a = answer(s, { ...c.q, only: [{ column: 2, is: "any", values: ["Lin"] }] });
    expect(f.steps.map((x) => [x.label, x.shown, x.rows])).toEqual(a.groups.map((g) => [g.label, g.shown, g.rows]));
  });
  it("hold the latest month against the one before", async () => {
    const s = await sheetOf(CSV), c = mend(s, chart({ kind: "figure", q: { measure: { of: "sum", column: 3 }, by: { column: 0, every: "month" }, only: [] } })), f = finished(figures(s, null, c, Date.UTC(2026, 5, 1))), months = answer(s, c.q).groups;
    expect(f.now?.cell.shown).toBe(months.at(-1)?.shown);
    expect(f.now?.before).toBe(`${months.at(-2)?.label}: ${months.at(-2)?.shown}`);
    expect(Math.sign((months.at(-1)?.value ?? 0) - (months.at(-2)?.value ?? 0))).toBe(f.now?.way);
  });
  it("draw a dot for each row with both numbers, and say when they draw fewer", async () => {
    const s = await sheetOf(`A,B\n${Array.from({ length: 4000 }, (_, i) => `${i / 2 + 0.5},${i === 9 ? "" : (i % 77) + 0.25}`).join("\n")}\n`), f = finished(figures(s, null, mend(s, chart({ kind: "dots", dots: { x: 0, y: 1 }, q: { measure: { of: "rows" }, only: [] } }))));
    expect(f.dots?.of).toBe(3999);
    expect(f.dots?.list.length).toBeLessThan(1600);
    expect(f.dots?.list.some((d) => d.row === 3999)).toBe(true);
    expect(f.notes.join(" ")).toMatch(/evenly picked/);
  });
  it("say why a ring would be wrong", async () => {
    const s = await sheetOf("Kind,Amount\nA,5\nA,2\nB,-9\nB,1\nC,4\nC,4\n");
    expect(finished(figures(s, null, mend(s, chart({ kind: "donut", q: { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] } })))).noRing).toBe(true);
    const ok = finished(figures(s, null, mend(s, chart({ kind: "donut", q: { measure: { of: "rows" }, by: { column: 0 }, only: [] } }))));
    expect([ok.noRing, ok.steps.map((x) => x.part)]).toEqual([false, ["33%", "33%", "33%"]]);
  });
});

describe("the rows of a part", () => {
  it("are left by conditions, exactly, for every part of every kind of column", async () => {
    const s = await sheetOf(CSV);
    for (const by of [{ column: 0, every: "month" }, { column: 0, every: "weekday" }, { column: 1 }, { column: 4 }, { column: 5 }] as NonNullable<Question["by"]>[]) for (const top of [undefined, 3]) {
      const c = mend(s, chart({ q: { measure: { of: "rows" }, by, only: [], ...(top ? { top } : {}) }, split: 2 })), f = finished(figures(s, null, c));
      for (const step of f.steps) {
        if (step.rows.length && !(step.rest && by.column === 0)) { const only = narrowed(s, "", [], [step.only], step.rows); expect(only, `${JSON.stringify(by)} ${step.label}`).not.toBeNull(); expect(keep(s, only ?? [])).toEqual([...step.rows]); }
        if (f.series.length > 1 && !step.rest) step.cells.forEach((q, j) => { if (q.rows.length) expect(keep(s, narrowed(s, "", [], [step.only, f.series[j].only], q.rows) ?? [])).toEqual([...q.rows]); });
      }
    }
  });
});

it("names a picture after its chart", () => { expect([pictureName("Amount by Category"), pictureName("a/b: c?"), pictureName("...")]).toEqual(["Amount by Category.png", "a b c.png", "Chart.png"]); });
