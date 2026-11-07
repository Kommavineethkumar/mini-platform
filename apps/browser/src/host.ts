// App-side bridge to the Mini shell and host.
//
// This is a thin local implementation of the `mini.*` surface from docs/APPS.md (ready, ui, kv, invoke, handle, on,
// webview, vault, notify) on top of CONTRACT.md § 5 (postMessage with the shell) and HOST_API.md (capabilities over HTTP,
// events over WebSocket). It exists because `@mini/sdk` does not export the runtime yet; once it does, replace this file
// with `export { mini } from "@mini/sdk"` (the call sites use the documented names only).
//
// Standalone mode (no parent window, e.g. `vite dev` or a screenshot harness): kv lives in localStorage, theme follows the
// OS, and host.webview is reported as `unsupported_role`, which makes the Browser fall back to an <iframe>.
import type { BridgeMessage, Context, ErrorCode, MiniError, Slot } from "@mini/types";

export interface Init {
  hostUrl: string; token: string;
  app: { id: string; version: string };
  view: { id: string; instance: string; slot: Slot; params?: any };
  context: Context; theme: "light" | "dark"; settings: Record<string, unknown>;
}
export interface Rect { x: number; y: number; w: number; h: number }
export interface WebviewEvent { type: "webview.event"; appId?: string; id: string; event: "navigated" | "title" | "loading" | "loaded" | "newWindow" | "download" | "closed"; url?: string; title?: string; loading?: boolean }

export class HostError extends Error implements MiniError {
  code: ErrorCode;
  detail?: unknown;
  constructor(code: ErrorCode, message: string, detail?: unknown) { super(message); this.code = code; this.detail = detail; }
}

type Listener<T> = (v: T) => void;
const standalone = typeof window !== "undefined" && window.parent === window;

let init: Init | null = null;
let readyP: Promise<Init> | null = null;
let seq = 0;
const nid = () => `b${Date.now().toString(36)}${(++seq).toString(36)}`;
const pending = new Map<string, (m: any) => void>();
const listeners: Record<string, Set<Listener<any>>> = {};
const handlers = new Map<string, (input: any) => Promise<unknown> | unknown>();
let lastRect: Rect | null = null;
/** The shell sends `visibility` right after `init`, before views mount; remember it. */
let lastVisible = true;

function emit(type: string, v: unknown) { listeners[type]?.forEach((l) => { try { l(v); } catch (e) { console.error(e); } }); }
function on<T = any>(type: string, fn: Listener<T>): () => void {
  (listeners[type] ??= new Set()).add(fn);
  return () => listeners[type]!.delete(fn);
}

function post(msg: Record<string, unknown>) {
  if (standalone) return;
  window.parent.postMessage({ mini: 1, ...msg }, "*");
}

function request<T>(type: string, payload: Record<string, unknown> = {}, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nid();
    const t = setTimeout(() => { pending.delete(id); reject(new HostError("timeout", `The shell did not answer "${type}".`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m as T); });
    post({ type, id, ...payload });
  });
}

function onMessage(ev: MessageEvent) {
  if (ev.source !== window.parent) return;
  const m = ev.data as BridgeMessage & { re?: string };
  if (!m || (m as any).mini !== 1) return;
  if (m.re && pending.has(m.re)) { const f = pending.get(m.re)!; pending.delete(m.re); f(m); return; }
  switch (m.type) {
    case "theme": if (init) init.theme = m.theme; applyTheme(m.theme); emit("theme", m.theme); break;
    case "context": if (init) init.context = m.context; emit("context", m.context); break;
    case "visibility": lastVisible = m.visible; emit("visibility", m.visible); break;
    case "rect": lastRect = { x: m.x, y: m.y, w: m.w, h: m.h }; emit("rect", lastRect); break;
    case "settings": if (init) init.settings = m.settings; emit("settings", m.settings); break;
    case "command": void runCommand(m.name, m.args, m.id); break;
  }
}

async function runCommand(name: string, args: unknown, id?: string) {
  const h = handlers.get(name);
  if (!h) {
    if (id) post({ type: "commandResult", re: id, error: { code: "not_found", message: `The Browser has no handler for ${name}.` } });
    emit("command", { name, args });
    return;
  }
  try {
    const output = await h(args);
    if (id) post({ type: "commandResult", re: id, output });
  } catch (e) {
    const err = e as Partial<MiniError>;
    if (id) post({ type: "commandResult", re: id, error: { code: err.code ?? "internal", message: err.message ?? String(e), detail: err.detail } });
  }
}

export function applyTheme(t: "light" | "dark") {
  document.documentElement.classList.toggle("dark", t === "dark");
}

function ready(): Promise<Init> {
  if (readyP) return readyP;
  readyP = new Promise<Init>((resolve, reject) => {
    if (standalone) {
      const q = new URLSearchParams(location.search);
      const dark = q.get("theme") ? q.get("theme") === "dark" : matchMedia?.("(prefers-color-scheme: dark)").matches;
      init = {
        hostUrl: "", token: "", app: { id: "dev.mini.browser", version: "dev" },
        view: { id: q.get("view") ?? "main", instance: q.get("instance") ?? "standalone", slot: (q.get("slot") as Slot) ?? "pane" },
        context: { workspace: "local:standalone" }, theme: dark ? "dark" : "light", settings: {},
      };
      applyTheme(init.theme);
      resolve(init);
      return;
    }
    window.addEventListener("message", onMessage);
    const t = setTimeout(() => reject(new HostError("timeout", "The Mini shell did not answer. Open this app from inside Mini.")), 10000);
    const hello = (m: MessageEvent) => {
      if (m.source !== window.parent || m.data?.mini !== 1 || m.data.type !== "init") return;
      window.removeEventListener("message", hello);
      clearTimeout(t);
      init = m.data as Init;
      applyTheme(init.theme);
      resolve(init);
    };
    window.addEventListener("message", hello);
    post({ type: "hello" });
  });
  return readyP;
}

// ---------------------------------------------------------------- capabilities over HTTP

async function cap<T = any>(capability: string, op: string, args: Record<string, unknown> = {}): Promise<T> {
  const i = await ready();
  if (standalone) return standaloneCap(capability, op, args) as T;
  let res: Response;
  try {
    res = await fetch(`${i.hostUrl}/api/v1/cap/${capability}/${op}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${i.token}` }, body: JSON.stringify(args),
    });
  } catch (e) {
    throw new HostError("upstream_error", "Mini could not be reached. Check that it is still running.", String(e));
  }
  const text = await res.text();
  const body = text ? safeJson(text) : {};
  if (!res.ok) {
    const e = (body as any)?.error;
    throw new HostError((e?.code as ErrorCode) ?? "internal", e?.message ?? `The request failed (${res.status}).`, e?.detail);
  }
  return body as T;
}
const safeJson = (t: string) => { try { return JSON.parse(t); } catch { return {}; } };

const LS = "mini.browser.dev.";
function standaloneCap(capability: string, op: string, a: Record<string, any>): unknown {
  if (capability === "storage.kv") {
    if (op === "get") { const v = localStorage.getItem(LS + a.key); return { value: v == null ? null : JSON.parse(v) }; }
    if (op === "set") { localStorage.setItem(LS + a.key, JSON.stringify(a.value)); return {}; }
    if (op === "delete") { localStorage.removeItem(LS + a.key); return {}; }
    if (op === "list") return { keys: Object.keys(localStorage).filter((k) => k.startsWith(LS + (a.prefix ?? ""))).map((k) => k.slice(LS.length)) };
  }
  if (capability === "notify") return {};
  throw new HostError("unsupported_role", `${capability} is not available outside the Mini desktop app.`);
}

// ---------------------------------------------------------------- events socket (webview events)

let ws: WebSocket | null = null;
function ensureEvents() {
  if (ws || standalone || !init) return;
  const url = `${init.hostUrl.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(init.token)}`;
  const connect = () => {
    const s = new WebSocket(url);
    ws = s;
    s.onmessage = (m) => {
      const e = safeJson(String(m.data)) as any;
      if (e?.type === "webview.event" && (!e.appId || e.appId === init!.app.id)) emit("webview.event", e as WebviewEvent);
    };
    s.onclose = () => { if (ws === s) { ws = null; setTimeout(() => { if (!ws && listeners["webview.event"]?.size) connect(); }, 1500); } };
  };
  connect();
}

// ---------------------------------------------------------------- public surface

export const mini = {
  ready,
  get init() { return init; },
  get visible() { return lastVisible; },
  standalone,
  on,
  handle(action: string, fn: (input: any) => Promise<unknown> | unknown) { handlers.set(action, fn); },
  cap,
  async invoke(action: string, input?: unknown) {
    const i = await ready();
    const r = await fetch(`${i.hostUrl}/api/v1/actions/invoke`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${i.token}` }, body: JSON.stringify({ action, input, context: i.context }) });
    return r.json();
  },
  ui: {
    setTitle(title: string, subtitle?: string) { post({ type: "setTitle", title, subtitle }); },
    openView(v: { app?: string; view: string; slot?: Slot; params?: unknown }) { post({ type: "openView", ...v }); },
    toast(text: string, action?: string) { post({ type: "toast", text, action }); },
    focus() { post({ type: "focus" }); },
    /** Rect of this app's iframe in window coordinates. Resolves to null when there is no shell (standalone). */
    async rect(): Promise<Rect | null> {
      if (standalone) return null;
      if (lastRect) { post({ type: "requestRect" }); return lastRect; }
      try {
        const m = await request<{ x: number; y: number; w: number; h: number }>("requestRect");
        lastRect = { x: m.x, y: m.y, w: m.w, h: m.h };
        return lastRect;
      } catch { return null; }
    },
    requestRect() { post({ type: "requestRect" }); },
    get lastRect() { return lastRect; },
  },
  kv: {
    async get<T = any>(key: string): Promise<T | undefined> { const r = await cap<{ value?: T | null }>("storage.kv", "get", { key }); return r?.value ?? undefined; },
    async set(key: string, value: unknown) { await cap("storage.kv", "set", { key, value }); },
    async delete(key: string) { await cap("storage.kv", "delete", { key }); },
    async list(prefix = ""): Promise<string[]> { return (await cap<{ keys: string[] }>("storage.kv", "list", { prefix })).keys ?? []; },
  },
  webview: {
    create: (a: { url: string; bounds: Rect; private?: boolean; agent?: boolean }) =>
      cap<{ id: string }>("host.webview", "create", { url: a.url, bounds: toBounds(a.bounds), private: !!a.private, agent: !!a.agent, viewInstance: init?.view.instance }),
    navigate: (id: string, url: string) => cap("host.webview", "navigate", { id, url }),
    setBounds: (id: string, b: Rect) => cap("host.webview", "setBounds", { id, bounds: toBounds(b) }),
    show: (id: string) => cap("host.webview", "show", { id }),
    hide: (id: string) => cap("host.webview", "hide", { id }),
    back: (id: string) => cap("host.webview", "back", { id }),
    forward: (id: string) => cap("host.webview", "forward", { id }),
    reload: (id: string) => cap("host.webview", "reload", { id }),
    stop: (id: string) => cap("host.webview", "stop", { id }),
    close: (id: string) => cap("host.webview", "close", { id }),
    zoom: (id: string, factor: number) => cap("host.webview", "zoom", { id, factor }),
    find: (id: string, text: string, backwards?: boolean) => cap<{ found: boolean }>("host.webview", "find", { id, text, backwards }),
    eval: async <T = any>(id: string, script: string): Promise<T> => (await cap<{ result: T }>("host.webview", "eval", { id, script })).result,
    capture: (id: string) => cap<{ png?: string; dataUrl?: string }>("host.webview", "capture", { id }),
    list: () => cap<{ webviews: { id: string; url: string; title: string; loading: boolean }[] }>("host.webview", "list", {}),
    onEvent(fn: Listener<WebviewEvent>) { const off = on("webview.event", fn); ensureEvents(); return off; },
  },
  vault: {
    list: (site?: string) => cap<any>("vault", "list", site ? { site } : {}),
    fill: (webviewId: string, itemId: string) => cap<{ filled?: boolean }>("vault", "fill", { webviewId, itemId }),
  },
  notify: {
    toast: (text: string) => cap("notify", "toast", { text }),
  },
};

function toBounds(r: Rect) { return { x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) }; }

export type Mini = typeof mini;
