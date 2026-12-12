import { afterEach, describe, expect, it, vi } from "vitest";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import type { CostLedger } from "../src/core/pricing";
import type { CompleteRequest, ModelChunk, RunOptions } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

// $1 per million tokens in and out, so one usage chunk of 1000 + 100 tokens costs exactly $0.0011.
const modelPrices = { test: { input: 1, output: 1, cachedInput: 0.1 } };
const ACTUAL = 0.0011;
const usage: ModelChunk = { type: "usage", inputTokens: 1000, outputTokens: 100 } as never;
// Far above any other number here: every request reserves at least PROMPT_OVERHEAD_TOKENS (1024) at $1 per million.
const RESERVATION_FLOOR = 0.001;

type Call = (req: CompleteRequest, signal?: AbortSignal) => AsyncIterable<ModelChunk>;
/** A provider whose n-th model call is `calls[n]`; the real `costPlatform` meters it inside the real loop. */
function provider(calls: Call[]) {
  const p = new FakePlatform();
  let n = 0;
  const finish: Call = async function* () { yield text("ok"); yield done("end_turn", 0, 0); };
  (p as unknown as { complete: Call }).complete = (req, signal) => (calls[n++] ?? finish)(req, signal);
  return p;
}
function options(extra: Partial<RunOptions> = {}) {
  // The ledger is handed in so the test can read it: the loop meters against this very object.
  const costLedger: CostLedger = { spent: 0, reserved: 0, limit: 1, reason: "cost_budget" };
  return opts({ model: "test", modelPrices, costBudgetUsd: 1, costLedger, ...extra }) as RunOptions;
}
const ledgerOf = (o: RunOptions): CostLedger => o.costLedger ?? { spent: Number.NaN, reserved: Number.NaN, limit: 0, reason: "cost_budget" };
/** A stream that yields `chunks`, tells the test it is now parked, then ignores abort and never ends. */
function parkedAfter(parked: () => void, ...chunks: ModelChunk[]): Call {
  return async function* () {
    yield* chunks;
    parked();
    await new Promise<never>(() => undefined);
  };
}
const parkedSignal = () => {
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => { release = resolve; });
  return { reached, release };
};

afterEach(() => vi.useRealTimers());

describe("the run loop tells the metering wrapper why it abandoned a stream", () => {
  it("Stop before any usage chunk, on a stream that ignores abort: $0, nothing reserved, run stopped", async () => {
    const { reached, release } = parkedSignal();
    const p = provider([parkedAfter(release, text("partial"))]);
    const o = options();
    const ac = new AbortController();
    const turn = runTurn(p, { text: "hi", options: o, signal: ac.signal });
    await reached;
    expect(ledgerOf(o).reserved).toBeGreaterThan(RESERVATION_FLOOR);
    ac.abort();
    const r = await turn;
    expect(r.run.status).toBe("stopped");
    expect(r.run.attempts).toBeUndefined();
    expect(ledgerOf(o).reserved).toBeCloseTo(0, 12);
    expect(ledgerOf(o).spent).toBe(0);
    expect(r.run.cost?.usd).toBe(0);
  });

  it("Stop after a usage chunk, on a stream that ignores abort: bills the reported usage, nothing reserved", async () => {
    const { reached, release } = parkedSignal();
    const p = provider([parkedAfter(release, text("partial"), usage)]);
    const o = options();
    const ac = new AbortController();
    const turn = runTurn(p, { text: "hi", options: o, signal: ac.signal });
    await reached;
    ac.abort();
    const r = await turn;
    expect(r.run.status).toBe("stopped");
    expect(ledgerOf(o).reserved).toBeCloseTo(0, 12);
    expect(ledgerOf(o).spent).toBeCloseTo(ACTUAL, 10);
    expect(r.run.cost?.usd).toBeCloseTo(ACTUAL, 10);
  });

  // A steer aborts only the reply. Before its first usage chunk the reply must cost nothing.
  it.each([
    ["ends its stream", false],
    ["throws an abort error", true],
    ["ignores cancellation", null],
  ])("a steer before any usage chunk, on a stream that %s: $0 for that reply, nothing reserved", async (_name, throws) => {
    const { reached, release } = parkedSignal();
    const control = new Control();
    const seen: { spent: number; reserved: number }[] = [];
    const first: Call = async function* (_req, signal) {
      yield text("partial");
      release();
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      if (throws === null) await new Promise<never>(() => undefined);
      if (throws) throw new DOMException("aborted", "AbortError");
    };
    const o = options({ control, modelIdleMs: 50 });
    const second: Call = async function* () {
      seen.push({ spent: ledgerOf(o).spent, reserved: ledgerOf(o).reserved });
      yield text("new direction");
      yield done("end_turn", 0, 0);
    };
    const p = provider([first, second]);
    const turn = runTurn(p, { text: "hi", options: o });
    await reached;
    control.steer({ text: "do something else" });
    const r = await turn;
    expect(r.run.status).toBe("done");
    // When the second call starts, the steered reply has settled: no spend, and only the second call's own reservation.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.spent).toBe(0);
    expect(ledgerOf(o).reserved).toBeCloseTo(0, 12);
    expect(ledgerOf(o).spent).toBe(0);
    expect(r.run.cost?.usd).toBe(0);
  });

  it("an idle stall before any usage chunk, on a stream that ignores abort: billed as a failed call, not $0, and still the stall class", async () => {
    vi.useFakeTimers();
    const seen: { spent: number; reserved: number }[] = [];
    const o = options({ modelFirstChunkMs: 1000, modelIdleMs: 1000 });
    const stalled: Call = async function* () { await new Promise<never>(() => undefined); };
    const retry: Call = async function* () {
      seen.push({ spent: ledgerOf(o).spent, reserved: ledgerOf(o).reserved });
      yield text("Recovered.");
      yield usage;
      yield done("end_turn", 1000, 100);
    };
    const p = provider([stalled, retry]);
    const turn = runTurn(p, { text: "hi", options: o });
    await vi.advanceTimersByTimeAsync(60_000);
    const r = await turn;
    expect(r.run.status).toBe("done");
    expect(r.text).toBe("Recovered.");
    // Classified as the stall it was, not as a user Stop.
    expect(r.run.attempts?.[0]).toMatchObject({ errorClass: "transient" });
    expect(r.run.attempts?.[0]?.error).toContain("timed out");
    // By the time the retry started, the stalled call had been charged its whole reservation and released it.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.spent).toBeGreaterThan(RESERVATION_FLOOR);
    expect(ledgerOf(o).reserved).toBeCloseTo(0, 12);
    const stallCharge = (seen[0]?.spent ?? 0);
    expect(ledgerOf(o).spent).toBeCloseTo(stallCharge + ACTUAL, 10);
    expect(r.run.cost?.usd).toBeCloseTo(stallCharge + ACTUAL, 10);
  });
});
