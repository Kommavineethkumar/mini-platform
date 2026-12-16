import { describe, expect, it } from "vitest";
import { backoffDelay, createEventClient, eventsUrl, setRemoteEventInterest, withBinaryFrames, type EventTopics } from "./events";

class FakeWS {
  static all: FakeWS[] = [];
  onopen: any; onmessage: any; onclose: any; onerror: any;
  readonly sent: string[] = [];
  send(payload: string) { this.sent.push(payload); }
  constructor(public url: string) { FakeWS.all.push(this); }
  close() { this.onclose?.(); }
}
const Fake = FakeWS as unknown as typeof WebSocket;

describe("events client", () => {
  it("backs off exponentially up to 15 s", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((n) => backoffDelay(n, 0))).toEqual([500, 1000, 2000, 4000, 8000, 15000, 15000, 15000]);
    expect(backoffDelay(0, 0.999)).toBeLessThanOrEqual(625);
  });
  it("builds a ws url", () => {
    expect(eventsUrl("http://127.0.0.1:7410/", "a b")).toBe("ws://127.0.0.1:7410/api/v1/events?token=a%20b");
    expect(eventsUrl("https://h", "t")).toBe("wss://h/api/v1/events?token=t");
  });
  it("reports Remote interest on the live connection and restores it after reconnect", () => {
    FakeWS.all = [];
    const timers: (() => void)[] = [];
    const client = createEventClient({
      url: () => "ws://x",
      onEvent() {},
      WebSocketImpl: FakeWS as unknown as typeof WebSocket,
      setTimeoutImpl: ((fn: () => void) => { timers.push(fn); return 0; }) as typeof setTimeout,
    });
    const packet = (active: boolean) => JSON.stringify({ type: "remote.events", active });
    const [first] = FakeWS.all;
    first.onopen();
    expect(first.sent).toEqual([packet(false)]);
    setRemoteEventInterest(true);
    setRemoteEventInterest(true);
    expect(first.sent).toEqual([packet(false), packet(true)]);

    first.onclose();
    timers[0]();
    const [, next] = FakeWS.all;
    next.onopen();
    expect(next.sent).toEqual([packet(true)]);
    client.close();
    setRemoteEventInterest(false);
    expect(first.sent).toEqual([packet(false), packet(true)]);
    expect(next.sent).toEqual([packet(true)]);
  });

  it("delivers events, reconnects after a drop and reports status", async () => {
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
    // Events are handed over in one microtask batch, so wait for it before looking.
    await Promise.resolve();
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

  it("asks for binary frames when it has a binary handler, and hands them over as they are", async () => {
    FakeWS.all = [];
    const binary: ArrayBuffer[] = [], got: string[] = [];
    const c = createEventClient({ url: () => "ws://x/e?token=t", onEvent: (e) => got.push(e.type), onBinary: (b) => binary.push(b), WebSocketImpl: Fake });
    const ws = FakeWS.all[0] as FakeWS & { binaryType?: string };
    expect(ws.url).toBe("ws://x/e?token=t&frames=binary");
    expect(ws.binaryType).toBe("arraybuffer");
    ws.onopen();
    const buf = new Uint8Array([0x4d, 0x57, 0x46, 0x31]).buffer;
    ws.onmessage({ data: buf });
    ws.onmessage({ data: JSON.stringify({ type: "webview.frame", at: 1 }) });
    expect(binary).toEqual([buf]);
    await Promise.resolve(); // JSON events arrive in a microtask batch
    expect(got).toEqual(["webview.frame"]);
    c.close();
    expect(withBinaryFrames("ws://x")).toBe("ws://x?frames=binary");
    // Without a binary handler the URL stays as it was and a stray binary message is dropped.
    const plain = createEventClient({ url: () => "ws://y", onEvent: (e) => got.push(e.type), WebSocketImpl: Fake });
    const [, second] = FakeWS.all;
    expect(second?.url).toBe("ws://y");
    second?.onmessage({ data: buf });
    await Promise.resolve();
    expect(got).toEqual(["webview.frame"]);
    plain.close();
  });

  it("sends events.sub on every open and again when the topics change, only on the live socket", () => {
    FakeWS.all = [];
    const timers: (() => void)[] = [];
    let topics: EventTopics = { types: ["*"], except: ["webview.frame"] };
    let changed: () => void = () => {};
    let watching = false;
    const c = createEventClient({
      url: () => "ws://x", onEvent() {},
      topics: { current: () => topics, watch: (fn) => { changed = fn; watching = true; return () => { watching = false; }; } },
      WebSocketImpl: Fake, setTimeoutImpl: ((fn: () => void) => { timers.push(fn); return 0; }) as unknown as typeof setTimeout,
    });
    const subs = (ws: FakeWS) => ws.sent.map((s) => JSON.parse(s)).filter((m) => m.type === "events.sub");
    const [first] = FakeWS.all;
    if (!first) throw new Error("no socket");
    topics = { types: ["*"] };
    changed(); // not open yet: the open sends the current topics
    expect(subs(first)).toEqual([]);
    first.onopen();
    expect(subs(first)).toEqual([{ type: "events.sub", types: ["*"] }]);
    topics = { types: ["*"], except: ["app.event"] };
    changed();
    expect(subs(first)).toEqual([{ type: "events.sub", types: ["*"] }, { type: "events.sub", types: ["*"], except: ["app.event"] }]);
    first.onclose();
    timers.shift()?.();
    const [, second] = FakeWS.all;
    if (!second) throw new Error("no reconnect");
    second.onopen();
    expect(subs(second)).toEqual([{ type: "events.sub", types: ["*"], except: ["app.event"] }]);
    c.close();
    expect(watching).toBe(false);
  });
});
