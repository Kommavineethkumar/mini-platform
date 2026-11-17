// Pure logic for the Relay launcher: link parsing, registry-record validation, lookup, relative time. No DOM here, so node:test covers it.

/** A persistent link carries one 256-bit secret (base64url, 43 chars). Everything else is derived from it, so the registry
 *  only ever holds ciphertext: the id it is filed under and the key that opens it exist only in the link and on the host. */
export const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
export const ID_RE = /^[a-z2-7]{26}$/;
const te = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export const b64u = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  dec: (text) => Uint8Array.from(atob(String(text).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
};
function base32(bytes) {
  const A = "abcdefghijklmnopqrstuvwxyz234567"; let bits = 0, value = 0, out = "";
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  return bits ? out + A[(value << (5 - bits)) & 31] : out;
}

/** id = base32(SHA-256("mini-relay/v1/id" || secret)[0..16]); key = HKDF-SHA256(secret, info "mini-relay/v1/enc") as AES-256-GCM. */
export async function deriveKeys(secretB64) {
  if (!SECRET_RE.test(secretB64)) throw new Error("bad secret");
  const secret = b64u.dec(secretB64);
  const digest = new Uint8Array(await subtle().digest("SHA-256", new Uint8Array([...te.encode("mini-relay/v1/id"), ...secret])));
  const ikm = await subtle().importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const key = await subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: te.encode("mini-relay/v1/enc") }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { id: base32(digest.slice(0, 16)), key };
}

/** The reference sealing used by tests; the host does the same in Rust (relay/registry.rs) and the two are cross-checked. */
export async function seal(secretB64, plain, iv = globalThis.crypto.getRandomValues(new Uint8Array(12))) {
  const { id, key } = await deriveKeys(secretB64);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: te.encode(`mini-relay/v1/${id}`) }, key, te.encode(JSON.stringify(plain)));
  return { id, iv: b64u.enc(iv), ct: b64u.enc(ct) };
}

/** null when the record was not sealed under this secret (wrong link, tampered, or moved between ids). */
export async function open(secretB64, record) {
  try {
    const { id, key } = await deriveKeys(secretB64);
    if (!record || record.v !== 1 || typeof record.iv !== "string" || typeof record.ct !== "string") return null;
    const plain = await subtle().decrypt({ name: "AES-GCM", iv: b64u.dec(record.iv), additionalData: te.encode(`mini-relay/v1/${id}`) }, key, b64u.dec(record.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { return null; }
}
export const QUICK_SUFFIX = ".trycloudflare.com";

/** Same rules as Config::validate in crates/mini-host/src/relay/config.rs: dotted LDH labels, no scheme, port or path. */
export function isHost(value) {
  const h = String(value || "");
  return h.length <= 253 && h.includes(".") && h.split(".").every((l) => l.length > 0 && l.length <= 63 && !l.startsWith("-") && !l.endsWith("-") && /^[a-z0-9-]+$/.test(l));
}

/** A registry/link host is only ever used as https://host: never a path, port, credential or another scheme. */
export function originOf(host) {
  return isHost(host) ? `https://${host}` : null;
}

/** Accepts what people actually paste: a relay link, a bare id, a hostname, or the tunnel's own pairing link. */
export function parseTarget(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
    if (SECRET_RE.test(raw)) return { kind: "k", secret: raw };
  let m = raw.match(/#\/k\/([A-Za-z0-9_-]{43})(?:[/?].*)?$/);
  if (m) return { kind: "k", secret: m[1] };
  m = raw.match(/#\/h\/([A-Za-z0-9.-]+)(?:\?n=([^&]*))?$/);
  if (m && isHost(m[1].toLowerCase())) return { kind: "h", host: m[1].toLowerCase(), name: m[2] ? safeDecode(m[2]) : undefined };
  const lower = raw.toLowerCase();
  const bare = lower.replace(/^https:\/\//, "").replace(/\/+$/, "");
  if (isHost(bare)) return { kind: "h", host: bare };
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && !u.username && !u.password && !u.port && isHost(u.hostname.toLowerCase())) {
      const pair = new URLSearchParams(u.hash.slice(1)).get("pair") || undefined;
      return { kind: "h", host: u.hostname.toLowerCase(), pair };
    }
  } catch { /* not a URL */ }
  return null;
}

function safeDecode(s) { try { return decodeURIComponent(s).slice(0, 64); } catch { return undefined; } }

/** Even decrypted, a record is untrusted (whoever holds a link's secret wrote it): check its shape and that Quick hosts are Cloudflare's. */
export function normalizeRecord(raw, updatedAt = null) {
  if (!raw || typeof raw !== "object") return null;
  const { name, mode, url, online } = raw;
  if (typeof name !== "string" || !name.trim() || name.length > 64) return null;
  if (mode !== "quick" && mode !== "named") return null;
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  const host = url.slice(8);
  if (!isHost(host) || url.length > 300) return null;
  if (mode === "quick" && !host.endsWith(QUICK_SUFFIX)) return null;
  return { name: name.trim(), mode, host, url, online: online === true, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
}

/** status: ok | missing | error. Never throws. `secret` is the link's secret; only its derived id is sent to the registry. */
export async function lookup(registry, secret, fetchImpl = fetch, timeoutMs = 8000) {
  if (!registry) return { status: "error", reason: "no-registry" };
  let id;
  try { ({ id } = await deriveKeys(secret)); } catch { return { status: "missing" }; }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${registry.replace(/\/+$/, "")}/i/${id}.json`, { signal: ctl.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (res.status === 401 || res.status === 403) return { status: "missing" };
    if (!res.ok) return { status: "error", reason: `http-${res.status}` };
    const body = await res.json();
    if (body === null) return { status: "missing" };
    const plain = await open(secret, body);
    const record = plain && normalizeRecord(plain, Number.isFinite(body.updatedAt) ? body.updatedAt : null);
    return record ? { status: "ok", record } : { status: "missing" };
  } catch (e) {
    return { status: "error", reason: e && e.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

/** The host refreshes an online record every 5 minutes; silence for over 12 means it quit or crashed without saying so. */
export const STALE_MS = 12 * 60_000;
export function isStale(rec, now = Date.now()) {
  return !!rec && rec.online === true && Number.isFinite(rec.updatedAt) && now - rec.updatedAt > STALE_MS;
}

export function ago(then, now = Date.now()) {
  if (!Number.isFinite(then)) return "";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 45) return "just now";
  const units = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, n] of units) if (s >= n * (u === "minute" ? 0.75 : 1)) { const v = Math.max(1, Math.round(s / n)); return `${v} ${u}${v === 1 ? "" : "s"} ago`; }
  return "just now";
}

/** A remembered-device key as the host issues it: "mdev_" + 64 hex. Anything else is ignored. */
export const DEVICE_RE = /^mdev_[0-9a-f]{64}$/;

/** The pair page hands a remembered-device key back as `#/k/<secret>?d=<key>`; nothing else is accepted from the URL. */
export function parseDeviceParam(hash) {
  const m = String(hash || "").match(/^#\/k\/[A-Za-z0-9_-]{43}\?(?:.*&)?d=([^&]*)/);
  if (!m) return null;
  try { const d = decodeURIComponent(m[1]); return DEVICE_RE.test(d) ? d : null; } catch { return null; }
}

/** The destination for Connect: the computer's own origin. Secrets travel only in the URL fragment, never to a server.
 *  code   -> #pair=<code> (+ &return=<this link> so the pair page can offer to remember the device)
 *  device -> #device=<key>  (reconnect without a code)           neither -> the bare origin */
export function connectUrl(host, code, { device, ret } = {}) {
  const origin = originOf(host);
  if (!origin) return null;
  const c = String(code || "").trim();
  if (c) return `${origin}/#pair=${encodeURIComponent(c)}${ret ? `&return=${encodeURIComponent(ret)}` : ""}`;
  if (device && DEVICE_RE.test(device)) return `${origin}/#device=${device}`;
  return `${origin}/`;
}
