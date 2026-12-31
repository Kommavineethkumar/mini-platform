// Windows (CONTRACT § 5, "Top-bar status items, lifecycle, windows"): a view in its own native window.
//
// Desktop wire protocol (window.ipc.postMessage, wrapped with the window's own nonce by the desktop's init script):
//   main shell → desktop  {type:"window.open", appId, viewId, params?, title, nonce}
//   desktop → main shell  __MINI_SHELL__.windowResult({nonce, ok, windowId?, reused?, error?})   `error` is plain words
//   pop shell → desktop   {type:"window", op:"moveBack"}   the desktop closes the window and tells the main shell:
//   desktop → main shell  __MINI_SHELL__.popBack({appId, viewId, params?})
//   pop shell → desktop   {type:"window", op:"close"} | {type:"window", op:"title", value}
// In `mini serve` (a plain browser) the same thing is a popup: `window.open(popUrl(…))`, and "move back" goes
// through `window.opener.__MINI_SHELL__.popBack`.
//
// This file imports nothing from the store or the kit (the store imports it, and the store's tests run without a DOM):
// everything here is a pure function or a small bridge.
import * as MINI from "@mini/types/appIds";
import { PIECES_VIEW } from "./pieces";
import { postWindowOp } from "./windowOps";

/** The largest `params` (JSON text) that travels in a new window's address. The desktop enforces the same limit. */
export const MAX_PARAMS_JSON = 6000;
/** How long the desktop gets to answer a window request. */
export const ANSWER_MS = 8000;

export interface WindowAsk { appId: string; viewId: string; params?: unknown; title: string; newInstance?: boolean; instance?: string }
/**
 * `unconfirmed`: the outcome is unknown (a reused pop-out's shell was handed the request but its answer was lost, or
 * the desktop did not answer in time). The window may still apply it; the opener must not treat it as accepted (it
 * keeps its source view) and should not resend it blindly.
 */
export type WindowAnswer = { ok: true; windowId: string; reused: boolean } | { ok: false; error: string; unconfirmed?: true };

type Global = Window & { __MINI__?: { desktop?: boolean; windows?: boolean; windowId?: string; runtimeId?: string }; ipc?: { postMessage(s: string): void }; __MINI_POP_STATE__?: PopRegistryState };
const win = () => (typeof window !== "undefined" ? window : undefined) as Global | undefined;

/** True inside a Mini desktop window (the same test as `isDesktop` in occlusion.ts, which the store must not import). */
export const isDesktop = () => !!win()?.__MINI__?.desktop && !!win()?.ipc;
/** Post a message to the desktop (no-op elsewhere). */
export function postDesktop(msg: Record<string, unknown>): void {
  if (!isDesktop()) return;
  try { win()!.ipc!.postMessage(JSON.stringify(msg)); } catch { /* the window is closing */ }
}

/** True in a desktop window that can open more windows (older desktop builds cannot and say nothing). */
export const windowsSupported = () => isDesktop() && win()?.__MINI__?.windows === true;
/** The desktop's id of this window (`main`, `win_2`), when there is one. */
export const desktopWindowId = () => win()?.__MINI__?.windowId;
/** The runtime id the desktop made for this window (`rt_…`), when it did. */
export const desktopRuntimeId = () => win()?.__MINI__?.runtimeId;

/**
 * Which shell this address is (docs/design/magnetic-layout-and-runtimes.md § 2.2): `/` is the main window;
 * `/?pop=<app>%2F<view>` is a runtime window seeded with one view; `/?runtime=<rt_id>` one seeded from a stored layout.
 */
export type WindowMode =
  | { kind: "main" }
  | { kind: "palette" }
  | { kind: "menubar" }
  | { kind: "island" }
  /** A live card in a window of its own (Labs, `labs.sitecards`; pages/livecard). */
  | { kind: "livecard" }
  | { kind: "runtime"; seed?: { appId: string; viewId: string }; runtimeId?: string; /** Fledge (Labs): a satellite's one app, alone in its own window (`&standalone=1`, docs/design/fledge.md). */ standalone?: true };
export function parseWindowMode(search: string): WindowMode {
  let q: URLSearchParams;
  try { q = new URLSearchParams(search); } catch { return { kind: "main" }; }
  if (q.get("palette") === "1") return { kind: "palette" };
  if (q.get("menubar") === "1") return { kind: "menubar" };
  if (q.get("island") === "1") return { kind: "island" };
  if (q.get("livecard") === "1") return { kind: "livecard" };
  const rt = q.get("runtime");
  const runtimeId = rt && /^rt_[a-z0-9]{10}$/.test(rt) ? rt : undefined;
  const p = q.get("pop");
  if (p) {
    let appId = "", viewId = "";
    try { [appId = "", viewId = ""] = p.split("/").map(decodeURIComponent); } catch { /* a broken escape: not a seed */ }
    if (appId && viewId) return { kind: "runtime", seed: { appId, viewId }, ...(runtimeId ? { runtimeId } : {}), ...(q.get("standalone") === "1" ? { standalone: true as const } : {}) };
  }
  return runtimeId ? { kind: "runtime", runtimeId } : { kind: "main" };
}
/** The address of a window seeded from a stored runtime layout (state/runtimeStore.ts). */
export const runtimeUrl = (origin: string, runtimeId: string) => `${origin}/?runtime=${encodeURIComponent(runtimeId)}`;

/** Do these params fit in a new window's address? */
export function paramsFit(params: unknown): boolean {
  if (params === undefined || params === null) return true;
  try { return (JSON.stringify(params) ?? "").length <= MAX_PARAMS_JSON; } catch { return false; }
}

/** The address of a browser popup for `?pop=<app>/<view>` (the shell's `popMode`). */
export function popUrl(origin: string, v: { appId: string; viewId: string; params?: unknown }): string {
  const q = new URLSearchParams({ pop: `${encodeURIComponent(v.appId)}/${encodeURIComponent(v.viewId)}`, window: `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}` });
  if (v.params !== undefined) q.set("params", JSON.stringify(v.params));
  return `${origin}/?${q}`;
}

/**
 * The view instance of a frame in a runtime window. The desktop routes native pages by it: `pop_<windowId>` means
 * "the page goes into that window" (CONTRACT § 3.1), and with several frames per window each one is
 * `pop_<windowId>.<itemId>` (window ids are `win_N`, item ids `v_[a-z0-9]+`, so the `.` is unambiguous). Without a
 * desktop window id (a browser popup) it names the view, or is the item id itself.
 */
export function popFrameId(appId: string, viewId: string, windowId?: string, itemId?: string): string {
  const item = itemId && /^v_[a-z0-9]+$/.test(itemId) ? itemId : undefined;
  if (windowId && /^[A-Za-z0-9_-]+$/.test(windowId)) return item ? `pop_${windowId}.${item}` : `pop_${windowId}`;
  return item ?? `pop_${appId}_${viewId}`;
}

/** The native title of a pop-out: the app's name, then the view's own title when it has one that differs. */
export function windowTitleText(appName: string, live?: string): string {
  const t = (live ?? "").trim();
  return t && t !== appName ? `${appName} · ${t}` : appName;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

/** Validate what the desktop sends to `popBack` (it comes from our own process, but stay strict). */
export function parsePopBack(raw: unknown): { appId: string; viewId: string; params?: unknown } | null {
  if (!isObj(raw) || !id(raw.appId) || !id(raw.viewId)) return null;
  return { appId: raw.appId, viewId: raw.viewId, ...(raw.params !== undefined && raw.params !== null ? { params: raw.params } : {}) };
}

// ---------------------------------------------------------------- asking the desktop

const waiting = new Map<string, (a: WindowAnswer) => void>();
let seq = 0;

/** Parse the desktop's answer. */
export function parseWindowResult(raw: unknown): ({ nonce: string } & WindowAnswer) | null {
  if (!isObj(raw) || typeof raw.nonce !== "string") return null;
  if (raw.ok === true && typeof raw.windowId === "string") return { nonce: raw.nonce, ok: true, windowId: raw.windowId, reused: raw.reused === true };
  if (raw.ok === false) return { nonce: raw.nonce, ok: false, error: typeof raw.error === "string" && raw.error ? raw.error.slice(0, 300) : "Mini could not open the window.", ...(raw.unconfirmed === true ? { unconfirmed: true as const } : {}) };
  return null;
}

/** Exposed as `window.__MINI_SHELL__.windowResult`: the desktop's answer to a request. */
export function receiveWindowResult(raw: unknown): boolean {
  const r = parseWindowResult(raw);
  const done = r && waiting.get(r.nonce);
  if (!r || !done) return false;
  waiting.delete(r.nonce);
  done(r.ok ? { ok: true, windowId: r.windowId, reused: r.reused } : { ok: false, error: r.error, ...(r.unconfirmed ? { unconfirmed: true as const } : {}) });
  return true;
}

/**
 * Ask the desktop to open `ask` in its own window. Resolves with the desktop's answer; when it does not answer in time
 * (an old desktop build, a stuck main thread) it resolves with a plain-words error rather than hanging.
 */
export function openNativeWindow(
  ask: WindowAsk,
  post: (msg: Record<string, unknown>) => void = postDesktop,
  ms = ANSWER_MS,
  timers: { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void } = { set: (f, n) => setTimeout(f, n), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) },
): Promise<WindowAnswer> {
  const nonce = `w${Date.now().toString(36)}${(++seq).toString(36)}`;
  return new Promise<WindowAnswer>((resolve) => {
    const timer = timers.set(() => {
      // No answer is not a refusal: the desktop may have opened the window, or handed the request to it.
      if (waiting.delete(nonce)) resolve({ ok: false, unconfirmed: true, error: "Mini did not confirm the window. It may have opened: check before you try again, and restart Mini if it keeps happening." });
    }, ms);
    waiting.set(nonce, (a) => { timers.clear(timer); resolve(a); });
    post({
      type: "window.open",
      appId: ask.appId,
      viewId: ask.viewId,
      ...(ask.params !== undefined ? { params: ask.params } : {}),
      ...(ask.newInstance ? { newInstance: true } : {}),
      ...(ask.instance ? { instance: ask.instance } : {}),
      title: ask.title.slice(0, 200),
      nonce,
    });
  });
}

// ---------------------------------------------------------------- who answers an app's UI actions

export const WEB_POP_PROBE_MS = 250;
export interface PopInfo { id: string; appId: string; viewId: string; runtimeId?: string; title?: string }
/** What the desktop pushes beside the list: is the main window on screen, and which app window had the keyboard last. */
export interface WindowsMeta { mainVisible?: boolean; primary?: string | null }
export interface WebPopHandle { closed?: boolean; focus?: () => void; __MINI_SHELL__?: { popParams?: (p: unknown) => boolean } }

interface PopRegistryState {
  pops: PopInfo[];
  windowsLoaded: boolean;
  webPops: Map<string, { appId: string; viewId: string; win: WebPopHandle; direct: boolean }>;
  closedWebPops: Set<string>;
}

const DESKTOP_POPS_KEY = "mini.desktop.pops";
let meta: WindowsMeta = {};
const listeners = new Set<(list: readonly PopInfo[], meta: WindowsMeta) => void>();
const pendingWebProbes = new Map<string, (ok: boolean) => void>();
/**
 * Warm deliveries this window posted, by nonce. Every shell of the origin hears a popup's `delivered` answer on the
 * channel; only the one that sent that nonce reports a refusal. Forgotten after a while (the popup may never answer).
 */
const pendingWebDeliveries = new Map<string, ReturnType<typeof setTimeout>>();
const WEB_DELIVERY_ANSWER_MS = 30_000;
function trackWebDelivery(nonce: string) {
  const t = setTimeout(() => { pendingWebDeliveries.delete(nonce); }, WEB_DELIVERY_ANSWER_MS);
  (t as unknown as { unref?: () => void }).unref?.();
  pendingWebDeliveries.set(nonce, t);
}
/** Was this nonce ours (and still unanswered)? Consumes it. */
function takeWebDelivery(nonce: string): boolean {
  const t = pendingWebDeliveries.get(nonce);
  if (t === undefined) return false;
  clearTimeout(t);
  pendingWebDeliveries.delete(nonce);
  return true;
}

/**
 * A browser pop-out refused a warm handoff (its view's queue is full, state/popHandoff.ts). The popup answers after the
 * fact over BroadcastChannel, so the opener cannot refuse synchronously; the store shows it here instead (a toast).
 */
let onWebPopRefused: (error: string) => void = () => {};
export function setWebPopRefusalHandler(fn: (error: string) => void) { onWebPopRefused = fn; }
const refusalText = (e: unknown) => (typeof e === "string" && e.length > 0 && e.length <= 300 ? e : "That window could not take the request. Try again when it is ready.");

function loadCachedDesktopPops(): PopInfo[] {
  try {
    if (typeof sessionStorage === "undefined") return [];
    const raw = sessionStorage.getItem(DESKTOP_POPS_KEY);
    return (raw && parseWindows(JSON.parse(raw))) || [];
  } catch { return []; }
}

function saveCachedDesktopPops(list: PopInfo[]) {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(DESKTOP_POPS_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

let fallbackState: PopRegistryState | undefined;
function getState(): PopRegistryState {
  const w = win();
  if (w) {
    w.__MINI_POP_STATE__ ??= { pops: loadCachedDesktopPops(), windowsLoaded: false, webPops: new Map(), closedWebPops: new Set() };
    return w.__MINI_POP_STATE__;
  }
  fallbackState ??= { pops: loadCachedDesktopPops(), windowsLoaded: false, webPops: new Map(), closedWebPops: new Set() };
  return fallbackState;
}

/** The last windows push. */
export const windowList = (): readonly PopInfo[] => getState().pops;
export const windowsMeta = (): WindowsMeta => meta;
/** Hear every windows push (the runtime bus builds its peers from it). Returns the unsubscribe. */
export function onWindows(fn: (list: readonly PopInfo[], meta: WindowsMeta) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

const validWebKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(k);

let popChannel: BroadcastChannel | undefined;
function ensurePopChannel(): BroadcastChannel | undefined {
  if (popChannel) return popChannel;
  try {
    if (typeof BroadcastChannel === "undefined") return undefined;
    const ch = new BroadcastChannel("mini.shell.pops");
    (ch as unknown as { unref?: () => void }).unref?.();
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev?.data;
      if (!isObj(m)) return;
      const st = getState();
      if ((m.type === "alive" || m.type === "ack") && validWebKey(m.windowKey) && id(m.appId) && id(m.viewId)) {
        st.closedWebPops.delete(m.windowKey);
        if (!st.webPops.has(m.windowKey)) {
          const wk = m.windowKey;
          registerWebPop(wk, m.appId, m.viewId, {
            closed: false,
            focus: () => { try { ch.postMessage({ type: "focus", windowKey: wk }); } catch { /* ignore */ } },
            __MINI_SHELL__: {
              // `true` means posted, not accepted: a refusal comes back as `delivered {ok:false}`.
              popParams: (p: unknown) => {
                const nonce = `d${Date.now().toString(36)}${(++seq).toString(36)}`;
                trackWebDelivery(nonce);
                try { ch.postMessage({ type: "deliver", windowKey: wk, nonce, params: p }); return true; } catch { takeWebDelivery(nonce); return false; }
              },
            },
          }, false);
        }
        if (m.type === "ack" && typeof m.nonce === "string") {
          const done = pendingWebProbes.get(m.nonce);
          if (done) {
            pendingWebProbes.delete(m.nonce);
            // The window is alive (no fallback to a new view), but it may have refused the params.
            if (m.accepted === false) onWebPopRefused(refusalText(m.error));
            done(true);
          }
        }
      } else if (m.type === "nack" && typeof m.nonce === "string") {
        const done = pendingWebProbes.get(m.nonce);
        if (done) { pendingWebProbes.delete(m.nonce); done(false); }
      } else if (m.type === "delivered" && typeof m.nonce === "string") {
        if (takeWebDelivery(m.nonce) && m.ok === false) onWebPopRefused(refusalText(m.error));
      } else if (m.type === "closed" && validWebKey(m.windowKey)) {
        st.webPops.delete(m.windowKey);
        st.closedWebPops.add(m.windowKey);
      }
    };
    popChannel = ch;
    return ch;
  } catch { return undefined; }
}

/** Re-discover any live desktop or browser pop-out windows (called on main-shell startup/reload). */
export function discoverPopWindows() {
  if (isDesktop()) requestWindows();
  try { ensurePopChannel()?.postMessage({ type: "discover" }); } catch { /* ignore */ }
}

/** Inside a browser pop-out (`PopWindow`), answer opener reload discovery and warm param deliveries. */
export function bindWebPopSelf(windowKey: string | null | undefined, appId: string, viewId: string, onParams: (p: unknown) => boolean): () => void {
  if (!validWebKey(windowKey) || isDesktop()) return () => {};
  let ch: BroadcastChannel | undefined;
  try {
    if (typeof BroadcastChannel === "undefined") return () => {};
    ch = new BroadcastChannel("mini.shell.pops");
    (ch as unknown as { unref?: () => void }).unref?.();
    const announce = () => { try { ch?.postMessage({ type: "alive", windowKey, appId, viewId }); } catch { /* ignore */ } };
    ch.onmessage = (ev: MessageEvent) => {
      const m = ev?.data;
      if (!isObj(m)) return;
      if (m.type === "discover") announce();
      else if (m.type === "probe" && m.windowKey === windowKey && typeof m.nonce === "string") {
        if (m.appId === appId && m.viewId === viewId) {
          try { win()?.focus?.(); } catch { /* ignore */ }
          const accepted = m.hasParams === true ? onParams(m.params) : true;
          try { ch?.postMessage({ type: "ack", nonce: m.nonce, windowKey, appId, viewId, accepted }); } catch { /* ignore */ }
        } else {
          try { ch?.postMessage({ type: "nack", nonce: m.nonce, windowKey }); } catch { /* ignore */ }
        }
      } else if (m.type === "focus" && m.windowKey === windowKey) { try { win()?.focus?.(); } catch { /* ignore */ } }
      else if (m.type === "deliver" && m.windowKey === windowKey) {
        try { win()?.focus?.(); } catch { /* ignore */ }
        const ok = onParams(m.params);
        if (typeof m.nonce === "string") try { ch?.postMessage({ type: "delivered", nonce: m.nonce, windowKey, ok }); } catch { /* ignore */ }
      }
    };
    announce();
    const onUnload = () => { try { ch?.postMessage({ type: "closed", windowKey }); } catch { /* ignore */ } };
    win()?.addEventListener?.("pagehide", onUnload);
    return () => {
      win()?.removeEventListener?.("pagehide", onUnload);
      onUnload();
      ch?.close();
    };
  } catch { return () => {}; }
}

/** Track a browser popup opened via `window.open(popUrl(...))` so warm `instance` opens can focus and message it. */
export function registerWebPop(windowKey: string, appId: string, viewId: string, w: WebPopHandle, direct = true) {
  if (!validWebKey(windowKey)) return;
  ensurePopChannel();
  const st = getState();
  st.closedWebPops.delete(windowKey);
  st.webPops.set(windowKey, { appId, viewId, win: w, direct });
}

function webKeyFromInstance(instance: string, appId: string, viewId: string): string | null {
  if (instance === popFrameId(appId, viewId)) return `${appId}_${viewId}`;
  if (/^(?:pop_)?web_[A-Za-z0-9_-]{1,64}$/.test(instance)) return instance.startsWith("pop_") ? instance.slice(4) : instance;
  return null;
}

/** True when `instance` names a browser pop-out that may still be answering async BroadcastChannel discovery after reload. */
export function canProbeWebPop(instance: string, appId: string, viewId: string): boolean {
  if (isDesktop() || typeof BroadcastChannel === "undefined") return false;
  const wk = webKeyFromInstance(instance, appId, viewId);
  return !!wk && !getState().closedWebPops.has(wk);
}

/**
 * Probe and deliver warm `params` to a browser pop-out over `BroadcastChannel("mini.shell.pops")`.
 * Defers fallback until either the live popup acknowledges delivery or `ms` expires without an answer.
 */
export function probeWebPop(
  ask: { instance: string; appId: string; viewId: string; params?: unknown },
  opts: { onMissing?: () => void; ms?: number } = {},
): { frameId: string; done: Promise<boolean> } {
  const isDefault = ask.instance === popFrameId(ask.appId, ask.viewId);
  const windowKey = webKeyFromInstance(ask.instance, ask.appId, ask.viewId) ?? ask.instance;
  const frameId = isDefault ? ask.instance : popFrameId(ask.appId, ask.viewId, windowKey);
  const ch = ensurePopChannel();
  if (!ch) {
    opts.onMissing?.();
    return { frameId, done: Promise.resolve(false) };
  }
  const nonce = `p${Date.now().toString(36)}${(++seq).toString(36)}`;
  const ms = opts.ms ?? WEB_POP_PROBE_MS;
  const done = new Promise<boolean>((resolve) => {
    const finishMissing = () => {
      const st = getState();
      st.webPops.delete(windowKey);
      st.closedWebPops.add(windowKey);
      opts.onMissing?.();
      resolve(false);
    };
    const timer = setTimeout(() => {
      if (!pendingWebProbes.delete(nonce)) return;
      finishMissing();
    }, ms);
    (timer as unknown as { unref?: () => void }).unref?.();
    pendingWebProbes.set(nonce, (ok) => {
      clearTimeout(timer);
      if (!ok) finishMissing();
      else resolve(true);
    });
    try {
      ch.postMessage({
        type: "probe",
        nonce,
        windowKey,
        appId: ask.appId,
        viewId: ask.viewId,
        ...(ask.params !== undefined ? { hasParams: true, params: ask.params } : {}),
      });
    } catch {
      if (pendingWebProbes.delete(nonce)) {
        clearTimeout(timer);
        finishMissing();
      }
    }
  });
  return { frameId, done };
}

/** Drop a stale desktop pop-out id when the native window table reports `pop_not_found`. */
export function forgetDesktopPop(windowId: string) {
  const clean = windowId.startsWith("pop_") ? windowId.slice(4) : windowId;
  const st = getState();
  st.pops = st.pops.filter((p) => p.id !== clean);
  saveCachedDesktopPops(st.pops);
}

export type LivePop =
  | { kind: "desktop"; windowId: string; frameId: string }
  | { kind: "web"; windowId: string; frameId: string; win: WebPopHandle; direct: boolean };

/** Look up a live pop-out window by its view instance (`pop_win_2` or `win_2` or `pop_web_...`). */
export function findPopInstance(instance: string, appId: string, viewId: string): LivePop | null {
  const st = getState();
  for (const p of st.pops) {
    const frameId = popFrameId(p.appId, p.viewId, p.id);
    if (p.appId === appId && p.viewId === viewId && (frameId === instance || p.id === instance)) {
      return { kind: "desktop", windowId: p.id, frameId };
    }
  }
  // If the main desktop shell just reloaded and `windows` IPC has not arrived yet, ask the native window table
  // directly rather than falsely treating a live `pop_win_*` as missing; `pop_not_found` falls back cleanly.
  if (isDesktop() && windowsSupported() && !st.windowsLoaded && /^(?:pop_)?win_\d+$/.test(instance)) {
    const windowId = instance.startsWith("pop_") ? instance.slice(4) : instance;
    return { kind: "desktop", windowId, frameId: popFrameId(appId, viewId, windowId) };
  }
  for (const [key, w] of st.webPops) {
    if (w.win.closed === true) { st.webPops.delete(key); st.closedWebPops.add(key); continue; }
    const frameId = popFrameId(w.appId, w.viewId, key);
    if (w.appId === appId && w.viewId === viewId && (frameId === instance || key === instance)) {
      return { kind: "web", windowId: key, frameId, win: w.win, direct: w.direct };
    }
  }
  return null;
}

/** Parse the desktop's list of open pop-outs (`__MINI_SHELL__.windows`). */
export function parseWindows(raw: unknown): PopInfo[] | null {
  if (!Array.isArray(raw) || raw.length > 64) return null;
  const out: PopInfo[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(r.id) || !id(r.appId) || !id(r.viewId)) return null;
    // Fields this shell does not know are ignored, so a newer desktop can say more.
    out.push({ id: r.id, appId: r.appId, viewId: r.viewId, ...(typeof r.runtimeId === "string" && /^rt_[a-z0-9]{10}$/.test(r.runtimeId) ? { runtimeId: r.runtimeId } : {}), ...(typeof r.title === "string" && r.title ? { title: r.title.slice(0, 200) } : {}) });
  }
  return out;
}

/** The second argument of the windows push. Anything malformed reads as "not said". */
export function parseWindowsMeta(raw: unknown): WindowsMeta {
  if (!isObj(raw)) return {};
  return { ...(typeof raw.mainVisible === "boolean" ? { mainVisible: raw.mainVisible } : {}), ...(typeof raw.primary === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.primary) ? { primary: raw.primary } : raw.primary === null ? { primary: null } : {}) };
}

/** Exposed as `window.__MINI_SHELL__.windows`: the desktop says which pop-outs exist (every shell gets it). */
export function receiveWindows(raw: unknown, rawMeta?: unknown): boolean {
  const l = parseWindows(raw);
  if (!l) return false;
  const st = getState();
  st.pops = l;
  st.windowsLoaded = true;
  saveCachedDesktopPops(l);
  meta = parseWindowsMeta(rawMeta);
  for (const fn of listeners) { try { fn(st.pops, meta); } catch (e) { console.warn("[mini] windows listener failed", e); } }
  return true;
}

/** A window that holds only a part of a web page (frame/PieceWindow.tsx): no view opens in it, and it answers for no app. */
const holdsPiece = (p: PopInfo): boolean => p.appId === MINI.browser && p.viewId === PIECES_VIEW;

/**
 * Does this shell act on a host `view.open`? Every shell hears the event; exactly one opens the view: the app window
 * that had the keyboard last (`primary`), else the main window (which asks to be shown when it is hidden). `self` is
 * this shell's window id; a browser popup (`browser:…`) never answers, its opener does.
 */
export function isPrimary(self: string | undefined, info: WindowsMeta = meta, list: readonly PopInfo[] = getState().pops): boolean {
  const primary = list.some((p) => p.id === info.primary && holdsPiece(p)) ? null : info.primary;
  return primary ? self === primary : !self || self === "main";
}

/** The pop-out ids in the order they were opened (`win_2` before `win_10`). */
const order = (a: string, b: string) => (Number(a.replace(/\D+/g, "")) || 0) - (Number(b.replace(/\D+/g, "")) || 0) || a.localeCompare(b);

/**
 * Does this shell answer a UI-handled action of `appId` (`action.ui_invoke`)? Every shell receives the event, but the
 * action must run once: in the oldest pop-out that shows the app, else in the main window. `self` is this shell's
 * desktop window id (`main`, `win_2`); a pop-out in a plain browser (no desktop) never answers.
 */
export function shouldAnswerUi(appId: string | undefined, self: string | undefined, isPop: boolean, list: readonly PopInfo[] = getState().pops): boolean {
  if (isPop && (!self || self === "main")) return false; // a browser popup: the opener's shell answers
  const owner = appId ? list.filter((p) => p.appId === appId && !holdsPiece(p)).map((p) => p.id).sort(order)[0] : undefined;
  if (isPop) return !!owner && owner === self;
  return !owner;
}

/** Ask the desktop for the list of pop-outs (a new window does not have it yet). */
export function requestWindows() { postDesktop({ type: "windows" }); }

// ---------------------------------------------------------------- inside a pop-out

/** Close this window (and so its view). */
export function closeThisWindow() {
  // Mini's desktop, or a Fledge standalone window's satellite (state/windowOps.ts); a browser popup closes itself.
  if (!postWindowOp("close")) window.close();
}

/** Whether this is Mini's own window on Linux, where the desktop draws a title bar with the window's title in it. */
export function onLinuxDesktop(): boolean {
  return isDesktop() && (window as Window & { __MINI__?: { platform?: string } }).__MINI__?.platform === "linux";
}

/** Tell the desktop the window's title (the native title bar and the Window menu follow it). */
export function setNativeTitle(title: string) {
  if (isDesktop()) postDesktop({ type: "window", op: "title", value: title });
}

/**
 * "Move back to main window": the desktop closes this window and the main shell opens the view again (a reload of
 * the view; its data is in the host). In a browser popup the opener does it; with no opener this window becomes
 * the main shell.
 */
export function moveBackToMain(v: { appId: string; viewId: string; params?: unknown }) {
  if (isDesktop()) { postDesktop({ type: "window", op: "moveBack" }); return; }
  try {
    const op = window.opener as (Window & { __MINI_SHELL__?: { popBack?: (v: unknown) => boolean } }) | null;
    if (op && !op.closed && op.__MINI_SHELL__?.popBack?.(v)) { op.focus(); window.close(); return; }
  } catch { /* the opener is gone or not ours */ }
  location.href = `${location.origin}/`;
}

/** "Show main window": un-hide and focus it. In a browser popup: focus the opener, or open the shell when it is gone. */
export function showMainWindow() {
  if (isDesktop()) { postDesktop({ type: "window", op: "showMain" }); return; }
  try {
    const op = window.opener as Window | null;
    if (op && !op.closed) { op.focus(); return; }
  } catch { /* the opener is not ours */ }
  window.open(`${location.origin}/`, "mini-main");
}

const FLOAT_KEY = "mini.shell.float";

/** Whether this pop-out was asked to stay above other windows (kept for the window's life, so a reloaded shell agrees with the desktop). */
export function windowFloats(): boolean {
  try { return typeof sessionStorage !== "undefined" && sessionStorage.getItem(FLOAT_KEY) === "1"; } catch { return false; }
}

/** "Keep on top": the desktop holds this pop-out above other windows, or lets it go back. Nothing in a browser popup. */
export function setWindowFloat(on: boolean) {
  if (!isDesktop()) return;
  try { if (on) sessionStorage.setItem(FLOAT_KEY, "1"); else sessionStorage.removeItem(FLOAT_KEY); } catch { /* the choice lasts until a reload */ }
  postDesktop({ type: "window", op: "float", value: on });
}

/** Ask the desktop to make this window wider to the right (clamped to the screen; nothing when maximized). */
export function growWindow(by = 420) { postDesktop({ type: "window", op: "grow", edge: "right", by }); }
