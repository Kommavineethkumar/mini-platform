// A drawing is one ordinary PNG: any program shows it. What was drawn goes with it, in a text part of the same file (`iTXt`, which
// other programs pass over), so that it opens again to be changed. Pure.

import { fromBase64 } from "../../bring/pictures";

const KEYWORD = "Mini drawing";
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let table: Uint32Array | undefined;
function crc(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  let c = 0xffffffff;
  for (const b of bytes) c = (table[(c ^ b) & 255] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The parts of a PNG: what kind, and where its bytes are. Stops at the first that does not fit. */
function* partsOf(png: Uint8Array): Generator<{ kind: string; from: number; to: number; start: number }> {
  if (!SIGNATURE.every((b, i) => png[i] === b)) return;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at + 12 <= png.length; ) {
    const size = view.getUint32(at), from = at + 8, to = from + size;
    if (to + 4 > png.length) return;
    yield { kind: String.fromCharCode(...png.subarray(at + 4, at + 8)), from, to, start: at };
    at = to + 4;
  }
}

export interface Held { /** `packed` of the drawing (model.ts). */ drawing: string; /** Its size on the page; the picture has more dots than that. */ w: number; h: number }

/** `png` with the drawing in it, right after its head. */
export function withDrawing(png: Uint8Array, held: Held): Uint8Array<ArrayBuffer> {
  const [head] = partsOf(png);
  if (!head) throw new Error("not a PNG");
  // The keyword, then: not packed, no language, no other keyword.
  const text = new TextEncoder().encode(`${KEYWORD}\0\0\0\0\0${JSON.stringify({ w: held.w, h: held.h, drawing: held.drawing })}`);
  const part = new Uint8Array(text.length + 12), view = new DataView(part.buffer);
  view.setUint32(0, text.length);
  part.set([0x69, 0x54, 0x58, 0x74], 4); // iTXt
  part.set(text, 8);
  view.setUint32(8 + text.length, crc(part.subarray(4, 8 + text.length)));
  const at = head.to + 4, out = new Uint8Array(png.length + part.length);
  out.set(png.subarray(0, at)); out.set(part, at); out.set(png.subarray(at), at + part.length);
  return out;
}

/** How wide a drawing is on its page, from its picture as a `data:` address; null for any other. A picture has more dots than that. */
export function drawnWidth(data: string): number | null {
  const at = data.indexOf(",") + 1;
  if (!data.startsWith("data:image/png;base64,")) return null;
  // Its size stands first, right after the picture's head (`withDrawing`). A worker has no `atob`.
  const head = String.fromCharCode(...fromBase64(new TextEncoder().encode(data.slice(at, at + 160))));
  const w = /^[\s\S]{37}iTXtMini drawing\0{5}\{"w":(\d{1,5}),/.exec(head)?.[1];
  return w ? Number(w) : null;
}

/** The drawing a picture holds, or null: it is a picture like any other then. */
export function drawingIn(png: Uint8Array): Held | null {
  for (const { kind, from, to } of partsOf(png)) {
    if (kind === "IDAT") return null;
    if (kind !== "iTXt" || to - from < KEYWORD.length + 5) continue;
    if (![...KEYWORD].every((c, i) => png[from + i] === c.charCodeAt(0)) || png[from + KEYWORD.length] !== 0) continue;
    try {
      const held = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(png.subarray(from + KEYWORD.length + 5, to))) as Partial<Held> | null;
      if (typeof held?.drawing === "string" && typeof held.w === "number" && typeof held.h === "number" && held.w > 0 && held.h > 0) return { drawing: held.drawing, w: held.w, h: held.h };
    } catch { /* damaged: the picture is still a picture */ }
    return null;
  }
  return null;
}
