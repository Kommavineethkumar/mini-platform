import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAP_MS, HOLD_MS, makeRefetcher, MAX_FAILS, MAX_GAP_MS, SETTLE_MS, SPREAD_MS, type ReadResult } from "../src/live/refetch";

let hidden = false, answer: ReadResult = "new";
const read = vi.fn(async () => answer);
const make = () => makeRefetcher({ read, hidden: () => hidden, random: () => 1 });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const FIRST = SETTLE_MS + SPREAD_MS;

beforeEach(() => { vi.useFakeTimers(); hidden = false; answer = "new"; read.mockClear(); });
afterEach(() => vi.useRealTimers());

describe("asking the Portal again", () => {
  it("makes one read of many words, and keeps a distance between reads", async () => {
    const r = make();
    for (let i = 0; i < 20; i++) r.ask("told");
    await pass(FIRST);
    expect(read).toHaveBeenCalledTimes(1);
    r.ask("told");
    await pass(GAP_MS - 1);
    expect(read).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(read).toHaveBeenCalledTimes(2);
    await pass(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(2); // nothing is polled
  });
  it("asks nothing while hidden, and once on return", async () => {
    const r = make();
    hidden = true;
    r.visibility();
    r.ask("told"); r.ask("told");
    await pass(60_000);
    expect(read).not.toHaveBeenCalled();
    hidden = false;
    r.ask("back"); r.visibility();
    await pass(FIRST);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("drops a planned read when the window is hidden before it", async () => {
    const r = make();
    r.ask("told");
    hidden = true;
    r.visibility();
    await pass(60_000);
    expect(read).not.toHaveBeenCalled();
  });
  it("looks again soon when the panel was busy", async () => {
    const r = make();
    answer = "held";
    r.ask("told");
    await pass(FIRST);
    answer = "new";
    await pass(HOLD_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("listens less and less to words that bring nothing, and at once again after one that did", async () => {
    const r = make();
    answer = "same";
    const day = 24 * 60 * 60_000;
    for (let t = 0; t < day; t += 10_000) { r.ask("told"); await pass(10_000); }
    // A window that lies every ten seconds for a day costs about one read a minute.
    expect(read.mock.calls.length).toBeLessThan(day / MAX_GAP_MS + 10);
    answer = "new";
    r.ask("told");
    await pass(MAX_GAP_MS);
    const before = read.mock.calls.length;
    r.ask("told");
    await pass(GAP_MS);
    expect(read).toHaveBeenCalledTimes(before + 1);
  });
  it("does not hold coming back against the next word", async () => {
    const r = make();
    answer = "same";
    for (let i = 0; i < 6; i++) { r.ask("back"); await pass(GAP_MS); }
    read.mockClear();
    r.ask("told");
    await pass(GAP_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("tries a failed read a few times, then waits to be asked", async () => {
    const r = make();
    read.mockRejectedValue(new Error("offline"));
    r.ask("told");
    await pass(60 * 60_000);
    expect(read).toHaveBeenCalledTimes(MAX_FAILS);
    read.mockReset(); read.mockImplementation(async () => answer);
    r.ask("back");
    await pass(MAX_GAP_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("ends when it is stopped, or when reading is over", async () => {
    const r = make();
    answer = "over";
    r.ask("told");
    await pass(FIRST);
    r.ask("told");
    await pass(MAX_GAP_MS);
    expect(read).toHaveBeenCalledTimes(1);
    const other = make();
    other.ask("told");
    other.stop();
    await pass(MAX_GAP_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
