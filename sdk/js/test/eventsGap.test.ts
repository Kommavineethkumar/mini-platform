// The host's connection drops and comes back: what happened meanwhile was not heard, so `events.lagged` listeners are told once.
import { describe, expect, it, vi } from "vitest";
import type { Bridge } from "../src/bridge";
import { EventsSocket, MultiplexedEvents } from "../src/events";
import { HostClient } from "../src/http";

describe("a connection that comes back", () => {
  it("tells events.lagged through the shell, not for the first connection", () => {
    const bus = new MultiplexedEvents({ post() {} } as unknown as Bridge, "dev.a", () => "ws://h", undefined);
    const lagged = vi.fn();
    bus.subscribe("events.lagged", lagged);
    bus.setConnected(true); bus.setConnected(true);
    expect(lagged).not.toHaveBeenCalled();
    bus.setConnected(false); bus.setConnected(true);
    expect(lagged).toHaveBeenCalledTimes(1);
    expect(lagged.mock.calls[0]?.[0]).toMatchObject({ type: "events.lagged", missed: 0, reconnected: true });
  });

  it("tells it on a direct socket too", () => {
    vi.useFakeTimers();
    try {
      const socks: { onopen?: () => void; onmessage?: (m: { data: string }) => void; onclose?: () => void }[] = [];
      class WS { readyState = 1; onopen?: () => void; onmessage?: (m: { data: string }) => void; onclose?: () => void; constructor() { socks.push(this); } send() {} close() {} }
      const sock = new EventsSocket(() => "ws://h", WS as never);
      const lagged = vi.fn();
      sock.subscribe("events.lagged", lagged);
      const greet = (i: number) => { socks[i]?.onopen?.(); socks[i]?.onmessage?.({ data: '{"type":"hello"}' }); };
      greet(0);
      expect(lagged).not.toHaveBeenCalled();
      socks[0]?.onclose?.();
      vi.advanceTimersByTime(1000);
      greet(1);
      expect(lagged).toHaveBeenCalledTimes(1);
      sock.close();
    } finally { vi.useRealTimers(); }
  });
});

it("says in plain words that Mini did not answer, and keeps the rest in detail", async () => {
  const http = new HostClient("http://127.0.0.1:7410", "t", async () => { throw new TypeError("Load failed"); });
  const e = await http.request("GET", "/api/v1/status").catch((x: unknown) => x);
  expect(e).toMatchObject({ code: "network_error", message: "Mini is not answering. Try again in a moment.", detail: { host: "http://127.0.0.1:7410", cause: "Load failed" } });
});
