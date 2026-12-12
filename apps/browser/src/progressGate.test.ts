import { describe, expect, it } from "vitest";
import { PROGRESS_STEP, createProgressGate, progressWorthWriting } from "./progressGate";

/** A gate whose frames are run by hand, recording every write. */
function harness() {
  const writes: [string, number][] = [];
  const shown: Record<string, number> = {};
  let frames: (() => void)[] = [];
  const gate = createProgressGate((k, v) => { writes.push([k, v]); shown[k] = v; }, (fn) => { frames.push(fn); });
  const frame = () => { const due = frames; frames = []; for (const fn of due) fn(); };
  const offer = (k: string, v: number) => gate.offer(k, v, shown[k]);
  return { gate, writes, frame, offer, pendingFrames: () => frames.length };
}

describe("progressWorthWriting", () => {
  it("writes the first value, steps of at least PROGRESS_STEP, and reaching 1 once", () => {
    expect(progressWorthWriting(undefined, 0.01)).toBe(true);
    expect(progressWorthWriting(0.1, 0.1 + PROGRESS_STEP / 2)).toBe(false);
    expect(progressWorthWriting(0.1, 0.1 + PROGRESS_STEP)).toBe(true);
    expect(progressWorthWriting(0.98, 1)).toBe(true);
    expect(progressWorthWriting(1, 1)).toBe(false);
  });
});

describe("createProgressGate", () => {
  it("writes the leading value now and drops ticks too small to show", () => {
    const h = harness();
    h.offer("a", 0.1);
    h.offer("a", 0.12);
    expect(h.writes).toEqual([["a", 0.1]]);
  });

  it("keeps one write per tab per frame; the latest pending value lands on the next frame", () => {
    const h = harness();
    h.offer("a", 0.1);
    h.offer("a", 0.3);
    h.offer("a", 0.5);
    expect(h.writes).toEqual([["a", 0.1]]);
    h.frame();
    expect(h.writes).toEqual([["a", 0.1], ["a", 0.5]]);
    h.frame(); // nothing pending: the gate disarms
    expect(h.pendingFrames()).toBe(0);
    h.offer("a", 0.9);
    expect(h.writes.at(-1)).toEqual(["a", 0.9]);
  });

  it("throttles tabs independently and writes the pending ones in one frame", () => {
    const h = harness();
    h.offer("a", 0.1);
    h.offer("b", 0.1);
    h.offer("a", 0.4);
    h.offer("b", 0.6);
    expect(h.writes).toEqual([["a", 0.1], ["b", 0.1]]);
    h.frame();
    expect(h.writes.slice(2)).toEqual([["a", 0.4], ["b", 0.6]]);
  });

  it("does not replace queued completion with an older progress tick from the same load", () => {
    const h = harness();
    h.offer("a", 0.6);
    h.offer("a", 1);
    h.offer("a", 0.8);
    h.frame();
    h.offer("a", 0.5);
    h.frame();
    expect(h.writes).toEqual([["a", 0.6], ["a", 1]]);
    h.gate.cancel("a");
    h.gate.offer("a", 0.05, undefined); // A new load has reset its visible progress.
    expect(h.writes.at(-1)).toEqual(["a", 0.05]);
  });

  it("cancel drops a pending tick so it cannot land after a load ended", () => {
    const h = harness();
    h.offer("a", 0.1);
    h.offer("a", 0.7);
    h.gate.cancel("a");
    h.frame();
    expect(h.writes).toEqual([["a", 0.1]]);
    h.offer("a", 0.2); // no longer held: written at once
    expect(h.writes.at(-1)).toEqual(["a", 0.2]);
  });
});
