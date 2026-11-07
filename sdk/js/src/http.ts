import type { MiniError } from "@mini/types";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Thin authenticated client for the host API (docs/HOST_API.md). */
export class HostClient {
  readonly hostUrl: string;
  constructor(hostUrl: string, readonly token: string, private f: FetchLike) {
    this.hostUrl = hostUrl.replace(/\/+$/, "");
  }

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
    return this.url(path, { ...query, token: this.token }).replace(/^http/, "ws");
  }

  /** Low-level request: returns the Response even for non-2xx (the caller decides). Network failures become MiniApiError. */
  async raw(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}`, ...(init.headers as Record<string, string> | undefined) };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      return await this.f(this.url(path), { ...init, method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      throw new MiniApiError("network_error", `Could not reach the Mini host at ${this.hostUrl}. ${(e as Error)?.message ?? ""}`.trim());
    }
  }

  /** JSON request. Throws MiniApiError for any non-2xx response. */
  async request<T = unknown>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
    const r = await this.raw(method, path, body, init);
    return (await readJson(r)) as T;
  }
}

export async function readJson(r: Response): Promise<unknown> {
  const text = await r.text();
  let data: unknown = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!r.ok) throw errorFrom(r.status, r.statusText, data);
  return data;
}

export function errorFrom(status: number, statusText: string, data: unknown): MiniApiError {
  const err = isRecord(data) && isRecord(data.error) ? (data.error as unknown as MiniError) : null;
  if (err && typeof err.code === "string") return new MiniApiError(err.code, String(err.message ?? err.code), status, err.detail);
  const code = status === 401 ? "unauthenticated" : status === 403 ? "forbidden" : status === 404 ? "not_found" : status === 400 ? "invalid_input" : "internal";
  return new MiniApiError(code, typeof data === "string" && data ? data : statusText || `HTTP ${status}`, status);
}
