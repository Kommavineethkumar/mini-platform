// How long a run holds on to a model that does not answer, and what ends the wait.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { PATIENCE_MS, outOfCredit, patientDelayMs } from "../src/core/resilience";
import type { AgentPlatform, ModelChunk, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const down = (message = "fetch failed", extra: object = {}): never => { throw Object.assign(new Error(message), extra); };
const readOnce: ModelChunk[] = [tool("r", "files__read__v1", { path: "a" }), done("tool_use")];
/** A model that answers `first`, then is down for good unless `then` says otherwise. */
function platform(first: ModelChunk[] | undefined, then: (n: number) => ModelChunk[]) {
  const p = new FakePlatform({ actions: [action("files.read.v1"), action("files.write.v1", "local")] });
  let n = 0;
  p.complete = async function* (req) { p.requests.push(req); if (first && p.requests.length === 1) { yield* first; return; } yield* then(++n); };
  return p;
}
async function play(p: FakePlatform, o: Partial<RunOptions> = {}, during?: (ms: number) => void, signal?: AbortSignal) {
  const from = Date.now();
  let over = false;
  const run = runTurn(p, { text: "Do the work", options: opts(o), signal }).finally(() => { over = true; });
  while (!over && Date.now() - from < 3 * PATIENCE_MS) { during?.(Date.now() - from); await vi.advanceTimersByTimeAsync(250); }
  return { r: await run, ms: Date.now() - from };
}

describe("a model that does not answer", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("fails soon when the run has done nothing yet: there is nothing to lose", async () => {
    const p = platform(undefined, () => down());
    const { r, ms } = await play(p);
    expect(r.run.status).toBe("error");
    expect(p.requests).toHaveLength(3);
    expect(ms).toBeLessThan(5_000);
  });

  it("gives up in the end, after ten minutes, and says why", async () => {
    const p = platform(readOnce, () => down());
    const { r, ms } = await play(p);
    expect(r.run).toMatchObject({ status: "error", error: "fetch failed" });
    expect(ms).toBeGreaterThan(PATIENCE_MS - 60_000);
    expect(ms).toBeLessThanOrEqual(PATIENCE_MS + 5_000);
    // One try every half minute at most, and a record that stays small.
    expect(p.requests.length).toBeLessThan(40);
    expect(r.run.attempts?.length).toBeLessThanOrEqual(30);
  });

  it("gives the new reply alone when the line broke in the middle of the first ones, and keeps half a reply that nothing replaced", async () => {
    const half = async function* (): AsyncGenerator<ModelChunk> { yield text("Half an ans"); throw new Error("connection reset"); };
    const p = platform(undefined, () => []);
    p.complete = async function* (req) { p.requests.push(req); yield* p.requests.length <= 2 ? half() : (async function* () { yield text("The whole answer."); yield done(); })(); };
    const seen: string[] = [];
    const emit = p.emit.bind(p);
    p.emit = (e) => { if (e.type === "run") seen.push(e.run.segments.map((s) => (s.type === "text" ? s.text : s.type)).join("|")); emit(e); };
    const { r } = await play(p);
    expect(r.text).toBe("The whole answer.");
    expect(r.run.segments.filter((s) => s.type === "text" || s.type === "notice")).toEqual([{ type: "notice", kind: "info", text: "The model stopped mid-reply, so it was asked again." }, { type: "text", text: "The whole answer." }]);
    // until then the half stays in view, with why
    expect(seen).toContain("Half an ans|notice");

    const gone = platform(undefined, () => []);
    gone.complete = async function* (req) { gone.requests.push(req); if (gone.requests.length > 1) down(); yield* half(); };
    const lost = await play(gone);
    expect(lost.r.run.status).toBe("error");
    expect(lost.r.text).toContain("Half an ans");
  });

  it("does not wait for a quota that is used up", async () => {
    const p = platform(readOnce, () => down("You exceeded your current quota, please check your plan and billing details", { status: 429 }));
    const { r, ms } = await play(p);
    expect(r.run.status).toBe("error");
    expect(ms).toBeLessThan(5_000);
  });

  it("waits out a limit by the minute whose words speak of quota and billing, when work would be lost", async () => {
    const words = "You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: requests per minute, limit: 10. Please retry in 32s.";
    const p = platform(readOnce, (n) => (n <= 2 ? down(words, { code: "upstream_error", detail: { status: 429, retryAfterMs: 32_000 } }) : [text("Went on"), done()]));
    const { r, ms } = await play(p);
    expect(r.text).toBe("Went on");
    expect(ms).toBeGreaterThan(60_000);
    expect(ms).toBeLessThan(70_000);
  });

  it("asks an account with no credit once, and says so at once", async () => {
    for (const first of [readOnce, undefined]) {
      const p = platform(first, () => down("You exceeded your current quota, please check your plan and billing details.", { status: 429 }));
      const { r, ms } = await play(p);
      expect(r.run.status).toBe("error");
      expect(p.requests).toHaveLength(first ? 2 : 1);
      expect(ms).toBeLessThan(1_000);
    }
    // Another account may still have some: the fallback model is asked, with no try in between.
    const p = platform(undefined, (n) => (n === 1 ? down("Your credit balance is too low to access the API.", { status: 400 }) : [text("From the other one"), done()]));
    expect((await play(p, { fallbackModel: "backup" })).r.text).toBe("From the other one");
  });

  it("knows an empty account from a limit by the minute, whose message can speak of billing too", () => {
    expect(outOfCredit({ message: "Payment needed", status: 402 })).toBe(true);
    expect(outOfCredit({ message: "x", code: "insufficient_quota" })).toBe(true);
    expect(outOfCredit({ message: "You exceeded your current quota, please check your plan and billing details. Please retry in 32.1s.", status: 429 })).toBe(false);
    expect(outOfCredit({ message: "You exceeded your current quota.", detail: { status: 429, retryAfterMs: 20_000 } })).toBe(false);
    expect(outOfCredit({ message: "Rate limit reached", status: 429 })).toBe(false);
  });

  it("does not pay again and again for replies that break off", async () => {
    const p = platform(readOnce, () => [text("half")]);
    const { r } = await play(p);
    expect(r.run.status).toBe("error");
    expect(p.requests).toHaveLength(1 + 3);
  });

  it("goes to the fallback model before it waits", async () => {
    const p = platform(readOnce, (n) => (n <= 3 ? down() : [text("From the other one"), done()]));
    const { r, ms } = await play(p, { fallbackModel: "backup" });
    expect(r.text).toBe("From the other one");
    expect(ms).toBeLessThan(5_000);
  });

  it("stops at once when the person stops it", async () => {
    const stop = new AbortController();
    const p = platform(readOnce, () => down());
    const { r, ms } = await play(p, {}, (at) => { if (at > 60_000) stop.abort(); }, stop.signal);
    expect(r.run.status).toBe("stopped");
    expect(ms).toBeLessThan(62_000);
  });

  it("reads a message sent meanwhile at once", async () => {
    const control = new Control();
    let sent = 0;
    let heard = 0;
    const p = platform(readOnce, () => down());
    const complete = p.complete.bind(p);
    p.complete = async function* (req) {
      if (JSON.stringify(req.messages).includes("Try it now")) { heard = Date.now(); yield text("Heard you"); yield done(); return; }
      yield* complete(req);
    };
    const { r } = await play(p, { control }, (at) => { if (at > 100_000 && !sent) { sent = Date.now(); control.steer({ text: "Try it now" }); } });
    expect(r.text).toContain("Heard you");
    expect(heard - sent).toBeLessThan(1_500);
  });

  it("does not wait past the end of a worker's call", async () => {
    const p = platform(readOnce, () => down());
    Object.assign(p, { deadlineAt: Date.now() + 40_000 } satisfies Partial<AgentPlatform>);
    const { r, ms } = await play(p);
    expect(r.run).toMatchObject({ status: "error", error: "fetch failed" });
    expect(ms).toBeLessThan(35_000);
  });
});

describe("the waits", () => {
  it("grow to half a minute, keep to the provider's word, and end", () => {
    const at = (tried: number, waitedMs = 0, wait?: number) => patientDelayMs("transient", new Error("fetch failed"), { tried, waitedMs, wait });
    expect([0, 1, 2, 3, 4, 5, 9].map((n) => at(n))).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(at(0, 0, 45_000)).toBe(45_000);
    expect(at(5, PATIENCE_MS - 10_000)).toBeUndefined();
    expect(at(0, 0, PATIENCE_MS + 1)).toBeUndefined();
    for (const cls of ["auth", "invalid", "unknown", "context_overflow"] as const) expect(patientDelayMs(cls, new Error("x"), { tried: 0, waitedMs: 0 })).toBeUndefined();
  });
});

describe("a call that failed for a passing reason", () => {
  it("is never made twice when it changes something", async () => {
    const p = new FakePlatform({ actions: [action("files.write.v1", "local")], script: [[tool("w", "files__write__v1", { path: "a" }), done("tool_use")], [text("Told you"), done()]], invoke: () => down("It did not answer", { code: "timeout" }) });
    await runTurn(p, { text: "Write", options: opts() });
    expect(p.invocations).toHaveLength(1);
  });
  it("is not made twice when the request itself was wrong", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [readOnce, [text("Told you"), done()]], invoke: () => down("No such file", { code: "not_found" }) });
    await runTurn(p, { text: "Read", options: opts() });
    expect(p.invocations).toHaveLength(1);
  });
});
