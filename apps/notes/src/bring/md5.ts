// Evernote names an attachment in a note's page by the MD5 of its bytes and by nothing else, and browsers have no MD5. It finds
// which picture stands where, and which of two is the same one again. It keeps nothing safe: a person who builds two pictures
// with one sum only fools their own import.
const SHIFT = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const ADD = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);

export function md5(b: Uint8Array): string {
  const whole = b.length & ~63, rest = b.length - whole;
  // The last bytes, a mark, and the length in bits.
  const tail = new Uint8Array(rest < 56 ? 64 : 128);
  tail.set(b.subarray(whole));
  tail[rest] = 0x80;
  const end = new DataView(tail.buffer);
  end.setUint32(tail.length - 8, (b.length << 3) >>> 0, true);
  end.setUint32(tail.length - 4, Math.floor(b.length / 2 ** 29), true);
  const sum = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476), m = new Int32Array(16);
  const blocks = (v: DataView, size: number): void => {
    for (let at = 0; at < size; at += 64) {
      for (let i = 0; i < 16; i++) m[i] = v.getInt32(at + i * 4, true);
      let [w, x, y, z] = sum as unknown as [number, number, number, number];
      for (let i = 0; i < 64; i++) {
        const round = i >> 4;
        const mix = round === 0 ? (x & y) | (~x & z) : round === 1 ? (z & x) | (~z & y) : round === 2 ? x ^ y ^ z : y ^ (x | ~z);
        const word = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
        const f = (w + mix + (ADD[i] ?? 0) + (m[word] ?? 0)) | 0, by = SHIFT[round * 4 + (i & 3)] ?? 0;
        w = z; z = y; y = x;
        x = (x + ((f << by) | (f >>> (32 - by)))) | 0;
      }
      sum[0] = (sum[0] ?? 0) + w; sum[1] = (sum[1] ?? 0) + x; sum[2] = (sum[2] ?? 0) + y; sum[3] = (sum[3] ?? 0) + z;
    }
  };
  blocks(new DataView(b.buffer, b.byteOffset, b.byteLength), whole);
  blocks(end, tail.length);
  return Array.from(new Uint8Array(sum.buffer), (n) => n.toString(16).padStart(2, "0")).join("");
}
