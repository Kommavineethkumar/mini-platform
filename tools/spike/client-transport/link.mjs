// SPIKE ONLY. A protocol-agnostic TCP relay that simulates a network link (delay, per-direction rate cap, "loss",
// outage) and counts the bytes, connections and peak concurrency that cross it, so different transports can be
// compared over the SAME link. Nothing here is production code.
//
// Loss is an APPROXIMATION: a user-space relay cannot drop real packets (the kernel's TCP hides them). Instead, for
// every 1460 bytes forwarded on a connection direction, with probability lossPct/100 that direction stalls for
// max(200, 2*rttMs) ms (retransmission timeout + head-of-line blocking) before it continues. Seeded, so repeatable.
// Delay model: each chunk is delivered rttMs/2 after it was read, per direction, in order; the first upstream chunk
// of a connection waits one extra rttMs (the TCP handshake round trip a loopback relay would otherwise hide).
import { createServer, connect } from "node:net";

/** The simulated links every runner uses (run.mjs, real.mjs). */
export const LINKS = {
  lan: { rttMs: 5, mbit: 0, lossPct: 0 },
  home: { rttMs: 40, mbit: 20, lossPct: 0 },
  poor: { rttMs: 150, mbit: 2, lossPct: 1 },
};

const MSS = 1460, SLICE = MSS * 4, HIGH_WATER = 256 * 1024;
const mulberry32 = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const now = () => performance.now();

export async function startLink({ target: { host = "127.0.0.1", port }, rttMs = 0, mbit = 0, lossPct = 0, seed = 1 }) {
  const rand = mulberry32(seed), half = rttMs / 2, stallMs = Math.max(200, 2 * rttMs), msPerByte = mbit > 0 ? 8 / (mbit * 1000) : 0;
  const st = { up: 0, down: 0, conns: 0, open: 0, peakOpen: 0 };
  const conns = new Set(), cutConns = new Set();
  let cut = false, closed = false;

  // One shaper per direction: a shared virtual clock `free` (the rate cap) served round-robin over the pipes.
  const mkDir = (key) => ({ key, pipes: [], free: 0, cursor: 0, timer: null });
  const dirs = { up: mkDir("up"), down: mkDir("down") };

  const pump = (dir) => {
    clearTimeout(dir.timer); dir.timer = null;
    if (cut || closed) return;
    for (;;) {
      let served = false, wake = Infinity;
      const n = dir.pipes.length;
      for (let i = 0; i < n; i++) {
        const t0 = now();
        if (dir.free > t0) { wake = Math.min(wake, dir.free); break; }
        const p = dir.pipes[(dir.cursor + i) % n];
        const head = p.q[0];
        if (!head) continue;
        const ready = Math.max(head.at, p.stallUntil);
        if (ready > t0) { wake = Math.min(wake, ready); continue; }
        dir.cursor = (dir.cursor + i + 1) % n; served = true;
        serve(dir, p, head, t0);
        break;
      }
      dir.pipes = dir.pipes.filter((p) => p.q.length); // idle pipes re-enter on their next push
      if (!served) { if (wake < Infinity) dir.timer = setTimeout(() => pump(dir), Math.max(0, wake - now())); return; }
    }
  };

  const serve = (dir, p, head, t0) => {
    if (head.fin) { p.q.shift(); if (!p.dst.destroyed) p.dst.end(); p.done = true; return; }
    const len = Math.min(SLICE, head.buf.length - head.off), slice = head.buf.subarray(head.off, head.off + len);
    head.off += len; p.queued -= len;
    if (head.off >= head.buf.length) p.q.shift();
    if (p.dst.destroyed) { p.q.length = 0; p.queued = 0; } else { p.dst.write(slice); st[dir.key] += len; }
    dir.free = Math.max(dir.free, t0) + len * msPerByte;
    if (lossPct > 0) for (let k = Math.ceil(len / MSS); k > 0; k--) if (rand() < lossPct / 100) { p.stallUntil = t0 + stallMs; break; }
    if (p.paused && p.queued < HIGH_WATER) { p.paused = false; p.src.resume(); }
  };

  // Connect src -> dst through `dir`. `extra` delays the first chunk (handshake model).
  const mkPipe = (dir, src, dst, extra) => {
    const p = { src, dst, q: [], queued: 0, stallUntil: 0, last: 0, paused: false, done: false, extra };
    const push = (item) => { item.at = Math.max(p.last, now() + half + p.extra); p.last = item.at; p.extra = 0; p.q.push(item); if (!dir.pipes.includes(p)) dir.pipes.push(p); pump(dir); };
    src.on("data", (buf) => {
      if (cut) return; // dark network: swallow
      p.queued += buf.length; push({ buf, off: 0 });
      if (p.queued > HIGH_WATER && !p.paused) { p.paused = true; src.pause(); }
    });
    src.on("end", () => { src.gotEnd = true; if (!cut) push({ fin: true }); });
    p.reset = () => { p.q.length = 0; p.queued = 0; if (p.paused) { p.paused = false; src.resume(); } };
    return p;
  };

  const server = createServer({ allowHalfOpen: true }, (c) => {
    c.setNoDelay(true);
    st.conns++; st.open++; st.peakOpen = Math.max(st.peakOpen, st.open);
    const conn = { c, u: null, pipes: [], closedCount: 0, sides: 1 };
    conns.add(conn);
    if (cut) cutConns.add(conn);
    const finish = () => {
      if (conn.closedCount < conn.sides) return;
      if (conn.finished) return; conn.finished = true;
      st.open--; conns.delete(conn);
    };
    const onClose = (s) => () => {
      conn.closedCount++;
      if (!s.gotEnd) { c.destroy(); conn.u?.destroy(); }
      finish();
    };
    c.on("error", () => { c.destroy(); conn.u?.destroy(); });
    c.on("close", onClose(c));
    if (cut) { c.on("data", () => {}); return; } // accepted but silent: never dialled
    const u = connect({ host, port, allowHalfOpen: true }); u.setNoDelay(true);
    conn.u = u; conn.sides = 2;
    u.on("error", () => { u.destroy(); c.destroy(); });
    u.on("close", onClose(u));
    conn.pipes.push(mkPipe(dirs.up, c, u, rttMs), mkPipe(dirs.down, u, c, 0));
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });

  const wipe = () => { for (const d of Object.values(dirs)) { d.pipes = []; clearTimeout(d.timer); d.timer = null; } for (const c of conns) { for (const p of c.pipes) p.reset(); } };
  return {
    port: server.address().port,
    stats: () => ({ ...st }),
    cut() { cut = true; for (const c of conns) cutConns.add(c); wipe(); },
    restore() { cut = false; for (const c of cutConns) { c.c.destroy(); c.u?.destroy(); } cutConns.clear(); },
    async close() {
      closed = true; cut = false; wipe();
      for (const c of conns) { c.c.destroy(); c.u?.destroy(); }
      await new Promise((ok) => server.close(ok));
    },
  };
}
