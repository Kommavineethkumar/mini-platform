// The dev host's batched storage.kv reads (`getMany`, `getPrefix`) and its conditional batch (`compareExchangeMany`),
// driven over HTTP the way an app drives them.
// What they must match is crates/mini-caps/src/kv.rs: the same limits, messages and key order.
//
//   node --test tools/dev-host/storage.test.mjs
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { startDevHost } from "./server.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { zipSync } = createRequire(join(root, "sdk/js/package.json"))("fflate");

const ALPHA = "test.kv.alpha";
const BETA = "test.kv.beta";
const BARE = "test.kv.bare"; // declares no capability at all

let tmp;
let host;
const tokens = {};

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "mini-dev-host-kv-"));
  const packages = join(tmp, "packages");
  mkdirSync(packages);
  for (const [id, capabilities] of [[ALPHA, [{ id: "storage.kv" }, { id: "host.fs" }]], [BETA, [{ id: "storage.kv" }]], [BARE, []]]) {
    const manifest = { id, version: "1.0.0", name: id, capabilities };
    writeFileSync(join(packages, `${id}.minipkg`), zipSync({ "manifest.json": new TextEncoder().encode(JSON.stringify(manifest)) }));
  }
  host = await startDevHost({ port: 0, packages, workspace: join(tmp, "workspace"), profile: join(tmp, "profile") });
  for (const id of [ALPHA, BETA, BARE]) {
    const r = await fetch(`${host.url}/api/v1/apps/${id}/token`, { method: "POST", headers: { authorization: `Bearer ${host.shellToken}` } });
    tokens[id] = (await r.json()).token;
  }
});

after(async () => {
  await host?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

/** One capability call. `args` is sent as JSON; a string is sent as it stands (for bodies JSON.stringify cannot write). */
async function kv(app, op, args = {}, token = tokens[app]) {
  const r = await fetch(`${host.url}/api/v1/cap/storage.kv/${op}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof args === "string" ? args : JSON.stringify(args),
  });
  return { status: r.status, body: await r.json() };
}

async function ok(app, op, args) {
  const r = await kv(app, op, args);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

async function invalid(app, op, args, message) {
  const r = await kv(app, op, args);
  assert.deepEqual(r, { status: 400, body: { error: { code: "invalid_input", message } } });
}

const set = (app, key, value) => ok(app, "set", { key, value });
const keysOf = (body) => body.entries.map((e) => e.key);

// Keys whose UTF-8 byte order is not their UTF-16 order: U+FF5E sorts before U+1F600 by bytes (EF.. < F0..), after it by
// code units (FF5E > D83D). SQLite orders TEXT by bytes, so that is the order the real host returns.
const ORDERED = ["Z", "a", "é", "\u{FF5E}", "\u{1F600}"];

test("an empty store answers both reads with nothing", async () => {
  assert.deepEqual(await ok(BETA, "getMany", { keys: [] }), { values: {} });
  assert.deepEqual(await ok(BETA, "getMany", { keys: ["nope", "also/nope"] }), { values: {} });
  assert.deepEqual(await ok(BETA, "getPrefix", {}), { entries: [] });
  assert.deepEqual(await ok(BETA, "getPrefix", { prefix: "nope", limit: 10 }), { entries: [] });
});

test("getMany leaves missing keys out and keeps a stored null", async () => {
  await set(ALPHA, "many/a", { n: 1 });
  await set(ALPHA, "many/null", null);
  await set(ALPHA, "many/zero", 0);
  await set(ALPHA, "__proto__", "own");
  const { values } = await ok(ALPHA, "getMany", { keys: ["many/a", "many/missing", "many/null", "many/zero", "many/a", "__proto__"] });
  assert.deepEqual(Object.keys(values).sort(), ["__proto__", "many/a", "many/null", "many/zero"]);
  assert.deepEqual(values["many/a"], { n: 1 });
  assert.equal(values["many/null"], null);
  assert.equal(values["many/zero"], 0);
  assert.equal(Object.getOwnPropertyDescriptor(values, "__proto__")?.value, "own");
  // A read changes nothing.
  assert.deepEqual(await ok(ALPHA, "get", { key: "many/missing" }), { value: null });
});

test("getMany takes at most 500 keys of 1–512 UTF-8 bytes each", async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `k${i}`);
  assert.deepEqual(await ok(ALPHA, "getMany", { keys: many(500) }), { values: {} });
  await invalid(ALPHA, "getMany", { keys: many(501) }, "`keys` may contain at most 500 items");
  await invalid(ALPHA, "getMany", {}, "`keys` must be an array");
  await invalid(ALPHA, "getMany", { keys: "many/a" }, "`keys` must be an array");
  await invalid(ALPHA, "getMany", { keys: { 0: "many/a" } }, "`keys` must be an array");
  await invalid(ALPHA, "getMany", { keys: ["many/a", 7] }, "each key must be a string");
  await invalid(ALPHA, "getMany", { keys: ["many/a", null] }, "each key must be a string");
  await invalid(ALPHA, "getMany", { keys: ["many/a", ""] }, "`key` must be 1–512 bytes");
  // The first bad item decides the message, as in the native loop.
  await invalid(ALPHA, "getMany", { keys: ["", 7] }, "`key` must be 1–512 bytes");
  // Bytes, not UTF-16 units: 171 euro signs are 171 units and 513 bytes.
  await invalid(ALPHA, "getMany", { keys: ["€".repeat(171)] }, "`key` must be 1–512 bytes");
  const longest = `${"€".repeat(170)}ab`;
  assert.equal(Buffer.byteLength(longest), 512);
  await set(ALPHA, longest, "fits");
  assert.deepEqual(await ok(ALPHA, "getMany", { keys: [longest] }), { values: { [longest]: "fits" } });
  // A lone surrogate is not UTF-8 text. JSON.stringify writes it as an escape, which is how it reaches the host.
  await invalid(ALPHA, "getMany", { keys: ["\ud800"] }, "each key must be a string");
});

test("getPrefix returns keys in UTF-8 byte order", async () => {
  assert.notDeepEqual([...ORDERED].sort(), ORDERED, "these keys must sort differently by UTF-16 units");
  for (const key of [...ORDERED].reverse()) await set(BETA, `order/${key}`, key);
  const { entries } = await ok(BETA, "getPrefix", { prefix: "order/" });
  assert.deepEqual(entries, ORDERED.map((key) => ({ key: `order/${key}`, value: key })));
  // A prefix that is itself outside ASCII, and one that no key starts with.
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", { prefix: "order/\u{1F600}" })), ["order/\u{1F600}"]);
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", { prefix: "order/é!" })), []);
  await invalid(BETA, "getPrefix", { prefix: "order/\ud83d" }, "`prefix` must be valid UTF-8 text");
});

test("getPrefix reads the whole store when the prefix is left out or is not a string", async () => {
  await set(BETA, "other", null);
  const all = [...ORDERED.map((key) => `order/${key}`), "other"];
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", {})), all);
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", { prefix: "" })), all);
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", { prefix: null })), all);
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", { prefix: 7 })), all);
  assert.deepEqual(keysOf(await ok(BETA, "getPrefix", [])), all);
  // A stored null is an entry like any other.
  assert.deepEqual((await ok(BETA, "getPrefix", { prefix: "oth" })).entries, [{ key: "other", value: null }]);
});

test("getPrefix returns 500 rows by default and clamps a limit to 1–2000", async () => {
  const bulk = Array.from({ length: 2003 }, (_, i) => `bulk/${String(i).padStart(4, "0")}`);
  for (let i = 0; i < bulk.length; i += 500) {
    const entries = Object.fromEntries(bulk.slice(i, i + 500).map((key, j) => [key, i + j]));
    assert.deepEqual(await ok(ALPHA, "compareExchangeMany", { checks: {}, entries }), { swapped: true });
  }
  const first = (n) => bulk.slice(0, n);
  const read = async (limit) => keysOf(await ok(ALPHA, "getPrefix", { prefix: "bulk/", ...(limit === undefined ? {} : { limit }) }));

  assert.deepEqual(await read(undefined), first(500));
  assert.deepEqual(await read(3), first(3));
  assert.deepEqual(await read(1), first(1));
  assert.deepEqual(await read(0), first(1));
  assert.deepEqual(await read(2000), first(2000));
  assert.deepEqual(await read(2001), first(2000));
  assert.deepEqual(await read(1e9), first(2000));
  // Anything that is not a non-negative integer is read as no limit given, never as an error.
  for (const limit of [-1, 2.5, "3", null, true, [3], { n: 3 }]) assert.deepEqual(await read(limit), first(500), `limit ${JSON.stringify(limit)}`);
  // Neither is a u64 to serde_json (1.0.154, de.rs `parse_number`): past 2^64 it is a float, and so is `-0`.
  assert.deepEqual(await read(1e30), first(500));
  assert.deepEqual(keysOf(await ok(ALPHA, "getPrefix", '{"prefix":"bulk/","limit":-0}')), first(500));
  // The rows that are returned carry their own values.
  const { entries } = await ok(ALPHA, "getPrefix", { prefix: "bulk/", limit: 2 });
  assert.deepEqual(entries, [{ key: "bulk/0000", value: 0 }, { key: "bulk/0001", value: 1 }]);
});

test("each app reads only its own store", async () => {
  await set(ALPHA, "shared/key", "alpha");
  assert.deepEqual(await ok(BETA, "getMany", { keys: ["shared/key", "many/a", "bulk/0000"] }), { values: {} });
  assert.deepEqual(await ok(BETA, "getPrefix", { prefix: "shared/" }), { entries: [] });
  assert.deepEqual(await ok(BETA, "getPrefix", { prefix: "bulk/" }), { entries: [] });
  await set(BETA, "shared/key", "beta");
  assert.deepEqual(await ok(ALPHA, "getMany", { keys: ["shared/key"] }), { values: { "shared/key": "alpha" } });
  assert.deepEqual(await ok(ALPHA, "getPrefix", { prefix: "shared/" }), { entries: [{ key: "shared/key", value: "alpha" }] });
  assert.deepEqual(await ok(BETA, "getPrefix", { prefix: "shared/" }), { entries: [{ key: "shared/key", value: "beta" }] });
});

test("the existing guards still stand in front of both reads", async () => {
  for (const [op, args] of [["getMany", { keys: ["shared/key"] }], ["getPrefix", {}]]) {
    const undeclared = await kv(BARE, op, args);
    assert.equal(undeclared.status, 403, op);
    assert.equal(undeclared.body.error.code, "capability_not_declared", op);
    const shell = await kv(ALPHA, op, args, host.shellToken);
    assert.equal(shell.status, 403, op);
    assert.equal(shell.body.error.code, "forbidden", op);
    const anonymous = await kv(ALPHA, op, args, "");
    assert.equal(anonymous.status, 401, op);
    assert.equal(anonymous.body.error.code, "unauthenticated", op);
    const notJson = await kv(ALPHA, op, "{");
    assert.equal(notJson.status, 400, op);
    assert.equal(notJson.body.error.message, "body is not JSON", op);
  }
});

// ---- compareExchangeMany. Every test keeps to its own `cas/…` prefix, and these tests come last: an earlier one
// asserts the whole of BETA's store.

const MIB = 1024 * 1024;
const WORKSPACE = "local:dev"; // the dev host's only workspace
const absent = { present: false };
const holding = (value) => ({ present: true, value });
const cas = (app, args) => ok(app, "compareExchangeMany", args);
const refused = (app, args, message) => invalid(app, "compareExchangeMany", args, message);
/** The rows under a prefix. ALPHA holds more rows than one read returns, so it is never read whole. */
const rows = async (app, prefix = "") => (await ok(app, "getPrefix", { prefix, limit: 2000 })).entries;
const keysUnder = async (app, prefix) => (await ok(app, "list", { prefix })).keys;

test("compareExchangeMany tells an absent key from a stored null", async () => {
  const [nul, gone, w, made] = ["nul", "gone", "w", "made"].map((name) => `cas/null/${name}`);
  await set(ALPHA, nul, null);
  // A stored null is not absent, and an absent key is not null.
  assert.deepEqual(await cas(ALPHA, { checks: { [nul]: absent }, entries: { [w]: 1 } }), { swapped: false });
  assert.deepEqual(await cas(ALPHA, { checks: { [gone]: holding(null) }, entries: { [w]: 1 } }), { swapped: false });
  assert.deepEqual(await rows(ALPHA, "cas/null/"), [{ key: nul, value: null }]);
  const batch = { checks: { [nul]: holding(null), [gone]: absent }, entries: { [w]: 1, [made]: null }, deleteKeys: [nul] };
  assert.deepEqual(await cas(ALPHA, batch), { swapped: true });
  // `get` answers null for both, so the difference is read through getMany: a deleted key is left out, a null written
  // by the batch is kept.
  assert.deepEqual(await ok(ALPHA, "getMany", { keys: [nul, gone, w, made] }), { values: { [w]: 1, [made]: null } });
  // The same batch again: `nul` is absent now.
  assert.deepEqual(await cas(ALPHA, batch), { swapped: false });
});

test("compareExchangeMany compares a check with the stored value as JSON", async () => {
  const doc = "cas/json/doc";
  const zero = "cas/json/zero";
  await set(ALPHA, doc, { a: 1, b: [1, { c: null }], s: "1" });
  await set(ALPHA, zero, 0);
  const matches = async (key, value) => (await cas(ALPHA, { checks: { [key]: holding(value) } })).swapped;
  assert.equal(await matches(doc, { s: "1", b: [1, { c: null }], a: 1 }), true, "member order does not matter");
  const differing = {
    "array order": { a: 1, b: [{ c: null }, 1], s: "1" },
    "a number for a string": { a: 1, b: [1, { c: null }], s: 1 },
    "a string for a number": { a: "1", b: [1, { c: null }], s: "1" },
    "a member left out": { a: 1, b: [1, { c: null }] },
    "a member added": { a: 1, b: [1, { c: null }], s: "1", t: null },
    "a nested null left out": { a: 1, b: [1, {}], s: "1" },
    "a shorter array": { a: 1, b: [1], s: "1" },
    "null for the whole value": null,
  };
  for (const [why, value] of Object.entries(differing)) assert.equal(await matches(doc, value), false, why);
  assert.equal(await matches(zero, 0), true);
  for (const value of [false, null, "", "0", [], {}, [0]]) assert.equal(await matches(zero, value), false, JSON.stringify(value));
});

test("compareExchangeMany writes nothing when a check after a passing one fails", async () => {
  const [a, b, old, fresh, never] = ["a", "b", "old", "new", "never"].map((name) => `cas/roll/${name}`);
  for (const app of [ALPHA, BETA]) {
    await set(app, a, 1);
    await set(app, b, { x: [1, 2] });
    await set(app, old, "evict me");
  }
  const alpha = await rows(ALPHA, "cas/roll/");
  const beta = await rows(BETA);
  // `a` is checked first and holds; what is expected of `b` decides.
  const batch = (expectedB) => ({ checks: { [a]: holding(1), [b]: holding(expectedB) }, entries: { [a]: 2, [fresh]: true }, deleteKeys: [old] });
  assert.deepEqual(Object.keys(batch(0).checks), [a, b]);
  assert.deepEqual(await cas(ALPHA, batch({ x: [1] })), { swapped: false });
  assert.deepEqual(await rows(ALPHA, "cas/roll/"), alpha);
  assert.deepEqual(await rows(BETA), beta);

  assert.deepEqual(await cas(ALPHA, batch({ x: [1, 2] })), { swapped: true });
  const written = [{ key: a, value: 2 }, { key: b, value: { x: [1, 2] } }, { key: fresh, value: true }];
  assert.deepEqual(await rows(ALPHA, "cas/roll/"), written);
  // Deleting an absent key is not an error; a batch of checks alone, or of nothing, succeeds and writes nothing.
  assert.deepEqual(await cas(ALPHA, { checks: {}, deleteKeys: [never] }), { swapped: true });
  assert.deepEqual(await cas(ALPHA, { checks: { [a]: holding(2) } }), { swapped: true });
  assert.deepEqual(await cas(ALPHA, { checks: {} }), { swapped: true });
  assert.deepEqual(await rows(ALPHA, "cas/roll/"), written);
  // The other app, holding the same keys, saw none of it.
  assert.deepEqual(await rows(BETA), beta);
});

test("compareExchangeMany checks and writes only the calling app's store", async () => {
  const shared = "cas/apps/shared";
  const betaOnly = "cas/apps/beta-only";
  await set(ALPHA, shared, "alpha");
  await set(BETA, shared, "beta");
  await set(BETA, betaOnly, 1);
  const beta = await rows(BETA);
  // BETA's value does not satisfy ALPHA's check, and BETA's key is absent to ALPHA.
  assert.deepEqual(await cas(ALPHA, { checks: { [shared]: holding("beta") }, entries: { [shared]: "taken" } }), { swapped: false });
  assert.deepEqual(await cas(ALPHA, { checks: { [betaOnly]: holding(1) }, deleteKeys: [betaOnly] }), { swapped: false });
  assert.deepEqual(await cas(ALPHA, { checks: { [shared]: holding("alpha"), [betaOnly]: absent }, entries: { [betaOnly]: "alpha's" }, deleteKeys: [shared] }), { swapped: true });
  assert.deepEqual(await rows(ALPHA, "cas/apps/"), [{ key: betaOnly, value: "alpha's" }]);
  assert.deepEqual(await rows(BETA), beta);
});

test("compareExchangeMany refuses another workspace before it reads the batch", async () => {
  const key = "cas/ws/key";
  const message = "storage.kv workspace changed; retry in the original workspace";
  await set(ALPHA, key, 1);
  const batch = { checks: { [key]: holding(1) }, entries: { [key]: 2, "cas/ws/new": true }, deleteKeys: ["cas/ws/key2"] };
  // Present and not this workspace's id, whatever it is: a null is not "left out".
  for (const expectedWorkspace of ["local:other", "", "LOCAL:DEV", `${WORKSPACE} `, null, 7, [WORKSPACE]]) {
    await refused(ALPHA, { ...batch, expectedWorkspace }, message);
  }
  // It is told before a malformed batch is.
  await refused(ALPHA, { expectedWorkspace: "local:other", checks: 7 }, message);
  assert.deepEqual(await rows(ALPHA, "cas/ws/"), [{ key, value: 1 }]);
  // The caller's workspace passes, and so does leaving it out: only the guarded ops require it.
  assert.deepEqual(await cas(ALPHA, { ...batch, expectedWorkspace: WORKSPACE }), { swapped: true });
  assert.deepEqual(await cas(ALPHA, { checks: { [key]: holding(2) }, entries: { [key]: 3 } }), { swapped: true });
  assert.deepEqual(await rows(ALPHA, "cas/ws/"), [{ key, value: 3 }, { key: "cas/ws/new", value: true }]);
});

test("compareExchangeMany refuses a malformed batch and writes none of it", async () => {
  const keep = "cas/bad/keep";
  const w = "cas/bad/w";
  await set(ALPHA, keep, "kept");
  // One defect a request, in a batch that would otherwise write `w` and delete `keep`.
  const sound = { checks: { [keep]: holding("kept") }, entries: { [w]: 1 }, deleteKeys: [keep] };
  const cases = [];
  for (const checks of [undefined, null, [], "x", 7]) cases.push([{ ...sound, checks }, "`checks` must be an object"]);
  for (const entries of [null, [], "x", 7]) cases.push([{ ...sound, entries }, "`entries` must be an object"]);
  for (const deleteKeys of [null, {}, keep, 7]) cases.push([{ ...sound, deleteKeys }, "`deleteKeys` must be an array"]);
  for (const wrapper of [null, [], "x", true, 7]) cases.push([{ ...sound, checks: { [keep]: wrapper } }, "check must be an object"]);
  for (const wrapper of [{}, { value: "kept" }, { present: true }, { present: false, value: null }, { present: "true", value: "kept" }, { present: 1, value: "kept" }, { present: null }]) {
    cases.push([{ ...sound, checks: { [keep]: wrapper } }, "invalid check wrapper"]);
  }
  for (const key of [7, null, [keep], { key: keep }, true]) cases.push([{ ...sound, deleteKeys: [keep, key] }, "each delete key must be a string"]);
  // Bytes, not UTF-16 units, as for the reads. A lone surrogate is not UTF-8 text.
  for (const key of ["", "cas/bad/".padEnd(513, "k"), "€".repeat(171), "cas/bad/\ud800"]) {
    cases.push([{ ...sound, checks: { [key]: absent } }, "`key` must be 1–512 bytes"]);
    cases.push([{ ...sound, entries: { [w]: 1, [key]: 1 } }, "`key` must be 1–512 bytes"]);
    cases.push([{ ...sound, deleteKeys: [keep, key] }, "`key` must be 1–512 bytes"]);
  }
  for (const [args, message] of cases) await refused(ALPHA, args, message);
  // A body that is JSON but no object names no checks.
  await refused(ALPHA, [], "`checks` must be an object");
  await refused(ALPHA, "7", "`checks` must be an object");
  assert.deepEqual(await rows(ALPHA, "cas/bad/"), [{ key: keep, value: "kept" }]);

  // What is sound: a key of exactly 512 bytes in each place, and a wrapper that carries more than it must.
  const [checked, put, cut] = ["c", "p", "d"].map((name) => `${`cas/bad/${name}/`.padEnd(509, "k")}€`);
  for (const key of [checked, put, cut]) assert.equal(Buffer.byteLength(key), 512);
  await set(ALPHA, cut, 0);
  assert.deepEqual(await cas(ALPHA, { checks: { [checked]: absent, [keep]: { present: true, value: "kept", note: "extra" } }, entries: { [put]: 1 }, deleteKeys: [cut] }), { swapped: true });
  assert.deepEqual(await keysUnder(ALPHA, "cas/bad/"), [keep, put].sort());
});

test("compareExchangeMany names at most 500 keys", async () => {
  const names = (kind, n) => Array.from({ length: n }, (_, i) => `cas/count/${kind}/${String(i).padStart(3, "0")}`);
  const batch = (checks, entries, deletes) => ({
    checks: Object.fromEntries(names("check", checks).map((key) => [key, absent])),
    entries: Object.fromEntries(names("put", entries).map((key) => [key, 0])),
    deleteKeys: names("cut", deletes),
  });
  const message = "a conditional batch may name at most 500 keys";
  // The three lists count together.
  await refused(ALPHA, batch(201, 200, 100), message);
  await refused(ALPHA, batch(200, 201, 100), message);
  await refused(ALPHA, batch(200, 200, 101), message);
  await refused(ALPHA, batch(0, 501, 0), message);
  assert.deepEqual(await keysUnder(ALPHA, "cas/count/"), []);
  assert.deepEqual(await cas(ALPHA, batch(200, 200, 100)), { swapped: true });
  assert.deepEqual(await keysUnder(ALPHA, "cas/count/"), names("put", 200));
});

test("compareExchangeMany takes values of at most 1 MiB in a body of at most 4 MiB", async () => {
  const P = "cas/size/";
  const big = "cas/size/big";
  const text = (jsonBytes) => "x".repeat(jsonBytes - 2); // a string's JSON is the string and two quotes
  // A value of exactly 1 MiB is written and can be checked; one byte more is refused in either place.
  await refused(ALPHA, { checks: {}, entries: { [big]: text(MIB + 1) } }, "value is larger than 1 MB");
  await refused(ALPHA, { checks: { [big]: holding(text(MIB + 1)) }, entries: { [`${P}w`]: 1 } }, "value is larger than 1 MB");
  assert.deepEqual(await keysUnder(ALPHA, P), []);
  assert.deepEqual(await cas(ALPHA, { checks: { [big]: absent }, entries: { [big]: text(MIB) } }), { swapped: true });
  assert.deepEqual(await cas(ALPHA, { checks: { [big]: holding(text(MIB)) }, deleteKeys: [big] }), { swapped: true });

  /** Five entries, none over 1 MiB, in a batch whose JSON is exactly `bytes` long. */
  const batchOf = (bytes) => {
    const build = (lengths) => ({ checks: {}, entries: Object.fromEntries(lengths.map((n, i) => [`${P}part/${i}`, "x".repeat(n)])) });
    const room = bytes - Buffer.byteLength(JSON.stringify(build([0, 0, 0, 0, 0])));
    const each = Math.floor(room / 5);
    return build([each, each, each, each, room - 4 * each]);
  };
  const over = batchOf(4 * MIB + 1);
  assert.equal(Buffer.byteLength(JSON.stringify(over)), 4 * MIB + 1);
  assert.ok(Object.values(over.entries).every((value) => value.length + 2 < MIB));
  await refused(ALPHA, over, "a conditional batch may be at most 4 MiB");
  // The whole body counts, a member the op does not read included.
  await refused(ALPHA, { checks: {}, entries: { [`${P}w`]: 1 }, note: "x".repeat(4 * MIB) }, "a conditional batch may be at most 4 MiB");
  assert.deepEqual(await keysUnder(ALPHA, P), []);
  const most = batchOf(4 * MIB);
  assert.deepEqual(await cas(ALPHA, most), { swapped: true });
  assert.deepEqual(await keysUnder(ALPHA, P), Object.keys(most.entries));
  assert.deepEqual(await cas(ALPHA, { checks: {}, deleteKeys: Object.keys(most.entries) }), { swapped: true });
  assert.deepEqual(await keysUnder(ALPHA, P), []);
});

test("compareExchangeMany refuses a key that is written twice, before it compares or writes", async () => {
  const [k, other, old] = ["k", "other", "old"].map((name) => `cas/dup/${name}`);
  await set(ALPHA, k, 1);
  await set(ALPHA, old, "old");
  const before = await rows(ALPHA, "cas/dup/");
  const twice = (key) => `key ${JSON.stringify(key)} is written more than once in a conditional batch`;
  assert.equal(twice(k), 'key "cas/dup/k" is written more than once in a conditional batch');
  // Set and deleted, deleted twice; with checks that hold and other writes that are sound.
  await refused(ALPHA, { checks: { [k]: holding(1) }, entries: { [other]: true, [k]: 2 }, deleteKeys: [old, k] }, twice(k));
  await refused(ALPHA, { checks: { [k]: holding(1) }, entries: { [other]: true }, deleteKeys: [old, k, old] }, twice(old));
  // It is a refusal, not a failed exchange, even when a check would not hold.
  await refused(ALPHA, { checks: { [k]: absent }, deleteKeys: [k, k] }, twice(k));
  assert.deepEqual(await rows(ALPHA, "cas/dup/"), before);
  // A key may be both checked and written.
  assert.deepEqual(await cas(ALPHA, { checks: { [k]: holding(1), [old]: holding("old") }, entries: { [k]: 2 }, deleteKeys: [old] }), { swapped: true });
  assert.deepEqual(await rows(ALPHA, "cas/dup/"), [{ key: k, value: 2 }]);
});

test("concurrent compareExchangeMany callers never lose or split an update", { timeout: 30_000 }, async () => {
  const counter = "cas/race/n";
  const WORKERS = 8;
  const EACH = 5;
  const step = (n) => `cas/race/step/${String(n).padStart(3, "0")}`;
  // Each caller reads the counter, then writes the next count and a row for that step only if the counter is as read.
  const increment = async (worker) => {
    for (;;) {
      const { values } = await ok(ALPHA, "getMany", { keys: [counter] });
      const next = (values[counter] ?? 0) + 1;
      const seen = Object.hasOwn(values, counter) ? holding(values[counter]) : absent;
      const { swapped } = await cas(ALPHA, { checks: { [counter]: seen, [step(next)]: absent }, entries: { [counter]: next, [step(next)]: worker } });
      if (swapped) return;
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, async (_, worker) => {
    for (let i = 0; i < EACH; i += 1) await increment(worker);
  }));
  const total = WORKERS * EACH;
  assert.deepEqual(await ok(ALPHA, "getMany", { keys: [counter] }), { values: { [counter]: total } });
  const steps = await rows(ALPHA, "cas/race/step/");
  assert.deepEqual(steps.map((row) => row.key), Array.from({ length: total }, (_, i) => step(i + 1)));
  for (let worker = 0; worker < WORKERS; worker += 1) assert.equal(steps.filter((row) => row.value === worker).length, EACH, `worker ${worker}`);
});

test("the existing guards still stand in front of compareExchangeMany", async () => {
  const key = "cas/guard/key";
  const batch = { checks: { [key]: absent }, entries: { [key]: "written" }, expectedWorkspace: WORKSPACE };
  const op = "compareExchangeMany";
  // An app that was not granted storage.kv gets no further with the new op than with the old ones, sound batch or not.
  for (const args of [batch, {}, { checks: 7 }]) {
    const undeclared = await kv(BARE, op, args);
    assert.equal(undeclared.status, 403);
    assert.deepEqual(undeclared.body.error, { code: "capability_not_declared", message: `${BARE} did not declare storage.kv` });
  }
  const shell = await kv(ALPHA, op, batch, host.shellToken);
  assert.equal(shell.status, 403);
  assert.equal(shell.body.error.code, "forbidden");
  const anonymous = await kv(ALPHA, op, batch, "");
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.error.code, "unauthenticated");
  const unknown = await kv(ALPHA, op, batch, "app_0000");
  assert.equal(unknown.status, 401);
  const notJson = await kv(ALPHA, op, '{"checks":{}');
  assert.equal(notJson.status, 400);
  assert.equal(notJson.body.error.message, "body is not JSON");
  // None of them wrote to either app that does hold the capability.
  for (const app of [ALPHA, BETA]) assert.deepEqual(await rows(app, "cas/guard/"), []);
  // An op the dev host does not have is still unknown, not routed to the batch.
  const noSuchOp = await kv(ALPHA, "compareExchangeAll", batch);
  assert.equal(noSuchOp.status, 404);
  assert.deepEqual(await rows(ALPHA, "cas/guard/"), []);
});

test("text reads reject malformed UTF-8 rather than substituting characters", async () => {
  const bytes = Buffer.from([0xff, 0xff, 0xff]);
  const text = "\uFEFFDecoded log: \uFFFD\uFFFD\uFFFD";
  writeFileSync(join(tmp, "workspace", "invalid.txt"), bytes);
  writeFileSync(join(tmp, "workspace", "valid.txt"), text);
  async function read(path, extra = {}) {
    const r = await fetch(`${host.url}/api/v1/cap/host.fs/read`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokens[ALPHA]}` },
      body: JSON.stringify({ path, ...extra }),
    });
    return { status: r.status, ...await r.json() };
  }
  assert.equal((await read("valid.txt")).content, text);
  assert.equal((await read("invalid.txt", { encoding: "base64" })).content, bytes.toString("base64"));
  const invalidText = await read("invalid.txt");
  assert.equal(invalidText.status, 400);
  assert.equal(invalidText.error?.code, "invalid_input");
  assert.match(invalidText.error?.message, /not valid UTF-8/);
});
