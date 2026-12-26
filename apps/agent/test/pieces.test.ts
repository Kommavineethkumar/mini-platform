import { describe, expect, it } from "vitest";
import { CHART_GUIDE, chartOf, readChart, typesFor } from "../src/core/pieces/chart";
import { chartSvg, chartWords, drawChart, inFull, inShort, pointWords, scaleOf, shownSeries, slicesOf } from "../src/core/pieces/draw";
import { cellWords, csvOf, figureOf, kindOf, ordered } from "../src/core/pieces/table";
import { plainWords, wordsHtml } from "../src/core/takeout/words";

const RAIN = "title: Rain by month\ntype: line\nunit: mm\nsource: my gauge\n| Month | 2025 | 2026 |\n| --- | --- | --- |\n| Jan | 48 | 61 |\n| Feb | 39 | 44 |\n| Mar | n/a | 50 |";
const paints = { paper: "#fff", ink: "#111", soft: "#666", grid: "#ddd", accent: "#c25", rest: "#999", series: ["#1", "#2", "#3", "#4", "#5", "#6"], font: "sans" };

describe("a table of an answer", () => {
  it("reads cells as a person does", () => {
    expect(cellWords("**Porto** <br> [site](https://a.example)")).toBe("Porto site");
    expect(figureOf("$1,204.50")).toMatchObject({ n: 1204.5, before: true });
    expect(figureOf("~1.2k")?.n).toBe(1200);
    expect(figureOf("€3M")).toMatchObject({ n: 3e6, form: "€" });
    expect(figureOf("5 h 10")).toBeNull();
    expect(kindOf(["12", "14", "-", "n/a"])).toBe("number");
    expect(kindOf(["2026-01-02", "2026-02-02"])).toBe("day");
    expect(kindOf(["-", ""])).toBe("words");
  });
  it("orders by size, by day and by name, with empty cells last both ways", () => {
    const t = { head: ["n", "p", "d"], rows: [["b", "$900", "3 Mar 2026"], ["a10", "$1,200", "12 Jan 2026"], ["a2", "-", ""], ["c", "$80", "1 Dec 2025"]] };
    expect(ordered(t, { column: 1, down: false })).toEqual([3, 0, 1, 2]);
    expect(ordered(t, { column: 1, down: true })).toEqual([1, 0, 3, 2]);
    expect(ordered(t, { column: 2, down: false })).toEqual([3, 1, 0, 2]);
    expect(ordered(t, { column: 0, down: false })).toEqual([2, 1, 0, 3]);
    expect(ordered(t, null)).toEqual([0, 1, 2, 3]);
  });
  it("writes a CSV that no spreadsheet runs", () => {
    expect(csvOf({ head: ["a", "b"], rows: [["=1+1", "x, \"y\""], ["-5", "+cmd"]] })).toBe("a,b\r\n'=1+1,\"x, \"\"y\"\"\"\r\n-5,'+cmd");
  });
});

describe("a chart of an answer", () => {
  it("is read from its lines and its table", () => {
    const { chart, title } = readChart(RAIN, true);
    expect(title).toBe("Rain by month");
    expect(chart).toMatchObject({ type: "lines", note: "Source: my gauge", over: "Month", labels: ["Jan", "Feb", "Mar"] });
    expect(chart?.series.map((s) => [s.name, s.values, s.unit.after])).toEqual([["2025", [48, 39, null], " mm"], ["2026", [61, 44, 50], " mm"]]);
  });
  it("grows while it is written, never from half a row", () => {
    const at = (n: number) => readChart(RAIN.slice(0, n), false);
    expect(at(20).chart).toBeNull();
    expect(at(RAIN.indexOf("48 | 61")).chart).toBeNull();
    expect(at(RAIN.indexOf("| Feb") + 9).chart?.labels).toEqual(["Jan"]);
    for (let n = 0; n <= RAIN.length; n++) expect(() => at(n)).not.toThrow();
  });
  it("gives nothing for text, and hands back a table that holds no numbers", () => {
    expect(readChart("hello", true)).toMatchObject({ chart: null, rows: null });
    expect(readChart("title: Who\n| Name | Job |\n| --- | --- |\n| Ann | Baker |", true)).toMatchObject({ chart: null, title: "Who", rows: { head: ["Name", "Job"], rows: [["Ann", "Baker"]] } });
  });
  it("offers one for a plain table with numbers, without its total and its count", () => {
    const t = { head: ["#", "Kind", "Cost", "Share"], rows: [["1", "Rent", "$900", "60%"], ["2", "Food", "$600", "40%"], ["", "Total", "$1,500", "100%"]] };
    const c = chartOf({ head: t.head.slice(1), rows: t.rows.map((r) => r.slice(1)) });
    expect(c?.labels).toEqual(["Rent", "Food"]);
    expect(chartOf(t)?.series.map((s) => s.name)).toEqual(["Cost", "Share"]);
    expect(chartOf({ head: ["", "Train"], rows: [["Time", "5 h"], ["Bags", "Free"]] })).toBeNull();
    // Money and percentages share no scale: only the first kind is drawn, the other when it is asked for.
    if (c) { expect(shownSeries(c, new Set())).toEqual([0]); expect(shownSeries(c, new Set([0]))).toEqual([1]); }
  });
  it("offers only kinds that are true of the numbers", () => {
    const of = (rows: string[][]) => { const c = chartOf({ head: ["a", "x", "y"], rows }); return c ? typesFor(c) : []; };
    expect(of([["p", "1", "2"], ["q", "3", "4"]])).toEqual(["bars", "stacked", "lines", "area", "shares"]);
    expect(of([["p", "-1", "2"], ["q", "3", "4"]])).toEqual(["bars", "lines"]);
  });
  it("draws every kind at any size with real numbers in every place", () => {
    const many = { head: ["Day", "A", "B"], rows: Array.from({ length: 120 }, (_, i) => [`Item number ${i}`, String(i % 7 - 2), String(i)]) };
    for (const c of [readChart(RAIN, true).chart, chartOf(many), chartOf({ head: ["a", "n"], rows: [["x", "0"], ["y", "0"]] }), chartOf({ head: ["a", "n"], rows: [["only", "5"]] }, { asked: true })]) {
      if (!c) throw new Error("no chart");
      for (const type of ["bars", "stacked", "lines", "area", "shares"] as const) for (const width of [120, 390, 900]) {
        const d = drawChart(c, type, { width, height: 240 }), said = JSON.stringify(d);
        expect(said).not.toMatch(/NaN|Infinity|null/);
        expect(d.spots.length).toBeGreaterThan(type === "shares" ? -1 : 0);
        expect(chartWords(c, type)).toBeTruthy();
      }
    }
  });
  it("keeps its scale round and its bars true from zero", () => {
    expect(scaleOf([61, 44], true)).toEqual([0, 20, 40, 60, 80]);
    expect(scaleOf([1000, 1010], false)[0]).toBeGreaterThan(900);
    expect(scaleOf([0.1, 0.3], true).every((n) => String(n).length < 6)).toBe(true);
    expect(inShort(1_250_000, { before: "$", after: "" })).toBe("$1.25M");
    expect(inFull(-1204.5, { before: "$", after: "" }, 2)).toBe("-$1,204.50");
  });
  it("puts small parts together and says each point in full", () => {
    const c = chartOf({ head: ["k", "n"], rows: "abcdefgh".split("").map((k, i) => [k, String(100 - i * 10)]) });
    if (!c) throw new Error("no chart");
    const parts = slicesOf(c);
    expect(parts).toHaveLength(6);
    expect(parts.at(-1)?.name).toBe("3 others");
    expect(parts.reduce((n, p) => n + p.part, 0)).toBeCloseTo(1);
    const rain = readChart(RAIN, true).chart;
    if (rain) expect(pointWords(rain, "lines", 2).rows.map((r) => `${r.name} ${r.said}`)).toEqual(["2025 no number", "2026 50 mm"]);
  });
  it("is text and nothing else, whatever a model writes", () => {
    const bad = 'title: <script>alert(1)</script>\n| "><img src=x onerror=1> | <b>n</b> |\n| --- | --- |\n| </text><script>1</script> | 4 |\n| b | 5 |';
    const { chart } = readChart(bad, true);
    if (!chart) throw new Error("no chart");
    for (const out of [chartSvg(chart, "bars", { width: 400, height: 200 }, paints, { heading: true }).svg, wordsHtml(`\`\`\`chart\n${bad}\n\`\`\``)]) expect(out).not.toMatch(/<script|<img|<b>/);
  });
  it("leaves Mini as a table where nothing draws it, and as plain words", () => {
    const md = `Before\n\n\`\`\`chart\n${RAIN}\n\`\`\`\n\nAfter`;
    expect(wordsHtml(md)).toContain("<strong>Rain by month</strong>");
    expect(wordsHtml(md)).toContain("<table>");
    expect(wordsHtml(md, undefined, () => "<svg></svg>")).toContain("<svg></svg>");
    expect(plainWords(md)).toBe("Before\n\nRain by month\nsource: my gauge\nMonth\t2025\t2026\nJan\t48\t61\nFeb\t39\t44\nMar\tn/a\t50\n\nAfter");
  });
  it("teaches the agent a shape it can read itself", () => {
    const guide = CHART_GUIDE.join("\n"), code = /```chart\n([\s\S]*?)\n```/.exec(guide)?.[1] ?? "";
    expect(readChart(code, true).chart).toMatchObject({ title: "Rain by month", type: "bars" });
  });
});
