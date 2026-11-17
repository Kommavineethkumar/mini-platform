import test from "node:test";
import assert from "node:assert/strict";
import { ago, isStale, b64u, connectUrl, parseDeviceParam, deriveKeys, isHost, lookup, normalizeRecord, open, parseTarget, seal } from "../public/model.js";

const SECRET = b64u.enc(Uint8Array.from({ length: 32 }, (_, i) => i)); // 0x00..0x1f
const OTHER = b64u.enc(Uint8Array.from({ length: 32 }, (_, i) => 255 - i));
const PLAIN = { name: "Studio Mac", mode: "quick", url: "https://calm-otter-1234.trycloudflare.com", online: true };

// Cross-language vector: crates/mini-host/src/relay/registry.rs asserts the same values.
export const VECTOR = {
  secret: SECRET,
  id: "AUTO",
  iv: b64u.enc(Uint8Array.from({ length: 12 }, (_, i) => i)),
  plain: '{"name":"Test","mode":"named","url":"https://mini.example.com","online":true}',
};

test("deriveKeys is deterministic and id-shaped", async () => {
  const a = await deriveKeys(SECRET), b = await deriveKeys(SECRET), c = await deriveKeys(OTHER);
  assert.match(a.id, /^[a-z2-7]{26}$/);
  assert.equal(a.id, b.id); assert.notEqual(a.id, c.id);
  await assert.rejects(deriveKeys("short"));
});

test("seal/open round-trips; wrong secret, tampering and moved records fail", async () => {
  const s = await seal(SECRET, PLAIN);
  const rec = { v: 1, iv: s.iv, ct: s.ct };
  assert.deepEqual(await open(SECRET, rec), PLAIN);
  assert.equal(await open(OTHER, rec), null);
  const bad = b64u.dec(s.ct); bad[3] ^= 1;
  assert.equal(await open(SECRET, { ...rec, ct: b64u.enc(bad) }), null);
  assert.equal(await open(SECRET, { ...rec, v: 2 }), null);
  // A record sealed for one id cannot be replayed under another secret's id: AAD binds the id.
  const o = await seal(OTHER, PLAIN);
  assert.equal(await open(SECRET, { v: 1, iv: o.iv, ct: o.ct }), null);
  // ciphertext does not contain the plaintext
  assert.ok(!Buffer.from(b64u.dec(s.ct)).toString("latin1").includes("trycloudflare"));
});

test("the cross-language vector", async () => {
  const { id } = await deriveKeys(SECRET);
  const s = await seal(SECRET, JSON.parse(VECTOR.plain), b64u.dec(VECTOR.iv));
  console.log(`VECTOR id=${id} iv=${VECTOR.iv} ct=${s.ct}`);
  assert.equal(s.id, id);
  assert.deepEqual(await open(SECRET, { v: 1, iv: s.iv, ct: s.ct }), JSON.parse(VECTOR.plain));
});

test("isHost mirrors the Rust validator", () => {
  for (const ok of ["mini.example.com", "a-b.c.io"]) assert.ok(isHost(ok), ok);
  for (const bad of ["", "localhost", "a..com", "-a.com", "a-.com", "x/evil.com", "mini.example.com:443", "https://a.com", "a b.com", "a.com/", "é.com"]) assert.ok(!isHost(bad), bad);
});

test("parseTarget accepts what people paste", () => {
  assert.deepEqual(parseTarget(SECRET), { kind: "k", secret: SECRET });
  assert.deepEqual(parseTarget(`https://mini-relay.web.app/#/k/${SECRET}`), { kind: "k", secret: SECRET });
  assert.deepEqual(parseTarget("Mini.Example.com"), { kind: "h", host: "mini.example.com" });
  assert.deepEqual(parseTarget("https://mini.example.com/"), { kind: "h", host: "mini.example.com" });
  assert.deepEqual(parseTarget("https://x-y.trycloudflare.com/#pair=mpair_abc"), { kind: "h", host: "x-y.trycloudflare.com", pair: "mpair_abc" });
  assert.deepEqual(parseTarget("#/h/mini.example.com?n=Home%20Mac"), { kind: "h", host: "mini.example.com", name: "Home Mac" });
  for (const bad of ["", "   ", "http://mini.example.com", "javascript:alert(1)", "https://user:pw@evil.com@mini.example.com", "not a link", "#/k/short", "#/i/abcdefghijklmnopqrstuvwxy2"]) assert.equal(parseTarget(bad), null, bad);
});

test("normalizeRecord rejects hosts the page must never send you to", () => {
  assert.equal(normalizeRecord(PLAIN, 5).host, "calm-otter-1234.trycloudflare.com");
  assert.equal(normalizeRecord(PLAIN, 5).updatedAt, 5);
  assert.equal(normalizeRecord({ ...PLAIN, mode: "named", url: "https://mini.example.com" }).mode, "named");
  const bad = [null, "x", {}, { ...PLAIN, name: "" }, { ...PLAIN, name: "x".repeat(65) }, { ...PLAIN, mode: "other" }, { ...PLAIN, url: "http://a.trycloudflare.com" },
    { ...PLAIN, url: "https://evil.com" }, { ...PLAIN, url: "https://calm.trycloudflare.com/path" }, { ...PLAIN, url: "https://calm.trycloudflare.com:8443" }, { ...PLAIN, url: "javascript:alert(1)" }];
  for (const b of bad) assert.equal(normalizeRecord(b), null, JSON.stringify(b));
});

test("lookup decrypts, sends only the derived id, and never throws", async () => {
  const { id } = await deriveKeys(SECRET);
  const s = await seal(SECRET, PLAIN);
  const body = { owner: "u", v: 1, iv: s.iv, ct: s.ct, updatedAt: 1000 };
  const ok = (b, status = 200) => async () => ({ ok: status < 400, status, json: async () => b });
  const r = await lookup("https://db.example", SECRET, ok(body));
  assert.equal(r.status, "ok"); assert.equal(r.record.name, "Studio Mac"); assert.equal(r.record.updatedAt, 1000);
  assert.equal((await lookup("https://db.example", OTHER, ok(body))).status, "missing"); // wrong link cannot read it
  assert.equal((await lookup("https://db.example", SECRET, ok(null))).status, "missing");
  assert.equal((await lookup("https://db.example", SECRET, ok({ junk: 1 }))).status, "missing");
  assert.equal((await lookup("https://db.example", SECRET, ok({}, 401))).status, "missing");
  assert.deepEqual(await lookup("https://db.example", SECRET, ok({}, 500)), { status: "error", reason: "http-500" });
  assert.deepEqual(await lookup("https://db.example", SECRET, async () => { throw new TypeError("offline"); }), { status: "error", reason: "network" });
  assert.deepEqual(await lookup("", SECRET), { status: "error", reason: "no-registry" });
  assert.equal((await lookup("https://db.example", "../x", ok(body))).status, "missing");
  let seen; await lookup("https://db.example/", SECRET, async (u, o) => { seen = [u, o]; return ok(null)(); });
  assert.equal(seen[0], `https://db.example/i/${id}.json`); assert.equal(seen[1].credentials, "omit");
  assert.ok(!seen[0].includes(SECRET)); // the secret itself never leaves the browser
});

const DEV = "mdev_" + "ab12".repeat(16);

test("connectUrl keeps secrets in the fragment and only targets validated hosts", () => {
  assert.equal(connectUrl("mini.example.com", " mpair_a b "), "https://mini.example.com/#pair=mpair_a%20b");
  assert.equal(connectUrl("mini.example.com", ""), "https://mini.example.com/");
  assert.equal(connectUrl("evil.com/x", "c"), null);
  // a code may carry the way back to this link; a device key reconnects without a code; a code wins over a key
  const ret = `https://mini-relay.web.app/#/k/${SECRET}`;
  assert.equal(connectUrl("mini.example.com", "c1", { ret }), `https://mini.example.com/#pair=c1&return=${encodeURIComponent(ret)}`);
  assert.equal(connectUrl("mini.example.com", "", { device: DEV, ret }), `https://mini.example.com/#device=${DEV}`);
  assert.ok(!connectUrl("mini.example.com", "c1", { device: DEV }).includes("device"));
  assert.equal(connectUrl("mini.example.com", "", { device: "mdev_short" }), "https://mini.example.com/", "a malformed key is never sent");
});

test("parseDeviceParam accepts only a well-formed key on a persistent-link route", () => {
  assert.equal(parseDeviceParam(`#/k/${SECRET}?d=${DEV}`), DEV);
  assert.equal(parseDeviceParam(`#/k/${SECRET}?x=1&d=${DEV}`), DEV);
  for (const bad of ["", "#/", `#/k/${SECRET}`, `#/k/${SECRET}?d=mdev_short`, `#/k/${SECRET}?d=${DEV.toUpperCase()}`, `#/h/mini.example.com?d=${DEV}`, `#/k/short?d=${DEV}`, `#/k/${SECRET}?d=%E0%A4%A`]) assert.equal(parseDeviceParam(bad), null, bad);
});

test("ago", () => {
  const n = 10_000_000;
  assert.equal(ago(n - 5_000, n), "just now");
  assert.equal(ago(n - 5 * 60_000, n), "5 minutes ago");
  assert.equal(ago(n - 60 * 60_000, n), "1 hour ago");
  assert.equal(ago(n - 3 * 86_400_000, n), "3 days ago");
  assert.equal(ago(null, n), "");
});

test("a silent online record is flagged; offline and fresh ones are not", () => {
  const n = 100_000_000;
  assert.equal(isStale({ online: true, updatedAt: n - 5 * 60_000 }, n), false);
  assert.equal(isStale({ online: true, updatedAt: n - 13 * 60_000 }, n), true);
  assert.equal(isStale({ online: false, updatedAt: n - 99 * 60_000 }, n), false);
  assert.equal(isStale({ online: true, updatedAt: null }, n), false);
  assert.equal(isStale(null, n), false);
});
