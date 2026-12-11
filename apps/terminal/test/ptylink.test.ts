import { describe, expect, it, vi } from "vitest";
import { ACK_STEP, IDLE_ACK_MS, PtyLink, type LinkSocket } from "../src/ptylink";

class FakeSocket implements LinkSocket {
  binaryType = "blob"; readyState = 1;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  recv(data: unknown) { this.onmessage?.({ data }); }
  texts() { return this.sent.filter((x) => typeof x === "string").map((x) => JSON.parse(x as string)); }
}
const make = () => { const ws = new FakeSocket(); const link = new PtyLink("ws://x", () => ws); return { ws, link }; };
const bytes = (n: number) => new Uint8Array(n).fill(97).buffer;

describe("PtyLink protocol", () => {
  it("asks for arraybuffers and resolves ready on open", async () => {
    const { ws, link } = make();
    expect(ws.binaryType).toBe("arraybuffer");
    ws.onopen?.();
    await expect(link.ready).resolves.toBeUndefined();
  });
  it("rejects readiness if the caller closes a connecting link", async () => {
    const { ws, link } = make();
    ws.readyState = 0;
    const reject = vi.fn();
    const closed = vi.fn();
    void link.ready.catch(reject);
    link.onClose(closed);
    link.close();
    ws.onclose?.();
    await Promise.resolve();
    expect(reject).toHaveBeenCalledWith(new Error("The terminal connection closed."));
    expect(closed).toHaveBeenCalledExactlyOnceWith("lost");
  });
  it("delivers binary output, replaying what arrived before the first listener", () => {
    const { ws, link } = make();
    ws.recv(bytes(5)); ws.recv(bytes(3));
    const got: number[] = [];
    link.onData((d) => got.push(d.length));
    ws.recv(bytes(2));
    expect(got).toEqual([5, 3, 2]);
    expect(link.received).toBe(10);
  });
  it("sends keystrokes as binary frames and resize as a JSON control frame", () => {
    const { ws, link } = make();
    link.send("ls\r");
    expect(ws.sent[0]).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(ws.sent[0] as Uint8Array)).toBe("ls\r");
    link.resize(120, 40);
    expect(ws.texts()).toEqual([{ type: "resize", cols: 120, rows: 40 }]);
  });
  it("reports exit frames (with and without a code), also to late listeners", () => {
    const { ws, link } = make();
    const codes: (number | null)[] = [];
    link.onExit((c) => codes.push(c));
    ws.recv('{"type":"exit","code":3}');
    expect(codes).toEqual([3]);
    const late: (number | null)[] = [];
    link.onExit((c) => late.push(c));
    expect(late).toEqual([3]);
    const b = make();
    const c2: (number | null)[] = [];
    b.link.onExit((c) => c2.push(c));
    b.ws.recv('{"type":"exit"}');
    expect(c2).toEqual([null]);
  });
  it("ignores unknown control frames and treats other text as output", () => {
    const { ws, link } = make();
    const got: string[] = [];
    link.onData((d) => got.push(new TextDecoder().decode(d)));
    ws.recv('{"type":"future-thing"}');
    ws.recv("plain text");
    ws.recv("{ not json");
    expect(got).toEqual(["plain text", "{ not json"]);
  });
});

describe("PtyLink flow control", () => {
  it("never sends flow frames to a host that did not say hello (older hosts would type them into the shell)", () => {
    const { ws, link } = make();
    ws.recv(bytes(100000));
    link.processed(100000);
    link.flush();
    expect(ws.sent).toHaveLength(0);
    expect(link.flowControlled).toBe(false);
  });
  it("answers the host's hello with a flow request", () => {
    const { ws, link } = make();
    ws.recv('{"type":"hello","protocol":2,"flow":{"high":524288,"step":32768}}');
    expect(link.flowControlled).toBe(true);
    expect(ws.texts()).toEqual([{ type: "flow" }]);
  });
  it("acknowledges in steps, not per chunk, and counts every byte exactly once", () => {
    const { ws, link } = make();
    ws.recv('{"type":"hello","flow":{}}');
    ws.sent.length = 0;
    for (let i = 0; i < 20; i++) link.processed(4096); // 80 KiB in 4 KiB chunks
    const acks = ws.texts().filter((t) => t.type === "ack");
    expect(acks.length).toBe(2); // at 32 KiB and 64 KiB
    expect(acks.every((a) => a.bytes >= ACK_STEP)).toBe(true);
    expect(acks.reduce((n, a) => n + a.bytes, 0)).toBe(65536);
    link.flush();
    const all = ws.texts().filter((t) => t.type === "ack").reduce((n, a) => n + a.bytes, 0);
    expect(all).toBe(20 * 4096);
    expect(link.acked).toBe(20 * 4096);
  });
  it("acknowledges a small remainder once output goes quiet", () => {
    vi.useFakeTimers();
    try {
      const { ws, link } = make();
      ws.recv('{"type":"hello","flow":{}}');
      ws.sent.length = 0;
      link.processed(1000);
      expect(ws.sent).toHaveLength(0);
      vi.advanceTimersByTime(IDLE_ACK_MS + 5);
      expect(ws.texts()).toEqual([{ type: "ack", bytes: 1000 }]);
    } finally { vi.useRealTimers(); }
  });
  it("bytes processed before the hello arrives are acknowledged with the first ack", () => {
    const { ws, link } = make();
    link.processed(40000);
    ws.recv('{"type":"hello","flow":{}}');
    link.processed(1);
    expect(ws.texts().filter((t) => t.type === "ack")[0]).toEqual({ type: "ack", bytes: 40001 });
  });
  it("close stops the idle timer and does not report an error", () => {
    vi.useFakeTimers();
    try {
      const { ws, link } = make();
      ws.recv('{"type":"hello","flow":{}}');
      ws.sent.length = 0;
      link.processed(10);
      link.close();
      ws.readyState = 1;
      vi.advanceTimersByTime(1000);
      expect(ws.texts().filter((t) => t.type === "ack")).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("PtyLink stream positions", () => {
  const marks = (link: PtyLink) => {
    const got: { text: string; fresh: boolean; end: number | null }[] = [];
    link.onData((d, info) => got.push({ text: new TextDecoder().decode(d), ...info }));
    return got;
  };

  it("reports stream positions after a hello that offers resume", () => {
    const { ws, link } = make();
    const got = marks(link);
    ws.recv('{"type":"hello","protocol":2,"resume":{"start":100,"delta":false}}');
    ws.recv(bytes(5));
    ws.recv(bytes(7));
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: true, end: 105 }, { fresh: false, end: 112 }]);
    expect(ws.sent).toEqual([]); // resume alone is not an offer of flow control
  });

  it("a delta hello marks nothing as fresh", () => {
    const { ws, link } = make();
    const got = marks(link);
    ws.recv('{"type":"hello","flow":{"high":1,"step":1},"resume":{"start":40,"delta":true}}');
    ws.recv(bytes(2));
    const text = "a text frame counts by its bytes: é";
    ws.recv(text);
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: false, end: 42 }, { fresh: false, end: 42 + new TextEncoder().encode(text).length }]);
    expect(ws.texts()).toEqual([{ type: "flow" }]);
  });

  it("a reset frame marks the next chunk as a new screen at the new position", () => {
    const { ws, link } = make();
    const got = marks(link);
    ws.recv('{"type":"hello","resume":{"start":0,"delta":false}}');
    ws.recv(bytes(4));
    ws.recv('{"type":"reset","start":9000}');
    ws.recv(bytes(3));
    ws.recv(bytes(1));
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: true, end: 4 }, { fresh: true, end: 9003 }, { fresh: false, end: 9004 }]);
    expect(got.map((g) => g.text).join("")).not.toContain("reset"); // the frame itself is never output
  });

  it("without resume in the hello, positions are null and nothing is fresh", () => {
    const { ws, link } = make();
    const got = marks(link);
    ws.recv('{"type":"hello","flow":{"high":1,"step":1}}');
    ws.recv(bytes(5));
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: false, end: null }]);
    const none = make();
    const plain = marks(none.link);
    none.ws.recv(bytes(5)); // a host that sends no hello at all
    expect(plain.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: false, end: null }]);
  });

  it("malformed resume or reset values are ignored", () => {
    for (const resume of ['{"start":-1,"delta":true}', '{"start":1.5,"delta":true}', '{"start":"7","delta":true}', '{"start":7}', '{"start":7,"delta":"yes"}', '{"start":9007199254740992,"delta":false}', "7", "null", "[]"]) {
      const { ws, link } = make();
      const got = marks(link);
      ws.recv(`{"type":"hello","resume":${resume}}`);
      ws.recv(bytes(3));
      expect(got.map(({ fresh, end }) => ({ fresh, end })), resume).toEqual([{ fresh: false, end: null }]);
    }
    for (const reset of ['{"type":"reset"}', '{"type":"reset","start":-4}', '{"type":"reset","start":"12"}', '{"type":"reset","start":0.5}']) {
      const { ws, link } = make();
      const got = marks(link);
      ws.recv('{"type":"hello","resume":{"start":10,"delta":true}}');
      ws.recv(reset);
      ws.recv(bytes(3));
      expect(got, reset).toHaveLength(1); // not passed on as output either
      expect(got.map(({ fresh, end }) => ({ fresh, end })), reset).toEqual([{ fresh: false, end: 13 }]);
    }
  });

  it("a reset from a host that gave no positions still starts a new screen at its position", () => {
    const { ws, link } = make();
    const got = marks(link);
    ws.recv('{"type":"reset","start":20}');
    ws.recv(bytes(2));
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: true, end: 22 }]);
  });

  it("chunks that arrived before the first listener keep their marks", () => {
    const { ws, link } = make();
    ws.recv('{"type":"hello","resume":{"start":50,"delta":false}}');
    ws.recv(bytes(10));
    ws.recv(bytes(1));
    ws.recv('{"type":"reset","start":200}');
    ws.recv(bytes(4));
    const got = marks(link);
    expect(got.map(({ fresh, end }) => ({ fresh, end }))).toEqual([{ fresh: true, end: 60 }, { fresh: false, end: 61 }, { fresh: true, end: 204 }]);
    ws.recv(bytes(1));
    expect(got.at(-1)).toMatchObject({ fresh: false, end: 205 });
  });
});

