// Fill in and sign: many official forms are encrypted with no password, only to say what may be done with them. What is added to
// such a file has to be encrypted the same way, or other readers show nonsense. This is the standard handler (ISO 32000-2, 7.6),
// revisions 2 to 6, for a file whose password is known or empty. What the file allows is asked of pdf.js, and kept to (permits.ts).
import { Name, Str, isDict, isName, type Dict, type Obj } from "./objects";

const PAD = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);
export const join = (...parts: (Uint8Array | readonly number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const same = (a: Uint8Array, b: Uint8Array, n: number): boolean => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return a.length >= n && b.length >= n; };

// MD5 and RC4 are what the format asks for, nothing here is protected by them that was not already.
const SHIFT = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const SINE = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);
export function md5(data: Uint8Array): Uint8Array {
  const size = ((data.length + 8) >> 6) * 64 + 64, m = new Uint8Array(size), v = new DataView(m.buffer);
  m.set(data);
  m[data.length] = 128;
  v.setUint32(size - 8, (data.length * 8) >>> 0, true);
  v.setUint32(size - 4, Math.floor(data.length / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  for (let o = 0; o < size; o += 64) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) & 15 : r === 2 ? (3 * i + 5) & 15 : (7 * i) & 15;
      const t = (a + f + (SINE[i] as number) + v.getInt32(o + g * 4, true)) | 0, s = SHIFT[r * 4 + (i & 3)] as number;
      a = d; d = c; c = b;
      b = (b + ((t << s) | (t >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16), w = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((x, i) => { w.setInt32(i * 4, x, true); });
  return out;
}
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i), out = new Uint8Array(data.length);
  for (let i = 0, j = 0; i < 256; i++) { const t = s[i] as number; j = (j + t + (key[i % key.length] as number)) & 255; s[i] = s[j] as number; s[j] = t; }
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255; const t = s[i] as number; j = (j + t) & 255; s[i] = s[j] as number; s[j] = t;
    out[k] = (data[k] as number) ^ (s[((s[i] as number) + t) & 255] as number);
  }
  return out;
}

const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);
const aesKey = (key: Uint8Array) => crypto.subtle.importKey("raw", buf(key), "AES-CBC", false, ["encrypt", "decrypt"]);
export const aesSeal = async (key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: buf(iv) }, await aesKey(key), buf(data)));
const aesOpen = async (key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: buf(iv) }, await aesKey(key), buf(data)));
/** Without the padding: a block of nothing but padding is added first, sealed to follow the last one. */
const aesOpenPlain = async (key: Uint8Array, iv: Uint8Array, data: Uint8Array) => aesOpen(key, iv, join(data, await aesSeal(key, data.subarray(data.length - 16), new Uint8Array(0))));
const sha = async (bits: 256 | 384 | 512, data: Uint8Array) => new Uint8Array(await crypto.subtle.digest(`SHA-${bits}`, buf(data)));

/** Revision 6's own way of hashing a password (algorithm 2.B); revision 5 stops at the first step. */
async function hash(r: number, pw: Uint8Array, salt: Uint8Array, user: Uint8Array): Promise<Uint8Array> {
  let k = await sha(256, join(pw, salt, user));
  if (r < 6) return k;
  for (let i = 0; ; i++) {
    const one = join(pw, k, user), many = new Uint8Array(one.length * 64);
    for (let j = 0; j < 64; j++) many.set(one, j * one.length);
    const e = (await aesSeal(k.subarray(0, 16), k.subarray(16, 32), many)).subarray(0, many.length);
    k = await sha(([256, 384, 512] as const)[e.subarray(0, 16).reduce((n, x) => n + x, 0) % 3] as 256, e);
    if (i >= 63 && (e.at(-1) as number) <= i - 31) return k.subarray(0, 32);
  }
}

type Way = "none" | "rc4" | "aes128" | "aes256";
export class Crypt {
  private constructor(private readonly key: Uint8Array, private readonly strings: Way, private readonly streams: Way) {}

  /** Ready to read and add to a file with this `/Encrypt`; null when the password is not right or the way is not known here. */
  static async open(enc: Dict, id: Uint8Array, password = ""): Promise<Crypt | null> {
    const n = (k: string, d: number) => { const v = enc.get(k); return typeof v === "number" ? v : d; };
    const s = (k: string) => { const v = enc.get(k); return v instanceof Str ? v.bytes : new Uint8Array(0); };
    if (!isName(enc.get("Filter"), "Standard")) return null;
    const v = n("V", 0), r = n("R", 0), O = s("O"), U = s("U");
    const cf = enc.get("CF");
    const way = (k: string): Way | null => {
      if (v === 1 || v === 2) return "rc4";
      const which = enc.get(k);
      if (!(which instanceof Name) || which.name === "Identity") return "none";
      const f = isDict(cf) ? cf.get(which.name) : null, m = isDict(f) ? f.get("CFM") : null;
      return isName(m, "V2") ? "rc4" : isName(m, "AESV2") ? "aes128" : isName(m, "AESV3") ? "aes256" : isName(m, "None") ? "none" : null;
    };
    const strings = way("StrF"), streams = way("StmF");
    if (!strings || !streams || ![1, 2, 4, 5].includes(v)) return null;
    const pw = v === 5 ? new TextEncoder().encode(password.normalize("NFKC")).subarray(0, 127) : Uint8Array.from(password, (c) => c.charCodeAt(0) & 255);
    if (v === 5) {
      if (U.length < 48 || O.length < 48) return null;
      const u48 = U.subarray(0, 48), none = new Uint8Array(0), iv = new Uint8Array(16);
      for (const [from, extra, sealed] of [[U, none, s("UE")], [O, u48, s("OE")]] as const) {
        if (!same(await hash(r, pw, from.subarray(32, 40), extra), from, 32)) continue;
        return new Crypt(await aesOpenPlain(await hash(r, pw, from.subarray(40, 48), extra), iv, sealed.subarray(0, 32)), strings, streams);
      }
      return null;
    }
    const size = r === 2 ? 5 : Math.min(16, Math.max(5, v === 4 ? 16 : n("Length", 40) >> 3)), P = n("P", 0) | 0;
    const again = (h: Uint8Array, take: number) => { for (let i = 0; r >= 3 && i < 50; i++) h = md5(h.subarray(0, take)); return h; };
    const keyOf = (padded: Uint8Array) => again(md5(join(padded, O.subarray(0, 32), [P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255], id, r >= 4 && enc.get("EncryptMetadata") === false ? [255, 255, 255, 255] : [])), size).subarray(0, size);
    const turns = (key: Uint8Array, data: Uint8Array, back: boolean) => {
      const steps = r === 2 ? [0] : Array.from({ length: 20 }, (_, i) => (back ? 19 - i : i));
      return steps.reduce((d, i) => rc4(key.map((x) => x ^ i), d), data);
    };
    const right = (key: Uint8Array) => (r === 2 ? same(turns(key, PAD, false), U, 32) : same(turns(key, md5(join(PAD, id)), false), U, 16));
    const padded = join(pw, PAD).subarray(0, 32);
    const asUser = keyOf(padded);
    if (right(asUser)) return new Crypt(asUser, strings, streams);
    const asOwner = keyOf(turns(again(md5(padded), 16).subarray(0, size), O.subarray(0, 32), true));
    return right(asOwner) ? new Crypt(asOwner, strings, streams) : null;
  }

  private keyFor(way: Way, num: number, gen: number): Uint8Array {
    if (way === "aes256") return this.key;
    return md5(join(this.key, [num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255], way === "aes128" ? [0x73, 0x41, 0x6c, 0x54] : [])).subarray(0, Math.min(16, this.key.length + 5));
  }
  private async turn(way: Way, num: number, gen: number, data: Uint8Array, seal: boolean): Promise<Uint8Array> {
    if (way === "none") return data;
    const key = this.keyFor(way, num, gen);
    if (way === "rc4") return rc4(key, data);
    if (seal) { const iv = crypto.getRandomValues(new Uint8Array(16)); return join(iv, await aesSeal(key, iv, data)); }
    return data.length >= 32 ? aesOpen(key, data.subarray(0, 16), data.subarray(16)) : new Uint8Array(0);
  }
  openStream(num: number, gen: number, data: Uint8Array): Promise<Uint8Array> { return this.turn(this.streams, num, gen, data, false); }
  sealStream(num: number, gen: number, data: Uint8Array): Promise<Uint8Array> { return this.turn(this.streams, num, gen, data, true); }

  /** The strings in a value, opened or sealed for the object they stand in. */
  async turnStrings(num: number, gen: number, o: Obj, seal: boolean): Promise<Obj> {
    if (o instanceof Str) return new Str(await this.turn(this.strings, num, gen, o.bytes, seal));
    if (Array.isArray(o)) return Promise.all(o.map((v) => this.turnStrings(num, gen, v, seal)));
    if (isDict(o)) return new Map(await Promise.all([...o].map(async ([k, v]): Promise<[string, Obj]> => [k, await this.turnStrings(num, gen, v, seal)])));
    return o;
  }
}
