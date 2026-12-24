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
// has `notify`, `fetch`, `ask` and `use` (another app's read-only action, crossApp.ts), each only when the app's derived
// capabilities include it (`fetch` and `ask` come from reach.ts, through `__mbReach`), and `fs` and `activity` only for the
// uses the app declared and calls (core/app/uses.ts; `net.fetch` and `model` reach through `mini.fetch` and `mini.ask`).
// In the preview and the smoke run nothing outside the frame reaches anything: `__mb.memory` refuses it with a plain
// sentence (`PREVIEW_NOTES` for the declared uses), which the app shows where the result would be. This runs in the
// app's own realm, so it is a convenience boundary, not a security one; the derived capabilities in the manifest
// (storage.kv for its own namespace, notify, net.fetch for the sites the code names, model), the manifest's declared
// uses, which the host checks on every call, and the host's own checks bound what a hostile script can reach.
//
// `bootRuntime` is serialised with `toString()` (as package.ts does with installedRuntime), so it
// must not reference anything outside its own body: constants come in through `config`.

import { printBootSource } from "./print";
import { jobBootSource } from "./jobs";
import { toolBootSource } from "./tools";
import { linkBootSource, type OpenAnswer } from "./links";
import { type AppSurfaces, surfaceBootSource, WIDGET_KEY } from "./surfaces";
import { RECORD_PREFIX, SEEDED_KEY, type RecordStore } from "./records";
import { PREVIEW_NOTES } from "./uses";

/** The kv key prefix the shim keeps localStorage under, so it never collides with other keys. */
export const KV_PREFIX = "ls:";
/** Most keys the preload reads; the host clamps `getPrefix` to this. */
export const PRELOAD_LIMIT = 2000;
/** Writes inside this window go out as one `setMany` / `deleteMany`. */
export const FLUSH_MS = 300;
/** The host's per-call batch limit for `setMany` / `deleteMany`. */
export const BATCH_MAX = 500;
/** The most the host keeps under one key, as JSON (`crates/mini-caps/src/kv.rs` MAX_VALUE_BYTES). */
export const VALUE_MAX = 1024 * 1024;
/** The longest wait between tries at a save Mini refused, in ms. */
export const RETRY_MAX_MS = 30_000;

import { reachBootSource } from "./reach";

/** What the shim talks to: the installed page's `cap()` or `__mb.memory(seed)`. */
export interface AppHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  /** Calls `fn` with the keys of the app's own storage that changed, by whom ever; null when some may have been missed. */
  watch?(fn: (keys: string[] | null) => void): void;
  /** Moves one of the app's own daily triggers to another time (jobs.ts); null puts the app's own time back. */
  moveTime?(trigger: string, at: string | null): Promise<unknown>;
  /** For an app that keeps records: the store its page works over once its workspace can share them (docs/design/builder-team-data.md). */
  share?(own: RecordStore, tables: string[]): Promise<RecordStore>;
  /** For an app whose records can be shared: answers its actions that need the page. */
  onCommand?(fn: (name: string, args: unknown) => Promise<unknown>): void;
  /** Asks Mini to open a web address (links.ts). Absent in the preview and the smoke run, where nothing opens. */
  open?(url: string): Promise<OpenAnswer>;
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
  /** Prefix of the keys records are kept under (records.ts). */
  records: string;
  limit: number;
  flushMs: number;
  batch: number;
  valueMax: number;
  retryMax: number;
  /** localStorage keys an app writes for Mini as it draws: read again when they change elsewhere, but no reason to draw again. */
  quiet: string[];
  /** Capability id → what the in-frame host answers instead of reaching outside the preview. */
  notes: Record<string, string>;
}

/** The source the generated page runs before the model's script. */
export function appBootSource(surfaces?: Pick<AppSurfaces, "inbox" | "reminders" | "tables" | "links">, html = ""): string {
  const config: BootConfig = { prefix: KV_PREFIX, records: RECORD_PREFIX, limit: PRELOAD_LIMIT, flushMs: FLUSH_MS, batch: BATCH_MAX, valueMax: VALUE_MAX, retryMax: RETRY_MAX_MS, quiet: [WIDGET_KEY, SEEDED_KEY], notes: PREVIEW_NOTES };
  // An app that keeps records in tables, uses `mini.inbox` or keeps reminders also gets their page side (surfaces.ts), through `__mb.plug`;
  // so does one with tools or scheduled jobs (tools.ts, jobs.ts, read from `html`), and one that uses `mini.open` (links.ts).
  return `(${bootRuntime.toString()})(window,${JSON.stringify(config)});\n${reachBootSource()}${surfaceBootSource(surfaces)}${toolBootSource(html)}${jobBootSource(html)}${printBootSource(html)}${surfaces?.links ? linkBootSource() : ""}`;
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
  const storage = (map: Map<string, string>, onWrite?: (k: string, v: string) => void, onRemove?: (k: string) => void, refuse?: (k: string, v: string) => void) =>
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
        refuse?.(key, value);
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

  let host: { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>; watch?(fn: (keys: string[] | null) => void): void } | null = null;
  let notify = false;
  // What reach.ts needs to know about this app (`mini.fetch`, `mini.ask`); passed through to `__mbReach` untouched.
  let reach: unknown;
  // Cross-app data (core/app/crossApp.ts): true when the app's script calls `mini.use`, so `mini` is given it.
  let use = false;
  // The declared uses (core/app/uses.ts) present in the manifest, passed through the host.
  let uses: string[] = [];
  let local: ReturnType<typeof storage> | null = null;
  let ready: Promise<void> | null = null;
  let flush: () => Promise<void> = async () => {};
  let refresh: (keys: string[]) => Promise<void> = async () => {};
  const session = storage(new Map());

  // What could not be saved or read, by who says it (`values`, `records`, a file), until it works again. The person sees one
  // notice at the foot of the app. It sits in a shadow root, outside the app's own page: neither styles the other.
  type Trouble = "save" | "load" | "full";
  const troubles = new Map<string, Trouble>();
  let notice: HTMLElement | null = null;
  const TEXT: Record<Trouble, [title: string, what: string, button: string]> = {
    save: ["Your latest changes aren't saved.", "Keep this app open so you don't lose them. Mini keeps trying.", "Try again"],
    load: ["This app couldn't read what you saved.", "Nothing was deleted, but changes you make now aren't kept.", "Open again"],
    full: ["Your latest changes aren't saved.", "One list in this app is longer than Mini can keep. Take some of it out, or ask for a change in Builder so the app can hold more.", ""],
  };
  const showNotice = () => {
    const kinds = Array.from(troubles.values());
    const kind = (["load", "full", "save"] as const).find((k) => kinds.includes(k));
    if (!kind) {
      notice?.remove();
      notice = null;
      return;
    }
    if (notice?.getAttribute("data-mini-notice") === kind) return;
    notice?.remove();
    const el = doc.createElement("div");
    notice = el;
    el.setAttribute("data-mini-notice", kind);
    el.setAttribute("data-no-print", "");
    const root = el.attachShadow({ mode: "open" });
    const style = doc.createElement("style");
    style.textContent =
      ":host{position:fixed;left:0;right:0;bottom:16px;z-index:2147483000;display:flex;justify-content:center;padding:0 16px;pointer-events:none}" + // style-ok: in a shadow root over an app whose own layers are unknown
      "div{pointer-events:auto;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;max-width:560px;padding:12px 16px;background:var(--card);color:var(--text);border:1px solid var(--danger);border-radius:var(--r-lg);box-shadow:var(--shadow-2);font:14px/1.4 var(--font,system-ui)}" + // style-ok: the size is the generated app's own body text, kit.ts
      "p{margin:0;flex:1 1 240px}strong{display:block;font-weight:600}span{color:var(--muted)}" +
      "button{font:inherit;color:inherit;background:transparent;border:1px solid var(--border);border-radius:var(--r-md);min-height:32px;padding:4px 12px;cursor:pointer}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}" + // style-ok: a button the shadow root keeps the kit's classes from
      "@media print{:host{display:none}}";
    const [title, what, button] = TEXT[kind];
    const box = doc.createElement("div");
    box.setAttribute("role", "alert");
    const words = doc.createElement("p");
    const strong = doc.createElement("strong");
    strong.textContent = title;
    const more = doc.createElement("span");
    more.textContent = what;
    words.append(strong, more);
    box.append(words);
    if (button) {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = button;
      b.addEventListener("click", () => {
        if (kind === "load") win.location.reload();
        else void saveAll();
      });
      box.append(b);
    }
    root.append(style, box);
    doc.documentElement.append(el);
  };
  const trouble = (who: string, kind: Trouble | null, err?: unknown) => {
    if (kind === null) {
      if (troubles.delete(who)) showNotice();
      return;
    }
    const known = troubles.get(who) === kind;
    troubles.set(who, kind);
    if (!known) {
      const why = err === undefined ? "" : `: ${err instanceof Error ? err.message : String(err)}`;
      post({ type: "app-storage-error", message: `${kind === "load" ? "Could not load saved data" : "Could not save"}${why}` });
    }
    showNotice();
  };

  const kv = (h: typeof host, opts?: { notify?: boolean; reach?: unknown; use?: boolean; uses?: string[] }) => {
    if (ready) return local;
    host = h;
    notify = !!opts?.notify;
    reach = opts?.reach;
    use = !!opts?.use;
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
    // Keys whose write has gone out and not come back, how often, and when each was last written here.
    const sending = new Map<string, number>();
    const wrote = new Map<string, number>();
    let writes = 0;
    // Keys that changed elsewhere and are still to be read.
    const elsewhere = new Set<string>();
    let looking: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      if (looking || elsewhere.size === 0) return;
      looking = setTimeout(() => {
        looking = null;
        const keys = Array.from(elsewhere);
        elsewhere.clear();
        // What could not be read comes with the next change.
        void refresh(keys).catch(() => undefined);
      }, 30);
    };
    let failed = 0;
    flush = async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!persist || !host || (!sets.size && !dels.size)) return;
      const entries = Array.from(sets);
      const keys = Array.from(dels);
      sets.clear();
      dels.clear();
      const sent = [...entries.map(([k]) => k), ...keys];
      for (const k of sent) sending.set(k, (sending.get(k) ?? 0) + 1);
      try {
        while (entries.length > 0) {
          const part = entries.slice(0, config.batch);
          await host.cap("storage.kv", "setMany", { entries: Object.fromEntries(part.map(([k, v]) => [config.prefix + k, v])) });
          entries.splice(0, part.length);
        }
        while (keys.length > 0) {
          const part = keys.slice(0, config.batch);
          await host.cap("storage.kv", "deleteMany", { keys: part.map((k) => config.prefix + k) });
          keys.splice(0, part.length);
        }
        // Another save may still be waiting for its next try, or have been refused meanwhile.
        if (sets.size || dels.size) return;
        failed = 0;
        trouble("values", null);
      } catch (e) {
        // What was not saved is sent again, always as the app has it now: a later save may already have gone through.
        for (const k of [...entries.map(([key]) => key), ...keys]) {
          if (sets.has(k) || dels.has(k)) continue;
          const now = values.get(k);
          if (now === undefined) dels.add(k);
          else sets.set(k, now);
        }
        failed += 1;
        trouble("values", "save", e);
        if (!timer) timer = setTimeout(() => void flush(), Math.min(config.retryMax, 1000 * 2 ** failed));
      } finally {
        for (const k of sent) {
          const n = (sending.get(k) ?? 1) - 1;
          if (n > 0) sending.set(k, n);
          else sending.delete(k);
        }
        look();
      }
    };
    // What a job saved behind this page (jobs.ts), or another open copy of the app: read again and told as a browser tells it, with
    // a "storage" event. Not over a write of this page's own that is still on its way: that key is read once the write is there.
    refresh = async (keys) => {
      for (let i = 0; i < keys.length; i += config.batch) {
        const part = keys.slice(i, i + config.batch);
        const asked = writes;
        const res = (await host?.cap("storage.kv", "getMany", { keys: part.map((k) => config.prefix + k) })) as { values?: Record<string, unknown> } | null;
        if (!res?.values) return;
        for (const key of part) {
          if (sets.has(key) || dels.has(key) || sending.has(key) || (wrote.get(key) ?? 0) > asked) {
            elsewhere.add(key);
            continue;
          }
          const saved = res.values[config.prefix + key] ?? null;
          const newValue = saved === null || typeof saved === "string" ? saved : JSON.stringify(saved);
          const oldValue = values.get(key) ?? null;
          if (newValue === oldValue) continue;
          if (newValue === null) values.delete(key);
          else values.set(key, newValue);
          if (config.quiet.includes(key)) continue;
          const Told = (win as unknown as { StorageEvent: typeof StorageEvent }).StorageEvent;
          win.dispatchEvent(new Told("storage", { key, oldValue, newValue }));
        }
      }
      if (sets.size === 0 && dels.size === 0 && sending.size === 0) look();
    };
    // Mini tells which keys change only to an app that keeps records or has jobs (installedRuntime.ts `caps.watch`).
    const listen = () =>
      host?.watch?.((keys) => {
        if (keys) {
          for (const k of keys) if (k.startsWith(config.prefix)) elsewhere.add(k.slice(config.prefix.length));
          return look();
        }
        // Some changes were missed: every key there was or is now.
        void host?.cap("storage.kv", "list", { prefix: config.prefix }).then((res) => {
          for (const k of (res as { keys?: string[] } | null)?.keys ?? []) elsewhere.add(k.slice(config.prefix.length));
          for (const k of values.keys()) elsewhere.add(k);
          look();
        }, () => undefined);
      });
    local = storage(
      values,
      (k, v) => {
        dels.delete(k);
        sets.set(k, v);
        wrote.set(k, ++writes);
        schedule();
      },
      (k) => {
        sets.delete(k);
        dels.add(k);
        wrote.set(k, ++writes);
        trouble(`full:${k}`, null);
        schedule();
      },
      // As a browser's own localStorage does when it is full: the app is told at once, and what was kept before stays.
      (k, v) => {
        if (v.length * 6 + 2 <= config.valueMax || new TextEncoder().encode(JSON.stringify(v)).length <= config.valueMax) return trouble(`full:${k}`, null);
        const err = new Error(`"${k}" is larger than the 1 MB Mini keeps under one key, so it was not saved. Keep a list this long as records, with mini.table.`);
        err.name = "QuotaExceededError";
        trouble(`full:${k}`, "full");
        throw err;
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
        listen();
      } catch (e) {
        trouble("values", "load", e);
      }
    })();
    return local;
  };

  // Records (records.ts) are kept beside localStorage, under their own keys: a seed and a dump name them as they are.
  const own = (key: string) => key.startsWith(config.records);
  const memory = (seed?: Record<string, unknown>, sampleUse?: (action: string) => string | undefined) => {
    const data = new Map<string, unknown>();
    for (const [k, v] of Object.entries(seed ?? {})) data.set(own(k) ? k : config.prefix + k, v);
    return Object.freeze({
      async cap(capability: string, op: string, args: Record<string, unknown>) {
        // Nothing leaves the frame: what would reach the internet, files, a model or the activity log is refused in words
        // (`PREVIEW_NOTES` for the declared uses); another app's data is refused with its own sentence.
        if (capability === "actions.invoke") {
          const sample = sampleUse?.(String(args.action));
          if (sample !== undefined) return { output: JSON.parse(sample) as unknown };
          throw new Error("Other apps' data shows once this app is installed in Mini.");
        }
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
        for (const [k, v] of data) {
          if (k.startsWith(config.prefix)) out[k.slice(config.prefix.length)] = v;
          else if (own(k)) out[k] = v;
        }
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
    // A plug that reads something first (records.ts) does it here; what it could not read, it has said itself.
    for (const first of before) await first(host).catch(() => undefined);
    patch();
    const h = host;
    type ReachApi = {
      fetch?: (address: unknown, init?: unknown) => Promise<unknown>;
      ask?: (prompt: unknown, options?: { system?: unknown; maxTokens?: unknown }) => Promise<string>;
    };
    const more = (win as { __mbReach?: (host: typeof h, reach: unknown) => ReachApi }).__mbReach?.(h, reach);
    // Installed aliases share the same host checks and rate limits. Declared calls stay offline in preview,
    // even when the legacy mini.ask preview bridge is enabled.
    const live = (reach as { live?: boolean } | undefined)?.live === true;
    const api: Record<string, unknown> = {};
    if (h && uses.includes("net.fetch")) {
      api.net = Object.freeze({
        fetch: live && more?.fetch ? more.fetch : async () => { throw new Error(config.notes["net.fetch"]); },
      });
    }
    if (h && uses.includes("model")) {
      api.model = Object.freeze({
        ask: async (input: unknown) => {
          if (!live || !more?.ask) throw new Error(config.notes.model);
          const o = (input && typeof input === "object" ? input : { prompt: input }) as { system?: unknown; prompt?: unknown; maxTokens?: unknown };
          return more.ask(o.prompt, o);
        },
      });
    }
    const mini = Object.freeze({
      ...api,
      ...(notify && h ? { notify: (text: unknown) => h.cap("notify", "toast", { text: String(text) }).then(() => undefined) } : {}),
      // `mini.use(id, input)`: the answer of another app's read-only action. The host behind `cap` decides what is allowed.
      ...(use && h
        ? {
            use: async (action: unknown, input?: unknown) => {
              const res = (await h.cap("actions.invoke", "invoke", { action: String(action), input: input ?? {} })) as { output?: unknown } | null;
              return res && typeof res === "object" && "output" in res ? res.output : null;
            },
          }
        : {}),
      ...more,
      // Declared uses beyond what reach.ts covers (core/app/uses.ts): the app's page gets `mini.fs` and `mini.activity`
      // only for the uses its header declares and its script calls. (`net.fetch` and `model` are reached through
      // `mini.fetch` and `mini.ask` from reach.ts above.)
      ...(h && uses.includes("host.fs")
        ? {
            fs: Object.freeze({
              list: async (p?: unknown) => {
                const path = (p === undefined || p === null || p === "" ? "." : String(p));
                const r = (await h.cap("host.fs", "list", { path })) as { entries?: unknown } | null;
                return Array.isArray(r?.entries) ? r.entries : [];
              },
              read: async (p: unknown) => {
                const path = (p === undefined || p === null || p === "" ? "." : String(p));
                const r = (await h.cap("host.fs", "read", { path })) as { content?: unknown } | null;
                return typeof r?.content === "string" ? r.content : "";
              },
            }),
          }
        : {}),
      ...(h && uses.includes("activity.read")
        ? {
            activity: Object.freeze({
              list: async (o?: { limit?: unknown }) => {
                const limit = typeof o?.limit === "number" && o.limit > 0 ? Math.min(Math.floor(o.limit), 100) : 20;
                const r = (await h.cap("activity.read", "list", { limit })) as { items?: unknown } | null;
                return Array.isArray(r?.items) ? r.items : [];
              },
            }),
          }
        : {}),
    });
    // What a plug adds to `mini` (surfaces.ts: `inbox`). The built-in members above win over a plug's.
    let given: unknown = mini;
    if (plugs.length > 0) {
      const extra: Record<string, unknown> = {};
      for (const plug of plugs) {
        try {
          Object.assign(extra, plug(h, shim, (err) => report(describe(err), lineOf(err)), () => given as Record<string, unknown>));
        } catch {
          // A plug that fails adds nothing; the app still runs.
        }
      }
      given = Object.freeze({ ...extra, ...mini });
    }
    try {
      await fn(shim, session, given);
    } catch (err) {
      report(describe(err), lineOf(err));
    }
  };

  // Extensions to `mini`, registered before the app's script runs and called once, when it starts.
  type Plug = (host: unknown, local: unknown, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;
  const plugs: Plug[] = [];
  const before: Array<(host: unknown) => Promise<void>> = [];
  const saves: Array<() => Promise<void>> = [];
  const plug = (fn: Plug, first?: (host: unknown) => Promise<void>, save?: () => Promise<void>) => {
    if (typeof save === "function") saves.push(save);
    if (typeof fn === "function") plugs.push(fn);
    if (typeof first === "function") before.push(first);
  };

  const saveAll = () => Promise.all([flush(), ...saves.map((save) => save())]).then(() => undefined);
  const onHide = () => void flush();
  add("pagehide", onHide);
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden") onHide();
  });

  // A generated app stays on its one screen: it may not open another window, which would also be a way to send what it
  // holds to a website nobody allowed. The checks refuse the plain forms (check.ts); this stops the rest in this realm.
  // `mini.open` (links.ts) does not use it: Mini's own dialog asks the person and Mini opens the address.
  try {
    Object.defineProperty(win, "open", { value: () => null, configurable: false, writable: false });
  } catch {
    // Already locked, or a host that will not let it be redefined: the checks and the frame's sandbox still apply.
  }

  Object.defineProperty(win, "__mb", {
    value: Object.freeze({
      kv,
      memory,
      start,
      flush: saveAll,
      refresh: (keys: string[]) => refresh(keys),
      errors,
      trouble,
      plug,
    }),
    configurable: false,
    writable: false,
  });
}
