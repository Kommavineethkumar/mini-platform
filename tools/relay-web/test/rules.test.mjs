// Runs against the Realtime Database emulator (npm run test:rules). Unsigned JWTs are accepted by the emulator.
import assert from "node:assert/strict";
const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9057";
const ns = "demo-mini-relay-default-rtdb";
const jwt = (uid) => { const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"); return `${b({ alg: "none", typ: "JWT" })}.${b({ uid, user_id: uid, sub: uid, iat: 1, exp: 9999999999, firebase: { sign_in_provider: "anonymous" } })}.`; };
const call = async (method, path, { uid, body } = {}) => {
  const q = new URLSearchParams({ ns, ...(uid ? { auth: jwt(uid) } : {}) });
  const res = await fetch(`http://${host}/${path.replace(/^\//, "")}.json?${q}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const ID = "abcdefghijklmnopqrstuvwxy2", ID2 = "bbcdefghijklmnopqrstuvwxy2";
const CT = "ZbI-qDCN9I0x-UVaTFSUty7OMsnev5-xoqlX4uOiVoj-cP1kbOn8jOkBzLmkR672ZDejOIprSSlUwIY6NOE6XxOm";
const doc = (uid, over = {}) => ({ owner: uid, v: 1, iv: "AAECAwQFBgcICQoL", ct: CT, updatedAt: { ".sv": "timestamp" }, ...over });
let n = 0; const check = (name, ok) => { n++; console.log(`${ok ? "ok" : "FAIL"} ${name}`); assert.ok(ok, name); };
const denied = async (...calls) => (await Promise.all(calls)).every((r) => r.status === 401);

check("anonymous user creates own sealed record", (await call("PUT", `/i/${ID}`, { uid: "alice", body: doc("alice") })).status === 200);
check("anyone can read one record by id without auth", (await call("GET", `/i/${ID}`)).json?.ct === CT);
check("nobody can list /i", (await call("GET", `/i`)).status === 401);
check("nobody can read the root", (await call("GET", ``, { uid: "alice" })).status === 401);
check("unauthenticated write denied", (await call("PUT", `/i/${ID2}`, { body: doc("alice") })).status === 401);
check("other user cannot overwrite or delete", await denied(call("PUT", `/i/${ID}`, { uid: "mallory", body: doc("mallory", { ct: CT.slice(0, 40) }) }), call("DELETE", `/i/${ID}`, { uid: "mallory" })));
check("owner can rewrite (new address, same id)", (await call("PUT", `/i/${ID}`, { uid: "alice", body: doc("alice", { iv: "BAECAwQFBgcICQoL" }) })).status === 200);
check("owner cannot hand it to someone else", (await call("PUT", `/i/${ID}`, { uid: "alice", body: doc("mallory") })).status === 401);
check("plaintext fields are rejected: only ciphertext may be stored", await denied(
  call("PUT", `/i/${ID2}`, { uid: "alice", body: { ...doc("alice"), url: "https://x.trycloudflare.com" } }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: { ...doc("alice"), name: "Studio Mac" } }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { ct: "https://x.trycloudflare.com" }) })));
check("rejects malformed iv, short/oversized/invalid ct, wrong version", await denied(
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { iv: "short" }) }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { ct: "abc" }) }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { ct: "A".repeat(1025) }) }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { ct: "not valid base64url!!!!!!!!!" }) }),
  call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { v: 2 }) })));
check("rejects stale client timestamps", (await call("PUT", `/i/${ID2}`, { uid: "alice", body: doc("alice", { updatedAt: 5 }) })).status === 401);
check("rejects ids that are not 26 base32 chars", (await call("PUT", `/i/short`, { uid: "alice", body: doc("alice") })).status === 401);
check("owner can delete", (await call("DELETE", `/i/${ID}`, { uid: "alice" })).status === 200);
console.log(`${n} rule checks passed`);
