import type { BridgeEnv } from "../src/bridge";
import { createMini, MiniEnv } from "../src/mini";

export const INIT = {
  hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.test.app", version: "1.2.3" },
  view: { id: "main", instance: "i1", slot: "pane", params: { a: 1 } }, context: { workspace: "local:ws_1" }, theme: "dark", settings: { sort: "recent" },
};

/** A fake shell: the app's `window.parent` is one end of a MessageChannel. */
export function makeShell(opts: { autoInit?: boolean; init?: Record<string, unknown>; /** Ignore this many `hello` messages (a shell that is not listening yet). */ dropHellos?: number } = {}) {
  const ch = new MessageChannel();
  const fromApp: any[] = [];
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const autoInit = opts.autoInit ?? true;
  let toDrop = opts.dropHellos ?? 0;
  ch.port2.onmessage = (e) => {
    fromApp.push(e.data);
    if (e.data?.type === "hello" && toDrop > 0) { toDrop--; return; }
    if (autoInit && e.data?.type === "hello") ch.port2.postMessage({ mini: 1, type: "init", ...INIT, ...opts.init });
  };
  ch.port1.onmessage = (e) => listeners.forEach((cb) => cb(e.data, true));
  const bridge: BridgeEnv = {
    parent: { postMessage: (m) => ch.port1.postMessage(m) },
    isTop: false,
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  return {
    bridge, fromApp,
    /** Shell → app. */
    send: (m: Record<string, unknown>) => ch.port2.postMessage({ mini: 1, ...m }),
    /** Something that is not the parent window talking to the app. */
    stranger: (m: unknown) => listeners.forEach((cb) => cb(m, false)),
    close: () => { ch.port1.close(); ch.port2.close(); },
  };
}

export type Call = { method: string; url: string; headers: Record<string, string>; body: any };
export function makeFetch(handler: (c: Call) => Response | Promise<Response> | { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const call: Call = { method: String(init.method ?? "GET"), url, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const r = await handler(call);
    if (r instanceof Response) return r;
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

export const fakeRoot = () => { const classes = new Set<string>(); return { classes, classList: { toggle: (c: string, on?: boolean) => { (on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c); } } }; };

export async function readyMini(fetchHandler: Parameters<typeof makeFetch>[0] = () => ({ json: {} }), extra: Partial<MiniEnv> = {}) {
  const shell = makeShell();
  const f = makeFetch(fetchHandler);
  const root = fakeRoot();
  const mini = createMini({ bridge: shell.bridge, fetch: f.fetch, root, ...extra });
  await mini.ready();
  return { mini, shell, ...f, root };
}

export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** Minimal fake WebSocket for pty / events tests. */
export class FakeWS {
  static instances: FakeWS[] = [];
  binaryType = "blob"; readyState = 0; sent: unknown[] = [];
  onopen: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(public url: string) { FakeWS.instances.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; this.onclose?.(); }
  serverSend(data: unknown) { this.onmessage?.({ data }); }
}
