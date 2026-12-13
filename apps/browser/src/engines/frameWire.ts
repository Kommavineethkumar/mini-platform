// The binary form of a `webview.frame` event: a fixed little-endian header, the page id, the cursor, then the image bytes.
// No base64 and no per-byte copy: the image is a view into the message buffer, handed to `createImageBitmap` as it is.
// The host encodes it in `crates/mini-host/src/engines/chromium/frame_wire.rs`; the two must agree on this layout.
//
//   0 magic "MWF1" · 4 mime (1 jpeg, 2 png) · 5 flags (bit 0: generation present) · 6 id length · 7 cursor length
//   8 seq u32 · 12 generation u32 · 16 width u32 · 20 height u32 · 24 scale f32 · 28 offsetTop f32 · 32 pageScale f32
//  36 id (UTF-8), cursor (UTF-8), image bytes
import type { FrameEvent } from "./offscreen";

export const FRAME_MAGIC = "MWF1";
export const FRAME_HEADER_LEN = 36;
const MIMES = ["", "image/jpeg", "image/png"] as const;
const UTF8 = new TextDecoder();

/** The frame as the Browser uses it, plus the metadata the text event also carries. */
export type WireFrame = FrameEvent & { offsetTop?: number; pageScale?: number };

// 1-entry cache for the active tab's id so 120Hz binary frames skip TextDecoder.decode on every frame.
let lastIdBytes: Uint8Array | null = null;
let lastIdStr = "";

function decodeId(b: Uint8Array, start: number, len: number): string {
  if (lastIdBytes && lastIdBytes.length === len) {
    let same = true;
    for (let i = 0; i < len; i++) {
      if (b[start + i] !== lastIdBytes[i]) { same = false; break; }
    }
    if (same) return lastIdStr;
  }
  const slice = b.subarray(start, start + len);
  lastIdBytes = slice.slice(); // copy only the tiny id bytes so we never retain the frame ArrayBuffer
  lastIdStr = UTF8.decode(slice);
  return lastIdStr;
}

/** True when `buf` starts with the binary frame magic (so a socket can route it without parsing JSON). */
export function isWireFrame(buf: ArrayBuffer | ArrayBufferView): boolean {
  const b = bytesOf(buf);
  return b.length >= FRAME_HEADER_LEN && b[0] === 0x4d && b[1] === 0x57 && b[2] === 0x46 && b[3] === 0x31;
}

/** Parse a binary frame; null when it is not one or is cut short. `data` is a view into `buf`, not a copy. */
export function parseWireFrame(buf: ArrayBuffer | ArrayBufferView): WireFrame | null {
  const b = bytesOf(buf);
  if (b.length < FRAME_HEADER_LEN || b[0] !== 0x4d || b[1] !== 0x57 || b[2] !== 0x46 || b[3] !== 0x31) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const mime = MIMES[b[4]!];
  const flags = b[5]!;
  const hasScroll = (flags & 2) !== 0;
  const idLen = b[6]!, cursorLen = b[7]!;
  const idEnd = FRAME_HEADER_LEN + idLen, cursorEnd = idEnd + cursorLen;
  const imgStart = cursorEnd + (hasScroll ? 8 : 0);
  if (!mime || imgStart > b.length) return null;
  const f: WireFrame = {
    id: decodeId(b, FRAME_HEADER_LEN, idLen),
    seq: v.getUint32(8, true),
    mime,
    data: b.subarray(imgStart),
    width: v.getUint32(16, true),
    height: v.getUint32(20, true),
    scale: v.getFloat32(24, true),
  };
  if (flags & 1) f.generation = v.getUint32(12, true);
  if (cursorLen) f.cursor = UTF8.decode(b.subarray(idEnd, cursorEnd));
  const offsetTop = v.getFloat32(28, true), pageScale = v.getFloat32(32, true);
  if (!Number.isNaN(offsetTop)) f.offsetTop = offsetTop;
  if (!Number.isNaN(pageScale)) f.pageScale = pageScale;
  if (hasScroll) {
    const sx = v.getFloat32(cursorEnd, true), sy = v.getFloat32(cursorEnd + 4, true);
    if (!Number.isNaN(sx)) f.scrollX = sx;
    if (!Number.isNaN(sy)) f.scrollY = sy;
  }
  return f;
}

/** Build a binary frame (the host's layout). For tests and for hosts written in JS. */
export function encodeWireFrame(f: WireFrame, image: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  const id = enc.encode(f.id), cursor = enc.encode(f.cursor ?? "");
  const mime = MIMES.indexOf(f.mime as (typeof MIMES)[number]);
  if (mime < 1 || id.length > 255 || cursor.length > 255) throw new Error("Frame cannot be carried in binary");
  const hasScroll = f.scrollX !== undefined || f.scrollY !== undefined;
  const flags = (f.generation === undefined ? 0 : 1) | (hasScroll ? 2 : 0);
  const scrollExtra = hasScroll ? 8 : 0;
  const out = new Uint8Array(FRAME_HEADER_LEN + id.length + cursor.length + scrollExtra + image.length);
  const v = new DataView(out.buffer);
  out.set([0x4d, 0x57, 0x46, 0x31, mime, flags, id.length, cursor.length]);
  v.setUint32(8, f.seq, true);
  v.setUint32(12, f.generation ?? 0, true);
  v.setUint32(16, f.width, true);
  v.setUint32(20, f.height, true);
  v.setFloat32(24, f.scale, true);
  v.setFloat32(28, f.offsetTop ?? NaN, true);
  v.setFloat32(32, f.pageScale ?? NaN, true);
  out.set(id, FRAME_HEADER_LEN);
  out.set(cursor, FRAME_HEADER_LEN + id.length);
  const cursorEnd = FRAME_HEADER_LEN + id.length + cursor.length;
  if (hasScroll) {
    v.setFloat32(cursorEnd, f.scrollX ?? 0, true);
    v.setFloat32(cursorEnd + 4, f.scrollY ?? 0, true);
  }
  out.set(image, cursorEnd + scrollExtra);
  return out;
}

function bytesOf(buf: ArrayBuffer | ArrayBufferView): Uint8Array {
  return buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}
