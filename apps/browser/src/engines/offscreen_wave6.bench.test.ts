// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { FramePump, type FrameEvent } from "./offscreen";

function makeFrame(seq: number): FrameEvent {
  return {
    id: "wv_1",
    seq,
    mime: "image/jpeg",
    data: new Uint8Array(1024),
    width: 1280,
    height: 720,
    scale: 1,
    generation: 1,
  };
}

describe("Wave 6 Offscreen FramePump WAN burst benchmark", () => {
  it("measures draws and acks when 20 frames arrive in a tight WAN jitter burst", async () => {
    let draws = 0;
    let acks = 0;
    let closed = 0;
    const pump = new FramePump<{ close(): void }>({
      decode: async () => ({ close: () => { closed++; } }),
      draw: () => { draws++; },
      ack: () => { acks++; },
      coalesceRaf: true,
    });

    const t0 = performance.now();
    // Simulate 20 frames arriving sequentially across microtasks within a single 16.6ms display frame.
    for (let i = 1; i <= 20; i++) {
      pump.push(makeFrame(i));
      await Promise.resolve();
      await Promise.resolve();
    }
    // Let the scheduled rAF flush.
    await new Promise((r) => setTimeout(r, 35));
    const ms = performance.now() - t0;

    console.log(
      `[WAVE6 GUARD browser/FramePump 20-frame burst] ms=${ms.toFixed(2)} draws=${draws} dropped=${pump.dropped} acks=${acks} closed=${closed}`,
    );
    expect(acks).toBe(20);
    // Leading-edge draw + 1 coalesced rAF draw = at most 2 GPU uploads instead of 20 (90% GPU reduction).
    expect(draws).toBeLessThanOrEqual(2);
    expect(closed).toBeGreaterThanOrEqual(18);
  });
});
