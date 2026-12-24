import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notReached, whenBack } from "./index";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("asks less and less often while Mini is away, and does the work once it answers", async () => {
  let up = false;
  const ask = vi.fn(async () => { if (!up) throw new Error("away"); }), done = vi.fn();
  const stop = whenBack(ask, done);
  await pass(60_000);
  expect(ask.mock.calls.length).toBeGreaterThan(3);
  expect(ask.mock.calls.length).toBeLessThan(8);
  expect(done).not.toHaveBeenCalled();
  up = true;
  await pass(30_000);
  expect(done).toHaveBeenCalledTimes(1);
  stop();
  await pass(120_000);
  expect(done).toHaveBeenCalledTimes(1);
});

it("asks at once when the connection says it is back, and forgets it once stopped", async () => {
  let back = () => {};
  const off = vi.fn(), done = vi.fn();
  const stop = whenBack(async () => {}, done, (cb) => { back = cb; return off; });
  back();
  await pass(1);
  expect(done).toHaveBeenCalledTimes(1);
  stop();
  expect(off).toHaveBeenCalledTimes(1);
});

it("knows an answer that never came from a refusal", () => {
  expect(["network_error", "not_ready", "timeout"].every((code) => notReached({ code }))).toBe(true);
  expect(notReached({ code: "invalid_input" })).toBe(false);
  expect(notReached(null)).toBe(false);
});
