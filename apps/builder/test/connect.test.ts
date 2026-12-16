import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connect } from "../src/core/connect";

describe("connect", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps waiting inside the shell when ready is slow", async () => {
    const ready = () => new Promise<void>((r) => setTimeout(r, 3000));
    const result = connect({ ready, framed: true, timeoutMs: 1500 });
    await vi.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toBe(true);
  });

  it("is false inside the shell when ready rejects", async () => {
    await expect(connect({ ready: () => Promise.reject(new Error("not_in_mini")), framed: true, timeoutMs: 1500 })).resolves.toBe(false);
  });

  it("gives up after the timeout in a plain tab", async () => {
    const result = connect({ ready: () => new Promise(() => {}), framed: false, timeoutMs: 1500 });
    await vi.advanceTimersByTimeAsync(1500);
    await expect(result).resolves.toBe(false);
  });
});
