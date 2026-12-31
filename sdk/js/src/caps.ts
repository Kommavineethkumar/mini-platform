// Typed helpers over `mini.cap(...)`: storage.kv, host.fs, host.pty, net.fetch, model, vault, activity, portal.
import type { ActivityEvent, FsByteRange, FsReadRange, FsReadRangeOptions, MiniEvent } from "@mini/types";
import { MiniApiError } from "./errors";

export type { FsByteRange, FsReadRange, FsReadRangeOptions } from "@mini/types";

export interface CapCaller {
  cap<T = any>(capability: string, op: string, args?: unknown): Promise<T>;
  capStream<T = any>(capability: string, op: string, args?: unknown, options?: { signal?: AbortSignal }): AsyncIterable<T>;
  request<T = any>(method: string, path: string, body?: unknown): Promise<T>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

// ------------------------------------------------------------------ storage.kv
export interface Kv {
  /** Value stored under `key`, or `undefined` when missing. */
  get<T = unknown>(key: string, expectedWorkspace?: string): Promise<T | undefined>;
  /** Fetch up to 500 keys in a single round-trip. Missing keys are omitted. With `expectedWorkspace` the host refuses the read once the workspace changed, as `get` does. */
  getMany?<T = unknown>(keys: string[], expectedWorkspace?: string): Promise<Record<string, T>>;
  /** Fetch the first `limit` (default 500, at most 2000) `(key, value)` pairs starting with `prefix`, in key order, in a single round-trip. `expectedWorkspace` guards it as it does `get`. */
  getPrefix?<T = unknown>(prefix?: string, limit?: number, expectedWorkspace?: string): Promise<Array<{ key: string; value: T }>>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  /** Atomically write up to 500 key-value pairs in a single round-trip. `expectedWorkspace` guards it as it does `get`. */
  setMany?(entries: Record<string, unknown>, expectedWorkspace?: string): Promise<void>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
  /** Atomically delete multiple keys in a single round-trip. */
  deleteMany?(keys: string[]): Promise<void>;
  /** Keys starting with `prefix` (all keys when omitted). */
  list(prefix?: string, expectedWorkspace?: string): Promise<string[]>;
  /** Atomically replace the expected value. Undefined denotes an absent key or an unsupported result. */
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}
export interface KvOptions {
  /** Short read-cache TTL in ms (default 2000; 0 disables read caching while keeping microtask batching). */
  cacheTtlMs?: number;
}
export interface KvInternal extends Kv {
  /** Drop cached reads (all keys when omitted, or one key). Called on context switch, writes, and storage.changed. */
  invalidate?(key?: string): void;
}
const MAX_KV_CACHE = 512;
const DEFAULT_KV_CACHE_TTL_MS = 2000;
export const isUnknownOp = (e: unknown): boolean =>
  e instanceof MiniApiError && /has no operation|unknown capability op|unknown operation/i.test(e.message)
  || (e instanceof Error && /has no operation|unknown capability op|unknown operation/i.test(e.message));

export const makeKv = (c: CapCaller, opts?: KvOptions): KvInternal => {
  const ttlMs = opts?.cacheTtlMs ?? DEFAULT_KV_CACHE_TTL_MS;
  const cache = new Map<string, { present: boolean; value: unknown; at: number }>();
  const inflight = new Map<string, Promise<unknown>>();
  // A pending response may finish after a context switch or write. Only its original callers may use it.
  let revision = 0;
  let getManyUnsupported = false;

  const ck = (key: string, ws?: string) => ws === undefined ? `\0${key}` : `g${ws}\0${key}`;
  const setCache = (key: string, ws: string | undefined, present: boolean, value: unknown) => {
    if (ttlMs <= 0 || ws !== undefined) return;
    const k = ck(key, ws);
    if (cache.size >= MAX_KV_CACHE && !cache.has(k)) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
    cache.set(k, { present, value, at: Date.now() });
  };
  // Guarded operations must reach the host even during the TTL to check the active workspace.
  const getCached = (key: string, ws?: string): { hit: true; value: unknown } | { hit: false } => {
    if (ttlMs <= 0 || ws !== undefined) return { hit: false };
    const k = ck(key, ws);
    const entry = cache.get(k);
    if (!entry) return { hit: false };
    if (Date.now() - entry.at > ttlMs) {
      cache.delete(k);
      return { hit: false };
    }
    return { hit: true, value: entry.present ? entry.value : undefined };
  };
  const keyRevs = new Map<string, number>();
  const keyRev = (key: string) => keyRevs.get(key) ?? 0;
  const bumpKey = (key: string) => {
    const next = (keyRevs.get(key) ?? 0) + 1;
    if (keyRevs.size >= 1024 && !keyRevs.has(key)) keyRevs.clear();
    keyRevs.set(key, next);
  };
  const invalidate = (key?: string) => {
    if (key === undefined) {
      revision++;
      inflight.clear();
      cache.clear();
      keyRevs.clear();
      return;
    }
    bumpKey(key);
    const suffix = `\0${key}`;
    cache.delete(suffix);
    if (inflight.size > 0) {
      for (const k of inflight.keys()) {
        if (k === suffix || k.endsWith(suffix)) inflight.delete(k);
      }
    }
  };
  const invalidateMany = (keys: readonly string[]) => {
    if (keys.length === 0) return;
    if (keys.length === 1) { invalidate(keys[0]); return; }
    const suffixes = new Set<string>();
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      bumpKey(key);
      const suffix = `\0${key}`;
      cache.delete(suffix);
      suffixes.add(suffix);
    }
    if (inflight.size > 0) {
      for (const k of inflight.keys()) {
        const sep = k.indexOf("\0");
        if (sep >= 0 && suffixes.has(k.slice(sep))) inflight.delete(k);
      }
    }
  };

  // Microtask batching: concurrent kv.get calls in the same tick sharing an expectedWorkspace coalesce into one getMany RPC.
  interface BatchEntry {
    key: string;
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }
  const batches = new Map<string, { ws: string | undefined; items: BatchEntry[] }>();
  let flushScheduled = false;

  const fetchSingle = async (key: string, expectedWorkspace: string | undefined): Promise<unknown> => {
    const r = await c.cap<{ value?: unknown }>(
      "storage.kv",
      expectedWorkspace === undefined ? "get" : "getGuarded",
      { key, expectedWorkspace },
    );
    return r?.value ?? undefined;
  };

  const flushBatches = () => {
    flushScheduled = false;
    const pending = [...batches.values()];
    batches.clear();
    for (const batch of pending) {
      const { ws, items } = batch;
      // Identical reads already share one promise. Keep the entry with its key through chunking and fallback.
      const single = (item: BatchEntry) => {
        fetchSingle(item.key, ws).then(item.resolve, item.reject);
      };
      if (items.length === 1 || getManyUnsupported) {
        for (const item of items) single(item);
        continue;
      }
      for (let i = 0; i < items.length; i += 500) {
        const slice = items.slice(i, i + 500);
        c.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", {
          keys: slice.map(item => item.key),
          ...(ws !== undefined ? { expectedWorkspace: ws } : {}),
        }).then(
          (r) => {
            const values = r?.values ?? {};
            for (const item of slice) item.resolve(Object.hasOwn(values, item.key) ? values[item.key] : undefined);
          },
          (err) => {
            if (isUnknownOp(err)) {
              getManyUnsupported = true;
              for (const item of slice) single(item);
            } else {
              for (const item of slice) item.reject(err);
            }
          },
        );
      }
    }
  };

  return {
    invalidate,
    get<T = unknown>(key: string, expectedWorkspace?: string): Promise<T | undefined> {
      const hit = getCached(key, expectedWorkspace);
      if (hit.hit) return Promise.resolve(hit.value as T | undefined);
      const cacheKey = ck(key, expectedWorkspace);
      const running = inflight.get(cacheKey);
      if (running) return running as Promise<T | undefined>;
      const start = revision;
      const kStart = keyRev(key);
      const promise = new Promise<unknown>((resolve, reject) => {
        const groupKey = `${start}:${ck("", expectedWorkspace)}`;
        let group = batches.get(groupKey);
        if (!group) {
          group = { ws: expectedWorkspace, items: [] };
          batches.set(groupKey, group);
        }
        group.items.push({ key, resolve, reject });
        if (!flushScheduled) {
          flushScheduled = true;
          queueMicrotask(flushBatches);
        }
      }).then(value => {
        if (inflight.get(cacheKey) === promise) inflight.delete(cacheKey);
        if (start === revision && kStart === keyRev(key)) {
          setCache(key, expectedWorkspace, value !== undefined, value);
        }
        return value;
      }, error => {
        if (inflight.get(cacheKey) === promise) inflight.delete(cacheKey);
        throw error;
      });
      inflight.set(cacheKey, promise);
      return promise as Promise<T | undefined>;
    },
    async getMany<T>(keys: string[], expectedWorkspace?: string) {
      if (!keys.length) return {};
      const out: Record<string, T> = {};
      const seen = new Set<string>();
      const missing: string[] = [];
      const checkCache = expectedWorkspace === undefined && ttlMs > 0;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i]!;
        if (seen.has(k)) continue;
        seen.add(k);
        if (checkCache) {
          const hit = getCached(k, undefined);
          if (hit.hit) {
            if (hit.value !== undefined) out[k] = hit.value as T;
            continue;
          }
        }
        missing.push(k);
      }
      if (!missing.length) return out;
      const start = revision;
      const starts = missing.map(k => keyRev(k));
      for (let offset = 0; offset < missing.length; offset += 500) {
        const chunk = offset === 0 && missing.length <= 500 ? missing : missing.slice(offset, offset + 500);
        const r = await c.cap<{ values?: Record<string, T> }>("storage.kv", "getMany", { keys: chunk, ...(expectedWorkspace !== undefined ? { expectedWorkspace } : {}) });
        const values = r?.values ?? {};
        for (let i = 0; i < chunk.length; i++) {
          const k = chunk[i]!;
          const present = Object.hasOwn(values, k) && values[k] !== undefined;
          if (present) out[k] = values[k]!;
          if (start === revision && starts[offset + i] === keyRev(k)) {
            setCache(k, expectedWorkspace, present, present ? values[k] : undefined);
          }
        }
      }
      return out;
    },
    async getPrefix<T>(prefix = "", limit?: number, expectedWorkspace?: string) {
      const start = revision;
      const r = await c.cap<{ entries?: Array<{ key: string; value: T }> }>("storage.kv", "getPrefix", { prefix, ...(limit !== undefined ? { limit } : {}), ...(expectedWorkspace !== undefined ? { expectedWorkspace } : {}) });
      const entries = r?.entries ?? [];
      if (start !== revision) return entries;
      for (const e of entries) setCache(e.key, expectedWorkspace, true, e.value);
      return entries;
    },
    async set(key, value, expectedWorkspace) {
      await c.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key, value, expectedWorkspace });
      invalidate(key);
    },
    async setMany(entries, expectedWorkspace) {
      const keys = Object.keys(entries);
      if (!keys.length) return;
      await c.cap("storage.kv", "setMany", { entries, ...(expectedWorkspace !== undefined ? { expectedWorkspace } : {}) });
      invalidateMany(keys);
    },
    async delete(key, expectedWorkspace) {
      await c.cap("storage.kv", expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key, expectedWorkspace });
      invalidate(key);
    },
    async deleteMany(keys) {
      if (!keys.length) return;
      await c.cap("storage.kv", "deleteMany", { keys });
      invalidateMany(keys);
    },
    async list(prefix = "", expectedWorkspace) {
      const r = await c.cap<{ keys?: string[] }>("storage.kv", expectedWorkspace === undefined ? "list" : "listGuarded", { prefix, expectedWorkspace });
      return r?.keys ?? [];
    },
    async compareExchange(key, expected, replacement, expectedWorkspace) {
      const wrap = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
      try {
        const r = await c.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), expectedWorkspace });
        invalidate(key);
        return r?.swapped;
      } catch (e) {
        if (e instanceof MiniApiError && /has no operation.*compareExchange|unknown capability op storage\.kv\/compareExchange/i.test(e.message)) return undefined;
        throw e;
      }
    },
  };
};

// ------------------------------------------------------------------ host.fs
export interface FsEntry { name: string; kind: "file" | "dir" | "symlink" | "other"; size: number; mtime: number }
export interface FsStat { kind: FsEntry["kind"]; size: number; mtime: number; [k: string]: unknown }
/** One entry the host saw change in a watched folder (`name` is absent when the watched path is a file). */
export interface FsChange { name?: string; kind: "created" | "modified" | "removed" }
/** Listens for host events by type; `mini.on` is the real one. */
export type FsEventSource = (type: "fs.changed", cb: (e: MiniEvent) => void) => () => void;
export interface Fs {
  /**
   * Report changes to one file or one folder (not its subfolders) as the host sees them, a few moments after they happen.
   * Resolves once the watch is live, with the function that ends it. An app may hold 16 watches; a page's own end when it goes.
   * When Mini went away and came back, the watch is set up again and `onChange` gets one change with no `name`: anything there may
   * have changed meanwhile, so read it again.
   */
  watch(path: string, onChange: (changes: FsChange[]) => void): Promise<() => void>;
  read(path: string, opts?: { encoding?: "utf8" | "base64" }): Promise<string>;
  read(path: string, opts: FsReadRangeOptions): Promise<FsReadRange>;
  fetchBlobRange(path: string, range: FsByteRange): Promise<Response>;
  write(path: string, content: string, opts?: { encoding?: "utf8" | "base64"; createDirs?: boolean }): Promise<void>;
  list(path: string): Promise<FsEntry[]>;
  stat(path: string): Promise<FsStat>;
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<void>;
  remove(path: string, opts?: { recursive?: boolean }): Promise<void>;
}
const normKind = (k: unknown): FsEntry["kind"] => (k === "dir" || k === "directory" ? "dir" : k === "file" ? "file" : k === "symlink" ? "symlink" : "other");
const changesOf = (raw: unknown): FsChange[] => (Array.isArray(raw) ? raw : []).flatMap((r) => {
  const kind = (r as { kind?: unknown } | null)?.kind;
  if (kind !== "created" && kind !== "modified" && kind !== "removed") return [];
  const name = (r as { name?: unknown }).name;
  return [typeof name === "string" ? { name, kind } : { kind }];
});
/** A watch that could not be set up again (Mini is still starting) is tried once more after this long. */
const REWATCH_MS = 3000;
/**
 * `onBack`: calls back when Mini was away and answers again (`mini.onResync`). `shownIn`: the window this page is in and which load
 * of it, so that the host can tell which watches an earlier load left when it crashed.
 */
export const makeFs = (c: CapCaller, events: FsEventSource, onBack?: (cb: () => void) => () => void, shownIn?: () => { id: string; load: string } | undefined): Fs => {
  const startWatch = (path: string) => { const w = shownIn?.(); return c.cap<{ watchId: string }>("host.fs", "watch", { path, ...(w ? { window: w.id, load: w.load } : {}) }); };
  function read(path: string, opts?: { encoding?: "utf8" | "base64" }): Promise<string>;
  function read(path: string, opts: { offset: number; length: number; encoding?: "utf8" | "base64" }): Promise<FsReadRange>;
  async function read(path: string, opts?: { encoding?: "utf8" | "base64"; offset?: number; length?: number }): Promise<string | FsReadRange> {
    const ranged = opts?.offset !== undefined || opts?.length !== undefined;
    const r = await c.cap<{ content: string } | (FsReadRange & { content?: string })>("host.fs", "read", { path, ...(opts?.encoding ? { encoding: opts.encoding } : {}), ...(ranged ? { offset: opts?.offset ?? 0, length: opts?.length ?? 10 * 1024 * 1024 } : {}) });
    if (ranged) {
      const range = r as FsReadRange & { content?: string };
      return { ...range, data: range.data ?? range.content ?? "" };
    }
    return (r as { content: string }).content;
  }
  async function watch(path: string, onChange: (changes: FsChange[]) => void): Promise<() => void> {
    // The host starts reporting the moment it answers, so listen first and hold what arrives before the id is known.
    let id: string | null = null, ended = false, turn = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const early: MiniEvent[] = [];
    const deliver = (e: MiniEvent) => { const changes = changesOf(e.changes); if (changes.length) onChange(changes); };
    const off = events("fs.changed", (e) => { if (id === null) early.push(e); else if (e.watchId === id) deliver(e); });
    const unwatch = (watchId: string) => c.cap("host.fs", "unwatch", { watchId }).catch(() => {});
    try {
      const r = await startWatch(path);
      id = r.watchId;
    } catch (e) { off(); throw e; }
    for (const e of early) if (e.watchId === id) deliver(e);
    early.length = 0;
    // The host keeps its watches in memory: one that started again has none, and says nothing more for the ids it gave out before.
    const again = async (last: boolean): Promise<void> => {
      const mine = ++turn, was = id;
      clearTimeout(retry);
      if (was !== null) await unwatch(was); // only the connection was lost: that one still counts
      if (ended || mine !== turn) return;
      try {
        const { watchId } = await startWatch(path);
        if (ended || mine !== turn) { void unwatch(watchId); return; }
        id = watchId;
      } catch { if (!ended && mine === turn && !last) retry = setTimeout(() => void again(true), REWATCH_MS); return; }
      onChange([{ kind: "created" }]);
    };
    const offBack = onBack?.(() => void again(false));
    const finish = (): boolean => {
      if (ended) return false;
      ended = true;
      clearTimeout(retry);
      off(); offBack?.();
      globalThis.removeEventListener?.("pagehide", hide);
      return id !== null;
    };
    // A view that closes or loads again ends its watches: the host counts them for the whole app, and would keep these until Mini restarts.
    // `keepalive`: the page is gone before an ordinary call leaves.
    const hide = (e: Event) => {
      if (!(e as PageTransitionEvent).persisted && finish()) void c.fetch("/api/v1/cap/host.fs/unwatch", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ watchId: id }) }).catch(() => {});
    };
    globalThis.addEventListener?.("pagehide", hide);
    return () => { if (finish() && id !== null) void unwatch(id); };
  }
  return {
    read,
    watch,
    fetchBlobRange: (path, range) => c.fetch(`/api/v1/fs/blob?path=${encodeURIComponent(path)}`, { headers: { Range: `bytes=${range.start}-${range.end}` } }),
    async write(path, content, opts) { await c.cap("host.fs", "write", { path, content, ...opts }); },
    async list(path) {
      const r = await c.cap<{ entries?: any[] }>("host.fs", "list", { path });
      return (r?.entries ?? []).map((e) => ({ name: String(e.name), kind: normKind(e.kind), size: Number(e.size ?? 0), mtime: Number(e.mtime ?? 0) }));
    },
    async stat(path) { const r = await c.cap<any>("host.fs", "stat", { path }); return { ...r, kind: normKind(r?.kind), size: Number(r?.size ?? 0), mtime: Number(r?.mtime ?? 0) }; },
    async mkdir(path, opts) { await c.cap("host.fs", "mkdir", { path, ...opts }); },
    async remove(path, opts) { await c.cap("host.fs", "remove", { path, ...opts }); },
  };
};

// ------------------------------------------------------------------ net.fetch
/** A saved key or login the host puts into the request. The app never sees it, and the person is asked first. Needs `vault` too. */
export interface NetAttach { itemId: string; as: "bearer" | "basic" | "header" | "query"; /** The header or query parameter, for `header` and `query`. */ name?: string }
export interface NetInit {
  method?: string; headers?: Record<string, string>; body?: string;
  /** `false` gives a redirect back as it is. Default `true` (up to 5 are followed). */
  followRedirects?: boolean;
  /** 1000 to 120000, for the whole request. Without it each hop has 30 seconds. */
  timeoutMs?: number;
  attach?: NetAttach;
  /** Accept a certificate the server signed itself, on the person's own computer or network only. */
  ownCertificate?: boolean;
}
/** A redirect that was followed: the status that sent the request on, and the address it was sent on to. */
export interface NetRedirect { status: number; url: string }
export interface NetResponse {
  status: number; ok: boolean; headers: Record<string, string>;
  /** Where the answer came from, after redirects. */
  url?: string;
  /** To the whole body, without the time the person took to answer a question. An older host sends neither this nor the next two. */
  elapsedMs?: number;
  /** The body, in bytes. */
  size?: number;
  redirects?: NetRedirect[];
  text(): Promise<string>; json<T = unknown>(): Promise<T>; bytes(): Promise<Uint8Array>;
}
const NET_DECODER = new TextDecoder();
const NET_ENCODER = new TextEncoder();
const b64ToBytes = (s: string): Uint8Array => {
  const fromB64 = (Uint8Array as unknown as { fromBase64?: (v: string) => Uint8Array }).fromBase64;
  if (typeof fromB64 === "function") return fromB64(s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
export const makeNet = (c: CapCaller) => ({
  /** `fetch` through the host (`net.fetch` capability, host allowlist enforced by the host). */
  async fetch(url: string, init: NetInit = {}): Promise<NetResponse> {
    const r = await c.cap<{ status: number; headers?: Record<string, string>; body?: string; bodyBase64?: string; encoding?: string; base64?: boolean; url?: string; elapsedMs?: number; size?: number; redirects?: NetRedirect[] }>("net.fetch", "request", {
      method: init.method ?? "GET", url, headers: init.headers ?? {}, body: init.body,
      ...(init.followRedirects !== undefined ? { followRedirects: init.followRedirects } : {}), ...(init.timeoutMs !== undefined ? { timeoutMs: init.timeoutMs } : {}),
      ...(init.attach ? { attach: init.attach } : {}), ...(init.ownCertificate !== undefined ? { ownCertificate: init.ownCertificate } : {}),
    });
    const isB64 = r.encoding === "base64" || r.base64 === true || typeof r.bodyBase64 === "string";
    const body = r.bodyBase64 ?? r.body ?? "";
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers ?? {},
      ...(r.url !== undefined ? { url: r.url } : {}), ...(r.elapsedMs !== undefined ? { elapsedMs: r.elapsedMs } : {}), ...(r.size !== undefined ? { size: r.size } : {}), ...(r.redirects ? { redirects: r.redirects } : {}),
      async text() { return isB64 ? NET_DECODER.decode(b64ToBytes(body)) : body; },
      async json<T>() { return JSON.parse(isB64 ? NET_DECODER.decode(b64ToBytes(body)) : body) as T; },
      async bytes() { return isB64 ? b64ToBytes(body) : NET_ENCODER.encode(body); },
    };
  },
});

// ------------------------------------------------------------------ model
export interface ModelMessage { role: "user" | "assistant" | "system" | "tool"; content: unknown }
export interface ModelRequest { provider?: string; model?: string; system?: string; messages: ModelMessage[]; tools?: unknown[]; maxTokens?: number; textOnly?: boolean }
export type ModelChunk =
  | { type: "text"; text: string }
  | { type: "tool_use"; id?: string; name: string; input: unknown }
  | { type: "done"; usage?: unknown; stopReason?: string }
  | { type: "error"; error?: { code?: string; message: string }; message?: string };
export interface ModelEntry { id: string; provider?: string; name?: string; default?: boolean; contextWindow?: number; [k: string]: unknown }
export interface ModelProviderEntry { id: string; name?: string; kind?: string; available: boolean; reason?: string }
export const makeModel = (c: CapCaller) => ({
  models: () => c.cap<{ id: string; provider?: string; name?: string; default?: boolean }[] | { models: any[] }>("model", "models", {}).then((r) => (Array.isArray(r) ? r : r?.models ?? [])),
  /**
   * The models plus the providers they come from, for a picker that groups by provider. `providers` also lists
   * the ones that cannot be used right now (`available: false`) with a `reason`; an older host sends none.
   */
  catalog: () => c.cap<ModelEntry[] | { models?: ModelEntry[]; providers?: ModelProviderEntry[]; textOnlyOnce?: boolean }>("model", "models", {})
    .then((r) => (Array.isArray(r) ? { models: r, providers: [], textOnlyOnce: false } : { models: r?.models ?? [], providers: r?.providers ?? [], textOnlyOnce: r?.textOnlyOnce === true })),
  /**
   * Streaming completion. Iterate the chunks; stop iterating to cancel, or abort `signal` to cancel while a chunk is
   * still awaited (the iteration then rejects with the abort). Either way the request is dropped and the host stops
   * the provider call. Provider keys never reach the app.
   */
  complete(req: ModelRequest, opts: { signal?: AbortSignal } = {}): AsyncIterable<ModelChunk> { return c.capStream<ModelChunk>("model", "complete", { ...req, stream: true }, { signal: opts.signal }); },
  /** Convenience: collect the text of a completion. */
  async completeText(req: ModelRequest): Promise<string> {
    let out = "";
    for await (const ch of c.capStream<ModelChunk>("model", "complete", { ...req, stream: true })) {
      if (ch.type === "text") out += ch.text;
      else if (ch.type === "error") throw new MiniApiError("upstream_error", ch.error?.message ?? ch.message ?? "The model call failed");
    }
    return out;
  },
});

// ------------------------------------------------------------------ vault
/** One of `totpCodes`. `error` in place of a code when the saved key cannot be read. */
export interface VaultTotpCode { id: string; code?: string; next?: string; digits?: number; period?: number; secondsRemaining?: number; error?: "unreadable" }
export interface VaultItemMeta {
  id: string; kind?: string; title?: string; name?: string; site?: string; username?: string;
  hasTotp?: boolean; createdAt?: number; updatedAt?: number;
  /** A login's password is at least this old. */
  passwordChangedAt?: number;
  /** How many earlier passwords are kept with a login. */
  earlierPasswords?: number;
  hasNotes?: boolean;
  favourite?: boolean;
  tags?: string[]; [k: string]: unknown;
}
/** `goesAt`: when it goes for good. */
export type DeletedVaultItem = VaultItemMeta & { deletedAt: number; goesAt: number };
export type NewVaultItemInput =
  | { name?: string; kind: "login"; site: string; username?: string; password: string; totpSecret?: string; notes?: string }
  | { name?: string; kind: "api_key"; provider: string; key: string }
  | { name?: string; kind: "note"; text: string };
export interface TotpCodeResult { code: string; digits: number; period: number; secondsRemaining: number }
export interface GeneratePasswordOptions { passphrase?: boolean; words?: number; length?: number; uppercase?: boolean; lowercase?: boolean; digits?: boolean; symbols?: boolean }
export interface PasswordStrengthResult { entropyBits: number; score: number; label: string; suggestions: string[] }
/** How good each saved login's password is (0 to 4, as `checkPassword` scores it), a word for why a weak one is weak, and which logins share one. */
export interface PasswordHealthResult {
  locked: boolean;
  logins: { id: string; score: number; why?: "common" | "own" | "pattern" | "digits" | "few_words" | "short" }[];
  reused: string[][];
}
export const makeVault = (c: CapCaller) => ({
  /** Whether the vault is locked and how many items it holds, nothing about any item. Never asked per use (host 2026-12-16 or later). */
  status: () => c.cap<{ locked: boolean; count: number }>("vault", "status", {}),
  /** Metadata only — secrets never reach apps. */
  list: (opts: { site?: string; kind?: string } = {}) => c.cap<VaultItemMeta[] | { items: VaultItemMeta[] }>("vault", "list", opts).then((r) => (Array.isArray(r) ? r : r?.items ?? [])),
  listStatus: (opts?: { site?: string; kind?: string }) => c.cap<{ items: VaultItemMeta[]; locked: boolean }>("vault", "list", opts ?? {}),
  /** How good each saved password is and which logins share one, by item id. Never a password, its length or a hash (host 2026-12-26 or later). */
  health: () => c.cap<PasswordHealthResult>("vault", "health", {}),
  create: (item: NewVaultItemInput) => c.cap<VaultItemMeta>("vault", "create", item),
  /** To Recently deleted, where the person can bring it back; `forever` takes it away for good. */
  delete: (id: string, opts?: { forever?: boolean }) => c.cap<{ ok: boolean; id: string }>("vault", "delete", { id, ...opts }),
  /** Change an item: only the fields given, by kind (login: name, site, username, password, notes; api_key: name, provider, key; note: name, text).
   *  Answers with its metadata, never a secret. `ifUpdatedAt` refuses with `conflict` when it was changed since (host 2026-12-26 or later). */
  update: (id: string, change: { name?: string; site?: string; username?: string; password?: string; notes?: string; provider?: string; key?: string; text?: string }, opts: { ifUpdatedAt?: number } = {}) => c.cap<VaultItemMeta>("vault", "update", { id, ...change, ...opts }),
  /** The current 2FA code of every login that has one, with the one after it: one question covers them all (host 2026-12-26 or later). */
  totpCodes: () => c.cap<{ codes: VaultTotpCode[] }>("vault", "totpCodes", {}),
  /** Put a 2FA setup key or `otpauth://totp` link on a login that is there. A login that has one needs `replace`. The key is never read back. */
  setTotp: (id: string, secret: string, opts: { replace?: boolean } = {}) => c.cap<VaultItemMeta>("vault", "setTotp", { id, secret, ...opts }),
  /** Several at once to Recently deleted: all of them or none. */
  deleteMany: (ids: string[]) => c.cap<{ ok: boolean }>("vault", "delete", { ids }),
  /** Make items favourites or not, and add or take tags. Does not count as a change of the item (host 2026-12-26 or later). */
  organise: (ids: string[], change: { favourite?: boolean; addTags?: string[]; removeTags?: string[] }) => c.cap<{ items: VaultItemMeta[] }>("vault", "organise", { ids, ...change }),
  /** Give a tag another name on every item, or with `null` take it off them all. A name that is there already joins the two. */
  renameTag: (from: string, to: string | null) => c.cap<{ changed: number }>("vault", "renameTag", { from, to }),
  /** What was deleted and can still be brought back: names and dates (host 2026-12-26 or later, as the five below). */
  deleted: () => c.cap<{ locked: boolean; keepDays: number; items: DeletedVaultItem[] }>("vault", "deleted", {}),
  /** Bring a deleted item back as it was. */
  restore: (id: string) => c.cap<VaultItemMeta>("vault", "restore", { id }),
  /** Take one deleted item away for good, or all of them. */
  purge: (what: { id: string } | { all: true }) => c.cap<{ ok: boolean; removed: number }>("vault", "purge", what),
  /** When a login's earlier passwords were used, the last one first. Never the passwords. */
  earlier: (id: string) => c.cap<{ earlier: { since?: number; until: number }[] }>("vault", "earlier", { id }),
  /** Put the earlier password that was replaced at `until` back on its login. The one it has now is kept in turn. */
  putBack: (id: string, until: number) => c.cap<VaultItemMeta>("vault", "putBack", { id, until }),
  /** Forget one earlier password, or all of them. */
  forgetEarlier: (id: string, which: { until: number } | { all: true }) => c.cap<VaultItemMeta>("vault", "forgetEarlier", { id, ...which }),
  totpCode: (id: string) => c.cap<TotpCodeResult>("vault", "totpCode", { id }),
  generatePassword: (opts?: GeneratePasswordOptions) => c.cap<{ password: string }>("vault", "generatePassword", opts ?? {}),
  checkPassword: (password: string) => c.cap<PasswordStrengthResult>("vault", "checkPassword", { password }),
  /** Fill a credential into one of this app's native webviews. */
  fill: (args: { webviewId: string; itemId: string }) => c.cap<void>("vault", "fill", args),
});

// ------------------------------------------------------------------ notify
export interface ToastOptions {
  text: string;
  /** Button label. A click runs `undo`, opens `view`, or (with neither) is sent to the app as `command toast.action`. */
  action?: string;
  /** Run this action when the button is pressed (Undo after a destructive action). */
  undo?: { action: string; input?: unknown };
  /** Open one of this app's views when the button is pressed. */
  view?: { viewId?: string; slot?: string; params?: unknown };
  /** `"error"` draws the toast with the failure icon and colour, as `mini.ui.toastError` does; it can still carry a button. */
  tone?: "error";
  /** Also show it as a native notification when no Mini window is focused. The shell applies Do Not Disturb, rate limits and the person's notification settings. */
  deliver?: boolean;
}
export interface Notify {
  /** A toast in the shell (`notify/toast`, CONTRACT § 7). `undo` and `view` make the button do something. */
  toast(textOrOptions: string | ToastOptions): Promise<void>;
  /** The old one-line top-bar island (`notify/island`); `mini.activities` is the richer way. `progress` is 0..1. */
  island(state: string, text: string, progress?: number): Promise<void>;
  /** The badge on the app's icon; `0` clears it. */
  badge(count: number): Promise<void>;
  /**
   * Whether Mini's Do Not Disturb is on now, and when it ends if it was set to end (`notify/dnd`, host 2026-12-16 or later).
   * `outside`: whether this app's notices show outside Mini's window; null without a desktop, absent on an older host.
   */
  dnd(): Promise<{ on: boolean; until: number | null; outside?: boolean | null }>;
}
export const makeNotify = (c: CapCaller): Notify => ({
  async toast(t) { await c.cap("notify", "toast", typeof t === "string" ? { text: t } : t); },
  async island(state, text, progress) { await c.cap("notify", "island", { state, text, ...(progress !== undefined ? { progress } : {}) }); },
  async badge(count) { await c.cap("notify", "badge", { count }); },
  dnd: () => c.cap<{ on: boolean; until: number | null; outside?: boolean | null }>("notify", "dnd", {}),
});

// ------------------------------------------------------------------ portal + activity + actions
export const makePortal = (c: CapCaller) => ({
  /** Call the portal API as the signed-in person (capability `portal.api`, first-party Portal app). */
  request: <T = any>(account: string, method: string, path: string, body?: unknown) => c.request<T>(method, `/api/v1/portal/${encodeURIComponent(account)}/${path.replace(/^\/+/, "")}`, body),
});

export interface ActivityQuery { actor?: string; app?: string; q?: string; since?: number; limit?: number }
export const makeActivity = (c: CapCaller) => ({
  list: (q: ActivityQuery = {}) => {
    const qs = Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
    return c.request<ActivityEvent[] | { events: ActivityEvent[] }>("GET", `/api/v1/activity${qs ? `?${qs}` : ""}`).then((r) => (Array.isArray(r) ? r : r?.events ?? []));
  },
});

