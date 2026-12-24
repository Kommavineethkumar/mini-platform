// What a PDF's page is written in, unpacked: the ways of packing that text is kept in. Pictures have their own, which are left
// alone. Pure, and bounded in bytes and time by whoever asks.
import { inflate, inTime, undoRows } from "../pdfpages/pdf/inflate";
import { nameOf, numberOf, type Stream } from "../pdfpages/pdf/objects";
import type { PdfFile } from "../pdfpages/pdf/open";

const white = (c: number) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;

function fromHex(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let high = -1;
  for (const c of data) {
    if (c === 0x3e) break;
    const v = c >= 0x30 && c <= 0x39 ? c - 0x30 : (c | 32) >= 0x61 && (c | 32) <= 0x66 ? (c | 32) - 87 : -1;
    if (v < 0) continue;
    if (high < 0) high = v; else { out.push(high * 16 + v); high = -1; }
  }
  if (high >= 0) out.push(high * 16);
  return Uint8Array.from(out);
}
function from85(data: Uint8Array): Uint8Array {
  const out: number[] = [], five: number[] = [];
  const put = (n: number) => { let v = 0; for (let i = 0; i < 5; i++) v = v * 85 + (five[i] ?? 84); for (let i = 0; i < n; i++) out.push(Math.floor(v / 256 ** (3 - i)) & 255); five.length = 0; };
  for (const c of data) {
    if (c === 0x7e) break;
    if (white(c)) continue;
    if (c === 0x7a && !five.length) { out.push(0, 0, 0, 0); continue; }
    if (c < 0x21 || c > 0x75) continue;
    five.push(c - 0x21);
    if (five.length === 5) put(4);
  }
  if (five.length > 1) put(five.length - 1);
  return Uint8Array.from(out);
}
function fromRuns(data: Uint8Array, most: number): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length && out.length < most;) {
    const n = data[i++] ?? 128;
    if (n === 128) break;
    if (n < 128) { for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++] ?? 0); } else { const c = data[i++] ?? 0; for (let k = 0; k < 257 - n; k++) out.push(c); }
  }
  return Uint8Array.from(out);
}
/** LZW, which older programs packed with. `early`: codes grow one sooner, as nearly all of them do. */
function fromLzw(data: Uint8Array, early: number, most: number): Uint8Array {
  const out: number[] = [];
  let list: (readonly number[])[] = [], size = 9, bits = 0, held = 0, last: readonly number[] | undefined;
  const fresh = () => { list = []; for (let i = 0; i < 256; i++) list.push([i]); list.push([], []); size = 9; last = undefined; };
  fresh();
  for (const byte of data) {
    bits = ((bits << 8) | byte) & 0xffffff; held += 8;
    if (held < size) continue;
    held -= size;
    const code = (bits >> held) & ((1 << size) - 1);
    if (code === 257 || out.length > most) break;
    if (code === 256) { fresh(); continue; }
    const now = list[code] ?? (last ? [...last, last[0] ?? 0] : undefined);
    if (!now) break;
    for (const c of now) out.push(c);
    if (last && list.length < 4096) list.push([...last, now[0] ?? 0]);
    last = now;
    size = list.length + early >= 2048 ? 12 : list.length + early >= 1024 ? 11 : list.length + early >= 512 ? 10 : 9;
  }
  return Uint8Array.from(out);
}

/** How much may still be unpacked, and until when. */
export interface Room { left: number; until: number }

/** A stream's bytes, or nothing when it is packed in a way text is not. */
export function unpacked(file: PdfFile, stream: Stream, room: Room): Uint8Array | undefined {
  const ways = file.get(stream.dict.get("Filter") ?? stream.dict.get("F")), all = Array.isArray(ways) ? ways : ways ? [ways] : [], parms = file.get(stream.dict.get("DecodeParms") ?? stream.dict.get("DP"));
  let data = stream.bytes;
  for (const [i, one] of all.slice(0, 8).entries()) {
    inTime(room.until);
    const way = nameOf(file.get(one)) ?? "", how = file.dict(Array.isArray(parms) ? parms[i] : parms), n = (key: string, or: number) => Math.min(1 << 16, Math.max(1, numberOf(file.get(how?.get(key))) ?? or));
    if (way === "FlateDecode" || way === "Fl") data = inflate(data, Math.max(0, room.left), room.until);
    else if (way === "LZWDecode" || way === "LZW") data = fromLzw(data, numberOf(file.get(how?.get("EarlyChange"))) ?? 1, Math.max(0, room.left));
    else if (way === "ASCII85Decode" || way === "A85") data = from85(data);
    else if (way === "ASCIIHexDecode" || way === "AHx") data = fromHex(data);
    else if (way === "RunLengthDecode" || way === "RL") data = fromRuns(data, Math.max(0, room.left));
    else return undefined;
    if (how && n("Predictor", 1) >= 10) data = undoRows(data, n("Columns", 1), n("Colors", 1), n("BitsPerComponent", 8));
  }
  room.left -= data.length;
  return data;
}
