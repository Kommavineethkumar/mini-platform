// Quick look and details (Labs): checksums, worked out a piece at a time so that a file of any size can be read through without
// holding all of it. MD5 and SHA-1 are here only because pages that offer downloads still print them. Pure: no imports.

export type SumKind = "sha256" | "sha1" | "md5";
export const SUM_NAMES: Readonly<Record<SumKind, string>> = { sha256: "SHA-256", sha1: "SHA-1", md5: "MD5" };
export interface Summing { add(bytes: Uint8Array): void; done(): string }

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const KMD5 = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000));
const SMD5 = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

/** One block of 64 bytes, already read into words. */
type Step = (state: Int32Array, w: Int32Array) => void;

const sha256: Step = (s, w) => {
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15]!, y = w[i - 2]!;
    w[i] = (w[i - 16]! + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7]! + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
  }
  let a = s[0]!, b = s[1]!, c = s[2]!, d = s[3]!, e = s[4]!, f = s[5]!, g = s[6]!, h = s[7]!;
  for (let i = 0; i < 64; i++) {
    const t = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i]! + w[i]!) | 0;
    const u = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  s[0]! += a; s[1]! += b; s[2]! += c; s[3]! += d; s[4]! += e; s[5]! += f; s[6]! += g; s[7]! += h;
};
const sha1: Step = (s, w) => {
  for (let i = 16; i < 80; i++) { const x = w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!; w[i] = (x << 1) | (x >>> 31); }
  let a = s[0]!, b = s[1]!, c = s[2]!, d = s[3]!, e = s[4]!;
  for (let i = 0; i < 80; i++) {
    const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
    const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]!) | 0;
    e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
  }
  s[0]! += a; s[1]! += b; s[2]! += c; s[3]! += d; s[4]! += e;
};
const md5: Step = (s, w) => {
  let a = s[0]!, b = s[1]!, c = s[2]!, d = s[3]!;
  for (let i = 0; i < 64; i++) {
    const turn = i >> 4;
    const f = turn === 0 ? (b & c) | (~b & d) : turn === 1 ? (d & b) | (~d & c) : turn === 2 ? b ^ c ^ d : c ^ (b | ~d);
    const g = turn === 0 ? i : turn === 1 ? (5 * i + 1) & 15 : turn === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
    const t = (a + f + KMD5[i]! + w[g]!) | 0, by = SMD5[turn * 4 + (i & 3)]!;
    a = d; d = c; c = b; b = (b + ((t << by) | (t >>> (32 - by)))) | 0;
  }
  s[0]! += a; s[1]! += b; s[2]! += c; s[3]! += d;
};

const START = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
const HOW: Record<SumKind, { step: Step; start: number[]; words: number; little: boolean }> = {
  sha256: { step: sha256, start: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], words: 64, little: false },
  sha1: { step: sha1, start: [...START, 0xc3d2e1f0], words: 80, little: false },
  md5: { step: md5, start: START, words: 16, little: true },
};

export function startSum(kind: SumKind): Summing {
  const { step, start, words, little } = HOW[kind], state = Int32Array.from(start, (n) => n | 0), w = new Int32Array(words), rest = new Uint8Array(64);
  let held = 0, length = 0;
  const block = (b: Uint8Array, at: number) => {
    for (let i = 0, p = at; i < 16; i++, p += 4) w[i] = little ? b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24) : (b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!;
    step(state, w);
  };
  const add = (bytes: Uint8Array) => {
    length += bytes.length;
    let at = 0;
    if (held) {
      at = Math.min(64 - held, bytes.length);
      rest.set(bytes.subarray(0, at), held);
      held += at;
      if (held < 64) return;
      block(rest, 0);
      held = 0;
    }
    for (; at + 64 <= bytes.length; at += 64) block(bytes, at);
    if (at < bytes.length) { rest.set(bytes.subarray(at)); held = bytes.length - at; }
  };
  return {
    add,
    done() {
      const bits = length * 8, end = new Uint8Array((held < 56 ? 64 : 128) - held), view = new DataView(end.buffer);
      end[0] = 0x80;
      const high = Math.floor(bits / 0x100000000), low = bits >>> 0;
      view.setUint32(end.length - 8, little ? low : high, little);
      view.setUint32(end.length - 4, little ? high : low, little);
      add(end);
      const out = new DataView(new ArrayBuffer(state.length * 4));
      state.forEach((n, i) => { out.setInt32(i * 4, n, little); });
      return Array.from(new Uint8Array(out.buffer), (b) => b.toString(16).padStart(2, "0")).join("");
    },
  };
}

export type Pasted = { kind: SumKind; hex: string } | { wrong: string } | undefined;
const LENGTHS: Record<number, SumKind> = { 32: "md5", 40: "sha1", 64: "sha256" };
/** The checksum in what was pasted: alone, after "SHA256:", before a file's name, or in pairs with ":" between them. */
export function readSum(text: string): Pasted {
  const said = text.trim();
  if (!said) return undefined;
  for (const part of [...said.split(/[\s=*]+/), said.replace(/[\s:-]/g, "")]) {
    const hex = part.replace(/^(sha-?256|sha-?1|md5)[:=-]/i, "").replace(/:/g, "").toLowerCase(), kind = /^[0-9a-f]+$/.test(hex) ? LENGTHS[hex.length] : undefined;
    if (kind) return { kind, hex };
  }
  return { wrong: /^[0-9a-f\s:-]+$/i.test(said) ? "That checksum is not whole. Paste all of it." : "That does not look like a checksum. Paste one made of digits and the letters a to f." };
}
/** In groups of eight, so two can be compared by eye. */
export const inGroups = (hex: string): string[] => hex.match(/.{1,8}/g) ?? [];
