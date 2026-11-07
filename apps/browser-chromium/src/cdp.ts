// A small Chrome DevTools Protocol client over one browser-level WebSocket. Pages are reached with
// flat sessions (Target.attachToTarget {flatten: true}), so every tab shares the one socket that the
// host proxies (`/api/v1/service/{appId}/{id}/devtools/browser/<id>`).

export type CdpEvent = { method: string; params: any; sessionId?: string };
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; method: string; at: number };

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev: any) => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
  onclose: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
}

export class CdpError extends Error {
  constructor(readonly method: string, readonly code: number, message: string) {
    super(`${method}: ${message}`);
  }
}

export class Cdp {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(e: CdpEvent) => void>();
  private closedListeners = new Set<() => void>();
  closed = false;
  /** Last round-trip of a command, ms. */
  lastRtt = 0;

  private constructor(private ws: SocketLike) {
    ws.onmessage = (ev) => this.onMessage(typeof ev.data === "string" ? ev.data : String(ev.data));
    ws.onclose = () => this.onClosed();
    ws.onerror = () => {};
  }

  static connect(url: string, make: (url: string) => SocketLike = (u) => new WebSocket(u) as unknown as SocketLike, timeoutMs = 10_000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = make(url);
      const timer = setTimeout(() => { ws.close(); reject(new Error("The engine did not accept the DevTools connection in time.")); }, timeoutMs);
      ws.onopen = () => { clearTimeout(timer); resolve(new Cdp(ws)); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("Could not connect to the engine's DevTools endpoint.")); };
      ws.onclose = () => { clearTimeout(timer); reject(new Error("The engine closed the DevTools connection.")); };
    });
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The engine connection is closed."));
    const id = this.nextId++;
    const msg: Record<string, unknown> = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method, at: performance.now() });
      this.ws.send(JSON.stringify(msg));
    });
  }

  /** Fire and forget (input events, frame acks): errors are ignored. */
  post(method: string, params: Record<string, unknown> = {}, sessionId?: string): void {
    this.send(method, params, sessionId).catch(() => {});
  }

  on(cb: (e: CdpEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onClose(cb: () => void): () => void {
    this.closedListeners.add(cb);
    return () => this.closedListeners.delete(cb);
  }

  close(): void {
    this.ws.close();
    this.onClosed();
  }

  private onMessage(text: string) {
    let m: any;
    try { m = JSON.parse(text); } catch { return; }
    if (typeof m.id === "number") {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      this.lastRtt = performance.now() - p.at;
      if (m.error) p.reject(new CdpError(p.method, m.error.code ?? 0, m.error.message ?? "error"));
      else p.resolve(m.result ?? {});
      return;
    }
    if (typeof m.method === "string") {
      const ev: CdpEvent = { method: m.method, params: m.params ?? {}, sessionId: m.sessionId };
      for (const l of this.listeners) l(ev);
    }
  }

  private onClosed() {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) p.reject(new Error("The engine connection closed."));
    this.pending.clear();
    for (const l of this.closedListeners) l();
  }
}

/** `ws://127.0.0.1:9222/devtools/browser/abc` → the host proxy URL for the same path. */
export function proxiedWsUrl(debuggerUrl: string, hostUrl: string, proxyPath: string, token: string): string {
  const u = new URL(debuggerUrl);
  const base = hostUrl.replace(/\/+$/, "").replace(/^http/, "ws");
  return `${base}${proxyPath}${u.pathname}?token=${encodeURIComponent(token)}`;
}
