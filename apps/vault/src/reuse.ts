// The reused-password marker. Mini never hands a saved password back to an app (the `vault` capability answers with
// names, sites and usernames only), so Vault cannot compare what is already stored. What it can do is remember, while
// it is open, a fingerprint of each password it has just sent to the vault (typed into the form or imported from a
// file) and mark the logins whose fingerprints match.
//
// A fingerprint is SHA-256 over a random salt made for this session and the password. The salt and the fingerprints
// live in memory only: they are never stored, logged or sent anywhere, and the password itself is not kept.
// SHA-256 is written out here because `crypto.subtle` is not promised inside the app's sandboxed frame.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

// Typed arrays never hold a hole, so an index read inside the bounds is a number.
const at = (words: Uint32Array, i: number) => words[i] as number;

export function sha256Hex(data: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(padded.length - 4, (data.length << 3) >>> 0);
  const w = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(block + t * 4);
    for (let t = 16; t < 64; t++) {
      const x = at(w, t - 15), y = at(w, t - 2);
      w[t] = (at(w, t - 16) + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + at(w, t - 7) + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) >>> 0;
    }
    let a = at(h, 0), b = at(h, 1), c = at(h, 2), d = at(h, 3), e = at(h, 4), f = at(h, 5), g = at(h, 6), hh = at(h, 7);
    for (let t = 0; t < 64; t++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + at(K, t) + at(w, t)) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((value, k) => { h[k] = at(h, k) + value; });
  }
  let hex = "";
  for (const word of h) hex += word.toString(16).padStart(8, "0");
  return hex;
}

export interface ReuseTracker {
  /** Remember the fingerprint of a password just saved for this item. An empty password is not noted. */
  note(id: string, password: string): void;
  forget(id: string): void;
  /**
   * Compare with the list as Mini now has it. A login changed since its fingerprint was taken may hold another password
   * (changed in Settings, by the Browser, or in another Vault view), so its fingerprint is dropped rather than trusted.
   */
  settle(items: { id: string; updatedAt?: number }[]): void;
  /** For each of `liveIds` that shares a password with another of them: the ids it shares it with. */
  groups(liveIds: Iterable<string>): Map<string, string[]>;
  /** The salted fingerprint kept for an item, for tests. Never the password. */
  fingerprintOf(id: string): string | undefined;
}

export function createReuseTracker(salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): ReuseTracker {
  const prints = new Map<string, string>();
  const changedAt = new Map<string, number | undefined>(); // as the list first showed it after the fingerprint was taken
  const print = (password: string) => {
    const text = new TextEncoder().encode(password);
    const bytes = new Uint8Array(salt.length + text.length);
    bytes.set(salt);
    bytes.set(text, salt.length);
    const hex = sha256Hex(bytes);
    bytes.fill(0);
    text.fill(0);
    return hex;
  };
  return {
    note(id, password) { if (password) { prints.set(id, print(password)); changedAt.delete(id); } },
    forget(id) { prints.delete(id); changedAt.delete(id); },
    settle(items) {
      for (const { id, updatedAt } of items) {
        if (!prints.has(id)) continue;
        if (!changedAt.has(id)) changedAt.set(id, updatedAt);
        else if (changedAt.get(id) !== updatedAt) { prints.delete(id); changedAt.delete(id); }
      }
    },
    groups(liveIds) {
      const byPrint = new Map<string, string[]>();
      for (const id of liveIds) {
        const p = prints.get(id);
        if (!p) continue;
        const ids = byPrint.get(p);
        if (ids) ids.push(id); else byPrint.set(p, [id]);
      }
      const out = new Map<string, string[]>();
      for (const ids of byPrint.values()) if (ids.length > 1) for (const id of ids) out.set(id, ids.filter(other => other !== id));
      return out;
    },
    fingerprintOf: id => prints.get(id),
  };
}
