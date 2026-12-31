// Layer A: real release host + real headless Chromium engine, two Browser view instances (v1, v2), raw protocol.
// See README.md for the required environment and invocation.
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WS, animatedServer, startHost, sleep, now, stats, pct } from "./browser-frame-lib.mjs";

const out = { checks: [], phases: {} };
const check = (ok, what, detail) => { out.checks.push({ ok: !!ok, what, detail }); console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail === undefined ? "" : "  " + JSON.stringify(detail)}`); };

const web = await animatedServer();
let h;
const wv = (tok, op, body) => h.api("POST", `/api/v1/cap/host.webview/${op}`, body, tok);
const mint = async (instance) => (await h.api("POST", "/api/v1/apps/dev.mini.browser/token", { instance })).body.token;


/** One Browser view: an events socket + the acks the real Browser sends (own page only, once "drawn"). */
class Viewer {
  constructor(name, tok) { this.name = name; this.tok = tok; this.pending = new Set(); this.closed = false; this.pages = new Map(); this.lagged = []; this.holdAcks = false; this.ownPage = null; this.acksSent = 0; this.ackMs = []; this.ackToFrame = []; this.helloAt = null; }
  async open() {
    this.ws = new WS(`ws://127.0.0.1:${h.port}/api/v1/events?token=${this.tok}`, { handshakeTimeout: 15000 });
    this.ws.on("message", (m) => this.onMsg(m.toString()));
    await new Promise((ok, no) => { this.ws.once("open", ok); this.ws.once("error", no); });
    const deadline = now() + 15000;
    while (!this.helloAt) { if (now() > deadline) throw new Error("No event socket hello"); await sleep(10); }
    return this;
  }
  page(id) { let p = this.pages.get(id); if (!p) { p = { frames: [], lastAckDone: null, lastAckedSeq: 0, maxSeq: 0, gen: 0 }; this.pages.set(id, p); } return p; }
  async close() { this.closed = true; this.ws.close(); await Promise.allSettled([...this.pending]); }
  onMsg(text) {
    if (this.closed) return;
    const t = now(); const e = JSON.parse(text);
    if (e.type === "hello") this.helloAt = t;
    else if (e.type === "events.lagged") this.lagged.push({ t, missed: e.missed ?? e.payload?.missed });
    else if (e.type === "webview.frame") {
      const p = this.page(e.id);
      p.frames.push({ t, seq: e.seq, gen: e.generation, mime: e.mime, bytes: text.length, replay: this.replayWindow?.(e) ?? false });
      p.maxSeq = Math.max(p.maxSeq, e.seq); p.gen = e.generation;
      if (p.lastAckDone != null) { this.ackToFrame.push(t - p.lastAckDone); p.lastAckDone = null; }
      if (e.id === this.ownPage && !this.holdAcks) {
        const ack = this.ack(e.id, e.seq, e.generation);
        this.pending.add(ack);
        ack.catch((e) => { out.error ??= String(e); }).finally(() => this.pending.delete(ack));
      }
    }
  }
  async ack(id, seq, generation, tok = this.tok) {
    const t0 = now(); const r = await wv(tok, "frameAck", { id, seq, generation });
    const p = this.page(id); const dt = now() - t0;
    if (tok === this.tok && r.status !== 200) out.error ??= `Frame ack failed: ${r.status}`;
    if (tok === this.tok) { this.acksSent++; this.ackMs.push(dt); p.lastAckDone = now(); p.lastAckedSeq = Math.max(p.lastAckedSeq, seq); }
    return r;
  }
  framesOf(id, since = 0) { return (this.pages.get(id)?.frames ?? []).filter((f) => f.t >= since); }
}
const fpsOf = (frames, ms) => +(frames.length / (ms / 1000)).toFixed(1);
const intervals = (frames) => frames.slice(1).map((f, i) => f.t - frames[i].t);
const hostRss = () => { try { return Math.round(+execFileSync("ps", ["-o", "rss=", "-p", String(h.host.pid)]).toString() / 1024); } catch { return null; } };

out.timeline = [];
let sampler;
const viewers = [];
try {
  h = await startHost(); out.build = h.build;
  const [t1, t2] = [await mint("v1"), await mint("v2")];
  const notesTok = (await h.api("POST", "/api/v1/apps/dev.mini.notes/token", {})).body.token;
  const v1 = await new Viewer("v1", t1).open(), v2 = await new Viewer("v2", t2).open();
  viewers.push(v1, v2);
  out.hostRssMBIdle = hostRss();
  let cntA = 0, cntB = 0, A_, B_;
  sampler = setInterval(() => { if (!A_ || !B_) return; const a = v1.pages.get(A_)?.frames.length ?? 0, b = v2.pages.get(B_)?.frames.length ?? 0; out.timeline.push([Math.round(now()), a - cntA, b - cntB, v1.ws._socket?.isPaused?.() ? "paused" : ""]); cntA = a; cntB = b; }, 500);
  const mk = async (tok, view, path) => { const r = await wv(tok, "create", { url: web.url(path), bounds: { x: 0, y: 0, w: 400, h: 300 }, viewInstance: view }); if (r.status !== 200) throw new Error("create " + JSON.stringify(r.body)); return r.body.id; };
  const t0 = now();
  const A = await mk(t1, "v1", "/a");
  v1.ownPage = A;
  for (const f of v1.page(A).frames.slice()) await v1.ack(A, f.seq, f.gen);
  const B = await mk(t2, "v2", "/b");
  v2.ownPage = B;
  for (const f of v2.page(B).frames.slice()) await v2.ack(B, f.seq, f.gen);
  A_ = A; B_ = B;
  check(A !== B && A.startsWith("cr_"), "two pages on the Chromium engine", { A, B });
  while (!(v1.framesOf(A).length && v2.framesOf(B).length) && now() - t0 < 30000) await sleep(20);
  out.coldCreateToFirstFrameMs = { A: +(v1.framesOf(A)[0].t - t0).toFixed(0), B: +(v2.framesOf(B)[0].t - t0).toFixed(0), note: "includes the cold Chromium engine start for A" };

  // ---------------- Phase 1: steady two-view streaming (8 s)
  await sleep(1500);
  const s0 = now();
  const rss0 = hostRss();
  await sleep(8000);
  const s1 = now(); const win = s1 - s0;
  const frameAmong = (v, id) => v.framesOf(id, s0).filter((f) => f.t <= s1);
  const P1 = {
    windowMs: Math.round(win),
    viewA: { fps: fpsOf(frameAmong(v1, A), win), interval: stats(intervals(frameAmong(v1, A))), avgKB: +(frameAmong(v1, A).reduce((a, f) => a + f.bytes, 0) / Math.max(1, frameAmong(v1, A).length) / 1024).toFixed(1), seqRange: [frameAmong(v1, A)[0]?.seq, frameAmong(v1, A).at(-1)?.seq] },
    viewB: { fps: fpsOf(frameAmong(v2, B), win), interval: stats(intervals(frameAmong(v2, B))), avgKB: +(frameAmong(v2, B).reduce((a, f) => a + f.bytes, 0) / Math.max(1, frameAmong(v2, B).length) / 1024).toFixed(1) },
    // Every frame of one view's page also reaches the other view's socket (same app); it must not be acked there.
    crossDelivery: { AframesOnV2: frameAmong(v2, A).length, BframesOnV1: frameAmong(v1, B).length },
    ackHttpMs_v1: stats(v1.ackMs), ackHttpMs_v2: stats(v2.ackMs),
    ackToNextFrameMs_v1: stats(v1.ackToFrame), ackToNextFrameMs_v2: stats(v2.ackToFrame),
    hostRssMB: { before: rss0, after: hostRss() },
  };
  out.phases.steady = P1;
  console.log(JSON.stringify(P1, null, 1));
  check(P1.viewA.fps > 10 && P1.viewB.fps > 10, "both views stream concurrently at >10 fps", { A: P1.viewA.fps, B: P1.viewB.fps });
  check(P1.crossDelivery.AframesOnV2 > 0 && P1.crossDelivery.BframesOnV1 > 0, "each view's socket also receives the other view's frames (app-wide broadcast)", P1.crossDelivery);
  // Max seq gap between a frame and the newest ack at its arrival can't be derived exactly; use arrival-vs-ack ordering below (phase 2).

  // ---------------- Phase 2: flow control + auth/generation probes on page A
  v1.holdAcks = true;
  const hold0 = now();
  await sleep(300);                                    // let any in-flight frames drain
  const base = v1.pages.get(A).maxSeq; const bBase = v2.framesOf(B).length;
  await sleep(2500);
  const stalledAFrames = v2.framesOf(A, hold0 + 300).length; // seen by the OTHER view, which must never ack A
  const aAfter = v1.pages.get(A).maxSeq;
  const lastA = v1.pages.get(A).frames.at(-1);
  check(aAfter === base && stalledAFrames === 0, "page A stalls at the window while its viewer withholds acks; v2 (which receives A's frames) never acks for it, the host does not either", { seqAtHold: base, seqAfter: aAfter, framesOnV2DuringStall: stalledAFrames });
  check(v2.framesOf(B).length - bBase > 25, "page B keeps streaming at full rate during A's stall", { Bframes: v2.framesOf(B).length - bBase, over: "2.8s" });
  // stale generation ack (gen-1) with a current seq: ignored (no new frame), HTTP still 200
  let r = await wv(t1, "frameAck", { id: A, seq: lastA.seq, generation: lastA.gen - 1 });
  await sleep(700);
  check(r.status === 200 && v1.pages.get(A).maxSeq === aAfter, "ack of a stale generation is ignored (page stays stalled)", { status: r.status, gen: lastA.gen });
  // an app without host.webview cannot ack
  r = await wv(notesTok, "frameAck", { id: A, seq: lastA.seq, generation: lastA.gen });
  check(r.status === 403 || r.status === 404, "another app's token cannot ack this page", { status: r.status });
  // an ack for a seq the host never sent is ignored
  r = await wv(t1, "frameAck", { id: A, seq: lastA.seq + 1000, generation: lastA.gen });
  await sleep(500);
  check(v1.pages.get(A).maxSeq === aAfter, "ack for a seq the host never sent is ignored", { status: r.status });
  // correct ack by the owning view resumes it
  const resumeT = now(); v1.holdAcks = false;
  // ack everything outstanding (frames at the window): the real Browser acks each frame it drew
  for (const f of v1.pages.get(A).frames.filter((f) => f.seq > v1.pages.get(A).lastAckedSeq)) await v1.ack(A, f.seq, f.gen);
  while (v1.pages.get(A).maxSeq === aAfter && now() - resumeT < 5000) await sleep(5);
  const rec = now() - resumeT;
  check(v1.pages.get(A).maxSeq > aAfter, "owner's acks resume page A", { recoveryMs: +rec.toFixed(0) });
  out.phases.stallAndResumeMs = +rec.toFixed(0);

  // ---------------- Phase 3: lag recovery: a viewer socket that stops reading while the other view floods
  // Page A goes to a static page, v1's socket stops reading (kernel buffers fill from B's flood), then A is navigated
  // to the animated page: its new frames queue behind the full socket and are evicted from the 32-slot frame ring.
  await wv(t1, "navigate", { id: A, url: web.url("/idle"), viewInstance: "v1" });
  await sleep(2500);
  v1.ws._socket.pause();
  const pauseT = now();
  const v2BBefore = v2.framesOf(B).length;
  await sleep(4000);                                   // B floods v1's socket; its buffers fill and the host's send blocks
  const navR = await wv(t1, "navigate", { id: A, url: web.url("/a"), viewInstance: "v1" });
  check(navR.status === 200, "navigate A to the animated page while v1's socket is stalled", navR.status);
  await sleep(3000);                                   // A's first frames arrive behind a blocked send; B pushes them out of the ring
  const aOnV2 = v2.framesOf(A, pauseT + 4000);
  const hostSentA = aOnV2.at(-1);
  const bDuring = v2.framesOf(B).length - v2BBefore;
  const gapsV2 = intervals(v2.framesOf(B, pauseT + 500));
  // v2 saw A's frames for the new page; nobody acked them -> one window, then silence
  await sleep(1500);
  const aOnV2After = v2.framesOf(A, pauseT + 4000);
  // The host's ack window (RAW_FRAME_WINDOW=4) holds Chrome's acks, and Chrome itself keeps up to 2 frames in flight, so up to 6 frames can still
  // reach the sockets before the page goes quiet; what matters is that it then stays quiet while nobody acks.
  check(aOnV2After.length >= 1 && aOnV2After.length <= 6 && aOnV2After.length === aOnV2.length, "while v1 is stalled A emits a window's worth (<= 6) of frames on v2 and then none: nobody acks for it", { framesOfA_onV2: aOnV2After.map((f) => [f.seq, f.gen, f.mime]) });
  check(bDuring > 100, "page B (v2) streams on through v1's stall", { Bframes: bDuring, secs: 8.5, p95IntervalMs: pct(gapsV2, 0.95), maxIntervalMs: +Math.max(...gapsV2).toFixed(1) });
  // resume v1's socket
  const lagBefore = v1.lagged.length; const resumeAt = now();
  // The viewer acks only the frames it DRAWS, in order; mark replayed frames as those after events.lagged
  const replayFrames = [];
  const onResumeMsg = (m) => { const e = JSON.parse(m.toString()); if (e.type === "webview.frame" && e.id === A && v1.lagged.length > lagBefore) replayFrames.push({ t: now(), seq: e.seq, gen: e.generation, mime: e.mime }); };
  v1.ws.on("message", onResumeMsg);
  v1.ws._socket.resume();
  while (v1.lagged.length === lagBefore && now() - resumeAt < 10000) await sleep(5);
  const lag = v1.lagged.at(-1);
  check(v1.lagged.length > lagBefore, "v1's socket got events.lagged on resume", lag && { missed: lag.missed, afterMs: +(lag.t - resumeAt).toFixed(0) });
  out.phases.lag = { missedFrames: lag?.missed, resumeToLaggedMs: lag && +(lag.t - resumeAt).toFixed(0), pausedMs: Math.round(resumeAt - pauseT) };
  // wait for A to move again past what v2 saw
  const hostMaxA = Math.max(...aOnV2After.map((f) => f.seq));
  const t3 = now();
  while (v1.pages.get(A).maxSeq <= hostMaxA && now() - t3 < 8000) await sleep(10);
  const rec3 = now() - resumeAt;
  const replayedA = replayFrames[0];
  check(!!replayedA && replayedA.seq === hostMaxA && replayedA.gen === hostSentA.gen, "after the lag marker the socket is sent A's newest frame again (same seq + generation as the host's last)", { replay: replayedA, hostLast: hostSentA && [hostSentA.seq, hostSentA.gen] });
  check(v1.pages.get(A).maxSeq > hostMaxA, "viewer acks the replay and page A resumes with new frames", { resumeToNewFrameMs: +rec3.toFixed(0) });
  out.phases.lag.resumeToNewFrameMs = +rec3.toFixed(0);
  // replay of B's newest frame reached v1 too, and v1 (no surface for B) must not ack it: B continued under v2's acks alone
  // A streams normally again
  await sleep(2000);
  const aTail = v1.framesOf(A, now() - 2000);
  const bAfter = v2.framesOf(B, resumeAt);
  check(bAfter.length > 100 && Math.max(...intervals(bAfter)) < 400, "B unaffected by v1's recovery (v1 acks nothing for B)", { frames: bAfter.length, maxIntervalMs: +Math.max(...intervals(bAfter)).toFixed(1) });

  check(aTail.length > 20, "A back at a normal frame rate after recovery", { fps: +(aTail.length / 2).toFixed(1) });
  check(v2.lagged.length === 0, "v2 (never slowed) received no lag marker and no replay", v2.lagged.length);
  out.hostRssMBEnd = hostRss();
} catch (e) { console.log("ERROR", e); out.error = String(e.stack ?? e); }
finally { clearInterval(sampler); await Promise.all(viewers.map((v) => v.close())); await h?.stop().catch((e) => { out.error ??= String(e); }); web.close(); }
out.stderr = h?.stderr().slice(0, 800) ?? "";
writeFileSync(process.env.OUT ?? join(tmpdir(), "mini-browser-frame-protocol.json"), JSON.stringify(out, null, 1));
console.log(out.error || out.checks.some((c) => !c.ok) ? "FAILURES" : "ALL OK", out.stderr ? "\nhost stderr:\n" + out.stderr : "");
process.exit(out.error || out.checks.some((c) => !c.ok) ? 1 : 0);
