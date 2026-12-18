// The Browser's one place that touches `@mini/sdk`: the `mini` client, plus the few shell facts the SDK does not keep
// for us (is this view visible, where is its iframe, which instance am I).
//
// Outside the shell (a page opened directly in a tab: `vite dev`, a screenshot harness) the Browser keeps working:
//  * `?host=<url>&token=<token>` talks to a real or dev host with that token (same convention as the Portal);
//  * otherwise kv lives in localStorage and every other capability answers `unsupported_role`.
// Either way the Browser then shows pages in its own <iframe> (see pages.ts).
import { createMini, mini as sdkMini, windowEnv, type FrameRect, type InitInfo, type Mini, type Slot, type ViewParamsListener } from "@mini/sdk";

const query = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const top = typeof window !== "undefined" && window.parent === window;
const devHost = query.get("host");
const devToken = query.get("token");

/** True when the page is not framed by the shell. */
export const standalone = top;

// ---------------------------------------------------------------- storage-only host for standalone previews

const LS = "mini.browser.dev.";
const STANDALONE_WORKSPACE = "local:standalone";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A just-enough host for `storage.kv` (localStorage) and `notify`; everything else is `unsupported_role`. */
export async function standaloneFetch(url: string, init?: RequestInit): Promise<Response> {
  const m = /\/api\/v1\/cap\/([^/?]+)\/([^/?]+)/.exec(url);
  if (!m) return json(404, { error: { code: "not_found", message: "Only capabilities are available outside the Mini desktop app." } });
  const [, capability, rawOp] = m;
  // One standalone workspace: a guarded op (the caller names the workspace it expects) is the plain op when it names this one.
  const guarded = rawOp.endsWith("Guarded");
  const op = guarded ? rawOp.slice(0, -"Guarded".length) : rawOp;
  let a: Record<string, any> = {};
  try { a = init?.body ? JSON.parse(String(init.body)) : {}; } catch { /* empty */ }
  if (capability === "storage.kv" && (guarded || a.expectedWorkspace !== undefined) && a.expectedWorkspace !== STANDALONE_WORKSPACE) {
    return json(400, { error: { code: "invalid_input", message: "storage.kv workspace changed; retry in the original workspace" } });
  }
  if (capability === "storage.kv") {
    if (op === "getMany") {
      if (!Array.isArray(a.keys) || a.keys.length > 500 || a.keys.some((key: unknown) => typeof key !== "string")) {
        return json(400, { error: { code: "invalid_input", message: "Expected up to 500 storage keys." } });
      }
      const values: Record<string, unknown> = Object.create(null);
      for (const key of a.keys) {
        const raw = localStorage.getItem(LS + key);
        if (raw !== null) values[key] = JSON.parse(raw);
      }
      return json(200, { values });
    }
    if (op === "get") { const v = localStorage.getItem(LS + a.key); return json(200, { value: v == null ? null : JSON.parse(v) }); }
    if (op === "set") { localStorage.setItem(LS + a.key, JSON.stringify(a.value)); return json(200, {}); }
    if (op === "delete") { localStorage.removeItem(LS + a.key); return json(200, {}); }
    if (op === "list") return json(200, { keys: Object.keys(localStorage).filter((k) => k.startsWith(LS + (a.prefix ?? ""))).map((k) => k.slice(LS.length)) });
    if (op === "compareExchange") return json(400, { error: { code: "invalid_input", message: "storage.kv has no operation `compareExchange`" } });
  }
  if (capability === "notify") return json(200, {});
  return json(501, { error: { code: "unsupported_role", message: `${capability} is not available outside the Mini desktop app.` } });
}

export const mini: Mini = top && !(devHost && devToken)
  ? createMini({ bridge: windowEnv(), fetch: standaloneFetch, root: document.documentElement, document })
  : sdkMini;

let hostToken = devToken ?? "standalone-dev-token";
/** True when framed inside a native Mini desktop window, false in an external browser or standalone tab, null when unknown. */
let shellDesktop: boolean | null = top ? false : null;
export const isDesktopShell = (): boolean | null => shellDesktop;

/** Handshake with the shell (or set up the standalone preview). Safe to call repeatedly. */
export function ready(): Promise<InitInfo> {
  if (!top) return mini.ready().then((i) => { hostToken = i.token; if (typeof i.desktop === "boolean") shellDesktop = i.desktop; tellEnginesTheme(i.theme); return i; });
  const dark = query.get("theme") ? query.get("theme") === "dark" : !!matchMedia?.("(prefers-color-scheme: dark)").matches;
  return mini.ready({
    standalone: {
      hostUrl: devHost ?? "http://standalone.invalid", token: devToken ?? "standalone-dev-token",
      app: { id: "dev.mini.browser", version: "dev" },
      view: { id: query.get("view") ?? "main", instance: query.get("instance") ?? "standalone", slot: (query.get("slot") as Slot) ?? "pane" },
      context: { workspace: STANDALONE_WORKSPACE }, theme: dark ? "dark" : "light", desktop: false,
    },
  });
}

/**
 * Pages in the downloadable engines (Chromium, CEF) report `prefers-color-scheme` from Mini's theme, not the OS one, and
 * new tabs start on Mini's ground colour instead of white. Sent once at `ready()` and again on every theme change; the
 * host keeps the last value for pages opened later. Best effort: a host with no downloadable engine just declines it.
 */
let enginesTheme: string | null = null;
function tellEnginesTheme(theme: unknown) {
  if ((theme !== "light" && theme !== "dark") || theme === enginesTheme) return;
  enginesTheme = theme;
  void mini.cap("host.webview", "setAppearance", { scheme: theme }).catch(() => { enginesTheme = null; });
}
mini.on("theme", tellEnginesTheme);

// ---------------------------------------------------------------- shell facts

/** The shell sends `visibility` right after `init`, before the views mount; remember the latest value. */
let visibleNow = true;
mini.on("visibility", (v) => { visibleNow = v; });
export const isVisible = () => visibleNow;

let lastRect: FrameRect | null = null;
mini.on("rect", (r) => { lastRect = r; });

// The shell also tells a view when it was moved to another slot (`slot`) and hands out a fresh app token (`token`).
// The SDK does not surface either yet; watch the bridge messages ourselves.
const slotListeners = new Set<(slot: string) => void>();
export const onSlot = (fn: (slot: string) => void) => { slotListeners.add(fn); return () => { slotListeners.delete(fn); }; };
if (!top && typeof window !== "undefined") {
  window.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { mini?: number; type?: string; slot?: string; token?: string; desktop?: unknown } | null;
    if (e.source !== window.parent || !d || d.mini !== 1) return;
    if (d.type === "init" && typeof d.desktop === "boolean") shellDesktop = d.desktop;
    else if (d.type === "slot" && typeof d.slot === "string") { lastRect = null; slotListeners.forEach((f) => f(d.slot!)); }
    else if (d.type === "token" && typeof d.token === "string") hostToken = d.token;
  });
}

/** What kind of host runs this Browser: "desktop" (native pages), "server" (iframes), or null when it did not say. Asked once. */
let rolePromise: Promise<string | null> | null = null;
let detectedMemoryBytes: number | undefined;
export interface HostResources {
  totalMemoryBytes?: number;
  availableMemoryBytes?: number;
  memoryUsedPct?: number;
  cpuUsedPct?: number;
  effectiveMaxLiveTabs?: number;
}
let detectedResources: HostResources | undefined;

function recordStatusResources(j: Record<string, unknown> | null | undefined): void {
  if (!j || typeof j !== "object") return;
  const next: HostResources = detectedResources ? { ...detectedResources } : {};
  let touched = false;
  if (typeof j.totalMemoryBytes === "number" && Number.isFinite(j.totalMemoryBytes) && j.totalMemoryBytes > 0) {
    detectedMemoryBytes = j.totalMemoryBytes;
    next.totalMemoryBytes = j.totalMemoryBytes;
    touched = true;
  }
  if (typeof j.availableMemoryBytes === "number" && Number.isFinite(j.availableMemoryBytes) && j.availableMemoryBytes >= 0) {
    next.availableMemoryBytes = j.availableMemoryBytes;
    touched = true;
  }
  if (typeof j.memoryUsedPct === "number" && Number.isFinite(j.memoryUsedPct) && j.memoryUsedPct >= 0) {
    next.memoryUsedPct = j.memoryUsedPct;
    touched = true;
  }
  if (typeof j.cpuUsedPct === "number" && Number.isFinite(j.cpuUsedPct) && j.cpuUsedPct >= 0) {
    next.cpuUsedPct = j.cpuUsedPct;
    touched = true;
  }
  if (typeof j.effectiveMaxLiveTabs === "number" && Number.isFinite(j.effectiveMaxLiveTabs) && j.effectiveMaxLiveTabs > 0) {
    next.effectiveMaxLiveTabs = j.effectiveMaxLiveTabs;
    touched = true;
  }
  if (touched) detectedResources = next;
}

export function updateHostResources(patch: HostResources): void {
  recordStatusResources(patch as unknown as Record<string, unknown>);
}

export function hostResources(): HostResources | undefined {
  return detectedResources;
}

export function hostMemoryBytes(): number | undefined {
  if (detectedMemoryBytes && detectedMemoryBytes > 0) return detectedMemoryBytes;
  const dm = typeof navigator !== "undefined" ? (navigator as { deviceMemory?: unknown }).deviceMemory : undefined;
  return typeof dm === "number" && Number.isFinite(dm) && dm > 0 ? dm * 1024 * 1024 * 1024 : undefined;
}
export function hostRole(): Promise<string | null> {
  if (standalone && !devHost) return Promise.resolve(null);
  rolePromise ??= (async () => {
    try {
      if (!standalone && typeof mini.request === "function") {
        const j = await mini.request<Record<string, unknown>>("GET", "/api/v1/status");
        recordStatusResources(j);
        return typeof j?.role === "string" ? j.role : null;
      }
      const r = await fetch(`${mini.hostUrl.replace(/\/$/, "")}/api/v1/status`, { headers: { Authorization: `Bearer ${hostToken}` } });
      if (!r.ok) return null;
      const j = (await r.json()) as Record<string, unknown>;
      recordStatusResources(j);
      return typeof j.role === "string" ? j.role : null;
    } catch { return null; }
  })();
  return rolePromise;
}
export const resetHostRole = () => { rolePromise = null; detectedMemoryBytes = undefined; detectedResources = undefined; };

/** GET a host API path with this view's token. Null when the host has no such endpoint or there is no host (a standalone preview). */
export async function hostGet<T = unknown>(path: string): Promise<T | null> {
  if (standalone && !devHost) return null;
  try {
    if (!standalone && typeof mini.request === "function") {
      return await mini.request<T>("GET", path);
    }
    const r = await fetch(`${mini.hostUrl.replace(/\/$/, "")}${path}`, { headers: { Authorization: `Bearer ${hostToken}` } });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch { return null; }
}

/** Synchronous read of the latest shell-pushed iframe rect (zero microtask overhead on the animation hot path). */
export function cachedRect(): FrameRect | null {
  return standalone ? null : lastRect;
}

/**
 * Direct fire-and-forget bounds update through the shell's native IPC bridge (skips HTTP fetch round-trip).
 * Returns true when sent via desktop IPC; false when caller should use `wv.setBounds()` over HTTP.
 */
export function fastSetBounds(pageId: string, bounds: { x: number; y: number; w: number; h: number }, radius?: number, fillWidth = false): boolean {
  if (standalone || shellDesktop !== true || typeof window === "undefined" || window.parent === window) return false;
  try {
    window.parent.postMessage(
      {
        mini: 1,
        type: "webview.bounds",
        ...(fillWidth ? { fillWidth } : {}),
        pageId,
        bounds: { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.max(1, Math.round(bounds.w)), h: Math.max(1, Math.round(bounds.h)) },
        ...(radius !== undefined ? { radius: Math.round(radius) } : {}),
      },
      "*",
    );
    return true;
  } catch {
    return false;
  }
}

/** Tell the shell to clear its cached 0-hop native page inset when no native page is shown. */
export function clearFastBounds(pageId: string): void {
  if (standalone || shellDesktop !== true || typeof window === "undefined" || window.parent === window) return;
  try { window.parent.postMessage({ mini: 1, type: "webview.bounds.clear", pageId }, "*"); } catch { /* empty */ }
}

/** Rect of this app's iframe in window coordinates; null when there is no shell (standalone) or it did not answer. */
export async function iframeRect(): Promise<FrameRect | null> {
  if (standalone) return null;
  if (lastRect) return lastRect;
  try { lastRect = await mini.ui.rect(); return lastRect; } catch { return null; }
}

/** Ask the shell again where the iframe is (a safety net next to its own `rect` pushes). */
export async function refreshRect(): Promise<FrameRect | null> {
  if (standalone) return null;
  try { lastRect = await mini.ui.rect(); } catch { /* keep the last one */ }
  return lastRect;
}

/** Older SDKs may expose this as a getter or a method. Geometry is not sidebar state. */
let sidebarNow: boolean | null = null;
mini.on("sidebar", (event: { visible: boolean }) => { sidebarNow = event.visible; });
export const sidebarGuess = (): boolean | null => {
  const value = (mini as unknown as { sidebarVisible?: boolean | (() => boolean) }).sidebarVisible;
  return sidebarNow ?? (typeof value === "function" ? value.call(mini) : value ?? null);
};
export const onSidebar = (fn: (visible: boolean) => void) => mini.on("sidebar", (e: { visible: boolean }) => fn(e.visible));

export interface EngineAction { action: "download" | "cancel" | "switch" | "warm" | "repair"; engineId: string; copyCookies?: boolean }
/** Use the SDK routing contract for Browser handoffs. */
export function openBrowserView(options: Parameters<typeof mini.ui.openView>[0]) {
  mini.ui.openView(options);
}
export interface DragTab { appId: string; tabId: string; url: string; title: string; sourceInstance: string }
interface OptionalUI {
  engineAction?: (args: EngineAction) => Promise<unknown>;
  setTabDrag?: (args: { active: boolean; tab?: DragTab }) => void;
}
export async function engineAction(args: EngineAction): Promise<unknown> {
  const ui = mini.ui as unknown as OptionalUI;
  if (!ui.engineAction) throw new Error("This version of Mini cannot manage engines here. Update Mini or use Browser engine settings.");
  const res = await ui.engineAction(args);
  if (res && typeof res === "object" && "ok" in res && (res as { ok?: unknown }).ok === false) {
    const err = (res as { error?: unknown }).error;
    throw new Error(typeof err === "string" && err ? err : "Engine action failed.");
  }
  return res;
}
export const setTabDrag = (args: { active: boolean; tab?: DragTab }) => (mini.ui as unknown as OptionalUI).setTabDrag?.(args);

/**
 * Apply this view's params: the init params once (as the listener subscribes), then every hand-off. The SDK answers the
 * shell when `fn`'s promise settles, so a pop-out window redelivers a hand-off its document did not finish.
 */
export const onViewParams = (fn: ViewParamsListener): (() => void) => mini.onViewParams(fn);

export const viewId = () => (mini.isReady ? mini.view.id : "main");
export const viewInstance = () => (mini.isReady ? mini.view.instance : "main");
/** Where this view is shown now (`"window"`: a pop-out window). It follows the view when the person moves it. */
export const viewSlot = (): string | undefined => (mini.isReady ? mini.view.slot : undefined);
export const viewParams = (): Record<string, any> => ((mini.isReady ? mini.view.params : undefined) ?? {}) as Record<string, any>;
