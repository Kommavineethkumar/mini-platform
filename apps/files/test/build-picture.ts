// Picture files put together byte by byte, for the tests of "Pictures ready to send".
// biome-ignore-all lint/complexity/useSimpleNumberKeys: EXIF tags are written as the standard numbers them, in hexadecimal.
import { join } from "../src/sendready/blocks";

const te = new TextEncoder();
export const bytes = (...all: (number[] | string | Uint8Array)[]) => join(all.map((one) => typeof one === "string" ? te.encode(one) : Uint8Array.from(one)));

/** A TIFF block with the given entries, written little or big endian. A value is a number, a text or fractions. */
type Value = number | string | [number, number][];
export function tiff(dirs: { main?: Record<number, Value>; exif?: Record<number, Value>; gps?: Record<number, Value> }, little = true): Uint8Array {
  const out = new Uint8Array(1200), view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  let data = 600;
  const write = (at: number, tags: Record<number, Value>) => {
    const all = Object.entries(tags).map(([tag, value]) => [Number(tag), value] as const).sort((a, b) => a[0] - b[0]);
    view.setUint16(at, all.length, little);
    all.forEach(([tag, value], i) => {
      const e = at + 2 + i * 12;
      view.setUint16(e, tag, little);
      if (typeof value === "number") { view.setUint16(e + 2, 4, little); view.setUint32(e + 4, 1, little); view.setUint32(e + 8, value, little); return; }
      if (typeof value === "string") {
        const text = bytes(value, [0]);
        view.setUint16(e + 2, 2, little); view.setUint32(e + 4, text.length, little);
        if (text.length <= 4) out.set(text, e + 8); else { view.setUint32(e + 8, data, little); out.set(text, data); data += text.length; }
        return;
      }
      view.setUint16(e + 2, 5, little); view.setUint32(e + 4, value.length, little); view.setUint32(e + 8, data, little);
      for (const [n, d] of value) { view.setUint32(data, n, little); view.setUint32(data + 4, d, little); data += 8; }
    });
  };
  view.setUint32(4, 8, little);
  write(8, { ...dirs.main, ...(dirs.exif ? { 0x8769: 200 } : {} as Record<number, Value>), ...(dirs.gps ? { 0x8825: 400 } : {} as Record<number, Value>) });
  if (dirs.exif) write(200, dirs.exif);
  if (dirs.gps) write(400, dirs.gps);
  return out;
}
export const HOME = { 1: "N", 2: [[38, 1], [42, 1], [5083, 100]] as [number, number][], 3: "W", 4: [[9, 1], [7, 1], [5956, 100]] as [number, number][] };
export const PHONE = { 0x010f: "Google", 0x0110: "Pixel 8" };
export const seg = (marker: number, data: Uint8Array) => bytes([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255], data);
export const JFIF = seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]));
export const ICC = seg(0xe2, bytes("ICC_PROFILE\0", [1, 1], "Display P3"));
export const ADOBE = seg(0xee, bytes("Adobe", [0, 100, 0, 0, 0, 0, 1]));
/** Entropy data with everything that looks like a marker and is none, and a second scan as progressive JPEGs have. */
export const DRAWN = [seg(0xdb, new Uint8Array(65)), seg(0xc2, bytes([8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])), seg(0xc4, new Uint8Array(20)), seg(0xda, bytes([3, 1, 0, 2, 0, 3, 0, 0, 63, 0])), bytes([1, 2, 0xff, 0, 0xff, 0xd0, 7, 0xff, 0, 9]), seg(0xda, bytes([1, 1, 0, 1, 63, 0])), bytes([5, 0xff, 0, 6])];
export const jpeg = (head: Uint8Array[], tail: Uint8Array = new Uint8Array()) => bytes([0xff, 0xd8], ...head, ...DRAWN, [0xff, 0xd9], tail);
export const exifSeg = (block: Uint8Array) => seg(0xe1, bytes("Exif\0\0", block));
export const XMP = '<x:xmpmeta exif:GPSLatitude="38,42.8472N" exif:GPSLongitude="9,7.9927W"/>';
export const FULL = tiff({ main: { ...PHONE, 0x0112: 1, 0x013b: "Ana Costa" }, exif: { 0x9003: "2026:05:03 17:42:10" }, gps: HOME });
export const PHOTO = jpeg([JFIF, exifSeg(FULL), seg(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0", XMP)), seg(0xed, bytes("Photoshop 3.0\0", "8BIM Lisbon")), seg(0xfe, bytes("made at home")), ICC, seg(0xe2, bytes("MPF\0", FULL)), ADOBE],
  bytes([0, 0, 0, 24], "ftypmp42", new Uint8Array(50), "secret voices"));

export const chunk = (type: string, data: Uint8Array) => { const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer); view.setUint32(0, data.length); out.set(te.encode(type), 4); out.set(data, 8); return out; };
export const PNG = [137, 80, 78, 71, 13, 10, 26, 10], IHDR = chunk("IHDR", bytes([0, 0, 0, 40, 0, 0, 0, 30, 8, 6, 0, 0, 0]));
export const riff = (...parts: Uint8Array[]) => { const body = bytes("WEBP", ...parts), head = new Uint8Array(8); head.set(te.encode("RIFF")); new DataView(head.buffer).setUint32(4, body.length, true); return bytes(head, body); };
export const wchunk = (type: string, data: Uint8Array) => { const head = new Uint8Array(8); head.set(te.encode(type)); new DataView(head.buffer).setUint32(4, data.length, true); return bytes(head, data, data.length % 2 ? [0] : []); };
export const VP8 = wchunk("VP8 ", bytes([0, 0, 0, 0x9d, 1, 0x2a, 40, 0, 30, 0, 1, 2, 3])), VP8X = (flags: number) => wchunk("VP8X", bytes([flags, 0, 0, 0, 39, 0, 0, 29, 0, 0]));
