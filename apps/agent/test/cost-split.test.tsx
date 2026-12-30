// @vitest-environment happy-dom
// Labs: Where the money went (ui/costSplitModel.ts, ui/CostSplit.tsx). A run's cost call by call, split by what it paid
// for, the sentence that says it, the waterfall that draws it and the switch that turns it on.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { usageCost } from "../src/core/pricing";
import type { Run, Step, Usage } from "../src/core/types";
import { CostWaterfall, useCostSplit } from "../src/ui/CostSplit";
import { type CostSplit, columns, costShares, costSplit, costSplitOn, costWords, dollars, tokensShort } from "../src/ui/costSplitModel";
import type { Controller } from "../src/ui/controller";

const M = "claude-sonnet-x";
let n = 0;
const call = (tokens: Usage, o: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "model", action: M, title: "Model", status: "ok", startedAt: n, endedAt: n, tokens, ...o });
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r", conversationId: "c", title: "T", prompt: "p", status: "done", startedAt: 0, mode: "full", research: false, maxSteps: 25, model: M, steps, ...o }) as Run;
/** The split, or the test fails here. */
const split = (r: Run): CostSplit => { const t = costSplit(r); if (!t) throw new Error("no split"); return t; };

describe("costSplit", () => {
  it("is null when no step carries tokens", () => {
    expect(costSplit(run([]))).toBeNull();
    expect(costSplit(run([{ id: "x", kind: "tool", title: "T", status: "ok", startedAt: 0 }]))).toBeNull();
  });

  it("splits a call into reading, reading from the cache and writing, adding up to its price", () => {
    const u = { inputTokens: 10_000, cachedInputTokens: 6_000, outputTokens: 500 };
    const t = split(run([call(u)]));
    expect(t.total).toBeCloseTo(usageCost(M, u).usd, 10);
    expect(t.parts.writing).toBeCloseTo(usageCost(M, { inputTokens: 0, outputTokens: 500 }).usd, 10);
    expect(t.parts.cached).toBeGreaterThan(0);
    expect(t.parts.reading + t.parts.cached + t.parts.writing).toBeCloseTo(t.total, 10);
    // Reading 6k tokens fresh would have cost more than from the cache.
    expect(t.saved).toBeCloseTo(usageCost(M, { inputTokens: 6_000, outputTokens: 0 }).usd - t.parts.cached, 10);
  });

  it("scales the shares to the run's recorded cost", () => {
    const t = split(run([call({ inputTokens: 1000, outputTokens: 100 }), call({ inputTokens: 1000, outputTokens: 100 })], { cost: { usd: 0.5, unpriced: false } }));
    expect(t.total).toBeCloseTo(0.5, 10);
    expect(t.calls.map((c) => c.usd)).toEqual([expect.closeTo(0.25, 10), expect.closeTo(0.25, 10)]);
    expect(t.estimated).toBe(false);
  });

  it("counts a step that ran a sub-agent as helpers", () => {
    const t = split(run([call({ inputTokens: 1000, outputTokens: 100 }), { id: "d", kind: "tool", virtual: "delegate", title: "Ask a helper", status: "ok", startedAt: 5, tokens: { inputTokens: 5000, outputTokens: 500 } } as Step]));
    expect(t.parts.helpers).toBeGreaterThan(0);
    expect(t.calls[1]?.read).toBeUndefined();
  });

  it("notes growth when the last call read at least twice the first, over three calls or more", () => {
    const grew = split(run([call({ inputTokens: 4000, outputTokens: 100 }), call({ inputTokens: 12_000, outputTokens: 100 }), call({ inputTokens: 38_000, outputTokens: 100 })]));
    expect(grew.growth).toEqual({ from: 4000, to: 38_000 });
    const flat = split(run([call({ inputTokens: 4000, outputTokens: 100 }), call({ inputTokens: 5000, outputTokens: 100 }), call({ inputTokens: 6000, outputTokens: 100 })]));
    expect(flat.growth).toBeUndefined();
  });

  it("names the costliest call only when it clearly stands apart", () => {
    const small = { inputTokens: 1000, outputTokens: 50 };
    const t = split(run([call(small), call(small), call({ inputTokens: 50_000, outputTokens: 4000 }), call(small)]));
    expect(t.costliest?.n).toBe(3);
    const even = split(run([call(small), call(small), call(small), call(small)]));
    expect(even.costliest).toBeUndefined();
  });

  it("follows the switch only when it is true", () => {
    expect(costSplitOn({ labsCostSplit: true })).toBe(true);
    expect(costSplitOn({ labsCostSplit: 1 })).toBe(false);
    expect(costSplitOn(null)).toBe(false);
  });
});

describe("words", () => {
  it("formats money and token counts as people say them", () => {
    expect([dollars(0), dollars(0.0004), dollars(0.004), dollars(0.4249)]).toEqual(["$0", "under $0.001", "$0.004", "$0.42"]);
    expect([tokensShort(950), tokensShort(4200), tokensShort(38_400), tokensShort(1_200_000)]).toEqual(["950", "4.2k", "38k", "1.2M"]);
  });

  it("says the total, the shares, the growth, the cache and the costliest call", () => {
    const t: CostSplit = {
      calls: [1, 2, 3, 4].map((k) => ({ stepId: `s${k}`, n: k, usd: 0.1, parts: { reading: 0.07, cached: 0.01, writing: 0.02, helpers: 0 } })),
      total: 0.4, parts: { reading: 0.28, cached: 0.04, writing: 0.08, helpers: 0 }, saved: 0.09, estimated: false, growth: { from: 4000, to: 38_000 },
    };
    t.costliest = t.calls[2];
    expect(costWords(t, false)).toBe("$0.40 over 4 calls: 70% reading, 20% writing and 10% reading from the cache. The last model call read 38k input tokens, up from 4k on the first. The cache saved $0.09. Call 3 cost most: $0.10.");
    expect(costWords({ ...t, estimated: true, growth: undefined, costliest: undefined, saved: 0 }, true)).toBe("About $0.40 so far over 4 calls: 70% reading, 20% writing and 10% reading from the cache.");
    expect(costShares(t).map((p) => p.kind)).toEqual(["reading", "writing", "cached"]);
  });

  it("describes first and last model input counts without claiming every call reread the same conversation", () => {
    const t = split(run([
      call({ inputTokens: 4000, outputTokens: 100 }),
      call({ inputTokens: 1000, outputTokens: 100 }),
      call({ inputTokens: 38_000, outputTokens: 100 }),
      call({ inputTokens: 80_000, outputTokens: 100 }, { kind: "tool", virtual: "delegate" }),
    ]));
    expect(t.growth).toEqual({ from: 4000, to: 38_000 });
    const words = costWords(t, false);
    expect(words).toContain("The last model call read 38k input tokens, up from 4k on the first.");
    expect(words).not.toContain("Each call read the conversation");
    expect(words).not.toContain("80k input tokens");
  });

  it("groups calls into at most the given number of columns, each starting where the last ended", () => {
    const steps = Array.from({ length: 10 }, () => call({ inputTokens: 1000, outputTokens: 100 }));
    const cols = columns(split(run(steps)), 4);
    expect(cols.map((c) => [c.from, c.to])).toEqual([[1, 3], [4, 6], [7, 9], [10, 10]]);
    expect(cols[1]?.before).toBeCloseTo(cols[0]?.usd ?? -1, 12);
  });
});

describe("the waterfall", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });
  const mount = (vnode: Parameters<typeof render>[0]) => { host = document.createElement("div"); document.body.append(host); const el = host; act(() => render(vnode, el)); return el; };

  it("draws one column per call, a key and the sentence, keeping the chart from screen readers", () => {
    const el = mount(<CostWaterfall run={run([call({ inputTokens: 4000, cachedInputTokens: 2000, outputTokens: 400 }), call({ inputTokens: 9000, cachedInputTokens: 4000, outputTokens: 300 })])} />);
    expect(el.querySelectorAll(".cs-col")).toHaveLength(2);
    expect(el.querySelector(".cs-fall")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector(".cs-key")?.textContent).toContain("reading");
    expect(el.querySelector(".cs-words")?.textContent).toMatch(/^About \$0\.\d+ over 2 calls: /);
    const second = el.querySelectorAll<HTMLElement>(".cs-bar")[1];
    expect(second?.style.bottom).not.toBe("0%");
  });

  it.each([
    ["writing", { inputTokens: 0, outputTokens: 1_000 }, "model", "done"],
    ["reading", { inputTokens: 20_000, outputTokens: 0 }, "model", "running"],
    ["reading from the cache", { inputTokens: 8_000, outputTokens: 0, cachedInputTokens: 8_000 }, "model", "done"],
    ["helpers", { inputTokens: 1_000, outputTokens: 50 }, "tool", "done"],
  ] as const)("names %s in the text even when the cost has only one category", (name, usage, kind, status) => {
    const step = call(usage, { kind, ...(kind === "tool" ? { virtual: "delegate" } : {}) });
    const el = mount(<CostWaterfall run={run([step], { status, cost: { usd: 0.42, unpriced: false } })} />);
    expect(el.querySelector(".cs-fall")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector(".cs-key")).toBeNull();
    expect(el.querySelector(".cs-words")?.textContent).toContain(
      "$0.42" + (status === "running" ? " so far" : "") + " over 1 call: 100% " + name + ".",
    );
  });

  it("does not describe a split cost as all one category when the smaller share rounds to zero", () => {
    const fixture = run([call({ inputTokens: 8_000_000, outputTokens: 1 })], { cost: { usd: 0.42, unpriced: false } });
    expect(split(fixture).parts.writing).toBeGreaterThan(0);
    const el = mount(<CostWaterfall run={fixture} />);
    expect(el.querySelector(".cs-words")?.textContent).toBe("$0.42 over 1 call.");
  });


  it("draws nothing for a run without tokens", () => {
    expect(mount(<CostWaterfall run={run([])} />).innerHTML).toBe("");
  });

  it("follows the Labs switch live", () => {
    const fns: ((v: unknown) => void)[] = [];
    const c = { mini: { settings: {}, on: (_: string, fn: (v: unknown) => void) => { fns.push(fn); return () => {}; } } } as unknown as Controller;
    const seen: boolean[] = [];
    function Probe() { seen.push(useCostSplit(c)); return null; }
    mount(<Probe />);
    expect(seen.at(-1)).toBe(false);
    act(() => { for (const f of fns) f({ labsCostSplit: true }); });
    expect(seen.at(-1)).toBe(true);
  });
});
