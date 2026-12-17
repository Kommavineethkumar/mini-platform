// Runtime inside a generated html app (build plan §1.8, with plan-review items 4 and 8). The
// generated page runs `appBootSource()` first; it defines `window.__mb`:
//
//   __mb.kv(host, { notify })  binds the storage shim to a host. `host.cap(capability, op, args)` is
//                              the capability route (`/api/v1/cap/{cap}/{op}`, added to
//                              installedRuntime in E12), not the actions-only `mini.call`.
//   __mb.memory(seed)          an in-frame host over a Map. The preview and the smoke run use it,
//                              seeded by the "With sample data" fixture, so they make no host calls.
//   __mb.start(fn, map?)       awaits the preload and runs the model's script, wrapped by
//                              buildAppDoc as `function(localStorage,sessionStorage,mini){…}`.
//                              `map = {at, from}` says document line `at` is line `from` of the
//                              model's file, so error lines point at what the model wrote.
//
// The model's script never sees the host: it gets two Storage-like shims and a frozen `mini` that
// has `notify` only when the app's derived capabilities include it, and `net`, `fs`, `model` and
// `activity` only for the uses the app declared and calls (core/app/uses.ts). In the preview and
// the smoke run those four never reach anything: `__mb.memory` refuses them with a plain sentence
// (`PREVIEW_NOTES`), which the app shows where the result would be. This runs in the
// app's own realm, so it is a convenience boundary, not a security one; the derived capabilities
// (storage.kv for its own namespace, notify) and the manifest's declared uses, which the host
// checks on every call, bound what a hostile script can reach.
//
// `bootRuntime` is serialised with `toString()` (as package.ts does with installedRuntime), so it
// must not reference anything outside its own body: constants come in through `config`.

import { PREVIEW_NOTES } from "./uses";

/** The kv key prefix the shim keeps localStorage under, so it never collides with other keys. */
export const KV_PREFIX = "ls:";
/** Most keys the preload reads; the host clamps `getPrefix` to this. */
export const PRELOAD_LIMIT = 2000;
/** Writes inside this window go out as one `setMany` / `deleteMany`. */
export const FLUSH_MS = 300;
/** The host's per-call batch limit for `setMany` / `deleteMany`. */
export const BATCH_MAX = 500;

/** What the shim talks to: the installed page's `cap()` or `__mb.memory(seed)`. */
export interface AppHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
}

/** Posted to the parent when the app's own code fails. `line` is in the model's file, when known. */
export interface AppErrorMessage {
  type: "app-error";
  message: string;
  line: number | null;
  /** Text of the button the person clicked last, if any. */
  trigger?: string;
}

/** Posted when saved data could not be read or written. Not the app's fault, so never a repair. */
export interface AppStorageErrorMessage {
  type: "app-storage-error";
  message: string;
}

interface BootConfig {
  prefix: string;
  limit: number;
  flushMs: number;
  batch: number;
  /** Capability id → what the in-frame host answers instead of reaching outside the preview. */
  notes: Record<string, string>;
}

/** The source the generated page runs before the model's script. */
export function appBootSource(): string {
  const config: BootConfig = { prefix: KV_PREFIX, limit: PRELOAD_LIMIT, flushMs: FLUSH_MS, batch: BATCH_MAX, notes: PREVIEW_NOTES };
  return `(${bootRuntime.toString()})(window,${JSON.stringify(config)});`;
}

type Listener = EventListenerOrEventListenerObject;
type LineMap = { at: number; from: number };

function bootRuntime(win: Window & { __mb?: unknown }, config: BootConfig) {
  if (win.__mb) return;
  const doc = win.document;
  const post = (msg: object) => {
    try {
      win.parent.postMessage(msg, "*");
    } catch {
      // A detached frame has nowhere to report to.
    }
  };
  const errors: Array<{ message: string; line: number | null; trigger?: string }> = [];
  let lineMap: LineMap | null = null;
  let trigger = "";

  // Storage-like object over a Map. `onWrite` / `onRemove` let localStorage persist; sessionStorage
  // passes neither.
  const storage = (map: Map<string, string>, onWrite?: (k: string, v: string) => void, onRemove?: (k: string) => void) =>
    Object.freeze({
      get length() {
        return map.size;
      },
      key(i: number) {
        return Array.from(map.keys())[i] ?? null;
      },
      getItem(k: string) {
        const v = map.get(String(k));
        return v === undefined ? null : v;
      },
      setItem(k: string, v: unknown) {
        const key = String(k);
        const value = String(v);
        map.set(key, value);
        onWrite?.(key, value);
      },
      removeItem(k: string) {
        const key = String(k);
        if (!map.delete(key)) return;
        onRemove?.(key);
      },
      clear() {
        for (const key of Array.from(map.keys())) {
          map.delete(key);
          onRemove?.(key);
        }
      },
    });

  let host: { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> } | null = null;
  let notify = false;
  let uses: string[] = [];
  let local: ReturnType<typeof storage> | null = null;
  let ready: Promise<void> | null = null;
  let flush: () => Promise<void> = async () => {};
  const session = storage(new Map());

  const kv = (h: typeof host, opts?: { notify?: boolean; uses?: string[] }) => {
    if (ready) return local;
    host = h;
    notify = !!opts?.notify;
    uses = Array.isArray(opts?.uses) ? opts.uses.map(String) : [];
    const values = new Map<string, string>();
    const sets = new Map<string, string>();
    const dels = new Set<string>();
    // Until the preload succeeds nothing is written back: an app that saw an empty list because
    // the read failed must not overwrite the person's saved data with it.
    let persist = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (persist && !timer) timer = setTimeout(() => void flush(), config.flushMs);
    };
    const chunks = <T>(items: T[]) => {
      const out: T[][] = [];
      for (let i = 0; i < items.length; i += config.batch) out.push(items.slice(i, i + config.batch));
      return out;
    };
    flush = async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!persist || !host || (!sets.size && !dels.size)) return;
      const entries = Array.from(sets, ([k, v]) => [config.prefix + k, v] as const);
      const keys = Array.from(dels, (k) => config.prefix + k);
      sets.clear();
      dels.clear();
      try {
        for (const part of chunks(entries)) await host.cap("storage.kv", "setMany", { entries: Object.fromEntries(part) });
        for (const part of chunks(keys)) await host.cap("storage.kv", "deleteMany", { keys: part });
      } catch (e) {
        post({ type: "app-storage-error", message: `Could not save: ${e instanceof Error ? e.message : String(e)}` });
      }
    };
    local = storage(
      values,
      (k, v) => {
        dels.delete(k);
        sets.set(k, v);
        schedule();
      },
      (k) => {
        sets.delete(k);
        dels.add(k);
        schedule();
      },
    );
    ready = (async () => {
      try {
        const res = (await h?.cap("storage.kv", "getPrefix", { prefix: config.prefix, limit: config.limit })) as {
          entries?: Array<{ key: string; value: unknown }>;
        } | null;
        for (const row of res?.entries ?? []) {
          if (typeof row?.key !== "string" || !row.key.startsWith(config.prefix)) continue;
          const key = row.key.slice(config.prefix.length);
          if (sets.has(key) || dels.has(key)) continue;
          values.set(key, typeof row.value === "string" ? row.value : JSON.stringify(row.value));
        }
        persist = true;
        schedule();
      } catch (e) {
        post({ type: "app-storage-error", message: `Could not load saved data: ${e instanceof Error ? e.message : String(e)}` });
      }
    })();
    return local;
  };

  const memory = (seed?: Record<string, unknown>) => {
    const data = new Map<string, unknown>();
    for (const [k, v] of Object.entries(seed ?? {})) data.set(config.prefix + k, v);
    return Object.freeze({
      async cap(capability: string, op: string, args: Record<string, unknown>) {
        // Nothing leaves the frame: what would reach the internet, files, a model or the activity log is refused in words.
        if (capability !== "storage.kv" && Object.hasOwn(config.notes, capability)) throw new Error(config.notes[capability]);
        if (capability !== "storage.kv") return { ok: true };
        if (op === "getPrefix") {
          const prefix = String(args.prefix ?? "");
          const rows = Array.from(data, ([key, value]) => ({ key, value })).filter((r) => r.key.startsWith(prefix));
          return { entries: rows.slice(0, Number(args.limit ?? rows.length)) };
        }
        if (op === "setMany") for (const [k, v] of Object.entries((args.entries ?? {}) as object)) data.set(k, v);
        if (op === "deleteMany") for (const k of (args.keys ?? []) as string[]) data.delete(k);
        return { ok: true };
      },
      /** What the app has saved, keyed as the app named it. The smoke run samples fixtures from it. */
      dump() {
        const out: Record<string, unknown> = {};
        for (const [k, v] of data) if (k.startsWith(config.prefix)) out[k.slice(config.prefix.length)] = v;
        return out;
      },
    });
  };

  const mapLine = (line: unknown): number | null => {
    if (typeof line !== "number" || !Number.isFinite(line) || line < 1) return null;
    if (!lineMap) return line;
    return line >= lineMap.at ? line - lineMap.at + lineMap.from : null;
  };
  // WebKit sets `line` on errors; elsewhere the first `:line:col` frame of the stack is ours.
  const lineOf = (err: unknown): number | null => {
    const e = err as { line?: unknown; stack?: unknown } | null;
    if (e && typeof e.line === "number") return mapLine(e.line);
    const stack = e && typeof e.stack === "string" ? e.stack : "";
    for (const frame of stack.split("\n")) {
      const m = /:(\d+):\d+\)?\s*$/.exec(frame);
      if (m) return mapLine(Number(m[1]));
    }
    return null;
  };
  const report = (message: string, line: number | null) => {
    const entry = { message: message || "Unknown error", line, ...(trigger ? { trigger } : {}) };
    errors.push(entry);
    post({ type: "app-error", ...entry });
  };
  const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

  const add = win.addEventListener.bind(win);
  add("error", (e: ErrorEvent) => report(e.message, e.lineno > 0 ? mapLine(e.lineno) : lineOf(e.error)));
  add("unhandledrejection", (e: PromiseRejectionEvent) => report(describe(e.reason), lineOf(e.reason)));
  doc.addEventListener(
    "click",
    (e) => {
      const button = (e.target as Element | null)?.closest?.("button");
      if (button) trigger = (button.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    },
    true,
  );

  // The model's script runs after the preload, so the document may already be ready: a
  // DOMContentLoaded / load listener added then would never fire. Run it on a microtask instead.
  let patched = false;
  const patch = () => {
    if (patched) return;
    patched = true;
    const late = (target: EventTarget, type: string) =>
      (type === "DOMContentLoaded" && doc.readyState !== "loading") || (type === "load" && target === win && doc.readyState === "complete");
    for (const target of [doc, win] as EventTarget[]) {
      const original = target.addEventListener;
      target.addEventListener = function (this: EventTarget, type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions) {
        original.call(this, type, listener, options);
        if (!listener || !late(target, type)) return;
        queueMicrotask(() => {
          const event = new Event(type);
          try {
            if (typeof listener === "function") listener.call(target, event);
            else listener.handleEvent(event);
          } catch (err) {
            report(describe(err), lineOf(err));
          }
        });
      };
    }
  };

  const start = async (fn: (localStorage: unknown, sessionStorage: unknown, mini: unknown) => unknown, map?: LineMap) => {
    if (map && Number.isFinite(map.at) && Number.isFinite(map.from)) lineMap = { at: map.at, from: map.from };
    const shim = local ?? kv(memory());
    await ready;
    patch();
    const h = host;
    const api: Record<string, unknown> = {};
    if (notify && h) api.notify = (text: unknown) => h.cap("notify", "toast", { text: String(text) }).then(() => undefined);
    if (h && uses.includes("net.fetch")) {
      api.net = Object.freeze({
        fetch: async (url: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown }) => {
          const args: Record<string, unknown> = { method: String(init?.method ?? "GET"), url: String(url), headers: init?.headers && typeof init.headers === "object" ? init.headers : {} };
          if (init?.body !== undefined && init.body !== null) args.body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
          const r = ((await h.cap("net.fetch", "request", args)) ?? {}) as { status?: unknown; headers?: unknown; body?: unknown; bodyBase64?: unknown };
          const status = typeof r.status === "number" ? r.status : 0;
          const text = () => {
            if (typeof r.body === "string") return r.body;
            if (typeof r.bodyBase64 !== "string") return "";
            return new TextDecoder().decode(Uint8Array.from(atob(r.bodyBase64), (c) => c.charCodeAt(0)));
          };
          return Object.freeze({
            status,
            ok: status >= 200 && status < 300,
            headers: r.headers && typeof r.headers === "object" ? r.headers : {},
            text: async () => text(),
            json: async () => JSON.parse(text()) as unknown,
          });
        },
      });
    }
    if (h && uses.includes("host.fs")) {
      const path = (p: unknown) => (p === undefined || p === null || p === "" ? "." : String(p));
      api.fs = Object.freeze({
        list: async (p?: unknown) => {
          const r = (await h.cap("host.fs", "list", { path: path(p) })) as { entries?: unknown } | null;
          return Array.isArray(r?.entries) ? r.entries : [];
        },
        read: async (p: unknown) => {
          const r = (await h.cap("host.fs", "read", { path: path(p) })) as { content?: unknown } | null;
          return typeof r?.content === "string" ? r.content : "";
        },
      });
    }
    if (h && uses.includes("model")) {
      api.model = Object.freeze({
        ask: async (input: unknown) => {
          const o = (input && typeof input === "object" ? input : { prompt: input }) as { system?: unknown; prompt?: unknown; maxTokens?: unknown };
          const max = typeof o.maxTokens === "number" && o.maxTokens > 0 ? Math.min(Math.floor(o.maxTokens), 4000) : 1000;
          const args: Record<string, unknown> = { messages: [{ role: "user", content: String(o.prompt ?? "") }], maxTokens: max, stream: false };
          if (typeof o.system === "string" && o.system) args.system = o.system;
          const r = (await h.cap("model", "complete", args)) as { text?: unknown } | null;
          return typeof r?.text === "string" ? r.text : "";
        },
      });
    }
    if (h && uses.includes("activity.read")) {
      api.activity = Object.freeze({
        list: async (o?: { limit?: unknown }) => {
          const limit = typeof o?.limit === "number" && o.limit > 0 ? Math.min(Math.floor(o.limit), 100) : 20;
          const r = (await h.cap("activity.read", "list", { limit })) as { items?: unknown } | null;
          return Array.isArray(r?.items) ? r.items : [];
        },
      });
    }
    const mini = Object.freeze(api);
    try {
      await fn(shim, session, mini);
    } catch (err) {
      report(describe(err), lineOf(err));
    }
  };

  const onHide = () => void flush();
  add("pagehide", onHide);
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden") onHide();
  });

  Object.defineProperty(win, "__mb", {
    value: Object.freeze({ kv, memory, start, flush: () => flush(), errors }),
    configurable: false,
    writable: false,
  });
}
