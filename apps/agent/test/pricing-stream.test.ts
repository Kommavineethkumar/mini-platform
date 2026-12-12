import { describe, expect, it } from "vitest";
import { costPlatform } from "../src/core/pricing";
import { createUiPlatform } from "../src/platform/ui";
import type { CompleteRequest, ModelChunk, Run, RunOptions } from "../src/core/types";
import { FakePlatform, opts } from "./fake";

// $1 per million tokens in and out, so one usage chunk of 1000 + 100 tokens costs exactly $0.0011.
const modelPrices = { test: { input: 1, output: 1, cachedInput: 0.1 } };
const ACTUAL = 0.0011;
const usage: ModelChunk = { type: "usage", inputTokens: 1000, outputTokens: 100 } as never;
const request: CompleteRequest = { system: "", messages: [], model: "test", maxTokens: 1000, stream: true };
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const never = new Promise<never>(() => {});

type Upstream = (req: CompleteRequest, signal?: AbortSignal) => AsyncIterable<ModelChunk>;
function setup(upstream: Upstream) {
  const p = new FakePlatform();
  (p as unknown as { complete: Upstream }).complete = upstream;
  const o: RunOptions = opts({ model: "test", modelPrices, costBudgetUsd: 1 });
  const run = { id: "r" } as Run;
  const wrapped = costPlatform(p as never, run, o);
  const ledger = () => o.costLedger as NonNullable<RunOptions["costLedger"]>;
  return { wrapped, run, ledger, open: (signal?: AbortSignal) => wrapped.complete(request, signal)[Symbol.asyncIterator]() };
}
/** How the run walks away from a stream (loop.ts `closeDetached`): states why when the iterator can take a reason. */
function abandon(it: AsyncIterator<unknown>, reason: "stopped" | "stalled") {
  const a = (it as { abandon?: (r: string) => void }).abandon;
  if (a) a.call(it, reason);
  else void it.return?.();
}
const upstreamOf = (...chunks: ModelChunk[]): Upstream => async function* () { yield* chunks; };

describe("metering wrapper settles a stream exactly once", () => {
  it("settles actual usage on normal completion, and later return() calls change nothing", async () => {
    const { open, ledger, run } = setup(upstreamOf({ type: "text", text: "hi" }, usage, { type: "done" }));
    const it = open();
    while (!(await it.next()).done) { /* drain */ }
    expect(ledger().reserved).toBeCloseTo(0, 12);
    expect(ledger().spent).toBeCloseTo(ACTUAL, 10);
    await it.return?.();
    await it.return?.();
    abandon(it, "stopped");
    await tick();
    expect(ledger().reserved).toBeCloseTo(0, 12);
    expect(ledger().spent).toBeCloseTo(ACTUAL, 10);
    expect(run.cost?.usd).toBeCloseTo(ACTUAL, 10);
  });

  it("charges the whole reservation once when the stream throws before reporting usage", async () => {
    const { open, ledger, run } = setup(async function* () { yield { type: "text", text: "x" }; throw new Error("network"); });
    const it = open();
    await it.next();
    await expect(it.next()).rejects.toThrow("network");
    const spent = ledger().spent;
    expect(spent).toBeGreaterThan(0.002);
    expect(ledger().reserved).toBeCloseTo(0, 12);
    await it.return?.();
    abandon(it, "stopped");
    await tick();
    expect(ledger().spent).toBe(spent);
    expect(run.cost?.usd).toBe(spent);
  });

  it("settles once on a double return(), which answers done at once", async () => {
    const { open, ledger } = setup(upstreamOf({ type: "text", text: "a" }, { type: "text", text: "b" }, usage, { type: "done" }));
    const it = open();
    await it.next();
    await expect(it.return?.()).resolves.toMatchObject({ done: true });
    const spent = ledger().spent;
    await expect(it.return?.()).resolves.toMatchObject({ done: true });
    await tick();
    expect(ledger().reserved).toBeCloseTo(0, 12);
    expect(ledger().spent).toBe(spent);
  });

  it("releases the reservation when return() meets a next() that never settles", async () => {
    let upstreamClosed = false;
    const { open, ledger } = setup(() => ({
      [Symbol.asyncIterator]: () => ({ next: () => never, return: () => { upstreamClosed = true; return never; } }),
    }));
    const it = open();
    const pending = it.next();
    pending.catch(() => undefined);
    expect(ledger().reserved).toBeGreaterThan(0);
    // The wrapper answers at once even though nothing upstream ever settles.
    await expect(Promise.race([it.return?.(), tick().then(() => "hung")])).resolves.toMatchObject({ done: true });
    expect(ledger().reserved).toBeCloseTo(0, 12);
    expect(upstreamClosed).toBe(true);
    await expect(it.next()).resolves.toMatchObject({ done: true });
  });

  it("releases the reservation of a stream that ignores both the signal and return()", async () => {
    const { open, ledger } = setup(async function* () { await never; yield usage; });
    const it = open(new AbortController().signal);
    it.next().catch(() => undefined);
    abandon(it, "stalled");
    expect(ledger().reserved).toBeCloseTo(0, 12);
  });

  it("answers next() after return() with done and does not start the stream", async () => {
    let started = false;
    const { open, ledger } = setup(async function* () { started = true; yield usage; });
    const it = open();
    await it.return?.();
    await expect(it.next()).resolves.toMatchObject({ done: true });
    expect(started).toBe(false);
    expect(ledger().reserved).toBe(0);
    expect(ledger().spent).toBe(0);
  });

  it("closes the stream on throw() and rejects with the thrown error", async () => {
    let closed = false;
    const { open, ledger } = setup(async function* () {
      try { yield { type: "text", text: "a" }; yield { type: "text", text: "b" }; } finally { closed = true; }
    });
    const it = open();
    await it.next();
    await expect(it.throw?.(new Error("boom"))).rejects.toThrow("boom");
    await tick();
    expect(closed).toBe(true);
    expect(ledger().reserved).toBeCloseTo(0, 12);
    await expect(it.next()).resolves.toMatchObject({ done: true });
  });
});

describe("billing of a stream the run walks away from", () => {
  it("bills nothing for a Stop before any usage arrived", async () => {
    const stop = new AbortController();
    const { open, ledger, run } = setup(async function* () { yield { type: "text", text: "partial" }; await never; });
    const it = open(stop.signal);
    await it.next();
    it.next().catch(() => undefined);
    stop.abort();
    abandon(it, "stopped");
    await tick();
    expect(ledger().spent).toBe(0);
    expect(ledger().reserved).toBeCloseTo(0, 12);
    expect(run.cost?.usd).toBe(0);
  });

  it("bills the reported usage for a Stop after usage arrived", async () => {
    const stop = new AbortController();
    const { open, ledger, run } = setup(async function* () { yield usage; yield { type: "text", text: "more" }; await never; });
    const it = open(stop.signal);
    await it.next();
    it.next().catch(() => undefined);
    stop.abort();
    abandon(it, "stopped");
    await tick();
    expect(ledger().spent).toBeCloseTo(ACTUAL, 10);
    expect(run.cost?.usd).toBeCloseTo(ACTUAL, 10);
  });

  it("bills nothing when the signal is already aborted and the consumer just calls return()", async () => {
    const stop = new AbortController();
    const { open, ledger } = setup(async function* () { yield { type: "text", text: "partial" }; await never; });
    const it = open(stop.signal);
    await it.next();
    stop.abort();
    await it.return?.();
    expect(ledger().spent).toBe(0);
    expect(ledger().reserved).toBeCloseTo(0, 12);
  });

  it("bills the whole reservation for a stall before any usage arrived", async () => {
    const stall = new AbortController();
    const { open, ledger } = setup(async function* () { await never; yield usage; });
    const it = open(stall.signal);
    it.next().catch(() => undefined);
    // The loop aborts the stall signal, then states why it is abandoning.
    stall.abort();
    abandon(it, "stalled");
    await tick();
    expect(ledger().spent).toBeGreaterThan(0.002);
    expect(ledger().reserved).toBeCloseTo(0, 12);
  });

  it("bills the reported usage for a stall after usage arrived", async () => {
    const stall = new AbortController();
    const { open, ledger } = setup(async function* () { yield usage; await never; });
    const it = open(stall.signal);
    await it.next();
    it.next().catch(() => undefined);
    stall.abort();
    abandon(it, "stalled");
    await tick();
    expect(ledger().spent).toBeCloseTo(ACTUAL, 10);
  });

  it("bills a consumer that drops the stream for no stated reason as a failed call", async () => {
    const { open, ledger } = setup(async function* () { yield { type: "text", text: "a" }; await never; });
    const it = open();
    await it.next();
    await it.return?.();
    expect(ledger().spent).toBeGreaterThan(0.002);
    expect(ledger().reserved).toBeCloseTo(0, 12);
  });

  it("settles a Stop the same way however the stream's own end races the abandon", async () => {
    // A platform that swallows the abort ends the stream "done" with no usage; whether that lands before, between or after
    // the abandon must not change what the Stop costs.
    for (const delay of [0, 1, 2, 3, 5, 10]) {
      const stop = new AbortController();
      const { open, ledger, run } = setup(async function* (_req, signal) {
        yield { type: "text", text: "partial" };
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        for (let i = 0; i < delay; i++) await Promise.resolve();
        yield { type: "done" };
      });
      const it = open(stop.signal);
      await it.next();
      const pending = it.next();
      pending.catch(() => undefined);
      stop.abort();
      abandon(it, "stopped");
      await pending.catch(() => undefined);
      await tick();
      expect({ delay, spent: ledger().spent, reserved: Math.abs(ledger().reserved) < 1e-12, usd: run.cost?.usd }).toEqual({ delay, spent: 0, reserved: true, usd: 0 });
    }
  });
});

describe("the run's abort signal reaches the host call", () => {
  it("passes the signal through the metering wrapper and the UI platform to mini.capStream", async () => {
    const seen: { signal?: AbortSignal }[] = [];
    const mini = {
      async *capStream(_cap: string, _op: string, _args: unknown, options: { signal?: AbortSignal }) { seen.push(options); yield usage; },
    };
    const ui = createUiPlatform({ mini: mini as never, token: "tok", hostUrl: "http://host/", onEvent: () => {}, onBudget: async () => "stop" });
    const o: RunOptions = opts({ model: "test", modelPrices, costBudgetUsd: 1 });
    const wrapped = costPlatform(ui, { id: "r" } as Run, o);
    const stop = new AbortController();
    for await (const _ of wrapped.complete(request, stop.signal)) { /* drain */ }
    expect(seen).toHaveLength(1);
    expect(seen[0]?.signal).toBe(stop.signal);
  });
});
