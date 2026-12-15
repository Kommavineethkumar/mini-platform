// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RelayRpc } from "./relayRpc";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
}

const PAYLOAD_32K = {
  items: Array.from({ length: 200 }, (_, i) => ({
    id: `item_${i}`,
    title: `Workspace record number ${i} with realistic metadata payload`,
    updatedAt: 1_730_000_000_000 + i * 1000,
    tags: ["engineering", "performance", "relay", "mini"],
  })),
};
const PAYLOAD_32K_JSON = JSON.stringify(PAYLOAD_32K);

class MockRelaySocket {
  static instances: MockRelaySocket[] = [];
  readyState = 1;
  sent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  autoReply = true;

  constructor(url: string) {
    this.url = url;
    MockRelaySocket.instances.push(this);
  }

  emitHello(maxInFlight = 64, maxBody = 1_048_576) {
    this.onmessage?.({
      data: JSON.stringify({ type: "hello", protocol: 1, maxInFlight, maxBody }),
    });
  }

  send(wire: string) {
    this.sent.push(wire);
    if (!this.autoReply) return;
    const req = JSON.parse(wire) as { id: string };
    queueMicrotask(() => {
      this.onmessage?.({
        data: `{"id":${JSON.stringify(req.id)},"status":200,"body":${PAYLOAD_32K_JSON}}`,
      });
    });
  }

  close() {
    this.readyState = 3;
  }
}

describe("Wave 6 RelayRpc latency, dedup, and eager-connect benchmark", () => {
  beforeEach(() => {
    MockRelaySocket.instances = [];
    vi.stubGlobal("WebSocket", MockRelaySocket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("measures eager connect, in-flight GET dedup, and request vs requestJson on 32KB payloads", async () => {
    const rpc = new RelayRpc("https://relay.example.test", "tok_test_123");
    const eagerSocketsAtCtor = MockRelaySocket.instances.length;

    // Trigger connect if not yet eager, then complete hello handshake.
    let httpFallbacks = 0;
    const http = async () => {
      httpFallbacks++;
      return new Response(PAYLOAD_32K_JSON, { status: 200, headers: { "Content-Type": "application/json" } });
    };
    if (MockRelaySocket.instances.length === 0) {
      await rpc.requestJson("GET", "/api/v1/status", undefined, undefined, http);
    }
    const ws = must(MockRelaySocket.instances[0], "a relay socket");
    ws.emitHello(64, 1_048_576);
    ws.sent = [];

    // 1) 10 concurrent identical GETs over high-RTT Relay
    ws.autoReply = false;
    const dupPromises = Array.from({ length: 10 }, () =>
      rpc.requestJson("GET", "/api/v1/bootstrap", undefined, undefined, http),
    );
    const framesSentFor10IdenticalGets = ws.sent.length;
    for (const wire of ws.sent) {
      const req = JSON.parse(wire) as { id: string };
      ws.onmessage?.({ data: `{"id":${JSON.stringify(req.id)},"status":200,"body":{"ok":true}}` });
    }
    await Promise.all(dupPromises);
    ws.autoReply = true;

    // 2) 150 calls via request() (old Shell path: stringify -> Response -> text -> JSON.parse)
    const tOld0 = performance.now();
    for (let i = 0; i < 150; i++) {
      const r = await rpc.request("GET", `/api/v1/items?i=${i}`, undefined, undefined, http);
      const txt = await r.text();
      JSON.parse(txt);
    }
    const oldMs = performance.now() - tOld0;

    // 3) 150 calls via requestJson() (zero double-parse/stringify)
    const tNew0 = performance.now();
    for (let i = 0; i < 150; i++) {
      await rpc.requestJson("GET", `/api/v1/items?j=${i}`, undefined, undefined, http);
    }
    const newMs = performance.now() - tNew0;

    console.log(
      `[WAVE6 GUARD sdk/RelayRpc] eagerSocketsAtCtor=${eagerSocketsAtCtor} httpFallbacks=${httpFallbacks} framesSentFor10IdenticalGets=${framesSentFor10IdenticalGets} oldDoubleJson150Ms=${oldMs.toFixed(2)} newDirectJson150Ms=${newMs.toFixed(2)}`,
    );
    rpc.dispose();
    expect(ws).toBeDefined();
    expect(eagerSocketsAtCtor).toBe(1);
    expect(httpFallbacks).toBe(0);
    expect(framesSentFor10IdenticalGets).toBe(1);
    expect(newMs).toBeLessThan(oldMs);
  });

  it("sends off-screen frame.ack directly on open EventsSocket without HTTP overhead", async () => {
    const { EventsSocket } = await import("./events");
    const sent: string[] = [];
    class FakeEventsWs {
      readyState = 1;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((m: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send(data: string) { sent.push(data); }
      close() { this.readyState = 3; }
    }
    const bus = new EventsSocket(() => "wss://relay.example.test/api/v1/events", FakeEventsWs as unknown as new (u: string) => WebSocket, ["webview.frame"]);
    const off = bus.subscribe("webview.frame", () => {});
    const t0 = performance.now();
    for (let i = 1; i <= 1000; i++) {
      expect(bus.sendFrameAck("cr_1", i, 2)).toBe(true);
    }
    const usPerAck = ((performance.now() - t0) * 1000) / 1000;
    console.log(`[WAVE6 GUARD sdk/EventsSocket.sendFrameAck] 1000 acks avg=${usPerAck.toFixed(2)}us/ack`);
    expect(sent).toHaveLength(1000);
    expect(JSON.parse(must(sent[0], "first frame"))).toEqual({ type: "frame.ack", id: "cr_1", seq: 1, generation: 2 });
    off();
    expect(bus.sendFrameAck("cr_1", 1001, 2)).toBe(false);
  });

  it("sends off-screen frame.input and frame.bounds directly on open EventsSocket without HTTP overhead", async () => {
    const { EventsSocket } = await import("./events");
    const sent: string[] = [];
    class FakeEventsWs {
      readyState = 1;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((m: { data: unknown }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      send(data: string) { sent.push(data); }
      close() { this.readyState = 3; }
    }
    const bus = new EventsSocket(() => "ws://127.0.0.1:7410/api/v1/events", FakeEventsWs as unknown as new (u: string) => WebSocket, ["webview.frame"]);
    const off = bus.subscribe("webview.frame", () => {});
    const t0 = performance.now();
    for (let i = 0; i < 500; i++) {
      expect(bus.sendFrameInput("cr_1", [{ type: "wheel", x: 100, y: 100, deltaX: 0, deltaY: 60, modifiers: 0 }], i === 0 ? "start" : undefined, "v1")).toBe(true);
      expect(bus.sendFrameBounds("cr_1", 800 + i, 600 + i, 2, "v1")).toBe(true);
    }
    const usPerMsg = ((performance.now() - t0) * 1000) / 1000;
    console.log(`[CHROMIUM WS FASTPATH] 1000 input+bounds msgs avg=${usPerMsg.toFixed(2)}us/msg`);
    expect(sent).toHaveLength(1000);
    expect(JSON.parse(must(sent[0], "first frame"))).toEqual({
      type: "frame.input",
      id: "cr_1",
      events: [{ type: "wheel", x: 100, y: 100, deltaX: 0, deltaY: 60, modifiers: 0 }],
      scroll: "start",
      viewInstance: "v1",
    });
    expect(JSON.parse(must(sent[1], "second frame"))).toEqual({
      type: "frame.bounds",
      id: "cr_1",
      w: 800,
      h: 600,
      scale: 2,
      viewInstance: "v1",
    });
    off();
    expect(bus.sendFrameInput("cr_1", [])).toBe(false);
    expect(bus.sendFrameBounds("cr_1", 800, 600, 2)).toBe(false);
  });
});
