// @vitest-environment happy-dom
// The Spending view (ui/Spend.tsx): tokens and cost by day, by model and by chat for a chosen period, its CSV export,
// and where a person finds it (the header's More menu, the app's search, its own route).
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendRun } from "../src/core/spend";
import { filterCommands, paletteCommands } from "../src/ui/CommandPalette";
import { SPEND_BACKFILL_MAX, Spend, loadSpendRuns, type SpendSource } from "../src/ui/Spend";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 16, 15);
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const text = () => root.textContent ?? "";
const button = (name: string) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim() === name);
  if (!b) throw new Error(`no button named ${name}`);
  return b;
};
const press = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
const rows = () => [...root.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td,th")].map((c) => c.textContent?.trim()));

let n = 0;
const run = (o: Partial<SpendRun> & { usd?: number } = {}): SpendRun => {
  const { usd, ...rest } = o;
  return { id: `r${++n}`, conversationId: "c1", title: "A run", startedAt: NOW - 60_000, model: "test::sonnet", tokens: { inputTokens: 1000, outputTokens: 500 }, ...(usd === undefined ? {} : { cost: { usd, unpriced: false } }), ...rest };
};

function source(runs: SpendRun[], over: Partial<SpendSource> = {}) {
  const saved: { name: string; csv: string }[] = [];
  const said: { text: string; ok: boolean }[] = [];
  const src: SpendSource = {
    load: async () => ({ runs, chatTitles: new Map([["c1", "Plan the trip"], ["c2", "=SUM(A1)"]]), modelNames: new Map(), historyLimit: 500 }),
    now: () => NOW,
    save: (name, csv) => { saved.push({ name, csv }); return true; },
    notify: (t, ok) => { said.push({ text: t, ok }); },
    ...over,
  };
  return { src, saved, said };
}

describe("the Spending view", () => {
  it("opens on the last 7 days by day, and shows the total cost and tokens", async () => {
    const { src } = source([run({ usd: 1.25 }), run({ usd: 0.5, startedAt: at(2026, 12, 14) }), run({ usd: 9, startedAt: at(2026, 11, 1) })]);
    render(<Spend source={src} />, root);
    await settle();
    expect(root.querySelector('[data-spend-total]')?.textContent).toBe("$1.75");
    expect(text()).toContain("2 runs");
    expect(text()).toContain("3k tokens");
    expect(rows().map((r) => r[1])).toEqual(["1", "1"]);
    expect(rows().map((r) => r.at(-1))).toEqual(["$1.25", "$0.50"]);
  });

  it("changes the period: today, 30 days and all", async () => {
    const { src } = source([run({ usd: 1 }), run({ usd: 2, startedAt: at(2026, 12, 14) }), run({ usd: 4, startedAt: at(2026, 11, 20) }), run({ usd: 8, startedAt: at(2025, 1, 1) })]);
    render(<Spend source={src} />, root);
    await settle();
    const total = () => root.querySelector('[data-spend-total]')?.textContent;
    await press("Today");
    expect(total()).toBe("$1.00");
    await press("30 days");
    expect(total()).toBe("$7.00");
    await press("All");
    expect(total()).toBe("$15.00");
  });

  it("shows the table by model and by chat", async () => {
    const { src } = source([run({ usd: 1, model: "test::opus" }), run({ usd: 0.25 }), run({ usd: 0.5, conversationId: "c2" })]);
    render(<Spend source={src} />, root);
    await settle();
    await press("By model");
    expect(rows().map((r) => [r[0], r.at(-1)])).toEqual([["opus", "$1.00"], ["sonnet", "$0.75"]]);
    await press("By chat");
    expect(rows().map((r) => [r[0], r.at(-1)])).toEqual([["Plan the trip", "$1.25"], ["=SUM(A1)", "$0.50"]]);
  });

  it("says 'not recorded' for runs with no recorded cost, never $0.00", async () => {
    const { src } = source([run(), run({ startedAt: at(2026, 12, 15) })]);
    render(<Spend source={src} />, root);
    await settle();
    expect(root.querySelector('[data-spend-total]')?.textContent).toBe("not recorded");
    expect(rows().map((r) => r.at(-1))).toEqual(["not recorded", "not recorded"]);
    expect(text()).not.toContain("$0");
  });

  it("exports the table on screen as CSV, with a formula-like chat name made safe", async () => {
    const { src, saved, said } = source([run({ usd: 1 }), run({ usd: 0.5, conversationId: "c2" })]);
    render(<Spend source={src} />, root);
    await settle();
    await press("By chat");
    await press("Export CSV");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe("agent-spending-7-days-by-chat-2026-12-16.csv");
    expect(saved[0]?.csv.split("\r\n").slice(0, 3)).toEqual([
      "Chat,Runs,Tokens in,Tokens out,Cost (USD),Cost is an estimate,Runs with no recorded cost",
      "Plan the trip,1,1000,500,1.0000,no,0",
      "'=SUM(A1),1,1000,500,0.5000,no,0",
    ]);
    expect(said).toEqual([{ text: "Saved the table as agent-spending-7-days-by-chat-2026-12-16.csv", ok: true }]);
  });

  it("says so when the file could not be saved", async () => {
    const { src, said } = source([run({ usd: 1 })], { save: () => false });
    render(<Spend source={src} />, root);
    await settle();
    await press("Export CSV");
    expect(said).toEqual([{ text: "Could not save the table as a file here.", ok: false }]);
  });

  it("with no runs in the period it says so and offers no export", async () => {
    const { src } = source([run({ usd: 1, startedAt: at(2026, 1, 1) })]);
    render(<Spend source={src} />, root);
    await settle();
    expect(text()).toContain("No runs in this period");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Export CSV"))).toBe(false);
  });

  it("lists ten rows at first and the rest on request", async () => {
    const many = Array.from({ length: 14 }, (_, i) => run({ usd: 1, conversationId: `chat${i}`, title: `Chat ${i}` }));
    const { src } = source(many);
    render(<Spend source={src} />, root);
    await settle();
    await press("By chat");
    expect(rows()).toHaveLength(10);
    await press("Show 4 more");
    expect(rows()).toHaveLength(14);
  });

  it("says when the history is longer than what Mini lists", async () => {
    const { src } = source(Array.from({ length: 500 }, () => run({ usd: 0.01 })));
    render(<Spend source={src} />, root);
    await settle();
    expect(text()).toContain("the most recent 500 runs");
  });

  it("a failed read says so and can be tried again", async () => {
    let fail = true;
    const { src } = source([run({ usd: 2 })]);
    const load = src.load;
    src.load = async () => { if (fail) throw new Error("kv down"); return load(); };
    render(<Spend source={src} />, root);
    await settle();
    expect(text()).toContain("Couldn’t load spending.");
    fail = false;
    await press("Retry");
    expect(root.querySelector('[data-spend-total]')?.textContent).toBe("$2.00");
  });
});

describe("reading the runs", () => {
  const entry = (id: string, o: Record<string, unknown> = {}) => ({ id, conversationId: "c1", title: id, status: "done", startedAt: NOW, steps: 1, tokens: { inputTokens: 1, outputTokens: 1 }, origin: "ui", ...o });
  it("fills in the cost of older entries from the run's own record, in batches, and only for a bounded number", async () => {
    const list = [entry("has", { cost: { usd: 1, unpriced: false } }), ...Array.from({ length: SPEND_BACKFILL_MAX + 30 }, (_, i) => entry(`old${i}`))];
    const asked: string[][] = [];
    const store = {
      listRuns: async () => list,
      getRuns: async (ids: readonly string[]) => { asked.push([...ids]); return new Map(ids.filter((id) => id !== "old1").map((id) => [id, { cost: { usd: 0.5, unpriced: true } }])); },
    };
    const runs = await loadSpendRuns(store as never);
    expect(asked.flat()).toHaveLength(SPEND_BACKFILL_MAX);
    expect(asked.flat()).not.toContain("has");
    expect(Math.max(...asked.map((a) => a.length))).toBeLessThanOrEqual(25);
    expect(runs.find((r) => r.id === "old0")?.cost).toEqual({ usd: 0.5, unpriced: true });
    // A record with no cost, and an entry past the bound, stay "not recorded".
    expect(runs.find((r) => r.id === "old1")?.cost).toBeUndefined();
    expect(runs.find((r) => r.id === `old${SPEND_BACKFILL_MAX + 5}`)?.cost).toBeUndefined();
  });
  it("does not read the record of a run that is still going or of a sub-agent", async () => {
    const asked: string[] = [];
    const store = { listRuns: async () => [entry("going", { status: "running" }), entry("child", { parentRunId: "p" })], getRuns: async (ids: readonly string[]) => { asked.push(...ids); return new Map(); } };
    await loadSpendRuns(store as never);
    expect(asked).toEqual([]);
  });
});

describe("where a person finds it", () => {
  const c = () => {
    const views: unknown[] = [];
    return { views, c: { mini: { context: {}, settings: {}, ui: { openView: (v: unknown) => void views.push(v) } }, state: {}, waitingRequest: () => undefined, set() {} } };
  };
  const s = { convs: [], models: [], session: {}, memory: {}, templates: [], skills: [] };
  it("the app's search finds it by spending, cost, usage or tokens", () => {
    const { c: ctl } = c();
    const cmds = paletteCommands(ctl as never, s as never);
    for (const q of ["spending", "cost", "usage", "tokens", "csv"]) expect(filterCommands(cmds, q).map((x) => x.id)).toContain("spend");
    expect(cmds.find((x) => x.id === "spend")?.label).toBe("Open Spending");
  });
  it("the search entry opens the page in place, or the view on its own route", () => {
    const { c: ctl, views } = c();
    const onSpend = vi.fn();
    paletteCommands(ctl as never, s as never, { onSpend }).find((x) => x.id === "spend")?.run();
    expect(onSpend).toHaveBeenCalledTimes(1);
    paletteCommands(ctl as never, s as never).find((x) => x.id === "spend")?.run();
    expect(views).toEqual([{ view: "spend", slot: "full-page" }]);
  });
  it("the manifest has the view, and the chat header lists it under More… without a new top-level tab", () => {
    const manifest = JSON.parse(readFileSync(`${process.cwd()}/manifest.json`, "utf8")) as { version: string; views: { id: string; title: string }[] };
    expect(manifest.views.find((v) => v.id === "spend")?.title).toBe("Spending");
    expect(manifest.version).toBe("1.21.0");
    const chat = readFileSync(`${process.cwd()}/src/ui/Chat.tsx`, "utf8");
    expect(chat).toMatch(/label: "Spending", on: page === "spend", extra: true/);
    const main = readFileSync(`${process.cwd()}/src/main.tsx`, "utf8");
    expect(main).toContain('view === "spend"');
  });
});
