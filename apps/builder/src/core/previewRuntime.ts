// createPreviewRuntime is self-contained so preview.ts can embed it in the sandboxed iframe.
//
// It gives the person's code a pretend `@mini/sdk` (kv, fs, net, notify, schedule, theme, context) that answers offline, and it
// enforces the manifest the same way the host would: a capability that is not asked for is refused, a read-only folder cannot be
// written, a host not on the list cannot be reached. So the preview shows what the installed app would do.

export interface PreviewConfig {
  app: { id: string; version: string };
  theme: "light" | "dark";
  context: { workspace: string };
  /** The capabilities the manifest asks for. */
  caps: string[];
  hosts: string[];
  fsMode: "r" | "rw";
  /** What storage.kv holds when the preview starts. */
  kv: Record<string, unknown>;
  /** The pretend answer of every net.fetch: up (200) or down (503). */
  endpointUp: boolean;
  /** Action id → "worker" | "ui". */
  handlers: Record<string, "worker" | "ui">;
  externalActions?: string[];
  viewCode: string;
  workerCode: string;
  /**
   * An html app (`draft.app`): its page. Set, the config is not for this runtime: `viewCode`/`workerCode` are empty and a replay
   * runs the page's smoke run in a frame (usePreview `runFixtureInFrame`) instead of fixture steps.
   */
  appHtml?: string;
}

export interface PreviewEnv {
  post(message: Record<string, unknown>): void;
  document?: {
    getElementById(id: string): unknown;
    documentElement?: { classList: { toggle(c: string, force?: boolean): unknown }; dataset: Record<string, string | undefined> };
    querySelectorAll?(selector: string): ArrayLike<{ textContent: string | null }>;
  };
  globals: { preact?: Record<string, any>; hooks?: Record<string, any> };
  onMessage(fn: (data: any) => void): void;
}

export interface PreviewApi {
  run(action: string, input: unknown): Promise<unknown>;
  /** For tests: the pretend storage and files. */
  state: { kv: Map<string, unknown>; fs: Map<string, string>; schedules: Map<string, Record<string, unknown>> };
}

type Execute = (body: string, scope: Record<string, unknown>) => unknown;

/** In-process entry point for Node fixtures. Browser previews supply their own script loader. */
export function previewRuntime(cfg: PreviewConfig, env: PreviewEnv): PreviewApi {
  return createPreviewRuntime(cfg, env, (body, scope) => new Function(...Object.keys(scope), body)(...Object.values(scope)));
}

export function createPreviewRuntime(cfg: PreviewConfig, env: PreviewEnv, execute: Execute): PreviewApi {
  const post = env.post;
  const kvStore = new Map<string, unknown>(Object.entries(cfg.kv || {}));
  const fsStore = new Map<string, string>();
  const schedules = new Map<string, Record<string, unknown>>();
  const uiHandlers = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  const listeners = new Map<string, Array<(v: unknown) => void>>();
  let workerTable: Record<string, unknown> | null = null;

  const mkErr = (code: string, message: string) => Object.assign(new Error(message), { code });
  const errorInfo = (e: { code?: unknown; message?: unknown } | null | undefined) => ({
    code: typeof e?.code === "string" && e.code ? e.code : "worker_error",
    message: String(e?.message || e),
  });
  const note = (kind: string, what: string, detail?: unknown) => post({ type: "call", kind, what, detail });

  const hostOk = (url: string) => {
    let host = "";
    try { host = new URL(url).hostname.toLowerCase(); } catch { throw mkErr("invalid_input", "That is not a web address."); }
    return cfg.hosts.some((h) => { const p = h.toLowerCase().replace(/:\d+$/, ""); return p === "*" || p === host || (p.startsWith("*.") && host.endsWith(p.slice(1))); });
  };
  const relPath = (p: unknown) => String(p ?? "").replace(/^\/+/, "");

  async function cap(id: string, op: string, a?: any): Promise<any> {
    a = a || {};
    if (cfg.caps.indexOf(id) < 0) {
      note("denied", id + "." + op);
      throw mkErr("capability_not_declared", "This app did not ask for " + id + ". Add it under Permissions.");
    }
    switch (id) {
      case "storage.kv":
        note("cap", "storage.kv." + op, a.key);
        if (op === "get") return { value: kvStore.has(a.key) ? kvStore.get(a.key) : null };
        if (op === "set") { kvStore.set(a.key, JSON.parse(JSON.stringify(a.value === undefined ? null : a.value))); return {}; }
        if (op === "delete") { kvStore.delete(a.key); return {}; }
        if (op === "list") return { keys: [...kvStore.keys()].filter((k) => k.startsWith(a.prefix || "")) };
        break;
      case "host.fs":
        note("cap", "host.fs." + op, a.path);
        if (op === "read") { if (!fsStore.has(relPath(a.path))) throw mkErr("not_found", "No such file."); return { content: fsStore.get(relPath(a.path)) }; }
        if (op === "list") return { entries: [...fsStore.keys()].map((name) => ({ name, kind: "file", size: fsStore.get(name)!.length, mtime: 0 })) };
        if (op === "stat") { if (!fsStore.has(relPath(a.path))) throw mkErr("not_found", "No such file."); return { kind: "file", size: fsStore.get(relPath(a.path))!.length, mtime: 0 }; }
        if (cfg.fsMode !== "rw") throw mkErr("forbidden", "This app may only read files. Ask for read and change (rw) to write.");
        if (op === "write") { fsStore.set(relPath(a.path), String(a.content ?? "")); return {}; }
        if (op === "mkdir") return {};
        if (op === "remove") { fsStore.delete(relPath(a.path)); return {}; }
        break;
      case "net.fetch":
        note("cap", "net.fetch." + op, a.url);
        if (!hostOk(String(a.url))) throw mkErr("forbidden", "That host is not on the list this app may reach.");
        return cfg.endpointUp ? { status: 200, headers: {}, body: "ok" } : { status: 503, headers: {}, body: "unavailable" };
      case "notify":
        note("cap", "notify." + op, a.text);
        post({ type: "toast", text: String(a.text ?? "") });
        return {};
      case "schedule":
        note("cap", "schedule." + op, a.id);
        if (op === "set") { schedules.set(String(a.id), a); return {}; }
        if (op === "delete") { schedules.delete(String(a.id)); return {}; }
        if (op === "list") return { schedules: [...schedules.entries()].map(([id, s]) => ({ id, describe: String(s.every || s.daily || "scheduled"), nextAt: null })) };
        break;
      default:
        note("cap", id + "." + op, a);
        return {};
    }
    throw mkErr("not_found", id + " has no operation " + op + ".");
  }

  async function run(action: string, input: unknown, from?: string): Promise<unknown> {
    if (cfg.externalActions?.includes(action)) { note("ui", "Simulated connected action: " + action, input); return {sample:true,message:"Simulated data. Installed Mini will call the connected app."}; }
    const kind = cfg.handlers[action];
    if (!kind) throw mkErr("not_found", "This app has no action " + action + ".");
    post({ type: "action", action, from: from || "preview", input });
    try {
      let out: unknown;
      if (kind === "ui") {
        const h = uiHandlers.get(action);
        if (!h) throw mkErr("not_found", "The view does not handle " + action + " yet. Open the main view first.");
        out = await h(input, { actor: { kind: "user" }, context: cfg.context, policy: {} });
      } else {
        const fn = workerTable?.[action];
        if (typeof fn !== "function") throw mkErr("not_found", "The worker has no handler for " + action + ".");
        const ctx = {
          actor: { kind: "user" }, context: cfg.context, settings: {}, cap,
          invoke: (a: string, i: unknown) => run(a, i, "worker"),
          log: (...args: unknown[]) => note("log", "ctx.log", args.map(String).join(" ")),
          widgets: { update: async () => ({ accepted: true }) },
        };
        out = await fn(input, ctx);
      }
      post({ type: "result", action, ok: true, output: out === undefined ? null : out });
      return out;
    } catch (e: any) {
      post({ type: "result", action, ok: false, error: errorInfo(e) });
      throw e;
    }
  }

  const emit = (name: string, v: unknown) => listeners.get(name)?.forEach((f) => { f(v); });
  const mini: Record<string, any> = {
    ready: () => Promise.resolve({}),
    app: cfg.app,
    theme: cfg.theme,
    context: cfg.context,
    settings: {},
    view: { id: "main", instance: "preview", slot: "pane" },
    kv: {
      get: async (key: string) => { const r = await cap("storage.kv", "get", { key }); return r.value === null ? undefined : r.value; },
      set: (key: string, value: unknown) => cap("storage.kv", "set", { key, value }).then(() => undefined),
      delete: (key: string) => cap("storage.kv", "delete", { key }).then(() => undefined),
      list: async (prefix?: string) => (await cap("storage.kv", "list", { prefix })).keys,
    },
    fs: {
      read: async (path: string) => (await cap("host.fs", "read", { path })).content,
      write: (path: string, content: string, opts?: object) => cap("host.fs", "write", { path, content, ...opts }).then(() => undefined),
      list: async (path: string) => (await cap("host.fs", "list", { path })).entries,
      stat: (path: string) => cap("host.fs", "stat", { path }),
      mkdir: (path: string) => cap("host.fs", "mkdir", { path }).then(() => undefined),
      remove: (path: string) => cap("host.fs", "remove", { path }).then(() => undefined),
    },
    net: {
      fetch: async (url: string, init?: any) => {
        const r = await cap("net.fetch", "request", { method: (init && init.method) || "GET", url });
        return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers, text: async () => r.body, json: async () => JSON.parse(r.body) };
      },
    },
    notify: { toast: (t: unknown) => cap("notify", "toast", typeof t === "string" ? { text: t } : t) },
    ui: {
      setTitle: (title: string, subtitle?: string) => post({ type: "title", title, subtitle }),
      toast: (text: string) => post({ type: "toast", text }),
      openView: (o: unknown) => note("ui", "openView", o),
      focus: () => undefined,
    },
    call: (action: string, input?: unknown) => run(action, input === undefined ? {} : input, "view"),
    cap,
    handle: (name: string, fn: (input: unknown, ctx: unknown) => unknown) => { uiHandlers.set(name, fn); },
    on: (name: string, fn: (v: unknown) => void) => { listeners.set(name, [...(listeners.get(name) || []), fn]); return () => undefined; },
    typed: () => ({ call: (a: string, i?: unknown) => mini.call(a, i), handle: (a: string, f: any) => mini.handle(a, f) }),
  };

  const P = env.globals.preact || {};
  const H = env.globals.hooks || {};
  const scope: Record<string, unknown> = {
    mini, h: P.h, render: P.render, Fragment: P.Fragment, createContext: P.createContext, defineWorker: (t: unknown) => t,
    useState: H.useState, useEffect: H.useEffect, useRef: H.useRef, useMemo: H.useMemo, useCallback: H.useCallback, useReducer: H.useReducer, useLayoutEffect: H.useLayoutEffect,
  };

  // Imports become the globals above; `export default` becomes a value we can read back.
  const strip = (code: string) =>
    code
      .replace(/^[ \t]*import\s[^;]*?from\s*["'][^"']+["'];?/gm, "")
      .replace(/^[ \t]*import\s*["'][^"']+["'];?/gm, "")
      .replace(/\bexport\s+default\s+/, "const __default = ")
      .replace(/^[ \t]*export\s+/gm, "");
  const exec = (code: string, ret: string) => execute(strip(code) + "\n;return " + ret + ";", scope);
  const explain = (where: string, e: any) => {
    const m = String((e && e.message) || e);
    const hint = e instanceof SyntaxError ? " The preview runs plain JavaScript: take type annotations out of the preview copy, or check it in your build." : "";
    post({ type: "error", where, message: m + hint });
  };

  try {
    const table = exec(cfg.workerCode, "typeof __default === 'undefined' ? null : __default");
    if (table && (typeof table === "object" || typeof table === "function")) workerTable = table as Record<string, unknown>;
  } catch (e) { explain("worker", e); }
  if (env.document) {
    try { exec(cfg.viewCode, "0"); } catch (e) { explain("view", e); }
  }
  env.onMessage((d) => {
    if (d?.mini_preview_cmd !== 1) return;
    if (d.type === "run" && typeof d.action === "string" && Number.isSafeInteger(d.id)) {
      run(d.action, d.input).then(
        (out) => post({ type: "reply", id: d.id, ok: true, output: out }),
        (e) => post({ type: "reply", id: d.id, ok: false, error: errorInfo(e) }),
      );
    } else if (d.type === "theme" && (d.theme === "light" || d.theme === "dark")) {
      cfg.theme = d.theme;
      mini.theme = d.theme;
      if (env.document?.documentElement) {
        env.document.documentElement.classList.toggle("dark", d.theme === "dark");
        env.document.documentElement.dataset.theme = d.theme;
      }
      emit("theme", d.theme);
    } else if (d.type === "styles" && typeof d.styles === "string") {
      const styleEl = env.document?.querySelectorAll?.("style")?.[1];
      if (styleEl) styleEl.textContent = d.styles;
    } else if (d.type === "endpoint" && typeof d.endpointUp === "boolean") {
      cfg.endpointUp = d.endpointUp;
    }
  });
  post({ type: "ready" });
  return { run: (a, i) => run(a, i, "preview"), state: { kv: kvStore, fs: fsStore, schedules } };
}
