// @vitest-environment node
// The spend overview (core/spend.ts): tokens and cost by day, by model and by chat for a chosen period, and its CSV.
import { describe, expect, it } from "vitest";
import { MAX_SPEND_ROWS, MAX_SPEND_RUNS, csvCell, costText, periodStart, spendCsv, spendOverview, type SpendRun } from "../src/core/spend";
import { runSummary } from "../src/core/store";
import type { Run } from "../src/core/types";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2026, 12, 16, 15);
let n = 0;
function run(over: Partial<SpendRun> & { in?: number; out?: number; usd?: number; estimated?: boolean } = {}): SpendRun {
  const { in: input = 100, out = 50, usd, estimated, ...rest } = over;
  return {
    id: `r${++n}`, conversationId: "c1", title: "A run", startedAt: NOW - 60_000, model: "test::sonnet",
    tokens: { inputTokens: input, outputTokens: out },
    ...(usd === undefined ? {} : { cost: { usd, unpriced: !!estimated } }),
    ...rest,
  };
}

describe("the period a person picks", () => {
  it("today starts at local midnight; 7 and 30 days count today and the days before it", () => {
    expect(periodStart("today", NOW)).toBe(at(2026, 12, 16, 0));
    expect(periodStart("7d", NOW)).toBe(at(2026, 12, 10, 0));
    expect(periodStart("30d", NOW)).toBe(at(2026, 11, 17, 0));
    expect(periodStart("all", NOW)).toBeUndefined();
  });

  it("a run one minute before midnight belongs to yesterday, not today", () => {
    const late = run({ startedAt: at(2026, 12, 15, 23, 59), usd: 1 });
    const early = run({ startedAt: at(2026, 12, 16, 0, 0), usd: 2 });
    const today = spendOverview([late, early], { period: "today", now: NOW });
    expect(today.total.runs).toBe(1);
    expect(today.total.usd).toBe(2);
    const week = spendOverview([late, early], { period: "7d", now: NOW });
    expect(week.byDay.map((r) => [r.key, r.usd])).toEqual([["2026-12-16", 2], ["2026-12-15", 1]]);
  });

  it("counts whole local days across a month and year edge", () => {
    const jan2 = at(2027, 1, 2, 9);
    expect(periodStart("7d", jan2)).toBe(at(2026, 12, 27, 0));
    const o = spendOverview([run({ startedAt: at(2026, 12, 27, 0, 0) }), run({ startedAt: at(2026, 12, 26, 23, 59) })], { period: "7d", now: jan2 });
    expect(o.total.runs).toBe(1);
  });

  it("all time keeps every run, and a run with no usable start time is listed under its own row", () => {
    const o = spendOverview([run({ startedAt: at(2020, 1, 1) }), run({ startedAt: Number.NaN })], { period: "all", now: NOW });
    expect(o.total.runs).toBe(2);
    expect(o.byDay.map((r) => r.name)).toEqual(["2020-01-01", "No date"]);
    expect(spendOverview([run({ startedAt: Number.NaN })], { period: "30d", now: NOW }).total.runs).toBe(0);
  });
});

describe("tokens and cost by day, by model and by chat", () => {
  const runs = [
    run({ conversationId: "c1", model: "test::sonnet", in: 1000, out: 200, usd: 0.5 }),
    run({ conversationId: "c1", model: "test::opus", in: 2000, out: 400, usd: 2, startedAt: at(2026, 12, 14) }),
    run({ conversationId: "c2", model: "test::sonnet", in: 10, out: 5, usd: 0.25, estimated: true, startedAt: at(2026, 12, 14) }),
  ];
  const o = spendOverview(runs, { period: "7d", now: NOW, chatTitles: new Map([["c1", "Plan the trip"], ["c2", "Tax letter"]]) });

  it("totals the period", () => {
    expect(o.total).toMatchObject({ runs: 3, inputTokens: 3010, outputTokens: 605, usd: 2.75, estimated: true, unrecorded: 0 });
  });
  it("lists days newest first", () => {
    expect(o.byDay.map((r) => [r.name, r.runs, r.usd])).toEqual([["2026-12-16", 1, 0.5], ["2026-12-14", 2, 2.25]]);
  });
  it("lists models and chats with the most spent first", () => {
    expect(o.byModel.map((r) => [r.name, r.runs, r.inputTokens, r.usd, r.estimated])).toEqual([["opus", 1, 2000, 2, false], ["sonnet", 2, 1010, 0.75, true]]);
    expect(o.byChat.map((r) => [r.name, r.runs, r.usd])).toEqual([["Plan the trip", 2, 2.5], ["Tax letter", 1, 0.25]]);
  });
  it("names a chat by its run's title when the chat list does not have it, and a run with no model as the default model", () => {
    const x = spendOverview([run({ conversationId: "gone", title: "Old question", model: undefined })], { period: "all", now: NOW });
    expect(x.byChat[0]?.name).toBe("Old question");
    expect(x.byModel[0]?.name).toBe("Default model");
  });
  it("uses the model names the app knows", () => {
    const x = spendOverview([run({ model: "test::sonnet" })], { period: "all", now: NOW, modelNames: new Map([["test::sonnet", "Sonnet 5"]]) });
    expect(x.byModel[0]?.name).toBe("Sonnet 5");
  });
  it("does not count a sub-agent run twice: its parent already carries its tokens and cost", () => {
    const x = spendOverview([run({ usd: 1 }), run({ usd: 0.4, parentRunId: "r-parent" })], { period: "all", now: NOW });
    expect(x.total).toMatchObject({ runs: 1, usd: 1 });
  });
  it("ignores token counts that are not numbers", () => {
    const x = spendOverview([run({ tokens: { inputTokens: Number.NaN, outputTokens: -5 } as never, usd: 1 })], { period: "all", now: NOW });
    expect(x.total).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });
});

describe("runs with no recorded cost", () => {
  it("a row whose runs have no recorded cost has no cost at all, never zero", () => {
    const o = spendOverview([run(), run()], { period: "all", now: NOW });
    expect(o.total.usd).toBeUndefined();
    expect(o.total.unrecorded).toBe(2);
    expect(costText(o.total)).toBe("not recorded");
    expect(o.byDay.map(costText)).toEqual(["not recorded"]);
  });
  it("a row with some recorded and some not shows the recorded sum and says how many are missing", () => {
    const o = spendOverview([run({ usd: 1.5 }), run(), run({ cost: { usd: Number.NaN, unpriced: false } })], { period: "all", now: NOW });
    expect(o.total.usd).toBe(1.5);
    expect(o.total.unrecorded).toBe(2);
    expect(costText(o.total)).toBe("$1.50 (2 runs not recorded)");
  });
  it("a recorded cost of zero is zero, and an estimate says so", () => {
    expect(costText(spendOverview([run({ usd: 0 })], { period: "all", now: NOW }).total)).toBe("$0.00");
    expect(costText(spendOverview([run({ usd: 0.004 })], { period: "all", now: NOW }).total)).toBe("under $0.01");
    expect(costText(spendOverview([run({ usd: 3, estimated: true }), run()], { period: "all", now: NOW }).total)).toBe("about $3.00 (1 run not recorded)");
  });
  it("the index entry of a run carries its cost, and none when the run has none", () => {
    const base = { id: "r", conversationId: "c", title: "t", prompt: "p", status: "done", startedAt: 1, mode: "ask", research: false, maxSteps: 1, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui" } as unknown as Run;
    expect(runSummary({ ...base, cost: { usd: 0.2, unpriced: true } }).cost).toEqual({ usd: 0.2, unpriced: true });
    expect("cost" in runSummary(base)).toBe(false);
  });
});

describe("a very large history", () => {
  it("reads at most MAX_SPEND_RUNS runs and says the rest were left out", () => {
    const many: SpendRun[] = [];
    for (let i = 0; i < MAX_SPEND_RUNS + 50_000; i++) many.push({ id: `x${i}`, conversationId: `c${i % 5000}`, title: "t", startedAt: NOW - i * 60_000, model: `m${i % 300}`, tokens: { inputTokens: 1, outputTokens: 1 }, cost: { usd: 0.01, unpriced: false } });
    const t0 = performance.now();
    const o = spendOverview(many, { period: "all", now: NOW });
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(o.leftOut).toBe(50_000);
    expect(o.total.runs).toBe(MAX_SPEND_RUNS);
    for (const rows of [o.byDay, o.byModel, o.byChat]) expect(rows.length).toBeLessThanOrEqual(MAX_SPEND_ROWS + 1);
    // Rows over the cap are added up in one last row, so the table still sums to the total.
    expect(o.byChat.at(-1)?.name).toBe("Other chats");
    expect(o.byModel.at(-1)?.name).toBe("Other models");
    expect(o.byChat.reduce((sum, r) => sum + r.runs, 0)).toBe(o.total.runs);
    expect(o.byModel.reduce((sum, r) => sum + r.inputTokens, 0)).toBe(o.total.inputTokens);
  });
  it("older days over the cap are added up in an Earlier row", () => {
    const many: SpendRun[] = [];
    for (let i = 0; i < MAX_SPEND_ROWS + 20; i++) many.push(run({ startedAt: at(2026, 12, 16 - i), usd: 1 }));
    const o = spendOverview(many, { period: "all", now: NOW });
    expect(o.byDay.length).toBe(MAX_SPEND_ROWS + 1);
    expect(o.byDay[0]?.name).toBe("2026-12-16");
    expect(o.byDay.at(-1)).toMatchObject({ name: "Earlier", runs: 20, usd: 20 });
  });
});

describe("the CSV of the table", () => {
  it("prefixes a cell that a spreadsheet would run as a formula", () => {
    for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1"]) expect(csvCell(bad).startsWith("'") || csvCell(bad).startsWith("\"'")).toBe(true);
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("Plan the trip")).toBe("Plan the trip");
    expect(csvCell("a,b")).toBe("\"a,b\"");
    expect(csvCell("two\nlines")).toBe("\"two\nlines\"");
    expect(csvCell(12)).toBe("12");
  });
  it("writes the chosen table with a header, a total and 'not recorded' for a missing cost", () => {
    const o = spendOverview([
      run({ conversationId: "c1", in: 1000, out: 200, usd: 0.5 }),
      run({ conversationId: "c2", in: 10, out: 5 }),
      run({ conversationId: "c3", in: 1, out: 1, usd: 0.25, estimated: true }),
    ], { period: "all", now: NOW, chatTitles: new Map([["c1", "=cmd|' /C calc'!A0"], ["c2", "Tax, letter"], ["c3", "Notes"]]) });
    expect(spendCsv(o, "chat").split("\r\n")).toEqual([
      "Chat,Runs,Tokens in,Tokens out,Cost (USD),Cost is an estimate,Runs with no recorded cost",
      "'=cmd|' /C calc'!A0,1,1000,200,0.5000,no,0",
      "Notes,1,1,1,0.2500,yes,0",
      "\"Tax, letter\",1,10,5,not recorded,no,1",
      "Total,3,1011,206,0.7500,yes,1",
      "",
    ]);
    expect(spendCsv(o, "day").split("\r\n")[0]).toBe("Day,Runs,Tokens in,Tokens out,Cost (USD),Cost is an estimate,Runs with no recorded cost");
    expect(spendCsv(o, "model").split("\r\n")[0]?.startsWith("Model,")).toBe(true);
  });
});
