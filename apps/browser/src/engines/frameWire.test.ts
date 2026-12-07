// The binary `webview.frame` layout: round trip, the image as a view (no copy), and what is refused.
import { describe, expect, it } from "vitest";
import { encodeWireFrame, FRAME_HEADER_LEN, isWireFrame, parseWireFrame } from "./frameWire";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const base = { id: "cr-7", seq: 42, mime: "image/jpeg", data: "", width: 1600, height: 1000, scale: 2 };

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

describe("frameWire", () => {
  it("round-trips every field and hands the image over as a view into the message", () => {
    const wire = encodeWireFrame({ ...base, generation: 3, cursor: "text", offsetTop: 0, pageScale: 1 }, jpeg);
    const f = need(parseWireFrame(wire.buffer as ArrayBuffer), "parsed frame");
    expect({ ...f, data: [...(f.data as Uint8Array)] }).toEqual({ ...base, generation: 3, cursor: "text", offsetTop: 0, pageScale: 1, data: [...jpeg] });
    expect((f.data as Uint8Array).buffer).toBe(wire.buffer);
  });

  it("leaves absent optional fields out", () => {
    const f = need(parseWireFrame(encodeWireFrame(base, jpeg)), "parsed frame");
    expect("generation" in f || "cursor" in f || "offsetTop" in f || "pageScale" in f).toBe(false);
  });

  it("reads a frame from a view at an offset", () => {
    const wire = encodeWireFrame({ ...base, mime: "image/png" }, jpeg);
    const padded = new Uint8Array(wire.length + 5);
    padded.set(wire, 5);
    expect(parseWireFrame(padded.subarray(5))).toMatchObject({ id: "cr-7", mime: "image/png", seq: 42 });
  });

  it("matches the host's layout byte for byte", () => {
    // The same frame as `frame_wire.rs`'s first test: header fields at fixed little-endian offsets.
    const w = encodeWireFrame({ ...base, generation: 3, offsetTop: 0, pageScale: 1 }, jpeg);
    const v = new DataView(w.buffer);
    expect([...w.subarray(0, 8)]).toEqual([0x4d, 0x57, 0x46, 0x31, 1, 1, 4, 0]);
    expect([v.getUint32(8, true), v.getUint32(12, true), v.getUint32(16, true), v.getUint32(20, true), v.getFloat32(24, true)]).toEqual([42, 3, 1600, 1000, 2]);
    expect(new TextDecoder().decode(w.subarray(FRAME_HEADER_LEN, FRAME_HEADER_LEN + 4))).toBe("cr-7");
  });

  it("refuses what is not a frame or is cut short", () => {
    expect(isWireFrame(new TextEncoder().encode(JSON.stringify({ type: "webview.frame" }).padEnd(64)))).toBe(false);
    expect(parseWireFrame(new Uint8Array(10))).toBeNull();
    const short = encodeWireFrame({ ...base, cursor: "pointer" }, new Uint8Array()).subarray(0, FRAME_HEADER_LEN + 6);
    expect(parseWireFrame(short)).toBeNull();
    const badMime = encodeWireFrame(base, jpeg); badMime[4] = 9;
    expect(parseWireFrame(badMime)).toBeNull();
    expect(() => encodeWireFrame({ ...base, mime: "image/webp" }, jpeg)).toThrow();
  });
});
