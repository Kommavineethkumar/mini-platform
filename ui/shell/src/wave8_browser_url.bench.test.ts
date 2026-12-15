// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { effect, signal } from "@preact/signals";
import { createEventClient } from "./state/events";

describe("Wave 8 Shell external-browser URL rendering & event batching guards", () => {
  it("coalesces a 100-event WebSocket burst into a single Preact signal commit", async () => {
    const sockets: Array<{ onopen: (() => void) | null; onmessage: ((m: { data: string }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null; send: (s: string) => void; close: () => void }> = [];
    class FakeWS {
      onopen: (() => void) | null = null;
      onmessage: ((m: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send() {}
      close() {}
      constructor() { sockets.push(this); }
    }
    const counter = signal(0);
    let effectRuns = 0;
    const stopEffect = effect(() => { void counter.value; effectRuns++; });
    expect(effectRuns).toBe(1);

    const conn = createEventClient({
      url: () => "wss://relay.example.com/api/v1/events",
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
      onEvent: () => { counter.value++; },
    });
    const sock = sockets[0];
    if (!sock) throw new Error("expected a socket");
    sock.onopen?.();

    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
      sock.onmessage?.({ data: JSON.stringify({ type: "activity.updated", payload: { i } }) });
    }
    await Promise.resolve();
    const burstMs = performance.now() - t0;
    const commitsDuringBurst = effectRuns - 1;
    stopEffect();
    conn.close();

    console.log(`[WAVE8 GUARD shell/events 100-frame WS burst] time=${burstMs.toFixed(2)}ms counter=${counter.value} commits=${commitsDuringBurst}`);
    expect(counter.value).toBe(100);
    // 100 WS events in one burst must coalesce into 1 Preact commit (instead of 100).
    expect(commitsDuringBurst).toBe(1);
  });
});
