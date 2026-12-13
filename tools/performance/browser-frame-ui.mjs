// Layer B: the real built shell + the real Browser app, two Browser views (Open in Split Pane), a live animated local page in each,
// frames/draws/acks measured inside each Browser iframe, one view's events socket stalled at TCP level through a proxy.
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { animatedServer, startHost, proxy, CHROME, sleep, stats, pct } from "./browser-frame-lib.mjs";

const out = { checks: [], phases: {}, timeline: [] };
const check = (ok, what, detail) => { out.checks.push({ ok: !!ok, what, detail }); console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail === undefined ? "" : "  " + JSON.stringify(detail)}`); };
const web = await animatedServer();
let h, px, browser, page;
const procs = () => execFileSync("ps", ["-axo", "pid=,ppid=,rss=,time=,comm="]).toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], rss: +m[3], time: m[4], comm: m[5] }));
const cpuSecs = (t) => { const [m, s] = t.split(":"); return +m * 60 + parseFloat(s); };
const tree = (root) => { const all = procs(); const kids = new Map(); for (const p of all) (kids.get(p.ppid) ?? kids.set(p.ppid, []).get(p.ppid)).push(p); const acc = []; const walk = (pid) => { for (const k of kids.get(pid) ?? []) { acc.push(k); walk(k.pid); } }; walk(root); return acc; };
const hostUse = () => { const me = procs().find((p) => p.pid === h.host.pid); const eng = tree(h.host.pid); return { hostRssMB: Math.round(me.rss / 1024), hostCpuS: cpuSecs(me.time), engineRssMB: Math.round(eng.reduce((a, p) => a + p.rss, 0) / 1024), engineCpuS: eng.reduce((a, p) => a + cpuSecs(p.time), 0), engineProcs: eng.length }; };

try {
  h = await startHost(); out.build = h.build;
  px = await proxy(h.port);
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    if (window.__fx) return;
    const q = new URLSearchParams(location.search);
    const fx = { inst: q.get("instance"), frames: [], acks: [], lagged: [], draws: [], hello: [] };
    window.__fx = fx;
    const epoch = () => performance.timeOrigin + performance.now();
    const utf8 = new TextDecoder();
    const OW = window.WebSocket;
    function W(url, p) {
      let u = String(url);
      if (fx.inst && u.includes("/api/v1/events")) u = u.replace("//127.0.0.1:", "//localhost:") + "&probe=" + fx.inst;   // localhost -> ::1 -> the stall proxy (CSP allows it)
      const ws = p === undefined ? new OW(u) : new OW(u, p);
      if (fx.inst && u.includes("/api/v1/events")) {
        const origSend = ws.send.bind(ws);
        ws.send = (data) => {
          if (typeof data === "string" && data.includes('"frame.ack"')) {
            try {
              const b = JSON.parse(data);
              if (b?.type === "frame.ack") {
                const t = epoch();
                fx.acks.push({ t0: t, t1: t, id: b.id, seq: b.seq, gen: b.generation, status: 200, via: "ws" });
              }
            } catch { /* ignore */ }
          }
          return origSend(data);
        };
        ws.addEventListener("message", (e) => {
          const t = epoch();
          // The SDK requests binary frames. Read only the MWF1 header and page id (frame_wire.rs),
          // keeping the image buffer out of the measurement log. Older hosts may send text instead.
          if (e.data instanceof ArrayBuffer) {
            const v = new DataView(e.data);
            if (v.byteLength < 36 || v.getUint32(0) !== 0x4d574631) throw new Error("Unexpected frame wire format");
            const len = v.getUint8(6);
            if (!len || 36 + len + v.getUint8(7) >= v.byteLength) throw new Error("Truncated MWF1 frame");
            const id = utf8.decode(new Uint8Array(e.data, 36, len));
            const seq = v.getUint32(8, true), gen = v.getUint8(5) & 1 ? v.getUint32(12, true) : null;
            fx.frames.push({ t, id, seq, gen, bytes: v.byteLength });
            return;
          }
          if (typeof e.data !== "string") throw new Error("Unexpected events socket payload");
          if (e.data.startsWith('{"type":"webview.frame"') || e.data.includes('"type":"webview.frame"')) {
            const id = /"id":"(cr_[^"]+)"/.exec(e.data)?.[1], seq = +/"seq":(\d+)/.exec(e.data)?.[1], gen = +/"generation":(\d+)/.exec(e.data)?.[1];
            fx.frames.push({ t, id, seq, gen, bytes: e.data.length });
          } else if (e.data.includes('"type":"events.lagged"')) fx.lagged.push({ t, raw: e.data.slice(0, 120) });
          else if (e.data.includes('"type":"hello"')) fx.hello.push({ t });
        });
      }
      return ws;
    }
    W.prototype = OW.prototype; Object.assign(W, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    window.WebSocket = W;
    const of = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input?.url ?? String(input);
      if (fx.inst && url.includes("host.webview/frameAck")) {
        let b = {}; try { b = JSON.parse(init?.body ?? "{}"); } catch { /* */ }
        const t0 = epoch(); const r = await of(input, init);
        fx.acks.push({ t0, t1: epoch(), id: b.id, seq: b.seq, gen: b.generation, status: r.status });
        return r;
      }
      return of(input, init);
    };
    const od = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...a) { if (fx.inst) fx.draws.push(epoch()); return od.apply(this, a); };
  });
  const errors = [];
  const pageErrors = [];
  page.on("pageerror", (e) => { const message = String(e).slice(0, 200); pageErrors.push(message); errors.push(message); });
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.type() + ": " + m.text().slice(0, 200)); });

  await page.goto(h.H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 20000 });
  await page.click('button.app-btn[aria-label="Browser"]');
  await sleep(2500);
  for (const p of ["/a", "/b"]) {
    let r; for (let i = 0; i < 60; i++) { r = await h.api("POST", "/api/v1/actions/invoke", { action: "browser.open.v1", input: { url: web.url(p) } }); if (r.status === 200) break; await sleep(500); }
    if (r.status !== 200) throw new Error("open " + JSON.stringify(r.body)); await sleep(1200);
  }
  const t0 = Date.now();
  await page.getByText(/^B$/).first().click({ button: "right" });
  let item = page.getByRole("menuitem", { name: "Open in Split Pane" });
  if (!(await item.count())) { await page.getByText(/^B$/).first().click({ button: "right" }); item = page.getByRole("menuitem", { name: "Open in Split Pane" }); }
  await item.first().click();
  const views = () => page.frames().filter((f) => /dev\.mini\.browser/.test(f.url()));
  for (let i = 0; i < 100 && views().length < 2; i++) await sleep(100);
  out.splitOpenMs = Date.now() - t0;
  check(views().length === 2, "two Browser views (iframes) are open, one tab each", { iframes: views().map((f) => /instance=([^&]+)/.exec(f.url())?.[1]), splitOpenMs: out.splitOpenMs });
  await page.locator("aside.sidebar").getByText(/^A$/).first().click();   // the left view (showing New tab) switches to tab A
  await sleep(2500);
  await page.screenshot({ path: process.env.SHOT ?? join(tmpdir(), "mini-browser-frames.png") });
  const fxOf = (f) => f.evaluate(() => JSON.parse(JSON.stringify(window.__fx)));
  const snap = async () => { const vs = views(); const r = []; for (const f of vs) r.push(await fxOf(f)); return r; };

  // ---------------- steady (8 s)
  const u0 = hostUse(); const w0 = Date.now();
  await sleep(8000);
  const u1 = hostUse(); const w1 = Date.now();
  const views2 = await snap();
  const inWin = (xs, k = "t") => xs.filter((x) => x[k] >= w0 && x[k] <= w1);
  // Before the split one iframe owned both pages. Only post-split acks identify the current owner.
  const ackedPages = (f) => [...new Set(f.acks.filter((a) => a.t0 >= w0).map((a) => a.id))];
  const ids = views2.map(ackedPages);
  const idOf = ids.map(([id]) => id);
  check(ids.length === 2 && ids.every((a) => a.length === 1 && a[0]) && idOf[0] !== idOf[1], "each view acks frames of its own page only", { pages: idOf, acks: ids.map((a) => a.length) });
  const per = views2.map((f, i) => {
    const mine = inWin(f.frames).filter((x) => x.id === idOf[i]), theirs = inWin(f.frames).filter((x) => x.id !== idOf[i]);
    const acks = inWin(f.acks, "t0").filter((a) => a.id === idOf[i]);
    const draws = f.draws.filter((t) => t >= w0 && t <= w1);
    // recv -> ack start (decode + draw), matched by seq
    const recvBySeq = new Map(f.frames.filter((x) => x.id === idOf[i]).map((x) => [x.seq, x.t]));
    const decodeDraw = acks.map((a) => a.t0 - recvBySeq.get(a.seq)).filter((x) => Number.isFinite(x) && x >= 0);
    const gaps = mine.slice(1).map((x, j) => x.t - mine[j].t);
    const fwin = (w1 - w0) / 1000;
    return { instance: f.inst, ownPage: idOf[i], ownFramesRecv: mine.length, ownFps: +(mine.length / fwin).toFixed(1), otherViewsFramesRecv: theirs.length, drawsPerSec: +(draws.length / fwin).toFixed(1), acks: acks.length,
      frameGapMs: stats(gaps), recvToAckStartMs: stats(decodeDraw), ackHttpMs: stats(acks.map((a) => a.t1 - a.t0)), ackStatuses: [...new Set(acks.map((a) => a.status))],
      avgFrameKB: +(mine.reduce((s, x) => s + x.bytes, 0) / Math.max(1, mine.length) / 1024).toFixed(1) };
  });
  const sec = (w1 - w0) / 1000;
  out.phases.steady = { windowS: sec, views: per, host: { before: u0, after: u1, hostCpuPct: +(((u1.hostCpuS - u0.hostCpuS) / sec) * 100).toFixed(1), engineCpuPct: +(((u1.engineCpuS - u0.engineCpuS) / sec) * 100).toFixed(1) } };
  console.log(JSON.stringify(out.phases.steady, null, 1));
  check(per.every((v) => v.ownFps > 25 && v.drawsPerSec > 25), "both Browser views draw live frames (>25 fps) at once", per.map((v) => [v.ownFps, v.drawsPerSec]));
  check(per.every((v) => v.otherViewsFramesRecv > 100 && v.acks <= v.ownFramesRecv + 3), "views receive the other view's frames but ack only their own", per.map((v) => [v.otherViewsFramesRecv, v.acks, v.ownFramesRecv]));
  check(per.every((v) => v.ackStatuses.length === 1 && v.ackStatuses[0] === 200), "every ack was accepted (200)", per.map((v) => v.ackStatuses));

  // ---------------- lag: stall the TCP read side of the view that shows page B while page A floods it
  // Page B: the page whose animation the harness toggles (/ctl/b). Which view shows it is read off the page contents: the toggled one stops producing frames.
  web.state.b = 0; await sleep(2500);
  const quiet = await snap();
  // The page that went quiet is the one whose frames stopped: find it by recent frames per page id.
  const recentIds = new Map(); for (const f of quiet[0].frames.filter((x) => x.t > Date.now() - 1500)) recentIds.set(f.id, (recentIds.get(f.id) ?? 0) + 1);
  const movingId = [...recentIds.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  const pageB = idOf.find((id) => id !== movingId) ?? idOf[1]; const pageA = movingId;
  const vB = idOf.indexOf(pageB), vA = idOf.indexOf(pageA);
  if (vA < 0 || vB < 0 || vA === vB) throw new Error(`Cannot identify moving and static pages. Acked: ${JSON.stringify(idOf)}. Recent frames: ${JSON.stringify([...recentIds])}`);
  const instB = quiet[vB].inst, instA = quiet[vA].inst;
  check(vB !== vA && !!pageA && !!pageB, "page B went static; page A (other view) keeps animating", { pageA, pageB, instA, instB });
  if (!px.socks.has(instB)) throw new Error("No events socket for page B reached the IPv6 stall proxy");
  px.stall(instB);
  const stallT = Date.now();
  await sleep(4500);                                   // page A floods the stalled socket of view B
  web.state.b = 1; const bOnT = Date.now();            // page B starts animating behind a blocked socket
  await sleep(3500);
  const mid = await snap();
  const bFramesSeenByA = mid[vA].frames.filter((x) => x.id === pageB && x.t >= bOnT).length;
  const bDrawsDuring = mid[vB].draws.filter((t) => t >= bOnT).length;
  check(bDrawsDuring === 0, "view B draws no new frames while its socket is blocked", bDrawsDuring);
  const aDraws = mid[vA].draws.filter((t) => t >= stallT && t < stallT + 8000);
  const aGaps = aDraws.slice(1).map((t, i) => t - aDraws[i]);
  check(bFramesSeenByA >= 1 && bFramesSeenByA <= 4, "while view B's socket is stalled its page emits only a window's worth of frames (seen on view A) and then goes quiet", { bFramesSeenByA });
  check(aDraws.length / 8 > 25 && Math.max(...aGaps) < 250, "view A keeps drawing smoothly through view B's stall", { fps: +(aDraws.length / 8).toFixed(1), p95GapMs: pct(aGaps, 0.95), maxGapMs: +Math.max(...aGaps).toFixed(1) });
  check(mid[vB].lagged.length === 0, "view B has seen no lag marker yet (its socket is blocked, not drained)", mid[vB].lagged.length);
  // resume
  const resumeT = Date.now(); px.release(instB);
  await sleep(4000);
  const end = await snap();
  const B = end[vB], A = end[vA];
  const lag = B.lagged.filter((l) => l.t >= resumeT - 50);
  const bAfter = B.frames.filter((x) => x.id === pageB && x.t >= resumeT);
  const bDrawAfter = B.draws.filter((t) => t >= resumeT);
  const lastSeenByA = mid[vA].frames.filter((x) => x.id === pageB).at(-1);   // the host's newest frame of page B before the stall ended
  if (!lastSeenByA) throw new Error("View A never received a frame for page B to compare with the replay");
  const firstAfterLag = lag[0] ? B.frames.find((x) => x.id === pageB && x.t >= lag[0].t) : null;
  const ackAfter = B.acks.filter((a) => a.t0 >= resumeT && a.id === pageB);
  const newest = bAfter.filter((x) => x.seq > lastSeenByA.seq)[0];
  out.phases.lag = { stallMs: resumeT - stallT, laggedEvents: lag.length, lagToFirstB_ms: lag[0] && firstAfterLag ? +(firstAfterLag.t - lag[0].t).toFixed(1) : null, hostNewestBeforeResume: lastSeenByA && [lastSeenByA.seq, lastSeenByA.gen],
    replayedFirst: firstAfterLag && [firstAfterLag.seq, firstAfterLag.gen], resumeToFirstNewFrameMs: newest ? +(newest.t - resumeT).toFixed(1) : null, resumeToFirstDrawMs: bDrawAfter[0] ? +(bDrawAfter[0] - resumeT).toFixed(1) : null,
    bDrawFpsLast2s: +(B.draws.filter((t) => t >= Date.now() - 2000).length / 2).toFixed(1), aLagMarkers: A.lagged.length, ackStatuses: [...new Set(ackAfter.map((a) => a.status))] };
  console.log(JSON.stringify(out.phases.lag, null, 1));
  check(lag.length >= 1, "view B's Browser received events.lagged after its socket drained", lag.length);
  check(!!firstAfterLag && firstAfterLag.seq === lastSeenByA.seq && firstAfterLag.gen === lastSeenByA.gen, "first frame of page B after the lag marker is the host's newest frame of it (same seq + generation)", { replay: out.phases.lag.replayedFirst, host: out.phases.lag.hostNewestBeforeResume });
  check(!!newest && ackAfter.some((a) => a.seq === lastSeenByA.seq && a.gen === lastSeenByA.gen && a.status === 200), "view B acks the replayed frame (accepted) and page B resumes", { firstAckSeq: ackAfter[0]?.seq, resumeToNewFrameMs: out.phases.lag.resumeToFirstNewFrameMs });
  check(out.phases.lag.bDrawFpsLast2s > 25, "page B draws at a normal rate again", out.phases.lag.bDrawFpsLast2s);
  check(A.lagged.length === 0, "view A never lagged and was never given a replay (the other viewer's recovery did not touch it)", A.lagged.length);
  // ack accounting for view A across the whole run: only page A
  // After the split (the steady window onwards) each view acks exactly one page: its own. (Before the split view A held both tabs.)
  check(ackedPages(A).length === 1 && ackedPages(B).length === 1 && ackedPages(A)[0] === pageA && ackedPages(B)[0] === pageB, "from the split on each view acked exactly one page (its own), through the stall and the replay", [ackedPages(A), ackedPages(B)]);
  const bf = B.frames.filter((x) => x.t >= resumeT - 100);
  out.phases.lag.afterResume = { lagMarkerOffsetsMs: lag.map((l) => Math.round(l.t - resumeT)),
    frameGapsOver50ms: bf.slice(1).map((x, i) => [Math.round(bf[i].t - resumeT), Math.round(x.t - bf[i].t), x.id === pageB ? "B" : "A"]).filter((g) => g[1] > 50),
    framesPerPageFirst400ms: Object.fromEntries([pageA, pageB].map((p) => [p === pageA ? "A" : "B", bf.filter((x) => x.id === p && x.t < resumeT + 400).length])) };
  out.phases.lag.laggedMarkersOnB = lag.map((l) => l.raw);
  out.finalHost = hostUse();
  out.pageErrors = pageErrors;
  out.consoleDiagnostics = errors.slice(0, 10);
  check(pageErrors.length === 0, "no uncaught page errors", pageErrors);
} catch (e) { console.log("ERROR", e); out.error = String(e.stack ?? e); console.log(page?.frames().map((f) => f.url().slice(-80)).join("\n")); await page?.screenshot({ path: process.env.ERROR_SHOT ?? join(tmpdir(), "mini-browser-frames-error.png") }).catch(() => {}); }
finally { await browser?.close().catch(() => {}); px?.close(); await h?.stop().catch((e) => { out.error ??= String(e); }); web.close(); }
out.hostStderr = h?.stderr().slice(0, 600) ?? "";
writeFileSync(process.env.OUT ?? join(tmpdir(), "mini-browser-frame-ui.json"), JSON.stringify(out, null, 1));
console.log(out.checks.filter((c) => !c.ok).length || out.error ? "FAILURES" : "ALL OK", out.hostStderr ? "\nhost stderr:\n" + out.hostStderr : "");
process.exit(out.error || out.checks.some((c) => !c.ok) ? 1 : 0);
