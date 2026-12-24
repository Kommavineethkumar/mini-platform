import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hostQuiet, opens, QUIET_ASK_MS, QUIET_WAIT_MS, watchHostQuiet } from "./hostQuiet";

let watch: ReturnType<typeof watchHostQuiet> | undefined;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { watch?.stop(); watch = undefined; vi.useRealTimers(); });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("a host that is connected but does not answer", () => {
  it("is said within ten seconds, and the words go the moment it answers", async () => {
    let answer: (() => void) | undefined;
    const ask = vi.fn(() => new Promise<void>((r) => { answer = r; }));
    watch = watchHostQuiet({ ask, sure: async () => false });
    await pass(QUIET_ASK_MS + QUIET_WAIT_MS - 1);
    expect(hostQuiet.value).toBe(false);
    await pass(1);
    expect(hostQuiet.value).toBe(true);
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(1); // one question waits, however long it is stuck
    answer?.();
    await pass(0);
    expect(hostQuiet.value).toBe(false);
  });

  it("is not said while it answers, even with a refusal, or answers a new connection", async () => {
    const seen: boolean[] = [];
    const off = hostQuiet.subscribe((v) => { seen.push(v); });
    watch = watchHostQuiet({ ask: async () => { throw new Error("refused"); }, sure: async () => false });
    await pass(60_000);
    watch.stop();
    watch = watchHostQuiet({ ask: () => new Promise(() => {}), sure: async () => true });
    await pass(60_000);
    off();
    expect(seen).toEqual([false]);
  });

  it("is not asked while it speaks by itself, and what it says takes the words away", async () => {
    const ask = vi.fn(() => new Promise<void>(() => {}));
    watch = watchHostQuiet({ ask, sure: async () => false });
    for (let i = 0; i < 30; i++) { await pass(1000); watch.heard(); }
    expect(ask).not.toHaveBeenCalled();
    await pass(QUIET_ASK_MS * 2 + QUIET_WAIT_MS);
    expect(hostQuiet.value).toBe(true);
    watch.heard();
    expect(hostQuiet.value).toBe(false);
  });

  it("says nothing after a wait the computer slept through", async () => {
    watch = watchHostQuiet({ ask: () => new Promise(() => {}), sure: async () => false });
    await pass(QUIET_ASK_MS);
    vi.setSystemTime(Date.now() + 3_600_000);
    await pass(QUIET_WAIT_MS);
    expect(hostQuiet.value).toBe(false);
  });

  it("counts a connection that opens in time, and closes it", async () => {
    const made: { onopen?: (() => void) | null; close: ReturnType<typeof vi.fn> }[] = [];
    class WS { onopen?: (() => void) | null; close = vi.fn(); constructor() { made.push(this); } }
    const yes = opens("ws://h", 100, WS as unknown as typeof WebSocket);
    made[0]?.onopen?.();
    expect(await yes).toBe(true);
    const no = opens("ws://h", 100, WS as unknown as typeof WebSocket);
    await pass(100);
    expect(await no).toBe(false);
    expect(made.map((s) => s.close.mock.calls.length)).toEqual([1, 1]);
  });
});
