import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LazySave, saveBatcher } from "./saveBatch";

type Change = { kind: "urgent" | "later"; v: number };

function harness() {
  const runs: number[][] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const b = saveBatcher<Change, number>({
    run: async (groups) => { const vs = groups.flat().map((c) => c.v); runs.push(vs); return vs.length; },
    urgent: (c) => c.kind === "urgent",
    enqueue: (job) => { queue = queue.then(job); },
    debounceMs: 500,
    maxWaitMs: 2000,
  });
  return { b, runs, idle: () => queue };
}

const later = (v: number): Change[] => [{ kind: "later", v }];
const urgent = (v: number): Change[] => [{ kind: "urgent", v }];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("coalesces changes made before the save starts into one run, in order", async () => {
  const { b, runs, idle } = harness();
  void b.add(urgent(1));
  void b.add(later(2));
  void b.add(urgent(3));
  await idle();
  expect(runs).toEqual([[1, 2, 3]]);
});

it("defers a batch of only non-urgent changes until the debounce, trailing", async () => {
  const { b, runs, idle } = harness();
  void b.add(later(1));
  await vi.advanceTimersByTimeAsync(400);
  void b.add(later(2));
  await vi.advanceTimersByTimeAsync(400);
  expect(runs).toEqual([]);
  expect(b.waiting()).toBe(true);
  await vi.advanceTimersByTimeAsync(100);
  await idle();
  expect(runs).toEqual([[1, 2]]);
  expect(b.waiting()).toBe(false);
});

it("never waits longer than maxWait after the first change", async () => {
  const { b, runs } = harness();
  for (let i = 0; i < 10; i++) { void b.add(later(i)); await vi.advanceTimersByTimeAsync(300); }
  expect(runs.length).toBe(1);
  expect(runs[0]?.length).toBeLessThan(10);
});

it("an urgent change starts a waiting batch at once", async () => {
  const { b, runs, idle } = harness();
  void b.add(later(1));
  void b.add(urgent(2));
  await idle();
  expect(runs).toEqual([[1, 2]]);
});

it("awaiting a deferred save asks for it now", async () => {
  const { b, runs } = harness();
  const save = b.add(later(1));
  expect(save).toBeInstanceOf(LazySave);
  expect(await save).toBe(1);
  expect(runs).toEqual([[1]]);
});

it(".then and .catch are demands too, and flush stores what waits", async () => {
  const { b, runs } = harness();
  await new Promise<void>((done) => { void b.add(later(1)).then(() => done()); });
  await b.add(later(2)).catch(() => {});
  void b.add(later(3));
  await b.flush();
  expect(runs).toEqual([[1], [2], [3]]);
  await b.flush(); // nothing waits
  expect(runs.length).toBe(3);
});

it("changes made while a save runs ride along with the next one", async () => {
  let release!: () => void;
  const runs: number[][] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const b = saveBatcher<Change, void>({
    run: async (groups) => { runs.push(groups.flat().map((c) => c.v)); if (runs.length === 1) await new Promise<void>((r) => { release = r; }); },
    urgent: (c) => c.kind === "urgent",
    enqueue: (job) => { queue = queue.then(job); },
    debounceMs: 500,
    maxWaitMs: 2000,
  });
  void b.add(urgent(1));
  await vi.advanceTimersByTimeAsync(0);
  void b.add(urgent(2));
  void b.add(urgent(3));
  release();
  await queue;
  expect(runs).toEqual([[1], [2, 3]]);
});

it.each([true, false])("flush waits for an already running save to settle (successful=%s)", async (successful) => {
  let release!: () => void;
  const storage = new Promise<void>((resolve) => { release = resolve; });
  const b = saveBatcher<Change, void>({
    run: async () => { await storage; if (!successful) throw new Error("write refused"); },
    urgent: () => true,
    enqueue: (job) => { void Promise.resolve().then(job); },
    debounceMs: 500,
    maxWaitMs: 2000,
  });
  const save = b.add(urgent(1)).catch(() => {});
  await vi.advanceTimersByTimeAsync(0);
  let flushed = false;
  const drain = b.flush().then(() => { flushed = true; });
  await vi.advanceTimersByTimeAsync(0);
  const settledBeforeStorage = flushed;
  release();
  await Promise.all([save, drain]);
  expect(settledBeforeStorage).toBe(false);
  expect(flushed).toBe(true);
});
