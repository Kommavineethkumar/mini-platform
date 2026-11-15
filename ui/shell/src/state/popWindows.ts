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

/** The largest `params` (JSON text) that travels in a new window's address. The desktop enforces the same limit. */
export const MAX_PARAMS_JSON = 6000;
/** How long the desktop gets to answer a window request. */
export const ANSWER_MS = 8000;

export interface WindowAsk { appId: string; viewId: string; params?: unknown; title: string }
export type WindowAnswer = { ok: true; windowId: string; reused: boolean } | { ok: false; error: string };

type Global = Window & { __MINI__?: { desktop?: boolean; windows?: boolean; windowId?: string; runtimeId?: string }; ipc?: { postMessage(s: string): void } };
const g = (typeof window !== "undefined" ? window : undefined) as Global | undefined;

/** True inside a Mini desktop window (the same test as `isDesktop` in occlusion.ts, which the store must not import). */
export const isDesktop = () => !!g?.__MINI__?.desktop && !!g?.ipc;
/** Post a message to the desktop (no-op elsewhere). */
export function postDesktop(msg: Record<string, unknown>): void {
  if (!isDesktop()) return;
  try { g!.ipc!.postMessage(JSON.stringify(msg)); } catch { /* the window is closing */ }
}

/** True in a desktop window that can open more windows (older desktop builds cannot and say nothing). */
export const windowsSupported = () => isDesktop() && g?.__MINI__?.windows === true;
/** The desktop's id of this window (`main`, `win_2`), when there is one. */
export const desktopWindowId = () => g?.__MINI__?.windowId;
/** The runtime id the desktop made for this window (`rt_…`), when it did. */
export const desktopRuntimeId = () => g?.__MINI__?.runtimeId;

/**
 * Which shell this address is (docs/design/magnetic-layout-and-runtimes.md § 2.2): `/` is the main window;
 * `/?pop=<app>%2F<view>` is a runtime window seeded with one view; `/?runtime=<rt_id>` one seeded from a stored layout.
 */
export type WindowMode = { kind: "main" } | { kind: "runtime"; seed?: { appId: string; viewId: string }; runtimeId?: string };
export function parseWindowMode(search: string): WindowMode {
  let q: URLSearchParams;
  try { q = new URLSearchParams(search); } catch { return { kind: "main" }; }
  const rt = q.get("runtime");
  const runtimeId = rt && /^rt_[a-z0-9]{10}$/.test(rt) ? rt : undefined;
  const p = q.get("pop");
  if (p) {
    let appId = "", viewId = "";
    try { [appId = "", viewId = ""] = p.split("/").map(decodeURIComponent); } catch { /* a broken escape: not a seed */ }
    if (appId && viewId) return { kind: "runtime", seed: { appId, viewId }, ...(runtimeId ? { runtimeId } : {}) };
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
  const q = new URLSearchParams({ pop: `${encodeURIComponent(v.appId)}/${encodeURIComponent(v.viewId)}` });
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
  if (raw.ok === false) return { nonce: raw.nonce, ok: false, error: typeof raw.error === "string" && raw.error ? raw.error.slice(0, 300) : "Mini could not open the window." };
  return null;
}

/** Exposed as `window.__MINI_SHELL__.windowResult`: the desktop's answer to a request. */
export function receiveWindowResult(raw: unknown): boolean {
  const r = parseWindowResult(raw);
  const done = r && waiting.get(r.nonce);
  if (!r || !done) return false;
  waiting.delete(r.nonce);
  done(r.ok ? { ok: true, windowId: r.windowId, reused: r.reused } : { ok: false, error: r.error });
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
      if (waiting.delete(nonce)) resolve({ ok: false, error: "Mini did not open the window. Try again, and restart Mini if it keeps happening." });
    }, ms);
    waiting.set(nonce, (a) => { timers.clear(timer); resolve(a); });
    post({ type: "window.open", appId: ask.appId, viewId: ask.viewId, ...(ask.params !== undefined ? { params: ask.params } : {}), title: ask.title.slice(0, 200), nonce });
  });
}

// ---------------------------------------------------------------- who answers an app's UI actions

export interface PopInfo { id: string; appId: string; viewId: string; runtimeId?: string; title?: string }
/** What the desktop pushes beside the list: is the main window on screen, and which app window had the keyboard last. */
export interface WindowsMeta { mainVisible?: boolean; primary?: string | null }
let pops: PopInfo[] = [];
let meta: WindowsMeta = {};
const listeners = new Set<(list: readonly PopInfo[], meta: WindowsMeta) => void>();
/** The last windows push. */
export const windowList = (): readonly PopInfo[] => pops;
export const windowsMeta = (): WindowsMeta => meta;
/** Hear every windows push (the runtime bus builds its peers from it). Returns the unsubscribe. */
export function onWindows(fn: (list: readonly PopInfo[], meta: WindowsMeta) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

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
  pops = l;
  meta = parseWindowsMeta(rawMeta);
  for (const fn of listeners) { try { fn(pops, meta); } catch (e) { console.warn("[mini] windows listener failed", e); } }
  return true;
}

/**
 * Does this shell act on a host `view.open`? Every shell hears the event; exactly one opens the view: the app window
 * that had the keyboard last (`primary`), else the main window (which asks to be shown when it is hidden). `self` is
 * this shell's window id; a browser popup (`browser:…`) never answers, its opener does.
 */
export function isPrimary(self: string | undefined, info: WindowsMeta = meta): boolean {
  return info.primary ? self === info.primary : !self || self === "main";
}

/** The pop-out ids in the order they were opened (`win_2` before `win_10`). */
const order = (a: string, b: string) => (Number(a.replace(/\D+/g, "")) || 0) - (Number(b.replace(/\D+/g, "")) || 0) || a.localeCompare(b);

/**
 * Does this shell answer a UI-handled action of `appId` (`action.ui_invoke`)? Every shell receives the event, but the
 * action must run once: in the oldest pop-out that shows the app, else in the main window. `self` is this shell's
 * desktop window id (`main`, `win_2`); a pop-out in a plain browser (no desktop) never answers.
 */
export function shouldAnswerUi(appId: string | undefined, self: string | undefined, isPop: boolean, list: readonly PopInfo[] = pops): boolean {
  if (isPop && (!self || self === "main")) return false; // a browser popup: the opener's shell answers
  const owner = appId ? list.filter((p) => p.appId === appId).map((p) => p.id).sort(order)[0] : undefined;
  if (isPop) return !!owner && owner === self;
  return !owner;
}

/** Ask the desktop for the list of pop-outs (a new window does not have it yet). */
export function requestWindows() { postDesktop({ type: "windows" }); }

// ---------------------------------------------------------------- inside a pop-out

/** Close this window (and so its view). */
export function closeThisWindow() {
  if (isDesktop()) postDesktop({ type: "window", op: "close" });
  else window.close();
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

/** Ask the desktop to make this window wider to the right (clamped to the screen; nothing when maximized). */
export function growWindow(by = 420) { postDesktop({ type: "window", op: "grow", edge: "right", by }); }
