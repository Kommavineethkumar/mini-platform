// SPIKE ONLY. Self-test for mux.mjs: browser -> muxClient == (counting, throttling, killable pass-through) ==> muxServer -> origin.
// Run: node mux.selftest.mjs   (prints `ok <name>` / `FAIL <name>: <detail>`; exit code 1 on any failure)
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { startMuxClient, startMuxServer } from "./mux.mjs";

const HOST = "mini-spike.trycloudflare.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const until = async (what, fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(50); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

// --- certificate ------------------------------------------------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), "mux-selftest-"));
writeFileSync(join(dir, "o.cnf"), `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=${HOST}\n[v3]\nsubjectAltName=DNS:${HOST}\n`);
execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-config", join(dir, "o.cnf")], { stdio: "ignore" });
const key = readFileSync(join(dir, "k.pem"), "utf8"), cert = readFileSync(join(dir, "c.pem"), "utf8");
rmSync(dir, { recursive: true, force: true });

// --- origin ------------------------------------------------------------------------------------------------------------
const BIG = randomBytes(5 * 1024 * 1024), BIG_SHA = sha(BIG);
const ASSET = Buffer.from("function repeated(){return 'lorem ipsum dolor sit amet';}\n".repeat(4000)).subarray(0, 200000);
const origin = { seenHost: null, reqRaw: 0, n: 0, wsClosedByPeer: false, wsSocketClosed: false, assetHits: 0 };
const oserver = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/json") {
    origin.seenHost = req.headers.host; origin.reqRaw = `GET ${req.url} HTTP/1.1\r\n`.length + req.rawHeaders.reduce((n, s, i) => n + s.length + (i % 2 ? 2 : 2), 0) + 2;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ ok: true, host: req.headers.host, n: origin.n++ }));
  }
  if (u.pathname === "/big") { res.writeHead(200, { "content-type": "application/octet-stream", "x-sha256": BIG_SHA, "cache-control": "no-store" }); return res.end(BIG); }
  if (u.pathname === "/asset.js") { origin.assetHits++; res.writeHead(200, { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable" }); return res.end(ASSET); }
  if (u.pathname === "/sse") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const max = +(u.searchParams.get("n") ?? 5); let i = 0;
    const t = setInterval(() => { res.write(`data: ${i}\n\n`); if (++i >= max) { clearInterval(t); res.end(); } }, 100);
    res.on("close", () => clearInterval(t)); return;
  }
  if (u.pathname === "/echo" && req.method === "POST") { const ch = []; req.on("data", (c) => ch.push(c)); req.on("end", () => res.end(Buffer.concat(ch))); return; }
  res.writeHead(404); res.end("nope");
});
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** Parse as many complete WebSocket frames as `buf` holds. Returns { frames:[{op,payload}], rest }. */
function wsParse(buf) {
  const frames = [];
  for (;;) {
    if (buf.length < 2) break;
    let len = buf[1] & 0x7f, off = 2;
    if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
    const masked = !!(buf[1] & 0x80); if (masked) off += 4;
    if (buf.length < off + len) break;
    const payload = Buffer.from(buf.subarray(off, off + len));
    if (masked) { const m = buf.subarray(off - 4, off); for (let i = 0; i < len; i++) payload[i] ^= m[i & 3]; }
    frames.push({ op: buf[0] & 0x0f, payload }); buf = buf.subarray(off + len);
  }
  return { frames, rest: buf };
}
function wsFrame(op, payload, mask) {
  const n = payload.length, h = n < 126 ? Buffer.from([0x80 | op, n | (mask ? 0x80 : 0)]) : n < 65536 ? Buffer.from([0x80 | op, 126 | (mask ? 0x80 : 0), n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127 | (mask ? 0x80 : 0); b.writeBigUInt64BE(BigInt(n), 2); return b; })();
  if (!mask) return Buffer.concat([h, payload]);
  const m = randomBytes(4), p = Buffer.from(payload); for (let i = 0; i < n; i++) p[i] ^= m[i & 3];
  return Buffer.concat([h, m, p]);
}
oserver.on("upgrade", (req, sock) => {
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(req.headers["sec-websocket-key"] + WS_GUID).digest("base64")}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  sock.on("data", (c) => {
    const r = wsParse(Buffer.concat([buf, c])); buf = r.rest;
    for (const f of r.frames) {
      if (f.op === 8) { origin.wsClosedByPeer = true; sock.write(wsFrame(8, f.payload, false)); sock.end(); }
      else if (f.op === 1 || f.op === 2) sock.write(wsFrame(f.op, f.payload, false));
    }
  });
  sock.on("error", () => {}); sock.on("close", () => { origin.wsSocketClosed = true; });
});
await new Promise((ok) => oserver.listen(0, "127.0.0.1", ok));

// --- pass-through between muxClient and muxServer: counts, throttles, refuses, can be killed -------------------------------
function passthrough(targetPort) {
  const st = { conns: 0, up: 0, down: 0, rate: null, refuse: false, socks: new Set() };
  const srv = net.createServer((c) => {
    if (st.refuse) return c.destroy();
    st.conns++;
    const u = net.connect(targetPort, "127.0.0.1"); st.socks.add(c); st.socks.add(u);
    c.on("data", (b) => { st.up += b.length; u.write(b); });
    u.on("data", (b) => { st.down += b.length; c.write(b); if (st.rate) { u.pause(); setTimeout(() => u.resume(), (b.length / st.rate) * 1000); } });
    for (const [a, b] of [[c, u], [u, c]]) { a.on("error", () => b.destroy()); a.on("close", () => { b.destroy(); st.socks.delete(a); }); }
  });
  st.kill = () => { for (const s of st.socks) s.destroy(); };
  st.listen = () => new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv.address().port)));
  st.close = () => new Promise((ok) => { st.kill(); srv.close(() => ok()); });
  return st;
}

const ms = await startMuxServer({ target: { port: oserver.address().port }, key, cert });
const pt = passthrough(ms.port), ptPort = await pt.listen();
const mc = await startMuxClient({ remote: { port: ptPort }, key, cert });
await until("first connect", () => mc.stats().connects === 1);

// --- browser stand-in -----------------------------------------------------------------------------------------------
const request = (method, path, { body, headers = {} } = {}) => new Promise((ok, no) => {
  const r = https.request({ host: "127.0.0.1", port: mc.port, servername: HOST, method, path, headers: { host: HOST, ...headers }, rejectUnauthorized: false, agent: false }, (res) => {
    const ch = []; res.on("data", (c) => ch.push(c));
    res.on("end", () => ok({ status: res.statusCode, headers: res.headers, rawHeaders: res.rawHeaders, body: Buffer.concat(ch), t: Date.now() }));
    res.on("error", no); res.on("aborted", () => no(new Error("aborted")));
  });
  r.on("error", no); r.end(body);
});

let failed = false;
async function check(name, fn) {
  try { const extra = await Promise.race([fn(), sleep(30000).then(() => { throw new Error("check timed out"); })]); console.log(`ok ${name}${extra ? ` (${extra})` : ""}`); }
  catch (e) { failed = true; console.log(`FAIL ${name}: ${e.message}`); }
}

await check("1 GET /json keeps Host", async () => {
  const r = await request("GET", "/json");
  assert(r.status === 200, `status ${r.status}`);
  assert(JSON.parse(r.body).host === HOST && origin.seenHost === HOST, `origin saw host ${origin.seenHost}`);
});

await check("2 POST /echo 300 KB round-trips", async () => {
  const body = randomBytes(300 * 1024);
  const r = await request("POST", "/echo", { body, headers: { "content-type": "application/octet-stream" } });
  assert(r.status === 200 && Buffer.compare(r.body, body) === 0, `status ${r.status}, ${r.body.length} bytes back`);
});

await check("3 SSE arrives chunk by chunk", () => new Promise((ok, no) => {
  const t = []; let seen = "";
  https.request({ host: "127.0.0.1", port: mc.port, servername: HOST, path: "/sse", headers: { host: HOST }, rejectUnauthorized: false, agent: false }, (res) => {
    res.on("data", (c) => { seen += c; for (let i = 0; i < c.toString().split("\n\n").length - 1; i++) t.push(Date.now()); });
    res.on("end", () => { try { assert(t.length === 5, `${t.length} events, got ${JSON.stringify(seen)}`); assert(t[4] - t[0] >= 250, `spread only ${t[4] - t[0]} ms`); ok(`spread ${t[4] - t[0]} ms`); } catch (e) { no(e); } });
    res.on("error", no);
  }).on("error", no).end();
}));

await check("4 WebSocket echo + clean close", () => new Promise((ok, no) => {
  const sock = tls.connect({ host: "127.0.0.1", port: mc.port, servername: HOST, rejectUnauthorized: false });
  const wsKey = randomBytes(16).toString("base64"); let buf = Buffer.alloc(0), upgraded = false;
  const msgs = ["hello", "x".repeat(1000), "y".repeat(70000)], got = []; let closeSeen = false;
  const fail = (e) => { sock.destroy(); no(e); };
  sock.on("error", fail);
  sock.on("secureConnect", () => sock.write(`GET /ws HTTP/1.1\r\nHost: ${HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`));
  sock.on("data", (c) => {
    buf = Buffer.concat([buf, c]);
    if (!upgraded) {
      const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
      const head = buf.subarray(0, i).toString(); buf = buf.subarray(i + 4);
      if (!/^HTTP\/1.1 101/.test(head)) return fail(new Error(`handshake: ${head.split("\r\n")[0]}`));
      if (!head.includes(createHash("sha1").update(wsKey + WS_GUID).digest("base64"))) return fail(new Error("bad accept key"));
      upgraded = true; for (const m of msgs) sock.write(wsFrame(1, Buffer.from(m), true));
    }
    const r = wsParse(buf); buf = r.rest;
    for (const f of r.frames) {
      if (f.op === 1) { got.push(f.payload.toString()); if (got.length === msgs.length) sock.write(wsFrame(8, Buffer.from([0x03, 0xe8]), true)); }
      else if (f.op === 8) { closeSeen = true; sock.end(); }
    }
  });
  sock.on("close", async () => {
    try {
      assert(got.length === msgs.length && got.every((g, i) => g === msgs[i]), `echoed ${got.length}/${msgs.length} correctly`);
      assert(closeSeen, "no close frame echoed back");
      await until("origin to see the close", () => origin.wsClosedByPeer && origin.wsSocketClosed, 2000);
      ok();
    } catch (e) { no(e); }
  });
}));

await check("5 exactly one connection crossed the pass-through", () => { assert(pt.conns === 1, `${pt.conns} connections`); return `connects=${mc.stats().connects}`; });

await check("6 fairness: small request overtakes a 5 MB download", async () => {
  pt.rate = 2 * 1024 * 1024;
  const t0 = Date.now(), big = request("GET", "/big");
  await sleep(400);
  const small = await request("GET", "/json"), tSmall = small.t - t0;
  const b = await big, tBig = b.t - t0;
  pt.rate = null;
  assert(small.status === 200, `small status ${small.status}`);
  assert(sha(b.body) === BIG_SHA && b.headers["x-sha256"] === BIG_SHA, "big body hash mismatch");
  assert(tSmall < tBig - 800 && tSmall < 1500, `small ${tSmall} ms vs big ${tBig} ms`);
  return `small ${tSmall} ms, big ${tBig} ms`;
});

await check("7 compression: 50 sequential GET /json", async () => {
  const browser = { // headers of a typical browser API call (the part compression is supposed to make free)
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    accept: "application/json, text/plain, */*", "accept-language": "en-US,en;q=0.9", "accept-encoding": "gzip, deflate, br, zstd",
    cookie: "session=0123456789abcdef0123456789abcdef; theme=dark", referer: `https://${HOST}/app/`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty",
  };
  await request("GET", "/json", { headers: browser }); // settle anything left from the previous check
  const u0 = pt.up, d0 = pt.down; let reqRaw = 0, resRaw = 0;
  for (let i = 0; i < 50; i++) { const r = await request("GET", "/json", { headers: browser }); reqRaw += origin.reqRaw; resRaw += r.rawHeaders.join("\r\n").length + r.rawHeaders.length * 2 + 4 + r.body.length; }
  const up = (pt.up - u0) / 50, down = (pt.down - d0) / 50;
  assert(up < 200 && down < 200, `${up.toFixed(0)} up / ${down.toFixed(0)} down bytes per request`);
  assert(up < reqRaw / 50 / 2 && down < resRaw / 50 / 2, `not clearly below raw: ${up.toFixed(0)}/${down.toFixed(0)} vs ${(reqRaw / 50).toFixed(0)}/${(resRaw / 50).toFixed(0)}`);
  return `${up.toFixed(1)} bytes/request up, ${down.toFixed(1)} down, on the wire incl. TLS; raw HTTP would be ~${(reqRaw / 50).toFixed(0)} up / ~${(resRaw / 50).toFixed(0)} down`;
});

await check("8 cache: second /asset.js is served locally", async () => {
  const a = await request("GET", "/asset.js");
  assert(a.status === 200 && a.body.equals(ASSET), "first fetch wrong");
  const s0 = mc.stats(), u0 = pt.up, d0 = pt.down;
  const b = await request("GET", "/asset.js"), s1 = mc.stats();
  assert(b.body.equals(a.body) && b.headers["cache-control"] === a.headers["cache-control"], "second body/headers differ");
  assert(s1.cacheHits === s0.cacheHits + 1 && s1.streams === s0.streams, `cacheHits ${s0.cacheHits}->${s1.cacheHits}, streams ${s0.streams}->${s1.streams}`);
  assert(pt.up - u0 <= 100 && pt.down - d0 <= 100 && origin.assetHits === 1, `wire moved ${pt.up - u0}/${pt.down - d0}, origin hits ${origin.assetHits}`); // <=100: tolerates one keep-alive ping
  return `cacheBytes=${s1.cacheBytes}, wire moved ${pt.up - u0}/${pt.down - d0}`;
});

await check("9 reconnect after kill() during SSE", async () => {
  const c0 = mc.stats().connects;
  const ended = await new Promise((ok, no) => {
    https.request({ host: "127.0.0.1", port: mc.port, servername: HOST, path: "/sse?n=100", headers: { host: HOST }, rejectUnauthorized: false, agent: false }, (res) => {
      res.once("data", () => pt.kill());
      const done = (how) => ok(how);
      res.on("end", () => done("end")); res.on("close", () => done("close")); res.on("error", () => done("error")); res.on("aborted", () => done("aborted"));
    }).on("error", () => ok("error")).end();
    setTimeout(() => no(new Error("SSE response did not end after kill()")), 4000);
  });
  await until("connects to reach 2", () => mc.stats().connects === c0 + 1, 5000);
  const r = await request("GET", "/json");
  assert(r.status === 200, `status ${r.status}`);
  return `SSE ended via ${ended}`;
});

await check("10 request during a 1 s outage still succeeds", async () => {
  const c0 = mc.stats().connects;
  pt.refuse = true; pt.kill();
  await sleep(200);
  const t0 = Date.now(), p = request("GET", "/json");
  setTimeout(() => { pt.refuse = false; }, 1000);
  const r = await p, dt = Date.now() - t0;
  assert(r.status === 200, `status ${r.status}`);
  assert(dt >= 700, `answered after only ${dt} ms, outage was not real`);
  assert(mc.stats().connects === c0 + 1, `connects ${c0} -> ${mc.stats().connects}`);
  return `waited ${dt} ms`;
});

await mc.close(); await ms.close(); await pt.close();
oserver.closeAllConnections(); await new Promise((ok) => oserver.close(ok));
if (failed) process.exitCode = 1;
