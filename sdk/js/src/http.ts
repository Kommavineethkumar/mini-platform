import type { MiniError } from "@mini/types";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";
import { RelayRpc, type RelayJsonResult } from "./relayRpc";
import { wireJson } from "./wireJson";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Thin authenticated client for the host API (docs/HOST_API.md). */
export class HostClient {
  readonly hostUrl: string;
  private tok: string;
  private relay: RelayRpc;
  /** One ask for a new token at a time, however many calls were refused together. */
  private asking: Promise<unknown> | null = null;
  /**
   * `renew` asks whoever gave the token for a new one, and settles once it was set (`setToken`) or there is none. Without it (outside
   * the shell) a refused call simply fails.
   */
  constructor(hostUrl: string, token: string, private f: FetchLike, private instance?: string, private renew?: () => Promise<unknown>) {
    this.hostUrl = hostUrl.replace(/\/+$/, "");
    this.tok = token;
    this.relay = new RelayRpc(this.hostUrl, token, instance);
  }

  /** The current app token. The shell renews it before the 24 h lifetime ends (`token` message); every later call and new WebSocket uses the new one. */
  get token(): string { return this.tok; }
  /** Replace the token (the shell's `token` message, CONTRACT § 5). */
  setToken(token: string): void { this.tok = token; this.relay.setToken(token); }

  url(path: string, query?: Record<string, string | number | boolean | undefined>): string {
    let q = "";
    if (query) {
      const parts: string[] = [];
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
      if (parts.length) q = `?${parts.join("&")}`;
    }
    return `${this.hostUrl}${path}${q}`;
  }

  wsUrl(path: string, query: Record<string, string | number | undefined> = {}): string {
    return this.url(path, { ...query, token: this.tok }).replace(/^http/, "ws");
  }

  private baseHeaders(extra?: HeadersInit): Record<string, string> {
    return {
      Authorization: `Bearer ${this.tok}`,
      ...(this.instance ? { "X-Mini-Instance": this.instance } : {}),
      ...(extra as Record<string, string> | undefined),
    };
  }

  /** Close opportunistic relay transport and listeners. */
  dispose(): void { this.relay.dispose(); }

  /**
   * A new token to send a refused call again with, or null. `used` is the token it was sent with. Only for a call the host refused
   * for that token (`refusedToken`): the host says so before it reads anything else of the call, so nothing was done yet and sending
   * it once more cannot do it twice, a write included.
   */
  private async renewed(used: string): Promise<string | null> {
    if (this.tok !== used) return this.tok; // the shell already sent a new one while the call was on its way
    if (!this.renew) return null;
    this.asking ??= this.renew().finally(() => { this.asking = null; });
    try { await this.asking; } catch { return null; }
    return this.tok !== used ? this.tok : null;
  }

  private sendRaw(method: string, path: string, body: unknown, init: RequestInit = {}, preSerializedJson?: string): Promise<Response> {
    const headers = this.baseHeaders(init.headers);
    if (preSerializedJson !== undefined) {
      headers["Content-Type"] = "application/json";
      return this.send(path, { ...init, method, headers, body: preSerializedJson });
    }
    // A `FormData`, `Blob`, bytes or `URLSearchParams` body goes as it is (fetch sets the content type, with the multipart boundary); anything else is JSON.
    const rawBody = isRawBody(body);
    if (body !== undefined && !rawBody) headers["Content-Type"] = "application/json";
    return this.send(path, { ...init, method, headers, body: body === undefined ? undefined : rawBody ? (body as BodyInit) : wireJson(body) });
  }

  /** Low-level request: returns the Response even for non-2xx (the caller decides). Network failures become MiniApiError. */
  async raw(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<Response> {
    return this.sendRaw(method, path, body, init);
  }

  /** `fetch` against the host with the app token added: the escape hatch for responses that are not JSON (downloads, streams, multipart). `path` is a host path such as `/api/v1/status`; a full URL is refused, so the token never leaves the host. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = this.baseHeaders(init.headers);
    return this.send(path, { ...init, headers });
  }

  private async send(path: string, init: RequestInit & { headers: Record<string, string> }): Promise<Response> {
    const used = this.tok;
    const r = await this.sendOnce(path, init);
    // A stream was read by the first try and cannot be sent again; a caller's own `Authorization` is not ours to change.
    if (r.status !== 401 || isStream(init.body) || init.headers.Authorization !== `Bearer ${used}`) return r;
    if (!refusedToken(await r.clone().json().catch(() => null))) return r;
    const token = await this.renewed(used);
    // Once: a second refusal is the answer.
    return token ? this.sendOnce(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }) : r;
  }

  private async sendOnce(path: string, init: RequestInit): Promise<Response> {
    if (!isHostPath(path)) throw new MiniApiError("invalid_input", `"${String(path).slice(0, 60)}" is not a host path: use a path that starts with "/", such as "/api/v1/status".`);
    try {
      return await this.f(this.url(path), init);
    } catch (e) {
      // A caller's cancellation is not a host failure. `fetch` rejects with the signal's reason, which is an
      // `AbortError` only when `abort()` was given none (`AbortSignal.timeout` gives a `TimeoutError`).
      if (init.signal?.aborted || (e as Error)?.name === "AbortError") throw e;
      // Apps show this message to people as it is, so it is in their words; what the browser said is in `detail`.
      throw new MiniApiError("network_error", "Mini is not answering. Try again in a moment.", 0, { host: this.hostUrl, cause: (e as Error)?.message ?? String(e) });
    }
  }

  /** Over Relay's socket where there is one, else `raw`, which looks after a refused token itself. */
  private async json(method: string, path: string, body?: unknown, init?: RequestInit): Promise<RelayJsonResult> {
    const used = this.tok, go = () => this.relay.requestJson(method, path, body, init, (preJson) => this.sendRaw(method, path, body, init, preJson));
    const r = await go();
    return r.kind === "json" && r.status === 401 && refusedToken(r.body) && (await this.renewed(used)) ? go() : r;
  }

  /** JSON request. Throws MiniApiError for any non-2xx response. */
  async request<T = unknown>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
    const r = await this.json(method, path, body, init);
    if (r.kind === "json") {
      if (!r.ok) throw errorFrom(r.status, "", r.body, null);
      return r.body as T;
    }
    return (await readJson(r.response)) as T;
  }

  /** JSON request returning status + parsed body even for non-2xx responses (used by `invoke` for 200/202/403). */
  async requestJsonStatus(method: string, path: string, body?: unknown, init?: RequestInit): Promise<{ status: number; statusText: string; data: unknown }> {
    const r = await this.json(method, path, body, init);
    if (r.kind === "json") {
      return { status: r.status, statusText: "", data: r.body };
    }
    const text = await r.response.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: r.response.status, statusText: r.response.statusText, data };
  }
}

/** The host's 401 for the call's own token, said before it did anything (`detail.reason`, CONTRACT § 8). Another 401, a portal's say, is not one. */
const refusedToken = (body: unknown): boolean =>
  isRecord(body) && isRecord(body.error) && body.error.code === "unauthenticated" && isRecord(body.error.detail) && body.error.detail.reason === "token_refused";

const isStream = (b: unknown): boolean => typeof ReadableStream !== "undefined" && b instanceof ReadableStream;

/** A path on the host: starts with one `/` (not `//`, which a URL parser reads as another host). */
export const isHostPath = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && !p.includes("\\");

/** Bodies that must not be JSON-encoded. */
function isRawBody(b: unknown): boolean {
  if (b === null || typeof b !== "object") return false;
  const g = globalThis as Record<string, unknown>;
  const is = (name: string) => typeof g[name] === "function" && b instanceof (g[name] as new (...a: never[]) => object);
  return is("FormData") || is("Blob") || is("URLSearchParams") || is("ReadableStream") || b instanceof ArrayBuffer || ArrayBuffer.isView(b);
}

export async function readJson(r: Response): Promise<unknown> {
  const text = await r.text();
  let data: unknown = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!r.ok) throw errorFrom(r.status, r.statusText, data, r.headers?.get?.("retry-after"));
  return data;
}

/** `Retry-After` as milliseconds: whole or decimal seconds, or an HTTP date. */
export function parseRetryAfter(v: string | null | undefined, now = Date.now()): number | undefined {
  const s = (v ?? "").trim();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const at = Date.parse(s);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export function errorFrom(status: number, statusText: string, data: unknown, retryAfter?: string | null): MiniApiError {
  const err = isRecord(data) && isRecord(data.error) ? (data.error as unknown as MiniError) : null;
  const d = isRecord(err?.detail) ? (err!.detail as Record<string, unknown>) : {};
  const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
  const wait = parseRetryAfter(retryAfter) ?? (fin(d.retryAfterMs) ? d.retryAfterMs : fin(d.retryAfterSec) ? d.retryAfterSec * 1000 : undefined);
  if (err && typeof err.code === "string") return new MiniApiError(err.code, String(err.message ?? err.code), status, err.detail, wait);
  const code = status === 401 ? "unauthenticated" : status === 403 ? "forbidden" : status === 404 ? "not_found" : status === 400 ? "invalid_input" : "internal";
  return new MiniApiError(code, typeof data === "string" && data ? data : statusText || `HTTP ${status}`, status, undefined, wait);
}
