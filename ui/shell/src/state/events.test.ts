import { describe, expect, it } from "vitest";
import { backoffDelay, createEventClient, eventsUrl } from "./events";

class FakeWS {
  static all: FakeWS[] = [];
  onopen: any; onmessage: any; onclose: any; onerror: any;
  constructor(public url: string) { FakeWS.all.push(this); }
  close() { this.onclose?.(); }
}

describe("events client", () => {
  it("backs off exponentially up to 15 s", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((n) => backoffDelay(n, 0))).toEqual([500, 1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    expect(backoffDelay(0, 0.999)).toBeLessThanOrEqual(625);
  });
  it("builds a ws url", () => {
    expect(eventsUrl("http://127.0.0.1:7410/", "a b")).toBe("ws://127.0.0.1:7410/api/v1/events?token=a%20b");
    expect(eventsUrl("https://h", "t")).toBe("wss://h/api/v1/events?token=t");
  });
  it("delivers events, reconnects after a drop and reports status", () => {
    FakeWS.all = [];
    const timers: (() => void)[] = [];
    const got: string[] = [], status: string[] = [];
    const c = createEventClient({
      url: () => "ws://x", onEvent: (e) => got.push(e.type), onStatus: (on, again) => status.push(`${on}:${again}`),
      WebSocketImpl: FakeWS as any, setTimeoutImpl: ((fn: () => void) => { timers.push(fn); return 0; }) as any,
    });
    const first = FakeWS.all[0]!;
    first.onopen();
    first.onmessage({ data: JSON.stringify({ type: "apps.changed", at: 1 }) });
    first.onmessage({ data: "not json" });
    first.onmessage({ data: JSON.stringify({ nope: 1 }) });
    expect(got).toEqual(["apps.changed"]);
    first.onclose();
    expect(timers).toHaveLength(1);
    timers.shift()!();
    const second = FakeWS.all[1]!;
    second.onopen();
    expect(status).toEqual(["true:false", "false:true", "true:true"]);
    c.close();
    expect(FakeWS.all).toHaveLength(2);
    timers.forEach((t) => t());
    expect(FakeWS.all).toHaveLength(2); // no reconnect after close()
  });
});
