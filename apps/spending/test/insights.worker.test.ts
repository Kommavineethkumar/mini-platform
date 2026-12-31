import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void, n = 0;
const kept = (month: string, entries: [day: number, amount: number, what: string, cat?: string, more?: object][]): [string, unknown] =>
  [`month:${month}`, { v: 1, scale: 2, entries: entries.map(([d, amount, what, cat = "food", more = {}]) => ({ id: `e${++n}`, date: `${month}-${String(d).padStart(2, "0")}`, amount: amount * 100, what, cat, at: n, ...more })) }];
const start = (months: [string, unknown][], more: Record<string, unknown> = {}): void => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 }, ...Object.fromEntries(months), ...more } });
  restore = host.clock.install();
};
beforeEach(() => { n = 0; });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = (action: keyof Actions & string, input: unknown): Promise<{ code?: string; message: string }> => host.run(worker, action, input as never).then(() => ({ message: "it went through" }), (e: Error & { code?: string }) => ({ code: e.code, message: e.message }));

const FEW: [string, unknown][] = [
  kept("2026-08", [[2, 1000, "Tesco 3021"], [25, 5000, "Later in the month"]]), kept("2026-09", [[3, 500, "Bus", "transport"]]), kept("2026-10", [[1, 700, "Tesco 4410"], [9, 100, "tesco", "food", { back: true }]]),
  kept("2026-11", [[5, 900, "Tesco"], [6, 300, "Bus", "transport"]]), kept("2026-12", [[4, 400, "TESCO"], [12, 1200, "Flight", "travel"]]),
];

describe("many months", () => {
  it("answers the totals, the categories, the shops and the words, in plain numbers", async () => {
    start(FEW);
    const r = await run("spending.insights.v1", { period: "3-months" }), p = r.period;
    expect(r.periods.map((x) => x.id)).toEqual(["3-months", "6-months", "this-year"]);
    expect(p).toMatchObject({ from: "2026-10-01", to: "2026-12-31", total: 3400, count: 6, average: 900, compared: null, comparison: null, unusual: [], settled: 0, moreShops: 0 });
    expect(p?.months.map((m) => m.total)).toEqual([600, 1200, 1600]);
    expect(p?.shops[0]).toEqual({ name: "Tesco", category: "Food", total: 1900, count: 3, average: 666.67 });
    expect(p?.biggest[0]).toMatchObject({ what: "Flight", amount: 1200 });
    expect(r.text).toContain("October to December: ₹3,400 in 6 entries, about ₹900 in a month that is over.");
    expect(r.text).toContain("- Travel: ₹1,200, 35%");
    expect(r.text).not.toContain("Stands out");
  });
  it("compares with the same time before, up to the same day", async () => {
    start([kept("2026-07", [[1, 100, "a"]]), ...FEW.slice(0, 1), kept("2026-09", [[3, 500, "Bus", "transport"], [28, 900, "Late"]]), ...FEW.slice(2)]);
    const { period: p, text } = await run("spending.insights.v1", { period: "3-months" });
    expect(p?.compared).toEqual({ now: 3400, before: 6600 });
    expect(p?.comparison).toBe("₹3,200 less than the three months before");
    expect(text).toContain("December is not over, so the last month of each counts up to day 20.");
    expect(p?.byCategory.find((c) => c.name === "Transport")?.compared).toEqual({ now: 300, before: 500 });
  });
  it("keeps to one category, by its name now, a hidden one too", async () => {
    start(FEW);
    await run("spending.category.save.v1", { category: "Transport", name: "Getting around", hidden: true });
    const { period: p, text } = await run("spending.insights.v1", { period: "3-months", category: "getting around" });
    expect(p).toMatchObject({ total: 300, count: 1 });
    expect(p?.byCategory.map((c) => c.name)).toEqual(["Getting around"]);
    expect(text).toMatch(/^Getting around, October to December: ₹300 in 1 entry/);
    expect(await refusal("spending.insights.v1", { category: "Nope" })).toMatchObject({ code: "invalid_input", message: expect.stringContaining("Food") });
  });
  it("puts two months side by side, whichever is named first", async () => {
    start(FEW);
    const r = await run("spending.insights.v1", { compare: ["2026-12", "2026-11"] });
    expect(r.period).toBeNull();
    expect(r.compared).toEqual({ until: 20, a: { month: "2026-11", total: 1200, count: 2 }, b: { month: "2026-12", total: 1600, count: 2 }, byCategory: [{ name: "Travel", a: 0, b: 1200 }, { name: "Food", a: 900, b: 400 }, { name: "Transport", a: 300, b: 0 }] });
    expect(r.text).toContain("₹400 more in December than in November, both up to day 20: ₹1,200, then ₹1,600.");
    for (const compare of [["2026-12"], ["2026-12", "2026-12"], ["2026-13", "2026-12"], "2026-12"]) expect((await refusal("spending.insights.v1", { compare })).code).toBe("invalid_input");
    expect((await refusal("spending.insights.v1", { period: "2-weeks" })).code).toBe("invalid_input");
  });
  it("has nothing to say before anything is written down, or of what is long ago", async () => {
    start([]);
    expect(await run("spending.insights.v1", {})).toMatchObject({ periods: [], period: null, compared: null });
    restore(); start([kept("2019-03", [[1, 5, "old"]])]);
    expect((await run("spending.insights.v1", {})).period).toBeNull();
    expect((await run("spending.insights.v1", { period: "last-year" })).period).toMatchObject({ total: 0, count: 0 });
  });
  it("answers each day of a year that has entries", async () => {
    start([kept("2024-02", [[29, 10, "leap"]]), ...FEW]);
    expect(await run("spending.days.v1", { year: 2024 })).toEqual({ year: 2024, years: [2026, 2024], currency: "INR", days: [{ date: "2024-02-29", total: 10, count: 1 }] });
    expect((await run("spending.days.v1", {})).days.find((d) => d.date === "2026-10-09")).toEqual({ date: "2026-10-09", total: -100, count: 1 });
    expect((await refusal("spending.days.v1", { year: 20 })).code).toBe("invalid_input");
  });
  it("stays small and reads two years at most of thousands of entries", async () => {
    const months: [string, unknown][] = [];
    for (let y = 2021; y <= 2026; y++) for (let m = 1; m <= 12; m++) months.push(kept(`${y}-${String(m).padStart(2, "0")}`, Array.from({ length: 400 }, (_, i) => [1 + (i % 28), 50 + ((i * 7 + m) % 90), `Shop ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 3) % 23))}`, i % 3 ? "food" : "fun"])));
    start(months);
    const began = performance.now(), r = await run("spending.insights.v1", { period: "12-months" });
    expect(performance.now() - began).toBeLessThan(5000);
    expect(JSON.stringify(r).length).toBeLessThan(20_000);
    expect(r.period?.shops).toHaveLength(15);
    expect(r.period?.compared).not.toBeNull();
  });
});

describe("the entries behind a figure", () => {
  it("are found by days, category and shop, without words", async () => {
    start(FEW);
    const what = async (input: Actions["spending.search.v1"]["input"]) => (await run("spending.search.v1", input)).entries.map((e) => `${e.date} ${e.what}`);
    expect(await what({ shop: "Tesco", from: "2026-10-01", to: "2026-11-30" })).toEqual(["2026-11-05 Tesco", "2026-10-09 tesco", "2026-10-01 Tesco 4410"]);
    expect(await what({ category: "Transport" })).toEqual(["2026-11-06 Bus", "2026-09-03 Bus"]);
    expect(await what({ from: "2026-12-12", to: "2026-12-12" })).toEqual(["2026-12-12 Flight"]);
    expect(await what({ query: "bus", to: "2026-10-31" })).toEqual(["2026-09-03 Bus"]);
    expect((await refusal("spending.search.v1", { from: "2026-02-30" })).message).toContain("from must be a real day");
    expect(await refusal("spending.search.v1", { from: "2026-03-02", to: "2026-03-01" })).toMatchObject({ code: "invalid_input", message: "to is before from. Give a later last day." });
    expect((await refusal("spending.search.v1", { shop: "  " })).code).toBe("invalid_input");
    expect((await refusal("spending.search.v1", {})).code).toBe("invalid_input");
  });
});

describe("not unusual", () => {
  const TWICE: [string, unknown][] = [...FEW.slice(1, 3), kept("2026-11", [[5, 1900, "Tesco"]]), kept("2026-12", [[4, 400, "TESCO"], [8, 640, "Swiggy"], [9, 640, "Swiggy"]])];
  const open = async (settled = false) => (await run("spending.insights.v1", { period: "3-months", settled })).period;
  it("is remembered, taken back by its undo, and shown when asked for", async () => {
    start(TWICE);
    const before = await open(), key = before?.unusual[0]?.key ?? "";
    expect(before?.unusual).toMatchObject([{ kind: "twice", title: "Swiggy, ₹640 twice", times: 2, find: { from: "2026-12-08", to: "2026-12-09", shop: "Swiggy" } }]);
    expect((await run("spending.search.v1", before?.unusual[0]?.find ?? {})).count).toBe(2);
    const months = JSON.stringify(host.kv.get("month:2026-12")), r = await run("spending.insights.settle.v1", { key });
    expect(await open()).toMatchObject({ unusual: [], settled: 1 });
    expect((await open(true))?.unusual).toMatchObject([{ key, settled: true }]);
    expect(await run("spending.insights.settle.v1", { key })).toEqual({ message: "Marked as not unusual already." });
    expect(r.undo?.action).toBe("spending.insights.settle.v1");
    await run("spending.insights.settle.v1", r.undo?.input as { key: string });
    expect(await open()).toMatchObject({ unusual: [{ key }], settled: 0 });
    expect(JSON.stringify(host.kv.get("month:2026-12"))).toBe(months);
  });
  it("keeps what it cannot read, and refuses what is no key", async () => {
    start(TWICE, { insights: "damaged" });
    await run("spending.insights.settle.v1", { key: "entry:x" });
    expect(host.kv.get("insights")).toMatchObject({ was: "damaged", settled: [{ key: "entry:x" }] });
    host.kv.set("insights", { v: 2, more: 1, settled: [{ key: "entry:y", at: 1, note: "newer" }, 7] });
    await run("spending.insights.settle.v1", { key: "entry:x" });
    expect(host.kv.get("insights")).toMatchObject({ more: 1, settled: [{ key: "entry:x" }, { key: "entry:y", note: "newer" }, 7] });
    for (const key of [undefined, "", "x", 5]) expect((await refusal("spending.insights.settle.v1", { key })).code).toBe("invalid_input");
  });
});
