// Binary `webview.frame`s (`?frames=binary`, crates/mini-host/src/ws.rs; wire format engines/chromium/frame_wire.rs):
// the SDK hands them to `webview.frame` subscribers as the ArrayBuffer itself, on its own socket and when the shell
// forwards one (`host.frame`). Text events keep working on both paths.
import { describe, expect, it } from "vitest";
import { EventsSocket, isWireFrame, withBinaryFrames } from "../src/events";
import { createMini } from "../src/mini";
import { FakeWS, makeFetch, makeShell, tick } from "./harness";

/** A minimal binary frame: `MWF1`, version, flags, id length, then the id and a 3-byte image. */
function wireFrame(id = "p1"): ArrayBuffer {
  const idBytes = new TextEncoder().encode(id);
  const b = new Uint8Array(36 + idBytes.length + 3);
  b.set([0x4d, 0x57, 0x46, 0x31, 1, 0, idBytes.length, 0]);
  b.set(idBytes, 36);
  b.set([0xff, 0xd8, 0xff], 36 + idBytes.length);
  return b.buffer;
}

describe("binary frames: wire helpers", () => {
  it("adds frames=binary to the query and recognises the MWF1 header", () => {
    expect(withBinaryFrames("ws://h/api/v1/events?token=t")).toBe("ws://h/api/v1/events?token=t&frames=binary");
    expect(withBinaryFrames("ws://h/e")).toBe("ws://h/e?frames=binary");
    expect(isWireFrame(new Uint8Array(wireFrame()))).toBe(true);
    expect(isWireFrame(new TextEncoder().encode(JSON.stringify({ type: "webview.frame", padding: "x".repeat(40) })))).toBe(false);
    expect(isWireFrame(new Uint8Array(10))).toBe(false);
  });
});

describe("binary frames: EventsSocket", () => {
  it("opens with frames=binary and hands a binary frame to webview.frame subscribers only, as the buffer itself", async () => {
    FakeWS.instances = [];
    const sock = new EventsSocket(() => "ws://h/api/v1/events?token=t", FakeWS as never);
    const frames: unknown[] = [];
    const all: unknown[] = [];
    sock.subscribe("webview.frame", (e) => frames.push(e));
    sock.subscribe("*", (e) => all.push(e));
    const [ws] = FakeWS.instances;
    if (!ws) throw new Error("no socket");
    expect(ws.url).toBe("ws://h/api/v1/events?token=t&frames=binary");
    expect(ws.binaryType).toBe("arraybuffer");
    await tick();
    const buf = wireFrame();
    ws.serverSend(buf);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toBe(buf);
    expect(all).toEqual([]);
    // A view over a wider buffer: the subscriber gets exactly the frame's bytes.
    const wide = new Uint8Array(buf.byteLength + 8);
    wide.set(new Uint8Array(buf), 4);
    ws.serverSend(wide.subarray(4, 4 + buf.byteLength));
    expect(new Uint8Array(frames[1] as ArrayBuffer)).toEqual(new Uint8Array(buf));
    // Text frames (and JSON sent as binary) still arrive as events.
    const text = { type: "webview.frame", at: 1, id: "p1", data: "AAAA" };
    ws.serverSend(JSON.stringify(text));
    ws.serverSend(new TextEncoder().encode(JSON.stringify({ type: "toast", at: 2 })).buffer);
    expect(frames[2]).toEqual(text);
    expect(all).toEqual([text, { type: "toast", at: 2 }]);
    sock.close();
  });

  it("sends events.sub with its topics on every open", async () => {
    FakeWS.instances = [];
    const sock = new EventsSocket(() => "ws://h/e?token=t", FakeWS as never, ["webview.frame"]);
    sock.subscribe("webview.frame", () => {});
    await tick();
    expect(FakeWS.instances[0]?.sent).toEqual([JSON.stringify({ type: "events.sub", types: ["webview.frame"] })]);
    sock.close();
  });
});

describe("binary frames: through the shell (eventMux)", () => {
  async function muxMini() {
    FakeWS.instances = [];
    const shell = makeShell({ init: { eventMux: true } });
    const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, WebSocket: FakeWS as never });
    await mini.ready();
    return { mini, shell };
  }

  it("asks its own frame socket for binary frames and frames alone; other events come through the shell", async () => {
    const { mini, shell } = await muxMini();
    const frames: unknown[] = [];
    const off = mini.on("webview.frame", (e) => frames.push(e));
    const [ws] = FakeWS.instances;
    if (!ws) throw new Error("no socket");
    expect(ws.url).toContain("frames=binary");
    await tick();
    expect(ws.sent).toEqual([JSON.stringify({ type: "events.sub", types: ["webview.frame"] })]);
    const buf = wireFrame();
    ws.serverSend(buf);
    expect(frames).toEqual([buf]);
    off();
    shell.close();
  });

  it("hands a frame the shell forwarded (host.frame) to webview.frame subscribers, and ignores anything that is not one", async () => {
    const { mini, shell } = await muxMini();
    const frames: unknown[] = [];
    mini.on("webview.frame", (e) => frames.push(e));
    shell.send({ type: "host.frame", data: wireFrame("p9") });
    shell.send({ type: "host.frame", data: new Uint8Array(40).buffer });
    shell.send({ type: "host.frame", data: "nope" });
    await tick();
    expect(frames).toHaveLength(1);
    expect(isWireFrame(new Uint8Array(frames[0] as ArrayBuffer))).toBe(true);
    shell.close();
  });
});
