import { wireJson } from "./wireJson";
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
const MAX_CLIENT_IN_FLIGHT = 16;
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
  private unsupported = false;
  private nextId = 0;
  private pending = new Map<string, (result: Result) => void>();
  private inFlightGets = new Map<string, Promise<Result>>();
  private onWake: (() => void) | null = null;
  private instanceJson: string;

  constructor(hostUrl: string, private token: string, instance?: string) {
    this.wsBase = buildRelayWsBase(hostUrl);
    this.state = this.wsBase ? { kind: "idle", retryAt: 0 } : { kind: "disabled" };
    this.instanceJson = instance ? `,"instance":${JSON.stringify(instance)}` : "";
    if (this.wsBase && typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this.onWake = () => {
        if (!this.unsupported && (this.state.kind === "idle" || this.state.kind === "disabled") && this.failures > 0) {
          this.failures = 0;
          this.state = { kind: "idle", retryAt: 0 };
          this.connect();
        }
      };
      window.addEventListener("online", this.onWake);
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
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
    this.unsupported = false;
    this.state = this.wsBase ? { kind: "idle", retryAt: 0 } : { kind: "disabled" };
    if (this.wsBase && typeof window !== "undefined" && typeof window.addEventListener === "function") this.connect();
  }

  dispose(): void {
    if (this.onWake && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("online", this.onWake);
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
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
  async requestJson(method: string, path: string, body: unknown, init: RequestInit | undefined, http: (preSerializedJson?: string) => Promise<Response>): Promise<RelayJsonResult> {
    const signal = init?.signal;
    if (signal?.aborted) throw signal.reason;
    const viaHttp = async (preSerializedJson?: string): Promise<RelayJsonResult> => ({ kind: "response", response: await http(preSerializedJson) });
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

    const resolveResult = async (result: Result, preSerializedJson?: string): Promise<RelayJsonResult> => {
      if (result.kind === "disconnected") {
        if (method === "GET" || method === "HEAD") return viaHttp(preSerializedJson);
        throw this.networkError();
      }
      if (result.kind === "error") throw result.error;
      if (result.kind === "http") return viaHttp(preSerializedJson);
      return { kind: "json", status: result.status, ok: result.status >= 200 && result.status < 300, body: result.empty ? null : result.body };
    };

    // Deduplicate concurrent identical GETs over high-RTT Relay while keeping per-caller HTTP fallback isolated.
    const dedupKey = method === "GET" ? path : null;
    if (dedupKey) {
      const shared = this.inFlightGets.get(dedupKey);
      if (shared) return await resolveResult(await raceWithSignal(shared, signal));
    }

    if (this.pending.size >= state.maxInFlight) return viaHttp();
    const id = String(++this.nextId);
    let json: string | undefined;
    let wire: string | undefined;
    try {
      // Serialize the body as fetch does, including toJSON's root key and omitted undefined fields.
      json = body === undefined ? undefined : wireJson(body);
      if (body === undefined || json !== undefined) {
        // `path` is already validated by `rpcPath` (no quotes, backslashes, or control chars).
        const bodyPart = json === undefined ? "" : `,"body":${json}`;
        wire = `{"id":"${id}","method":"${method}","path":"${path}"${this.instanceJson}${bodyPart}}`;
      }
    } catch { return viaHttp(); }
    if (wire === undefined || wireExceedsMax(wire, state.maxBody)) return viaHttp(json);
    // A user-supplied toJSON can abort, renew a token, or make another request.
    if (signal?.aborted) throw signal.reason;
    if (this.state !== state || this.pending.size >= state.maxInFlight) return viaHttp(json);

    const rawPromise = new Promise<Result>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => this.failed(state.socket), 30_000);
      this.pending.set(id, (result) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (settled) return;
        settled = true;
        resolve(result);
      });
      try { state.socket.send(wire); }
      catch { this.failed(state.socket); }
    });

    if (dedupKey) {
      this.inFlightGets.set(dedupKey, rawPromise);
      rawPromise.then(
        () => { if (this.inFlightGets.get(dedupKey) === rawPromise) this.inFlightGets.delete(dedupKey); },
        () => { if (this.inFlightGets.get(dedupKey) === rawPromise) this.inFlightGets.delete(dedupKey); },
      );
    }

    return await resolveResult(await raceWithSignal(rawPromise, signal), json);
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
    if (unsupported) this.unsupported = true;
    if (unsupported || this.failures >= 3) {
      this.state = { kind: "disabled" };
      return;
    }
    const base = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** (this.failures - 1));
    this.state = { kind: "idle", retryAt: Date.now() + base * (0.75 + Math.random() * 0.5) };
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

const RPC_PART_RE = /^[A-Za-z0-9._~-]+$/;
const RPC_VALUE_RE = /^(?:[A-Za-z0-9._~+,:*-]|%[A-Fa-f0-9]{2})*$/;

/** Paths outside the server's bounded grammar retain their original HTTP behavior. */
function rpcPath(path: string): boolean {
  const len = path.length;
  if (len > 2048 || !path.startsWith("/api/v1/")) return false;
  const qIdx = path.indexOf("?", 8);
  const routeEnd = qIdx < 0 ? len : qIdx;
  // Reject multiple '?' characters in query string
  if (qIdx >= 0 && path.indexOf("?", qIdx + 1) >= 0) return false;
  // Validate route segments without allocating intermediate arrays
  let segStart = 8;
  for (let i = 8; i <= routeEnd; i++) {
    if (i === routeEnd || path.charCodeAt(i) === 47 /* '/' */) {
      const part = path.slice(segStart, i);
      if (!RPC_PART_RE.test(part) || part === "." || part === "..") return false;
      segStart = i + 1;
    }
  }
  if (qIdx < 0) return true;
  let pairStart = qIdx + 1;
  for (let i = pairStart; i <= len; i++) {
    if (i === len || path.charCodeAt(i) === 38 /* '&' */) {
      const pair = path.slice(pairStart, i);
      const split = pair.indexOf("=");
      const key = split < 0 ? pair : pair.slice(0, split);
      const value = split < 0 ? "" : pair.slice(split + 1);
      if (!RPC_PART_RE.test(key) || key === "." || key === ".." || key.toLowerCase().includes("token") || !RPC_VALUE_RE.test(value)) {
        return false;
      }
      pairStart = i + 1;
    }
  }
  return true;
}
