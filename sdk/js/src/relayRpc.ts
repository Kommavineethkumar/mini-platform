import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

type State =
  | { kind: "idle"; retryAt: number }
  | { kind: "connecting"; socket: WebSocket; timer: ReturnType<typeof setTimeout> }
  | { kind: "ready"; socket: WebSocket; maxInFlight: number; maxBody: number }
  | { kind: "disabled" };
type Result =
  | { kind: "json"; status: number; body: unknown; empty: boolean }
  | { kind: "http" }
  | { kind: "disconnected" }
  | { kind: "error"; error: unknown };

export type RelayJsonResult =
  | { kind: "json"; status: number; ok: boolean; body: unknown }
  | { kind: "response"; response: Response };

const ENCODER = new TextEncoder();
const MAX_CLIENT_IN_FLIGHT = 64;
const MAX_BACKOFF_MS = 30_000;

function wireExceedsMax(wire: string, maxBody: number): boolean {
  // Worst-case UTF-8 expansion is 3 bytes per UTF-16 code unit; skip TextEncoder allocation when guaranteed to fit.
  if (wire.length * 3 <= maxBody) return false;
  if (wire.length > maxBody) return true;
  return ENCODER.encode(wire).byteLength > maxBody;
}

function buildRelayWsBase(hostUrl: string): string | null {
  if (!hostUrl.startsWith("https://")) return null;
  try {
    const url = new URL(hostUrl);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (hostname === "localhost" || hostname.endsWith(".localhost") || /^127\./.test(hostname)
      || hostname === "[::1]" || hostname.startsWith("[::ffff:7f") || hostname === "0.0.0.0") return null;
    url.protocol = "wss:";
    url.pathname = "/_relay/rpc";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

const RPC_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** Opportunistic Relay JSON transport. `http` must perform the original request, including its signal and overrides. */
export class RelayRpc {
  private state: State;
  private wsBase: string | null;
  private failures = 0;
  private nextId = 0;
  private pending = new Map<string, (result: Result) => void>();
  private inFlightGets = new Map<string, Promise<RelayJsonResult>>();
  private onWake: (() => void) | null = null;
  private instanceJson: string;

  constructor(private hostUrl: string, private token: string, private instance?: string) {
    this.wsBase = buildRelayWsBase(hostUrl);
    this.state = this.wsBase ? { kind: "idle", retryAt: 0 } : { kind: "disabled" };
    this.instanceJson = instance ? `,"instance":${JSON.stringify(instance)}` : "";
    if (this.wsBase && typeof window !== "undefined") {
      this.onWake = () => {
        if (this.state.kind === "idle" && this.failures > 0) {
          this.failures = 0;
          this.state = { kind: "idle", retryAt: 0 };
          this.connect();
        }
      };
      window.addEventListener("online", this.onWake);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", this.onWake);
      }
      // Eagerly warm the Relay RPC socket at construction so the startup burst hits WS instead of falling back to HTTP.
      this.connect();
    }
  }

  /** Eagerly opens the `/_relay/rpc` socket if idle so remote calls avoid HTTP cold-start latency. */
  preconnect(): void {
    this.connect();
  }

  /** A socket authenticates once. Never send a renewed identity over the old socket. */
  setToken(token: string): void {
    if (token === this.token) return;
    const prev = this.state;
    this.state = { kind: "disabled" };
    this.close(prev);
    this.inFlightGets.clear();
    for (const finish of this.pending.values()) finish({ kind: "error", error: this.networkError() });
    this.token = token;
    this.failures = 0;
    this.state = this.wsBase ? { kind: "idle", retryAt: 0 } : { kind: "disabled" };
    if (this.wsBase) this.connect();
  }

  dispose(): void {
    if (this.onWake && typeof window !== "undefined") {
      window.removeEventListener("online", this.onWake);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", this.onWake);
      }
      this.onWake = null;
    }
    const state = this.state;
    this.state = { kind: "disabled" };
    this.close(state);
    this.inFlightGets.clear();
    for (const finish of this.pending.values()) finish({ kind: "error", error: this.networkError() });
  }

  async request(method: string, path: string, body: unknown, init: RequestInit | undefined, http: () => Promise<Response>): Promise<Response> {
    const res = await this.requestJson(method, path, body, init, http);
    if (res.kind === "response") return res.response;
    const empty = res.status === 204 || res.status === 205 || res.status === 304;
    return new Response(empty ? null : JSON.stringify(res.body), { status: res.status, headers: { "Content-Type": "application/json" } });
  }

  /** Direct parsed-JSON variant: avoids stringify -> Response -> text() -> JSON.parse round-trip on Relay WS frames. */
  async requestJson(method: string, path: string, body: unknown, init: RequestInit | undefined, http: () => Promise<Response>): Promise<RelayJsonResult> {
    const signal = init?.signal;
    if (signal?.aborted) throw signal.reason;
    const viaHttp = async (): Promise<RelayJsonResult> => ({ kind: "response", response: await http() });
    // Fast path for local loopback / disabled RelayRpc: skip URL parsing, Reflect.ownKeys, and regex checks on every request.
    if (this.state.kind === "disabled") return viaHttp();
    // Any extra fetch semantics (headers, credentials, redirect, body, etc.) belong to HTTP.
    if (init && ((Object.getPrototypeOf(init) !== Object.prototype && Object.getPrototypeOf(init) !== null)
      || Reflect.ownKeys(init).some((key) => key !== "signal"))) return viaHttp();
    if (!RPC_METHODS.has(method) || !rpcPath(path)) return viaHttp();
    if ((method === "GET" || method === "HEAD") && body !== undefined) return viaHttp();
    if (body !== null && typeof body === "object" && !Array.isArray(body)
      && Object.getPrototypeOf(body) !== Object.prototype && Object.getPrototypeOf(body) !== null) return viaHttp();

    this.connect();
    const state = this.state;
    if (state.kind !== "ready") return viaHttp();
    if (state.socket.readyState !== 1) { this.failed(state.socket); return viaHttp(); }

    // Deduplicate concurrent identical GETs over high-RTT Relay so bursts share a single in-flight RPC frame.
    const dedupKey = method === "GET" ? path : null;
    if (dedupKey) {
      const shared = this.inFlightGets.get(dedupKey);
      if (shared) return await raceWithSignal(shared, signal);
    }

    if (this.pending.size >= state.maxInFlight) return viaHttp();
    const id = String(++this.nextId);
    let wire: string | undefined;
    try {
      // Serialize the body as fetch does, including toJSON's root key and omitted undefined fields.
      const json = body === undefined ? undefined : JSON.stringify(body);
      if (body === undefined || json !== undefined) {
        // `path` is already validated by `rpcPath` (no quotes, backslashes, or control chars).
        const bodyPart = json === undefined ? "" : `,"body":${json}`;
        wire = `{"id":"${id}","method":"${method}","path":"${path}"${this.instanceJson}${bodyPart}}`;
      }
    } catch { return viaHttp(); }
    if (wire === undefined || wireExceedsMax(wire, state.maxBody)) return viaHttp();
    // A user-supplied toJSON can abort, renew a token, or make another request.
    if (signal?.aborted) throw signal.reason;
    if (this.state !== state || this.pending.size >= state.maxInFlight) return viaHttp();

    const p = new Promise<RelayJsonResult>((resolve, reject) => {
      let settled = false;
      const abort = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", abort);
        reject(signal?.reason);
        // Keep the slot until the server replies or the call times out: abort cannot cancel dispatch.
      };
      // Isolate per-call timeouts: one slow call must not kill the entire socket and abort sibling RPCs.
      const timer = setTimeout(() => {
        const finish = this.pending.get(id);
        if (finish) {
          finish({
            kind: "error",
            error: new MiniApiError("timeout", "Relay RPC call timed out before a response arrived."),
          });
        }
      }, 30_000);
      this.pending.set(id, (result) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        this.pending.delete(id);
        if (settled) return;
        settled = true;
        this.settleWaiter(result, method, viaHttp, resolve, reject);
      });
      if (!dedupKey) {
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) { abort(); this.pending.get(id)?.({ kind: "error", error: signal.reason }); return; }
      }
      try { state.socket.send(wire); }
      catch { this.failed(state.socket); }
    });

    if (dedupKey) {
      this.inFlightGets.set(dedupKey, p);
      void p.finally(() => {
        if (this.inFlightGets.get(dedupKey) === p) this.inFlightGets.delete(dedupKey);
      });
      return await raceWithSignal(p, signal);
    }
    return await p;
  }

  private settleWaiter(
    result: Result,
    method: string,
    viaHttp: () => Promise<RelayJsonResult>,
    resolve: (value: RelayJsonResult | PromiseLike<RelayJsonResult>) => void,
    reject: (reason?: unknown) => void,
  ): void {
    try {
      if (result.kind === "disconnected") {
        if (method === "GET" || method === "HEAD") resolve(viaHttp());
        else reject(this.networkError());
      } else if (result.kind === "error") reject(result.error);
      else if (result.kind === "http") resolve(viaHttp());
      else resolve({ kind: "json", status: result.status, ok: result.status >= 200 && result.status < 300, body: result.empty ? null : result.body });
    } catch (error) { reject(error); }
  }

  private connect(): void {
    if (this.state.kind !== "idle" || Date.now() < this.state.retryAt
      || !this.wsBase || !this.token || typeof window === "undefined" || typeof document === "undefined" || typeof WebSocket === "undefined") return;
    const url = `${this.wsBase}?token=${encodeURIComponent(this.token)}`;
    try {
      const socket = new WebSocket(url);
      this.state = { kind: "connecting", socket, timer: setTimeout(() => this.failed(socket), 5_000) };
      socket.onmessage = (event) => this.message(socket, event.data);
      socket.onclose = socket.onerror = () => this.failed(socket);
    } catch { this.cooldown(false); }
  }

  private message(socket: WebSocket, data: unknown): void {
    const state = this.state;
    if ((state.kind !== "connecting" && state.kind !== "ready") || state.socket !== socket) return;
    let frame: unknown;
    try { frame = typeof data === "string" ? JSON.parse(data) : null; } catch { this.failed(socket, true); return; }
    if (!isRecord(frame)) { this.failed(socket, true); return; }
    if (state.kind === "connecting") {
      if (frame.type !== "hello" || frame.protocol !== 1
        || typeof frame.maxInFlight !== "number" || !Number.isSafeInteger(frame.maxInFlight) || frame.maxInFlight < 1
        || typeof frame.maxBody !== "number" || !Number.isSafeInteger(frame.maxBody) || frame.maxBody < 1) {
        this.failed(socket, true); return;
      }
      clearTimeout(state.timer);
      this.failures = 0;
      this.state = { kind: "ready", socket, maxInFlight: Math.min(MAX_CLIENT_IN_FLIGHT, frame.maxInFlight), maxBody: Math.min(1_048_576, frame.maxBody) };
      return;
    }
    if (typeof frame.id !== "string") { this.failed(socket, true); return; }
    const finish = this.pending.get(frame.id);
    if (frame.status === 0 && frame.code === "use_http") {
      this.failures = 0;
      finish?.({ kind: "http" });
    } else if (typeof frame.status === "number" && Number.isInteger(frame.status) && frame.status >= 200 && frame.status <= 599 && "body" in frame) {
      this.failures = 0;
      const empty = frame.status === 204 || frame.status === 205 || frame.status === 304;
      finish?.({ kind: "json", status: frame.status, body: frame.body, empty });
    } else this.failed(socket, true);
  }

  private failed(socket: WebSocket, unsupported = false): void {
    const state = this.state;
    if ((state.kind !== "connecting" && state.kind !== "ready") || state.socket !== socket) return;
    this.cooldown(unsupported);
    this.close(state);
    this.inFlightGets.clear();
    for (const finish of this.pending.values()) finish({ kind: "disconnected" });
  }

  private cooldown(unsupported: boolean): void {
    this.failures++;
    if (unsupported) {
      this.state = { kind: "disabled" };
      return;
    }
    const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(5, this.failures - 1));
    this.state = { kind: "idle", retryAt: Date.now() + base * (0.5 + Math.random() * 0.5) };
  }

  private close(state: State): void {
    if (state.kind !== "connecting" && state.kind !== "ready") return;
    if (state.kind === "connecting") clearTimeout(state.timer);
    state.socket.onmessage = state.socket.onclose = state.socket.onerror = null;
    try { state.socket.close(); } catch { /* already unavailable */ }
  }

  private networkError(): MiniApiError {
    return new MiniApiError("network_error", "Relay connection ended before a response arrived. The request outcome is unknown.");
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

/** Paths outside the server's bounded grammar retain their original HTTP behavior. */
function rpcPath(path: string): boolean {
  if (path.length > 2048 || !path.startsWith("/api/v1/")) return false;
  const [route, ...query] = path.slice(8).split("?");
  if (!route.split("/").every((part) => /^[A-Za-z0-9._~-]+$/.test(part) && part !== "." && part !== "..") || query.length > 1) return false;
  return query.length === 0 || query[0].split("&").every((pair) => {
    const split = pair.indexOf("=");
    const key = split < 0 ? pair : pair.slice(0, split), value = split < 0 ? "" : pair.slice(split + 1);
    return /^[A-Za-z0-9._~-]+$/.test(key) && key !== "." && key !== ".." && !key.toLowerCase().includes("token")
      && /^(?:[A-Za-z0-9._~+,:*-]|%[A-Fa-f0-9]{2})*$/.test(value);
  });
}
