import { afterEach, expect, it, vi } from "vitest";
import { liveTabs } from "./liveTabs";

afterEach(() => vi.useRealTimers());

it("keeps a long snooze bounded by the browser timer limit", async () => {
  vi.useFakeTimers(); vi.setSystemTime(1000);
  const deadline = Date.now() + 90 * 86_400_000;
  const run = vi.fn(async () => {});
  const live = liveTabs(run, () => [deadline]);
  live.schedule();
  await vi.advanceTimersByTimeAsync(1000);
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2_147_483_647 - 1000);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(run).toHaveBeenCalledTimes(1);
  live.stop();
});

it("coalesces bursts and reruns after an in-flight invalidation", async () => {
  let release!: () => void;
  const run = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; })).mockResolvedValue(undefined);
  const live = liveTabs(run, () => []);
  live.invalidate(); live.invalidate();
  await Promise.resolve();
  expect(run).toHaveBeenCalledTimes(1);
  live.invalidate(); live.invalidate(); release();
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  live.stop();
});

it("wakes at the earliest deadline and cancels an early unsnooze", async () => {
  vi.useFakeTimers(); vi.setSystemTime(1000);
  let deadlines: (number | null)[] = [3000, 2000];
  const run = vi.fn(async () => { deadlines = deadlines.filter(d => d !== 2000); });
  const live = liveTabs(run, () => deadlines);
  live.schedule();
  await vi.advanceTimersByTimeAsync(1000);
  expect(run).toHaveBeenCalledTimes(1);
  deadlines = []; live.schedule();
  await vi.advanceTimersByTimeAsync(5000);
  expect(run).toHaveBeenCalledTimes(1);
  live.stop();
});
