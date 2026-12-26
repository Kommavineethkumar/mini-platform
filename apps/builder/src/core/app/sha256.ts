// SHA-256 of a text, at once: a content policy names a script by it while the page is being written (lockPage.ts), where Web
// Crypto, which answers later, cannot be waited for. FIPS 180-4; app-real-preview.test.ts holds it against Node's own.

/** The first 32 bits of the fractional part of the `root`-th root of each of the first `count` primes. */
function constants(count: number, root: 2 | 3): number[] {
  const out: number[] = [];
  for (let n = 2; out.length < count; n += 1) {
    let prime = true;
    for (let d = 2; d * d <= n; d += 1) if (n % d === 0) { prime = false; break; }
    if (prime) { const r = root === 2 ? Math.sqrt(n) : Math.cbrt(n); out.push(((r - Math.floor(r)) * 2 ** 32) | 0); }
  }
  return out;
}
const K = constants(64, 3);
const START = constants(8, 2);
const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array((((bytes.length + 8) >> 6) + 1) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29));
  view.setUint32(padded.length - 4, (bytes.length << 3) >>> 0);
  const h = Int32Array.from(START);
  const w = new Int32Array(64);
  // A typed array's items are numbers while the index is inside it, as every one here is.
  const word = (list: Int32Array | readonly number[], i: number) => list[i] ?? 0;
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getInt32(block + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const a = word(w, i - 15), b = word(w, i - 2);
      w[i] = (word(w, i - 16) + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + word(w, i - 7) + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, last = 0] = h;
    for (let i = 0; i < 64; i += 1) {
      const one = (last + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + word(K, i) + word(w, i)) | 0;
      const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g; g = f; f = e; e = (d + one) | 0; d = c; c = b; b = a; a = (one + two) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((x, i) => { h[i] = (word(h, i) + x) | 0; });
  }
  let raw = "";
  for (const x of h) for (const by of [24, 16, 8, 0]) raw += String.fromCharCode((x >>> by) & 255);
  return btoa(raw);
}
