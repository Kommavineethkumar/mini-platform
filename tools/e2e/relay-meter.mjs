// Wire meter for the Relay efficiency E2E: counts what a real Chrome page actually sends and receives through the tunnel.
// HTTP: per request, the encoded (on-the-wire) bytes from Chrome's own network stack. WebSocket: frames and payload bytes.
// Everything persisted goes through `redact` first; no URL query, header, cookie or body is ever stored.
import { Buffer } from "node:buffer";

/** Strip anything that looks like a credential (pair codes, bearer/session tokens, grants, device secrets) from a string. */
export const redact = (s) => String(s)
  .replace(/\b(?:mpair|mrs|mst|mdev|masset|mtok|mapp)_[A-Za-z0-9_-]+/g, "<redacted>")
  .replace(/([?&#](?:token|pair|device|d)=)[^&#\s"']+/g, "$1<redacted>")
  .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "<redacted>");

/** A path with ids, grants and bundler hashes folded away, so the same route always groups together. */
export const routeOf = (path) => path
  .replace(/^\/_relay\/assets\/[^/]+/, "/_relay/assets/:grant")
  .replace(/\/(?:[0-9a-f]{16,}|[A-Za-z0-9_-]{24,})(?=\/|$)/g, "/:id")
  .replace(/\/(?:n|v|ws|mrs|mdev|run|req|chat)_[A-Za-z0-9]+(?=\/|$)/g, "/:id")
  .replace(/-[A-Za-z0-9_]{8}(\.[a-z0-9]+)$/, "-[hash]$1");

const typeOf = (payload) => (typeof payload === "string" ? /"type"\s*:\s*"([^"]{1,64})"/.exec(payload.slice(0, 256))?.[1] : undefined) ?? "(untyped)";
const sizeOf = (payload) => (typeof payload === "string" ? Buffer.byteLength(payload) : payload?.length ?? 0);
const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
export const rpcTargets = ["GET /api/v1/sidebar", "GET /api/v1/data-protection/status", "PUT /api/v1/remote/shell-state"];

export class Meter {
  constructor() {
    this.phaseName = "setup"; this.http = []; this.sockets = []; this.tasks = new Set(); this.last = new Map();
    this.rpc = { requests: 0, sockets: 0, helloProtocol1: false, helloShapes: [], targets: [] };
    this.phaseSpan = new Map(); this.problems = []; this.events = [];
  }

  phase(name) {
    const now = Date.now();
    for (const [, span] of this.phaseSpan) span.end ??= now;
    this.phaseName = name; this.phaseSpan.set(name, { start: now, end: null });
  }

  /** Resolves when no request or frame has been seen for `quietMs` (or `maxMs` passes). Returns whether it went quiet. */
  async quiet(session, quietMs = 2500, maxMs = 25000) {
    const until = Date.now() + maxMs;
    while (Date.now() < until) {
      if (Date.now() - (this.last.get(session) ?? 0) >= quietMs) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  }

  /** Wait for every size lookup still in flight, so a snapshot never misses the tail of a phase. */
  async flush(ms = 5000) { await Promise.race([Promise.allSettled([...this.tasks]), new Promise((r) => setTimeout(r, ms))]); }

  openSockets(session, pathPart = "") { return this.sockets.filter((s) => s.session === session && s.closedAt === null && s.path.includes(pathPart)); }

  attach(page, session) {
    const touch = () => this.last.set(session, Date.now());
    const sourceOf = (req) => {
      try { const f = req.frame(); if (f === page.mainFrame()) return "shell"; return /\/apps\/(dev\.[A-Za-z0-9._-]+)\//.exec(f.url())?.[1] ?? "frame"; } catch { return "other"; }
    };
    const track = (promise) => { const t = promise.catch(() => {}).finally(() => this.tasks.delete(t)); this.tasks.add(t); };
    const records = new Map();
    page.on("request", (req) => {
      touch();
      const url = new URL(req.url());
      const rec = { session, phase: this.phaseName, t: Date.now(), method: req.method(), path: redact(url.pathname), route: redact(routeOf(url.pathname)), type: req.resourceType(), source: sourceOf(req), status: null, failed: null, reqBytes: 0, headerBytes: 0, bodyBytes: 0, ms: null };
      records.set(req, rec); this.http.push(rec);
      if (url.pathname === "/_relay/rpc") this.rpc.requests++;
    });
    const finish = (req, ok) => track((async () => {
      const rec = records.get(req); if (!rec) return; touch(); rec.ms = Date.now() - rec.t;
      if (!ok) { rec.failed = redact(req.failure()?.errorText ?? "failed"); return; }
      const response = await req.response(); rec.status = response?.status() ?? null;
      try { const s = await req.sizes(); rec.reqBytes = s.requestHeadersSize + s.requestBodySize; rec.headerBytes = s.responseHeadersSize; rec.bodyBytes = s.responseBodySize; } catch { /* a request can finish without sizes (e.g. a cache hit) */ }
      if (rec.path === "/_relay/rpc" && response && !this.rpc.helloProtocol1) {
        // Only the *shape* of an rpc hello is kept, never its content.
        const text = await response.text().catch(() => ""); this.noteRpcHello(text, "http");
      }
    })());
    page.on("requestfinished", (req) => finish(req, true));
    page.on("requestfailed", (req) => finish(req, false));
    page.on("websocket", (ws) => {
      touch();
      const path = redact(new URL(ws.url()).pathname);
      const rec = { session, path, openedAt: Date.now(), openPhase: this.phaseName, closedAt: null, closePhase: null, error: null, rpcReady: false, byPhase: {} };
      const pending = new Map();
      this.sockets.push(rec);
      if (path === "/_relay/rpc") this.rpc.sockets++;
      const bucket = () => (rec.byPhase[this.phaseName] ??= { rx: 0, tx: 0, bytesRx: 0, bytesTx: 0, types: {} });
      const frame = (dir) => ({ payload }) => {
        touch(); const b = bucket(), n = sizeOf(payload);
        let msg; if (path === "/_relay/rpc" && typeof payload === "string") { try { msg = JSON.parse(payload); } catch { /* malformed frame */ } }
        if (dir === "rx") { b.rx++; b.bytesRx += n; const t = path === "/_relay/rpc" ? (msg?.type === "hello" ? "hello" : "(untyped)") : typeOf(payload); b.types[t] = (b.types[t] ?? 0) + 1; } else { b.tx++; b.bytesTx += n; }
        if (path === "/_relay/rpc" && typeof payload === "string") {
          if (!this.rpc.helloProtocol1) this.noteRpcHello(payload, `ws-${dir}`);
          if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
          if (dir === "rx" && msg.type === "hello" && msg.protocol === 1) rec.rpcReady = true;
          if (typeof msg.id !== "string") return;
          if (dir === "tx") {
            const target = `${msg.method} ${typeof msg.path === "string" ? msg.path.split("?")[0] : ""}`;
            if (rpcTargets.includes(target)) {
              let row = this.rpc.targets.find((r) => r.session === session && r.phase === this.phaseName && r.target === target);
              if (!row) { row = { session, phase: this.phaseName, target, requests: 0, success: 0, use_http: 0, error: 0 }; this.rpc.targets.push(row); }
              row.requests++; pending.set(msg.id, row);
            }
          } else {
            const row = pending.get(msg.id); if (!row) return;
            pending.delete(msg.id);
            const outcome = msg.status === 0 && msg.code === "use_http" ? "use_http"
              : Number.isInteger(msg.status) && msg.status >= 200 && msg.status < 300 && Object.hasOwn(msg, "body") ? "success" : "error";
            row[outcome]++;
          }
        }
      };
      ws.on("framereceived", frame("rx")); ws.on("framesent", frame("tx"));
      ws.on("socketerror", (e) => { rec.error = redact(e); });
      ws.on("close", () => { touch(); rec.closedAt = Date.now(); rec.closePhase = this.phaseName; for (const row of pending.values()) row.error++; pending.clear(); });
    });
    page.on("pageerror", (e) => this.problems.push({ session, phase: this.phaseName, kind: "pageerror", text: redact(e.message).slice(0, 300) }));
    page.on("console", (m) => { if (m.type() === "error") this.problems.push({ session, phase: this.phaseName, kind: "console", text: redact(m.text()).slice(0, 300) }); });
  }

  noteRpcHello(text, via) {
    let j; try { j = JSON.parse(text); } catch { return; }
    const objs = Array.isArray(j) ? j : [j];
    for (const o of objs) {
      if (!o || typeof o !== "object") continue;
      const hello = o.type === "hello" || o.op === "hello" || o.method === "hello" || "hello" in o;
      const protocol = o.protocol ?? o.hello?.protocol ?? o.params?.protocol ?? o.result?.protocol;
      if (hello || protocol !== undefined) this.rpc.helloShapes.push({ via, keys: Object.keys(o).slice(0, 12), protocol: typeof protocol === "number" ? protocol : null });
      if (protocol === 1 && hello) this.rpc.helloProtocol1 = true;
    }
  }

  /** Totals for one phase. `session` limits it to one browser context (the measured one); omit for all. */
  summarize(phase, session) {
    const rows = this.http.filter((r) => r.phase === phase && (!session || r.session === session));
    const failed = rows.filter((r) => r.failed || (r.status ?? 0) >= 400);
    const routes = new Map();
    for (const r of rows) {
      const k = `${r.method} ${r.route}`; const e = routes.get(k) ?? { route: k, count: 0, failures: 0, bodyBytes: 0, headerBytes: 0 };
      e.count++; e.failures += r.failed || (r.status ?? 0) >= 400 ? 1 : 0; e.bodyBytes += r.bodyBytes; e.headerBytes += r.headerBytes; routes.set(k, e);
    }
    const bySource = {}; for (const r of rows) bySource[r.source] = (bySource[r.source] ?? 0) + 1;
    const statuses = {}; for (const r of rows) { const k = r.failed ? "failed" : String(r.status); statuses[k] = (statuses[k] ?? 0) + 1; }
    const socks = this.sockets.filter((s) => (!session || s.session === session));
    const ws = { opened: 0, closed: 0, rx: 0, tx: 0, bytesRx: 0, bytesTx: 0, types: {} };
    for (const s of socks) {
      if (s.openPhase === phase) ws.opened++;
      if (s.closePhase === phase) ws.closed++;
      const b = s.byPhase[phase]; if (!b) continue;
      ws.rx += b.rx; ws.tx += b.tx; ws.bytesRx += b.bytesRx; ws.bytesTx += b.bytesTx;
      for (const [t, n] of Object.entries(b.types)) ws.types[t] = (ws.types[t] ?? 0) + n;
    }
    const span = this.phaseSpan.get(phase);
    const api = rows.filter((r) => r.path.startsWith("/api/"));
    return {
      durationMs: span ? (span.end ?? Date.now()) - span.start : null,
      http: {
        requests: rows.length, apiRequests: api.length, apiFailures: api.filter((r) => r.failed || (r.status ?? 0) >= 400).length, failures: failed.length,
        responseBodyBytes: sum(rows, "bodyBytes"), responseHeaderBytes: sum(rows, "headerBytes"), requestBytes: sum(rows, "reqBytes"),
        apiResponseBodyBytes: sum(api, "bodyBytes"), statuses, bySource,
        routes: [...routes.values()].sort((a, b) => b.count - a.count || b.bodyBytes - a.bodyBytes),
        failureDetail: failed.slice(0, 25).map((r) => ({ method: r.method, path: r.path, status: r.status, failed: r.failed, source: r.source })),
      },
      ws,
    };
  }

  /** Phases in the order they ran, each summarized for `session`, plus the whole-run totals. */
  report(session) {
    const phases = {}; const total = { requests: 0, apiRequests: 0, failures: 0, responseBodyBytes: 0, wsFrames: 0, wsBytes: 0 };
    for (const name of this.phaseSpan.keys()) {
      const s = this.summarize(name, session); phases[name] = s;
      total.requests += s.http.requests; total.apiRequests += s.http.apiRequests; total.failures += s.http.failures; total.responseBodyBytes += s.http.responseBodyBytes;
      total.wsFrames += s.ws.rx + s.ws.tx; total.wsBytes += s.ws.bytesRx + s.ws.bytesTx;
    }
    return { session, phases, total };
  }
}
