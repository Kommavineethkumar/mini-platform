// SPIKE ONLY. Self-test for link.mjs and edge.mjs: `node link-edge.selftest.mjs`. Prints `ok <name>` / `FAIL <name>: <detail>`.
import { createHash } from "node:crypto";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import { connect as netConnect } from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";
import { selfSigned, startEdge } from "./edge.mjs";
import { startLink } from "./link.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BIG = Buffer.from("The quick brown fox jumps over the lazy dog. ".repeat(Math.ceil(2097152 / 45))).subarray(0, 2097152);
const HOST = "origin.test";
const cleanups = [];

// ---- origin ----
const origin = http.createServer((req, res) => {
  res.setHeader("x-seen-host", req.headers.host ?? "");
  if (req.url === "/big") { res.writeHead(200, { "content-type": "text/plain", "content-length": BIG.length }); res.end(BIG); }
  else if (req.url === "/small") { res.writeHead(200, { "content-type": "text/plain" }); res.end("hi"); }
  else if (req.url === "/sse") {
    res.writeHead(200, { "content-type": "text/event-stream" }); res.flushHeaders();
    let n = 0; const t = setInterval(() => { res.write(`data: ${++n}\n\n`); if (n === 5) { clearInterval(t); res.end(); } }, 100);
    res.on("close", () => clearInterval(t));
  } else if (req.url === "/echo" && req.method === "POST") { res.writeHead(200, { "content-type": "application/octet-stream" }); req.pipe(res); }
  else { res.writeHead(404); res.end(); }
});
origin.on("upgrade", (req, socket) => {
  const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      const masked = !!(buf[1] & 0x80), need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      const mask = masked ? buf.subarray(off, off + 4) : null, p = Buffer.from(buf.subarray(off + (masked ? 4 : 0), need));
      if (mask) for (let i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
      const op = buf[0] & 0x0f; buf = buf.subarray(need);
      if (op === 8) { socket.end(Buffer.from([0x88, 0])); return; }
      socket.write(Buffer.concat([Buffer.from([0x80 | op, p.length]), p]));
    }
  });
  socket.on("error", () => {});
});
await new Promise((ok) => origin.listen(0, "127.0.0.1", ok));
const originPort = origin.address().port;

// ---- helpers ----
const results = [];
async function check(name, fn) {
  try { await fn(); console.log(`ok ${name}`); results.push(true); }
  catch (e) { console.log(`FAIL ${name}: ${e?.message ?? e}`); process.exitCode = 1; results.push(false); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const get = (port, path, agent, headers = {}) => new Promise((ok, no) => {
  const t0 = performance.now();
  const r = http.get({ host: "127.0.0.1", port, path, agent, headers }, (res) => {
    const parts = []; res.on("data", (d) => parts.push(d)); res.on("end", () => ok({ ms: performance.now() - t0, body: Buffer.concat(parts), res }));
  });
  r.on("error", no);
});
const h2request = (session, headers, body) => new Promise((ok, no) => {
  const s = session.request(headers), parts = [], times = []; let hdrs;
  s.on("response", (h) => { hdrs = h; });
  s.on("data", (d) => { parts.push(d); times.push(performance.now()); });
  s.on("end", () => ok({ headers: hdrs, body: Buffer.concat(parts), times }));
  s.on("error", no);
  s.end(body);
});
const h2connect = (port) => { const s = http2.connect(`https://127.0.0.1:${port}`, { rejectUnauthorized: false, servername: HOST }); s.on("error", () => {}); cleanups.push(() => s.destroy()); return s; };
const frame = (text) => { // masked client text frame, payload < 126
  const p = Buffer.from(text), m = Buffer.from([1, 2, 3, 4]);
  return Buffer.concat([Buffer.from([0x81, 0x80 | p.length]), m, Buffer.from(p.map((b, i) => b ^ m[i & 3]))]);
};

// ---- link checks ----
await check("link delay (rtt 100: first request ~2xRTT, keep-alive request ~1xRTT)", async () => {
  const link = await startLink({ target: { port: originPort }, rttMs: 100 }), agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const a = await get(link.port, "/small", agent), b = await get(link.port, "/small", agent);
    assert(a.ms >= 180 && a.ms < 450, `first request took ${a.ms.toFixed(0)}ms, expected ~200`);
    assert(b.ms >= 90 && b.ms < 250, `second request took ${b.ms.toFixed(0)}ms, expected ~100`);
  } finally { agent.destroy(); await link.close(); }
});

await check("link rate (4 Mbit: 2 MB in 3-6 s, stats.down >= 2 MB)", async () => {
  const link = await startLink({ target: { port: originPort }, mbit: 4 }), agent = new http.Agent({ keepAlive: false });
  try {
    const t0 = performance.now(), r = await get(link.port, "/big", agent), s = (performance.now() - t0) / 1000;
    assert(r.body.length === BIG.length, `got ${r.body.length} bytes`);
    assert(s >= 3 && s <= 6, `took ${s.toFixed(2)}s`);
    assert(link.stats().down >= BIG.length, `stats.down=${link.stats().down}`);
  } finally { await link.close(); }
});

await check("link stats (conns, open, peakOpen, up/down)", async () => {
  const link = await startLink({ target: { port: originPort } });
  const socks = [0, 1, 2].map(() => netConnect(link.port, "127.0.0.1"));
  try {
    await sleep(150);
    let s = link.stats(); assert(s.conns === 3 && s.open === 3 && s.peakOpen === 3, `after 3 connects: ${JSON.stringify(s)}`);
    socks[0].destroy(); await sleep(150);
    s = link.stats(); assert(s.conns === 3 && s.open === 2 && s.peakOpen === 3, `after 1 close: ${JSON.stringify(s)}`);
    const got = new Promise((ok) => socks[1].once("data", ok));
    socks[1].write("GET /small HTTP/1.1\r\nHost: x\r\n\r\n"); await got;
    s = link.stats(); assert(s.up > 20 && s.down > 20, `byte counts: ${JSON.stringify(s)}`);
  } finally { for (const x of socks) x.destroy(); await link.close(); }
});

await check("link cut/restore (request hangs while cut; old conn closed after restore; new request works)", async () => {
  const link = await startLink({ target: { port: originPort } }), agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    let sock; const r1 = http.get({ host: "127.0.0.1", port: link.port, path: "/small", agent }); r1.on("socket", (s) => { sock = s; });
    await new Promise((ok, no) => { r1.on("response", (res) => { res.resume(); res.on("end", ok); }); r1.on("error", no); });
    const closed = new Promise((ok) => sock.once("close", ok));
    link.cut();
    let answered = false; const r2 = http.get({ host: "127.0.0.1", port: link.port, path: "/small", agent });
    r2.on("response", () => { answered = true; }); r2.on("error", () => {});
    await sleep(600); assert(!answered, "request answered during cut");
    link.restore();
    await Promise.race([closed, sleep(1500).then(() => { throw new Error("old connection not closed after restore"); })]);
    const fresh = await get(link.port, "/small", new http.Agent({ keepAlive: false }));
    assert(fresh.body.toString() === "hi", "new request failed");
  } finally { agent.destroy(); await link.close(); }
});

// ---- edge checks ----
const { key, cert } = selfSigned(HOST);
const edge = await startEdge({ target: { port: originPort }, key, cert });
const link = await startLink({ target: { port: edge.port }, rttMs: 20 });

await check("edge h2 (brotli, correct length, Host reaches origin; also http/1.1)", async () => {
  const s = h2connect(link.port);
  const r = await h2request(s, { ":path": "/big", ":authority": HOST, "accept-encoding": "br" });
  assert(r.headers["content-encoding"] === "br", `content-encoding=${r.headers["content-encoding"]}`);
  assert(r.headers["content-length"] === undefined, "content-length kept");
  assert(/accept-encoding/.test(r.headers.vary ?? ""), `vary=${r.headers.vary}`);
  assert(r.headers["x-seen-host"] === HOST, `h2 host=${r.headers["x-seen-host"]}`);
  const plain = zlib.brotliDecompressSync(r.body); assert(plain.equals(BIG), `decoded ${plain.length} bytes`);
  const r2 = await h2request(s, { ":path": "/big", ":authority": HOST });
  assert(!r2.headers["content-encoding"] && r2.body.length === BIG.length, "uncompressed request mishandled");
  const h1 = await new Promise((ok, no) => {
    const q = https.get({ host: "127.0.0.1", port: link.port, path: "/small", servername: HOST, rejectUnauthorized: false, agent: false, headers: { host: HOST } }, (res) => { res.resume(); res.on("end", () => ok(res.headers)); });
    q.on("error", no);
  });
  assert(h1["x-seen-host"] === HOST, `h1 host=${h1["x-seen-host"]}`);
});

await check("edge SSE (events spread over time)", async () => {
  const s = h2connect(link.port);
  const r = await h2request(s, { ":path": "/sse", ":authority": HOST, "accept-encoding": "br" });
  assert(r.headers["content-encoding"] === undefined, "event-stream was compressed");
  assert(r.times.length >= 4, `only ${r.times.length} chunks`);
  const spread = r.times.at(-1) - r.times[0];
  assert(spread >= 250, `first-to-last only ${spread.toFixed(0)}ms`);
});

await check("edge WebSocket (http/1.1 upgrade, masked frame echoed)", async () => {
  const sock = tls.connect({ host: "127.0.0.1", port: link.port, servername: HOST, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
  cleanups.push(() => sock.destroy());
  await new Promise((ok, no) => { sock.once("secureConnect", ok); sock.once("error", no); });
  const key64 = Buffer.from("0123456789abcdef").toString("base64");
  sock.write(`GET /ws HTTP/1.1\r\nHost: ${HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key64}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  let buf = Buffer.alloc(0); const waitFor = (pred, what) => new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(`timeout waiting for ${what}`)), 3000);
    const on = (d) => { buf = Buffer.concat([buf, d]); const v = pred(); if (v) { clearTimeout(t); sock.off("data", on); ok(v); } };
    sock.on("data", on); on(Buffer.alloc(0));
  });
  const end = await waitFor(() => { const i = buf.indexOf("\r\n\r\n"); return i < 0 ? 0 : i + 4; }, "101");
  const head = buf.subarray(0, end).toString(); buf = buf.subarray(end);
  const want = createHash("sha1").update(`${key64}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  assert(/^HTTP\/1.1 101/.test(head) && head.includes(want), `handshake: ${head.split("\r\n")[0]}`);
  sock.write(frame("hello edge"));
  await waitFor(() => buf.length >= 2 && buf.length >= 2 + buf[1], "echo frame");
  assert(buf[0] === 0x81 && buf.subarray(2, 2 + buf[1]).toString() === "hello edge", `echo was ${buf.subarray(2).toString()}`);
});

await check("edge POST echo (300 KB over h2)", async () => {
  const s = h2connect(link.port), body = Buffer.alloc(300 * 1024); for (let i = 0; i < body.length; i++) body[i] = (i * 31 + (i >> 8)) & 255;
  const r = await h2request(s, { ":method": "POST", ":path": "/echo", ":authority": HOST, "content-type": "application/octet-stream" }, body);
  assert(r.headers[":status"] === 200, `status ${r.headers[":status"]}`);
  assert(r.body.equals(body), `echoed ${r.body.length} bytes, expected ${body.length}`);
});

await check("edge 502 when upstream unreachable", async () => {
  const dead = await new Promise((ok) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const e2 = await startEdge({ target: { port: dead }, key, cert });
  try { const s = h2connect(e2.port), r = await h2request(s, { ":path": "/x", ":authority": HOST }); assert(r.headers[":status"] === 502, `status ${r.headers[":status"]}`); }
  finally { await e2.close(); }
});

// ---- teardown ----
for (const c of cleanups) c();
await link.close(); await edge.close();
origin.closeAllConnections(); origin.close(); // not awaited: upgraded (WebSocket) sockets are outside closeAllConnections
