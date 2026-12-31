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

import { calmBootSource } from "./calm";
import { endsBootSource } from "./ends";
import { printBootSource } from "./print";
import { easeBootSource } from "./easeHelp";
import { pressBootSource } from "./press";
import { jobBootSource } from "./jobs";
import { toolBootSource } from "./tools";
import { linkBootSource, type OpenAnswer } from "./links";
import type { OpenedAt } from "./openRecord";
import { agentWorkBootSource } from "./agentSetup";
import { type SendAnswer, sendBootSource } from "./sends";
import { showBootSource } from "./shows";
import { SAMPLES_KEY } from "./sampleRecords";
import { watchBootSource } from "./watch";
import { changeBootSource } from "./crossChange";
import { siteBootSource } from "./siteCalls";
import { webReaderSource } from "./webData";
import { sharedDataBootSource } from "./sharedData";
import { recordLinksPart, usesRecordLinks } from "./sharedRecordLinks";
import { sharedRecordsBootSource } from "./sharedRecords";
import { type AppSurfaces, SURFACE_LIMITS, surfaceBootSource, WIDGET_KEY } from "./surfaces";
import { NUMBERS_KEY, RECORD_PREFIX, SEEDED_KEY, type RecordStore } from "./records";
import { type CallHow, SAVE_LIMITS, type SaveError, saveNotice, saveQueue } from "./saving";
import { SOURCES_PREFIX } from "./sources";
import { PREVIEW_NOTES } from "./uses";

/** The kv key prefix the shim keeps localStorage under, so it never collides with other keys. */
export const KV_PREFIX = "ls:";
/** Most keys the preload reads; the host clamps `getPrefix` to this. */
export const PRELOAD_LIMIT = 2000;
/** Writes inside this window go out as one `setMany` / `deleteMany`. */
export const FLUSH_MS = SAVE_LIMITS.everyMs;
/** The most the host keeps under one key, as JSON (`crates/mini-caps/src/kv.rs` MAX_VALUE_BYTES). */
export const VALUE_MAX = 1024 * 1024;

import { reachBootSource } from "./reach";

/** What the shim talks to: the installed page's `cap()` or `__mb.memory(seed)`. */
export interface AppHost {
  cap(capability: string, op: string, args: Record<string, unknown>, how?: CallHow): Promise<unknown>;
  /** Mini says something about this page: it is about to close it ("leaving"), or it can be reached (again) ("back"). */
  page?(fn: (what: "leaving" | "back") => void): void;
  /** Calls `fn` with the keys of the app's own storage that changed, by whom ever; null when some may have been missed. */
  watch?(fn: (keys: string[] | null) => void): void;
  /** Subscribes to live `shared.data` change/ended notifications from Mini (`sharedData.ts`). */
  onSharedEvent?(fn: (ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void): () => void;
  /** Moves one of the app's own daily triggers to another time (jobs.ts); null puts the app's own time back. */
  moveTime?(trigger: string, at: string | null): Promise<unknown>;
  /** For an app that keeps records: the store its page works over once its workspace can share them (docs/design/builder-team-data.md). */
  share?(own: RecordStore, tables: string[], words?: Record<string, { one: string; many?: string; title: string; number?: { lead: string; width: number; first: number }; fields?: { name: string; type: string }[]; read?(value: unknown): Record<string, unknown> | null }>): Promise<RecordStore>;
  /** For an app whose records can be shared: answers its actions that need the page. */
  onCommand?(fn: (name: string, args: unknown) => Promise<unknown>): void;
  /** For an app that keeps records: what Mini opened the app at (openRecord.ts), also while it is open. */
  onOpen?(fn: (at: OpenedAt) => void): void;
  /** Asks Mini to open a web address (links.ts). Absent in the preview and the smoke run, where nothing opens. */
  open?(url: string): Promise<OpenAnswer>;
  /** Asks Mini to hand a task, a note or an event to another app (sends.ts). Absent in the preview and the smoke run. */
  send?(intent: string, data: Record<string, unknown>): Promise<SendAnswer>;
  /** Asks Mini to open one thing in its own app (shows.ts). Absent in the preview and the smoke run. */
  show?(intent: string, data: Record<string, unknown>, to?: string): Promise<OpenAnswer>;
}

/** Posted to the parent when the app's own code fails. `line` is in the model's file, when known. */
export interface AppErrorMessage {
  type: "app-error";
  message: string;
  line: number | null;
  /** Text of the button the person clicked last, if any. */
  trigger?: string;
}

interface BootConfig {
  prefix: string;
  /** Prefix of the person's choices of what the app reads (sources.ts): nothing the page can reach writes there. */
  sources: string;
  /** Prefix of the keys records are kept under (records.ts). */
  records: string;
  shelf: string;
  limit: number;
  save: typeof SAVE_LIMITS;
  valueMax: number;
  /** localStorage keys an app writes for Mini as it draws: read again when they change elsewhere, but no reason to draw again. */
  quiet: string[];
  /** The key of what the widget on Home shows, and how many of its rows and points anybody ever sees (surfaces.ts `widgetDataOf`). */
  widget: { key: string; items: number; points: number };
  /** Capability id → what the in-frame host answers instead of reaching outside the preview. */
  notes: Record<string, string>;
}

/** The source the generated page runs before the model's script. `panel`: what draws the way into Mini's Records window, in an installed app (recordsPanel.ts). */
export function appBootSource(surfaces?: Pick<AppSurfaces, "inbox" | "reminders" | "tables" | "links" | "sends" | "shows" | "watches" | "web" | "sharedRead">, html = "", panel = ""): string {
  const config: BootConfig = { prefix: KV_PREFIX, sources: SOURCES_PREFIX, records: RECORD_PREFIX, shelf: SAMPLES_KEY, limit: PRELOAD_LIMIT, save: SAVE_LIMITS, valueMax: VALUE_MAX, quiet: [WIDGET_KEY, SEEDED_KEY, NUMBERS_KEY], widget: { key: WIDGET_KEY, items: SURFACE_LIMITS.widgetItems, points: SURFACE_LIMITS.widgetPoints }, notes: PREVIEW_NOTES };
  // An app that keeps records in tables, uses `mini.inbox` or keeps reminders also gets their page side (surfaces.ts), through `__mb.plug`;
  // so does one with tools or scheduled jobs (tools.ts, jobs.ts, read from `html`), and one that uses `mini.open` (links.ts),
  // `mini.send` (sends.ts), `mini.show` (shows.ts), `mini.watch` (watch.ts), `mini.web` (webData.ts), `mini.shared` (sharedData.ts), `mini.records` (sharedRecords.ts) or `mini.change` (crossChange.ts).
  return `(${bootRuntime.toString()})(window,${JSON.stringify(config)},(${saveQueue.toString()}),(${saveNotice.toString()}));\n${reachBootSource()}${surfaceBootSource(surfaces, html, panel)}${toolBootSource(html)}${jobBootSource(html)}${printBootSource(html)}${endsBootSource(html)}${surfaces?.links ? linkBootSource() : ""}${surfaces?.sends ? sendBootSource() : ""}${surfaces?.shows ? showBootSource() : ""}${surfaces?.watches || surfaces?.web ? watchBootSource(surfaces.web && webReaderSource(html)) : ""}${surfaces?.sharedRead ? sharedDataBootSource(html) : ""}${sharedRecordsBootSource(html, usesRecordLinks(html, surfaces?.tables ?? []) ? [recordLinksPart()] : [])}${siteBootSource(html)}${changeBootSource(html)}${agentWorkBootSource(html)}${pressBootSource(html)}${easeBootSource()}${calmBootSource()}`;
}

type Listener = EventListenerOrEventListenerObject;
type LineMap = { at: number; from: number };

/** What the other parts of the page's runtime save through (records.ts, files.ts, jobs.ts): `__mb.saving`. */
export interface PageSaving {
  queue: ReturnType<typeof saveQueue>;
  /** Reads what was saved before, again and again until it is here. False: Mini will not give it, and the app starts without. */
  read(load: () => Promise<void>): Promise<boolean>;
  /** An error whose message is for the person who tried to save something. When the app's code does not show it, Mini does. */
  no(err: unknown): unknown;
  /** One change that is not kept, and what was in it. */
  say(why: string, value?: unknown): void;
}

function bootRuntime(win: Window & { __mb?: unknown }, config: BootConfig, makeQueue: typeof saveQueue, makeNotice: typeof saveNotice) {
  if (win.__mb) return;
  const doc = win.document;
  const post = (msg: object) => {
    try {
      win.parent.postMessage(msg, "*");
    } catch {
      // A detached frame has nowhere to report to.
    }
  };
  // A browser may refuse a framed page the clipboard. What the app copies is then copied as a selection, so its own Copy works there too.
  const clip = win.navigator?.clipboard as Clipboard | undefined, direct = clip?.writeText?.bind(clip);
  const writeText = async (text: string) => {
    try {
      if (!direct) throw new Error("The clipboard is not available here.");
      await direct(text);
    } catch (err) {
      // Mini's own windows draw in a root of their own.
      const own = doc.activeElement?.shadowRoot, from = (own?.activeElement ?? doc.activeElement) as HTMLElement | null, box = doc.createElement("textarea");
      box.value = String(text);
      box.setAttribute("aria-hidden", "true");
      box.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      // Inside the dialog that is open, if one is: nothing outside it can be selected.
      (own?.querySelector("dialog[open]") ?? Array.from(doc.querySelectorAll("dialog[open]")).pop() ?? doc.body).appendChild(box);
      box.select();
      const ok = doc.execCommand?.("copy") === true;
      box.remove();
      from?.focus?.({ preventScroll: true });
      if (!ok) throw err;
    }
  };
  try {
    if (clip) Object.defineProperty(clip, "writeText", { value: writeText, configurable: true });
    else Object.defineProperty(win.navigator, "clipboard", { value: { writeText }, configurable: true });
  } catch {
    // A browser that lets neither be set keeps its own.
  }
  const errors: Array<{ message: string; line: number | null; trigger?: string }> = [];
  let lineMap: LineMap | null = null;
  let trigger = "";

  // Storage-like object over a Map. `onWrite` / `onRemove` let localStorage persist; sessionStorage
  // passes neither.
  const storage = (map: Map<string, string>, onWrite?: (k: string, v: string) => void, onRemove?: (k: string) => void, refuse?: (k: string, v: string) => void) => {
    const own = Object.freeze({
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
    // A browser's own storage also takes `localStorage.name = value`. On a plain object that would be kept nowhere, without a word.
    return new Proxy({} as typeof own, {
      get: (_, k) => (typeof k === "string" && !(k in own) ? map.get(k) : Reflect.get(own, k)),
      set: (_, k, v) => {
        if (typeof k === "string" && !(k in own)) own.setItem(k, v);
        return true;
      },
      deleteProperty: (_, k) => {
        if (typeof k === "string") own.removeItem(k);
        return true;
      },
      has: (_, k) => k in own || (typeof k === "string" && map.has(k)),
      ownKeys: () => Array.from(map.keys()),
      getOwnPropertyDescriptor: (_, k) => (typeof k === "string" && map.has(k) ? { value: map.get(k), writable: true, enumerable: true, configurable: true } : undefined),
      defineProperty: () => false,
    });
  };

  let host: AppHost | null = null;
  let notify = false;
  // What reach.ts needs to know about this app (`mini.fetch`, `mini.ask`); passed through to `__mbReach` untouched.
  let reach: unknown;
  // Cross-app data (core/app/crossApp.ts): true when the app's script calls `mini.use`, so `mini` is given it.
  let use = false;
  // Stands around `mini.use` in an installed app: what the person lets it read (sources.ts). Set once, before the app's script.
  type Gate = (host: AppHost, action: string, input: unknown, ask: (action: string, input: unknown) => Promise<unknown>) => Promise<unknown>;
  let gate: Gate | null = null;
  let begun = false;
  // The declared uses (core/app/uses.ts) present in the manifest, passed through the host.
  let uses: string[] = [];
  let local: ReturnType<typeof storage> | null = null;
  let ready: Promise<void> | null = null;
  // Everything the page keeps goes through one queue, bound to the host in `kv` (saving.ts).
  const queue = makeQueue(async (op, args, how) => (host ? host.cap("storage.kv", op, args, how) : null), config.save);
  // The queue as the page's own code can reach it (`__mb.saving`): what the person chose the app may read is not written through it.
  const theirs: typeof queue = Object.freeze({
    ...queue,
    put: (key: string, value: unknown, from?: object) => {
      if (!String(key).startsWith(config.sources)) queue.put(String(key), value, from);
    },
    drop: (key: string) => {
      if (!String(key).startsWith(config.sources)) queue.drop(String(key));
    },
  });
  // Null in the preview and the smoke run: nothing there is meant to stay, and what fails is Builder's to show.
  let notice: ReturnType<typeof makeNotice> | null = null;
  let wake: () => void = () => {};
  const read = async (load: () => Promise<void>): Promise<boolean> => {
    const slow = setTimeout(() => notice?.load("away"), config.save.slowMs);
    try {
      for (let tries = 1; ; tries++) {
        try {
          await load();
          notice?.load(null);
          return true;
        } catch (err) {
          const e = (err instanceof Error ? err : new Error(String(err))) as SaveError;
          const no = e.outside || (e.status !== undefined && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status));
          if (no || !notice) {
            notice?.load(e.outside ? "outside" : "refused", e.message);
            return false;
          }
          // The app does not start on nothing: what it saved then would go over what is there.
          if (tries > 1) notice.load("away", e.message);
          await new Promise<void>((next) => {
            const t = setTimeout(next, Math.min(config.save.retryMs * 2 ** (tries - 1), config.save.retryMax));
            wake = () => {
              clearTimeout(t);
              next();
            };
          });
        }
      }
    } finally {
      clearTimeout(slow);
    }
  };
  let refresh: (keys: string[]) => Promise<void> = async () => {};
  const session = storage(new Map());

  const kv = (h: AppHost | null, opts?: { notify?: boolean; reach?: unknown; use?: boolean; uses?: string[] }) => {
    if (ready) return local;
    host = h;
    notify = !!opts?.notify;
    reach = opts?.reach;
    use = !!opts?.use;
    uses = Array.isArray(opts?.uses) ? opts.uses.map(String) : [];
    if (h && typeof (h as { dump?: unknown }).dump !== "function")
      notice = makeNotice(win, queue, async () => {
        wake();
        await queue.again();
      });
    h?.page?.((what) => {
      if (what === "back") wake();
      // About to be closed by Mini: there is a moment left, so what waits goes now.
      void queue.again(what === "back");
    });
    const values = new Map<string, string>();
    // When each value was last written here, so an answer that was asked for before is not taken.
    const wrote = new Map<string, number>();
    let writes = 0;
    // Values that changed elsewhere and are still to be read.
    const elsewhere = new Set<string>();
    let looking: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      if (looking || !Array.from(elsewhere).some((k) => !queue.has(config.prefix + k))) return;
      looking = setTimeout(() => {
        looking = null;
        const keys = Array.from(elsewhere);
        elsewhere.clear();
        // What could not be read comes with the next change.
        void refresh(keys).catch(() => undefined);
      }, 30);
    };
    queue.watch(look);
    // What a job saved behind this page (jobs.ts), or another open copy of the app: read again and told as a browser tells it, with
    // a "storage" event. Not over a write of this page's own that is still on its way: that one is read once it is stored.
    refresh = async (keys) => {
      for (let i = 0; i < keys.length; i += config.save.entries) {
        const part = keys.slice(i, i + config.save.entries);
        const asked = writes;
        const res = (await host?.cap("storage.kv", "getMany", { keys: part.map((k) => config.prefix + k) })) as { values?: Record<string, unknown> } | null;
        if (!res?.values) return;
        for (const key of part) {
          if (queue.has(config.prefix + key) || (wrote.get(key) ?? 0) > asked) {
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
      look();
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
    // An app often gives its widget every record it has, at each change of one. Only what the widget can show is worth keeping.
    const kept = (k: string, v: string): string => {
      if (k !== config.widget.key || v.length < 2000) return v;
      try {
        const w = JSON.parse(v) as { items?: unknown; points?: unknown } | null;
        if (!w || typeof w !== "object") return v;
        if (Array.isArray(w.items)) w.items = w.items.slice(0, config.widget.items);
        if (Array.isArray(w.points)) w.points = w.points.slice(-config.widget.points);
        return JSON.stringify(w);
      } catch {
        return v;
      }
    };
    local = storage(
      values,
      (k, v) => {
        wrote.set(k, ++writes);
        queue.put(config.prefix + k, kept(k, v));
      },
      (k) => {
        wrote.set(k, ++writes);
        queue.drop(config.prefix + k);
      },
      // As a browser's own localStorage does when it is full: the app is told at once, and what was kept before stays.
      (k, v) => {
        if (v.length * 6 + 2 <= config.valueMax || new TextEncoder().encode(JSON.stringify(v)).length <= config.valueMax) return;
        const err = new Error(`"${k}" is larger than the 1 MB Mini keeps under one key, so it was not saved. Keep a list this long as records, with mini.table.`);
        err.name = "QuotaExceededError";
        queue.full(config.prefix + k, v, err);
        throw err;
      },
    );
    ready = read(async () => {
      const call = async (op: string, args: Record<string, unknown>) => (h ? h.cap("storage.kv", op, args) : null);
      const res = (await call("getPrefix", { prefix: config.prefix, limit: config.limit })) as { entries?: Array<{ key: string; value: unknown }> } | null;
      const rows: Array<[string, unknown]> = (res?.entries ?? []).map((r) => [r?.key, r?.value]);
      if (rows.length >= config.limit) {
        // More than one read gives. A value the app does not see is one it would write over.
        const seen = new Set(rows.map(([k]) => k));
        const rest = (((await call("list", { prefix: config.prefix })) as { keys?: string[] } | null)?.keys ?? []).filter((k) => !seen.has(k));
        for (let i = 0; i < rest.length; i += 500) rows.push(...Object.entries(((await call("getMany", { keys: rest.slice(i, i + 500) })) as { values?: Record<string, unknown> } | null)?.values ?? {}));
      }
      for (const [at, value] of rows) {
        if (typeof at !== "string" || !at.startsWith(config.prefix) || queue.has(at)) continue;
        values.set(at.slice(config.prefix.length), typeof value === "string" ? value : JSON.stringify(value));
      }
      queue.open();
      listen();
    }).then(() => undefined);
    return local;
  };

  // Records (records.ts) are kept beside localStorage, under their own keys: a seed and a dump name them as they are.
  const own = (key: string) => key.startsWith(config.records) || key === config.shelf;
  const memory = (seed?: Record<string, unknown>, sampleUse?: (action: string, input?: unknown) => string | undefined | Promise<string>) => {
    const data = new Map<string, unknown>();
    for (const [k, v] of Object.entries(seed ?? {})) data.set(own(k) ? k : config.prefix + k, v);
    return Object.freeze({
      async cap(capability: string, op: string, args: Record<string, unknown>) {
        // Nothing leaves the frame: what would reach the internet, files, a model or the activity log is refused in words
        // (`PREVIEW_NOTES` for the declared uses); another app's data is refused with its own sentence.
        if (capability === "actions.invoke") {
          const sample = await sampleUse?.(String(args.action), args.input);
          if (sample !== undefined) return { output: JSON.parse(sample) as unknown };
          throw new Error("Other apps' data shows once this app is installed in Mini.");
        }
        if (capability === "web.data") {
          const sample = await sampleUse?.(String(args.source));
          if (sample === undefined) throw new Error("Website data shows once this app is installed in Mini.");
          return { ...(JSON.parse(sample) as object), at: Date.now(), changedAt: Date.now() };
        }
        if (capability === "web.api") {
          const sample = await sampleUse?.(`${String(args.api)}/${String(args.call)}`);
          if (sample === undefined) throw new Error("This shows once this app is installed in Mini.");
          return { ...(JSON.parse(sample) as object), at: Date.now() };
        }
        if (capability !== "storage.kv" && Object.hasOwn(config.notes, capability)) throw new Error(config.notes[capability]);
        if (capability !== "storage.kv") return { ok: true };
        if (op === "getPrefix") {
          const prefix = String(args.prefix ?? "");
          const rows = Array.from(data, ([key, value]) => ({ key, value })).filter((r) => r.key.startsWith(prefix));
          return { entries: rows.slice(0, Number(args.limit ?? rows.length)) };
        }
        // What Mini answers for more than one `getPrefix` holds: without these a preview would show the first 2,000 records as all of them.
        if (op === "list") return { keys: Array.from(data.keys()).filter((k) => k.startsWith(String(args.prefix ?? ""))).sort() };
        if (op === "getMany") return { values: Object.fromEntries(((args.keys ?? []) as string[]).filter((k) => data.has(k)).map((k) => [k, data.get(k)])) };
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
  // A record that does not fit is refused with a sentence for the person. An app whose code does not show it would leave them
  // with a press that did nothing, so Mini says it.
  const noes = new WeakSet<object>();
  const no = (err: unknown) => {
    if (err && typeof err === "object") noes.add(err);
    return err;
  };
  const unsaid = (err: unknown) => {
    if (err && typeof err === "object" && noes.has(err) && !(err as { shown?: boolean }).shown) notice?.say(describe(err));
  };

  const add = win.addEventListener.bind(win);
  add("error", (e: ErrorEvent) => {
    unsaid(e.error);
    report(e.message, e.lineno > 0 ? mapLine(e.lineno) : lineOf(e.error));
  });
  add("unhandledrejection", (e: PromiseRejectionEvent) => {
    unsaid(e.reason);
    report(describe(e.reason), lineOf(e.reason));
  });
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
            unsaid(err);
            report(describe(err), lineOf(err));
          }
        });
      };
    }
  };

  const start = async (fn: (localStorage: unknown, sessionStorage: unknown, mini: unknown) => unknown, map?: LineMap) => {
    if (map && Number.isFinite(map.at) && Number.isFinite(map.from)) lineMap = { at: map.at, from: map.from };
    begun = true;
    const shim = local ?? kv(memory());
    // Thousands of records take a few seconds after Mini has started: until the script runs, no button here does anything.
    const opening = setTimeout(() => notice?.opening(true), config.save.openingMs);
    // The page is drawn already, so a person presses. The last press is made again once the script is there to hear it, unless it is an old one.
    let held = null as { on: HTMLElement; at: number } | null;
    const says = (on: Element) => `${on.textContent} ${on.getAttribute("aria-label")}`;
    const hold = (e: Event) => {
      const t = e.target as Element | null, on = e.type === "submit" ? ((e as SubmitEvent).submitter ?? t) : t?.closest?.("button, input[type=submit], input[type=button], [role=button]");
      if (e.type === "submit") e.preventDefault();
      // What the browser or the page itself did with it is not done twice.
      if (on && !on.matches("[onclick], [popovertarget], [commandfor], :disabled")) held = { on: on as HTMLElement, at: Date.now() };
    };
    for (const type of ["click", "submit"]) doc.addEventListener(type, hold, true);
    // Not on one that says something else since the script began ("Start" is "Stop" now), or that is out of sight.
    const again = (was: string) => {
      const h = held;
      held = null;
      if (!h?.on.isConnected || Date.now() - h.at > config.save.heldMs) return;
      if (says(h.on) !== was || h.on.closest("[hidden]") || h.on.checkVisibility?.() === false) return;
      if (h.on.matches("form")) (h.on as HTMLFormElement).requestSubmit(); else h.on.click();
    };
    await ready;
    // A plug that reads something first (records.ts) does it here; what it could not read, it has said itself.
    for (const first of before) await first(host).catch(() => undefined);
    clearTimeout(opening);
    notice?.opening(false);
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
              const ask = async (id: string, sent: unknown) => {
                const res = (await h.cap("actions.invoke", "invoke", { action: id, input: sent ?? {} })) as { output?: unknown } | null;
                return res && typeof res === "object" && "output" in res ? res.output : null;
              };
              return gate ? gate(h, String(action), input, ask) : ask(String(action), input);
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
      ...(h && uses.includes("shared.data")
        ? {
            sharedData: Object.freeze({
              list: async () => {
                const r = (await h.cap("shared.data", "list", {})) as { sets?: unknown } | null;
                return Array.isArray(r?.sets) ? r.sets : [];
              },
              read: async (app: unknown, set: unknown) => {
                const a = typeof app === "string" ? app.trim() : "";
                const s = typeof set === "string" ? set.trim() : "";
                if (!a || !s) throw new Error("Pass the app id and set id to mini.sharedData.read(app, set).");
                return h.cap("shared.data", "read", { app: a, set: s });
              },
              watch: (
                app: unknown,
                set: unknown,
                onRows: (answer: unknown) => void,
                onProblem?: (says: string, why: string) => void,
              ) => {
                const a = typeof app === "string" ? app.trim() : "";
                const s = typeof set === "string" ? set.trim() : "";
                if (!a || !s || typeof onRows !== "function") return () => {};
                let watchId: string | null = null;
                let over = false;
                let done = false;
                let starting = false;
                let turn = 0;
                let timer: ReturnType<typeof setTimeout> | undefined;
                const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");
                const problem = (e: unknown, fallbackWhy = "failed") => {
                  if (over) return;
                  const msg = e instanceof Error && e.message ? e.message : typeof e === "string" ? e : "The shared data could not be read.";
                  const code = (e as { code?: unknown } | null)?.code;
                  const reason = String((e as { detail?: { reason?: unknown } | null } | null)?.detail?.reason);
                  onProblem?.(msg, code === "request_denied" || ["said_no", "not_let", "not_allowed_yet"].includes(reason) ? "said_no" : reason === "not_offered" ? reason : fallbackWhy);
                };
                const refresh = async () => {
                  const mine = ++turn;
                  try {
                    const data = await h.cap("shared.data", "read", { app: a, set: s });
                    if (!over && !done && mine === turn) onRows(data);
                  } catch (e) {
                    if (mine === turn && !done) problem(e);
                  }
                };
                const renew = (leaseMs: number) => {
                  clearTimeout(timer);
                  const wait = Math.max(5000, Math.floor((Number(leaseMs) || 60_000) / 2));
                  timer = setTimeout(async () => {
                    if (over || watchId === null) return;
                    if (hidden()) {
                      watchId = null;
                      return;
                    }
                    try {
                      const next = (await h.cap("shared.data", "watch", { watchId })) as { leaseMs?: number } | null;
                      renew(next?.leaseMs ?? leaseMs);
                    } catch {
                      if (!over && !done) {
                        watchId = null;
                        void startWatch();
                      }
                    }
                  }, wait);
                };
                const startWatch = async () => {
                  if (over || done || watchId !== null || starting || hidden()) return;
                  starting = true;
                  const mine = ++turn;
                  try {
                    const w = (await h.cap("shared.data", "watch", { app: a, set: s })) as {
                      watchId?: string;
                      leaseMs?: number;
                      data?: unknown;
                      problem?: { says?: string };
                    } | null;
                    if (over) {
                      if (w?.watchId) void h.cap("shared.data", "unwatch", { watchId: w.watchId }).catch(() => undefined);
                      return;
                    }
                    watchId = typeof w?.watchId === "string" ? w.watchId : null;
                    if (watchId) renew(w?.leaseMs ?? 60_000);
                    if (mine !== turn) return;
                    if (w?.data) onRows(w.data);
                    else if (w?.problem?.says) onProblem?.(w.problem.says, "failed");
                  } catch (e) {
                    problem(e);
                  } finally {
                    starting = false;
                  }
                };
                const offEv = h.onSharedEvent?.((ev) => {
                  if (over || watchId === null || ev.watchId !== watchId) return;
                  if (ev.ended) {
                    watchId = null;
                    done = true;
                    clearTimeout(timer);
                    onProblem?.("This is not shared with this app any more.", "stopped");
                    return;
                  }
                  void refresh();
                });
                const onVis = () => {
                  if (!hidden()) void startWatch();
                };
                doc.addEventListener("visibilitychange", onVis);
                // Mini marks the page of an app in a tab that is not on screen, which raises no event of its own.
                const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
                const seen = Observer ? new Observer(onVis) : null;
                seen?.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
                void startWatch();
                return () => {
                  if (over) return;
                  over = true;
                  clearTimeout(timer);
                  offEv?.();
                  doc.removeEventListener("visibilitychange", onVis);
                  seen?.disconnect();
                  if (watchId !== null) void h.cap("shared.data", "unwatch", { watchId }).catch(() => undefined);
                };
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
      for (const type of ["click", "submit"]) doc.removeEventListener(type, hold, true);
      const was = held && says(held.on);
      const running = fn(shim, session, given);
      if (was !== null) setTimeout(() => again(was));
      await running;
    } catch (err) {
      unsaid(err);
      report(describe(err), lineOf(err));
    }
  };

  // Extensions to `mini`, registered before the app's script runs and called once, when it starts.
  type Plug = (host: unknown, local: unknown, fail: (err: unknown) => void, mini: () => Record<string, unknown>) => Record<string, unknown>;
  const plugs: Plug[] = [];
  const before: Array<(host: unknown) => Promise<void>> = [];
  // A plug is given the host itself, so none is taken once the app's own script may run.
  const plug = (fn: Plug, first?: (host: unknown) => Promise<void>) => {
    if (begun) return;
    if (typeof fn === "function") plugs.push(fn);
    if (typeof first === "function") before.push(first);
  };

  add("pagehide", () => queue.leave());
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden") void queue.flush();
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
      flush: () => queue.flush(),
      gate: (fn: Gate) => {
        if (!begun) gate ??= fn;
      },
      saving: Object.freeze({ queue: theirs, read, no, say: (why: string, value?: unknown) => notice?.say(why, value) }),
      refresh: (keys: string[]) => refresh(keys),
      errors,
      plug,
    }),
    configurable: false,
    writable: false,
  });
}
