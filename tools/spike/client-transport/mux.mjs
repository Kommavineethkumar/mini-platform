// SPIKE ONLY. Design 1 of the client-transport comparison: a local HTTPS proxy (muxClient) that carries ALL browser
// traffic (HTTP, SSE, WebSocket/Upgrade) over ONE long-lived, zstd-streamed, multiplexed TLS connection to muxServer,
// which unpacks it and forwards to the real HTTP server on loopback. Throwaway; not production code.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";

const T = { REQ: 1, RES: 2, DATA: 3, END: 4, RST: 5, PING: 6, PONG: 7 };
const FRAME_MAX = 16 * 1024, BATCH = 32 * 1024, SOCK_HI = 64 * 1024, QUEUE_HI = 256 * 1024, QUEUE_LO = 128 * 1024;
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);
const EMPTY = Buffer.alloc(0);

const frame = (t, id, p = EMPTY) => { const b = Buffer.allocUnsafe(9 + p.length); b[0] = t; b.writeUInt32BE(id, 1); b.writeUInt32BE(p.length, 5); p.copy(b, 9); return b; };
const json = (o) => Buffer.from(JSON.stringify(o));

/** Drop hop-by-hop headers (and those named by `connection`). `extra` are additionally dropped. */
function strip(h, extra = []) {
  const drop = new Set([...HOP, ...extra]);
  for (const t of String(h.connection ?? "").split(",")) if (t.trim()) drop.add(t.trim().toLowerCase());
  const o = {};
  for (const k of Object.keys(h)) if (!drop.has(k)) o[k] = h[k];
  return o;
}

/** One side of the multiplexed connection: framing, one streaming zstd context per direction, fair sender. */
class Conn {
  constructor(sock, stats, onFrame, onClose) {
    this.sock = sock; this.stats = stats; this.onFrame = onFrame; this.onClose = onClose;
    this.dead = false; this.busy = false; this.scheduled = false; this.last = Date.now();
    this.ctl = []; this.out_ = new Map(); this.order = []; this.rb = EMPTY; this.streams = new Map();
    this.comp = zlib.createZstdCompress(); this.decomp = zlib.createZstdDecompress(); // fresh context per connection
    this.comp.on("data", (b) => { if (this.dead) return; this.stats.wireUp += b.length; sock.write(b); });
    this.decomp.on("data", (b) => this.#parse(b));
    this.comp.on("error", () => this.kill()); this.decomp.on("error", () => this.kill());
    sock.on("data", (b) => { this.last = Date.now(); this.stats.wireDown += b.length; if (!this.dead) this.decomp.write(b); });
    sock.on("drain", () => this.#pump());
    sock.on("error", () => this.kill()); sock.on("close", () => this.kill());
  }
  #parse(chunk) {
    this.rb = this.rb.length ? Buffer.concat([this.rb, chunk]) : chunk;
    while (this.rb.length >= 9) {
      const len = this.rb.readUInt32BE(5);
      if (this.rb.length < 9 + len) break;
      const t = this.rb[0], id = this.rb.readUInt32BE(1), p = this.rb.subarray(9, 9 + len);
      this.rb = this.rb.subarray(9 + len);
      if (t === T.PING) { this.ctl.push(frame(T.PONG, 0)); this.#kick(); }
      else if (t !== T.PONG) { try { this.onFrame(this, t, id, p); } catch { if (t === T.REQ) this.rst(id); /* one bad stream must not kill the link */ } }
    }
  }
  /** Control frames (heads, reset, ping) go ahead of every stream's data. */
  head(t, id, obj) { if (!this.dead) { this.ctl.push(frame(t, id, obj ? json(obj) : EMPTY)); this.#kick(); } }
  ping() { this.head(T.PING, 0); }
  /** Register the outgoing direction of a stream; `src` is paused while its queue is long. */
  out(id, src) { if (!this.dead) this.out_.set(id, { q: [], bytes: 0, src, paused: false, listed: false }); }
  data(id, buf) {
    const s = this.out_.get(id); if (!s || this.dead) return;
    for (let o = 0; o < buf.length; o += FRAME_MAX) this.#enq(s, id, frame(T.DATA, id, buf.subarray(o, o + FRAME_MAX)));
    if (s.bytes > QUEUE_HI && s.src && !s.paused) { s.paused = true; s.src.pause(); }
  }
  end(id) { const s = this.out_.get(id); if (s && !this.dead) this.#enq(s, id, frame(T.END, id)); }
  rst(id) {
    const s = this.out_.get(id); this.out_.delete(id);
    if (s?.paused) s.src.resume();
    if (!this.dead) { this.ctl.push(frame(T.RST, id)); this.#kick(); }
  }
  #enq(s, id, f) {
    s.q.push(f); s.bytes += f.length;
    if (!s.listed) { s.listed = true; this.order.push(id); }
    this.#kick();
  }
  #kick() { if (this.scheduled) return; this.scheduled = true; queueMicrotask(() => { this.scheduled = false; this.#pump(); }); }
  /** One batch: all control frames, then data round-robin one frame per stream until ~BATCH bytes. */
  #batch() {
    const out = []; let n = 0;
    while (this.ctl.length) { const f = this.ctl.shift(); out.push(f); n += f.length; }
    while (n < BATCH && this.order.length) {
      const id = this.order.shift(), s = this.out_.get(id);
      if (!s) continue;
      const f = s.q.shift(); s.bytes -= f.length; out.push(f); n += f.length;
      if (f[0] === T.END) this.out_.delete(id);
      else if (s.q.length) this.order.push(id); else s.listed = false;
      if (s.paused && s.bytes < QUEUE_LO) { s.paused = false; s.src.resume(); }
    }
    return out.length ? Buffer.concat(out) : null;
  }
  #pump() {
    if (this.dead || this.busy || this.sock.writableLength > SOCK_HI) return;
    const b = this.#batch(); if (!b) return;
    this.busy = true;
    this.comp.write(b);
    this.comp.flush(zlib.constants.ZSTD_e_flush, () => { this.busy = false; this.#pump(); }); // complete block, frame stays open
  }
  kill() {
    if (this.dead) return; this.dead = true;
    this.comp.destroy(); this.decomp.destroy(); this.sock.destroy();
    for (const s of this.out_.values()) if (s.paused) s.src.resume();
    this.out_.clear(); this.ctl = []; this.order = [];
    this.onClose(this);
  }
}

export async function startMuxServer({ target: { host = "127.0.0.1", port }, key, cert }) {
  const stats = { wireUp: 0, wireDown: 0 }, conns = new Set();
  const onFrame = (c, t, id, p) => {
    const s = c.streams.get(id);
    if (t === T.REQ) {
      const { m, p: path, h, rh, raw } = JSON.parse(p);
      if (raw) return rawStream(c, id, host, port, m, path, rh);
      const o = http.request({ host, port, method: m, path, headers: h, agent: false });
      c.streams.set(id, { o });
      o.on("response", (r) => {
        if (!c.streams.has(id)) return r.destroy();
        c.head(T.RES, id, { s: r.statusCode, h: strip(r.headers) });
        c.out(id, r);
        r.on("data", (b) => c.data(id, b));
        r.on("end", () => { c.streams.delete(id); c.end(id); });
        r.on("close", () => { if (c.streams.delete(id)) c.rst(id); });
        r.on("error", () => {});
      });
      o.on("error", () => { if (c.streams.delete(id)) c.rst(id); });
    } else if (!s) return;
    else if (t === T.DATA) (s.o ?? s.sock).write(p);
    else if (t === T.END) { if (s.o) s.o.end(); else { s.sock.end(); s.gotEnd = true; if (s.sentEnd) c.streams.delete(id); } }
    else if (t === T.RST) { c.streams.delete(id); (s.o ?? s.sock).destroy(); }
  };
  const server = tls.createServer({ key, cert }, (sock) => {
    sock.setNoDelay(true);
    const c = new Conn(sock, stats, onFrame, (cc) => {
      conns.delete(cc);
      const all = [...cc.streams.values()]; cc.streams.clear();
      for (const s of all) (s.o ?? s.sock).destroy();
    });
    conns.add(c);
  });
  server.on("tlsClientError", () => {});
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    port: server.address().port,
    close: () => new Promise((ok) => { for (const c of conns) c.kill(); server.close(() => ok()); }),
  };
}

/** Server side of an Upgrade/raw stream: TCP to the target, replay the request, then pipe bytes both ways. */
function rawStream(c, id, host, port, m, path, rh) {
  const sock = net.connect({ host, port });
  const s = { sock, sentEnd: false, gotEnd: false };
  c.streams.set(id, s);
  sock.setNoDelay(true);
  let head = `${m} ${path} HTTP/1.1\r\n`;
  for (let i = 0; i < rh.length; i += 2) head += `${rh[i]}: ${rh[i + 1]}\r\n`;
  sock.write(`${head}\r\n`);
  bridge(c, id, s);
}

/** Shared raw-socket plumbing: socket bytes <-> DATA frames, graceful half-close, reset on abnormal close. */
function bridge(c, id, s) {
  const { sock } = s;
  c.out(id, sock);
  sock.on("data", (b) => c.data(id, b));
  sock.on("end", () => { s.sentEnd = true; c.end(id); if (s.gotEnd) c.streams.delete(id); });
  sock.on("error", () => {});
  // A socket that already ended cleanly (END queued) must not RST: that would jump the queue and drop its last bytes.
  sock.on("close", () => { if (c.streams.delete(id) && !s.sentEnd) c.rst(id); });
}

// `local` + `isLocal` (optional): requests the client's own Mini can answer (its shell build) go to a plain-HTTP host
// on this machine instead of crossing the connection.
export async function startMuxClient({ remote: { host = "127.0.0.1", port }, key, cert, cache = true, local = null, isLocal = () => false }) {
  const st = { connects: 0, streams: 0, cacheHits: 0, wireUp: 0, wireDown: 0, localRequests: 0, localBytes: 0 };
  const localAgent = new http.Agent({ keepAlive: true });
  let conn = null, closed = false, backoff = 100, nextId = 1, cacheBytes = 0, retry = null;
  const waiters = new Set(), store = new Map(), timers = [];

  const ready = () => conn ? Promise.resolve(conn) : new Promise((ok, no) => {
    const w = { ok, no, t: setTimeout(() => { waiters.delete(w); no(new Error("no connection")); }, 10000) };
    waiters.add(w);
  });

  function connect() {
    if (closed) return;
    const sock = tls.connect({ host, port, rejectUnauthorized: false }); // SPIKE ONLY: self-signed cert, no verification
    sock.setNoDelay(true);
    sock.setTimeout(5000, () => sock.destroy()); // a hung handshake counts as a failed attempt
    let c = null;
    sock.on("error", () => {});
    sock.once("secureConnect", () => {
      sock.setTimeout(0);
      c = new Conn(sock, st, onFrame, onConnClosed);
      conn = c; st.connects++; backoff = 100;
      for (const w of waiters) { clearTimeout(w.t); w.ok(c); }
      waiters.clear();
    });
    sock.once("close", () => {
      c?.kill();
      if (closed) return;
      retry = setTimeout(connect, backoff); backoff = Math.min(2000, backoff * 2);
    });
  }
  function onConnClosed(c) {
    if (conn === c) conn = null;
    const all = [...c.streams.values()]; c.streams.clear();
    for (const s of all) {
      if (s.sock) s.sock.destroy();
      else if (!s.res.headersSent) { s.res.statusCode = 502; s.res.end("mux connection lost"); }
      else s.res.destroy();
    }
  }

  // --- local cache -------------------------------------------------------------------------------------------------
  const cacheTtl = (h) => {
    const cc = String(h["cache-control"] ?? "").toLowerCase();
    if (!cc || /no-store|no-cache/.test(cc) || h["set-cookie"]) return 0;
    const vary = String(h.vary ?? "").toLowerCase().trim();
    if (vary && vary !== "accept-encoding") return 0;
    const m = /max-age=(\d+)/.exec(cc);
    if (m && +m[1] > 0) return +m[1] * 1000;
    return cc.includes("immutable") ? 365 * 86400e3 : 0;
  };
  const cachePut = (key, e) => {
    while (cacheBytes + e.size > 64 * 1024 * 1024 && store.size) { const [k, v] = store.entries().next().value; store.delete(k); cacheBytes -= v.size; }
    if (store.get(key)) cacheBytes -= store.get(key).size;
    store.set(key, e); cacheBytes += e.size;
  };

  // --- browser-facing side -----------------------------------------------------------------------------------------
  function onFrame(c, t, id, p) {
    const s = c.streams.get(id); if (!s) return;
    if (s.sock) { // raw/upgrade stream
      if (t === T.DATA) s.sock.write(p);
      else if (t === T.END) { s.sock.end(); s.gotEnd = true; if (s.sentEnd) c.streams.delete(id); }
      else if (t === T.RST) { c.streams.delete(id); s.sock.destroy(); }
      return;
    }
    const { res } = s;
    if (t === T.RES) {
      const { s: status, h } = JSON.parse(p);
      res.writeHead(status, h); res.flushHeaders();
      const ttl = s.key && status === 200 ? cacheTtl(h) : 0;
      if (ttl) s.cap = { status, h, ttl, chunks: [], size: 0 };
    } else if (t === T.DATA) {
      res.write(p);
      if (s.cap) { s.cap.size += p.length; if (s.cap.size > 8 * 1024 * 1024) s.cap = null; else s.cap.chunks.push(Buffer.from(p)); }
    } else if (t === T.END) {
      c.streams.delete(id); res.end();
      if (s.cap) cachePut(s.key, { status: s.cap.status, h: s.cap.h, body: Buffer.concat(s.cap.chunks), size: s.cap.size, exp: Date.now() + s.cap.ttl });
    } else if (t === T.RST) {
      c.streams.delete(id);
      if (!res.headersSent) { res.statusCode = 502; res.end("upstream reset"); } else res.destroy();
    }
  }

  function serveLocal(req, res) {
    st.localRequests++;
    const up = http.request({ host: local.host ?? "127.0.0.1", port: local.port, method: req.method, path: req.url, headers: strip(req.headers), agent: localAgent });
    up.on("error", () => { if (!res.headersSent) { res.statusCode = 502; res.end("local host unavailable"); } else res.destroy(); });
    res.on("close", () => { if (!res.writableFinished) up.destroy(); });
    up.on("response", (ur) => {
      ur.on("error", () => res.destroy());
      ur.on("data", (b) => { st.localBytes += b.length; });
      res.writeHead(ur.statusCode, strip(ur.headers)); ur.pipe(res);
    });
    req.pipe(up);
  }

  async function onRequest(req, res) {
    if (local && isLocal(req.method, req.url)) return serveLocal(req, res);
    const key = cache && req.method === "GET" && !req.headers.range ? `${req.headers.host}${req.url}` : null;
    const hit = key && store.get(key);
    if (hit) {
      if (hit.exp > Date.now()) { st.cacheHits++; res.writeHead(hit.status, hit.h); return res.end(hit.body); }
      store.delete(key); cacheBytes -= hit.size;
    }
    let c;
    try { c = await ready(); } catch { if (!res.destroyed) { res.statusCode = 503; res.end("mux unavailable"); } return; }
    if (res.destroyed || req.destroyed) return;
    nextId += 2; const id = nextId; st.streams++;
    c.streams.set(id, { res, key });
    res.on("close", () => { if (c.streams.delete(id)) c.rst(id); }); // browser went away before the response finished
    c.head(T.REQ, id, { m: req.method, p: req.url, h: strip(req.headers, ["expect"]) });
    c.out(id, req);
    req.on("data", (b) => c.data(id, b));
    req.on("end", () => c.end(id));
    req.on("error", () => { if (c.streams.delete(id)) { c.rst(id); res.destroy(); } });
  }

  async function onUpgrade(req, sock, head) {
    sock.on("error", () => {});
    let c;
    try { c = await ready(); } catch { if (!sock.destroyed) sock.end("HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: 0\r\n\r\n"); return; }
    if (sock.destroyed) return;
    nextId += 2; const id = nextId; st.streams++;
    const s = { sock, sentEnd: false, gotEnd: false };
    c.streams.set(id, s);
    c.head(T.REQ, id, { m: req.method, p: req.url, rh: req.rawHeaders, raw: 1 });
    sock.setNoDelay(true);
    bridge(c, id, s);
    if (head?.length) c.data(id, head);
  }

  const server = https.createServer({ key, cert }, onRequest);
  server.on("upgrade", onUpgrade);
  server.on("tlsClientError", () => {});
  server.on("clientError", (_e, sock) => sock.destroy());
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  connect();
  timers.push(setInterval(() => conn?.ping(), 5000));
  timers.push(setInterval(() => { if (conn && Date.now() - conn.last > 12000) conn.kill(); }, 1000));

  return {
    port: server.address().port,
    stats: () => ({ connects: st.connects, streams: st.streams, cacheHits: st.cacheHits, cacheBytes, wireUp: st.wireUp, wireDown: st.wireDown, localRequests: st.localRequests, localBytes: st.localBytes }),
    close: () => new Promise((ok) => {
      closed = true; clearTimeout(retry); timers.forEach(clearInterval); localAgent.destroy();
      for (const w of waiters) { clearTimeout(w.t); w.no(new Error("closed")); }
      waiters.clear(); conn?.kill();
      server.close(() => ok()); server.closeAllConnections();
    }),
  };
}
