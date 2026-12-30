import type { MiniEvent } from "@mini/types";
import { MiniApiError } from "./errors";
import type { CapCaller } from "./caps";

export interface Bounds { x: number; y: number; w: number; h: number }
/** The iframe's rectangle as the shell reports it; `radius` (shell CSS px) is the frame's bottom-corner radius, absent from older shells. */
export interface FrameRect extends Bounds { radius?: number }
/** Read a shell `rect` message; a missing or non-finite `radius` stays absent (never 0), so callers can tell an older shell from a square frame. */
export function frameRect(m: Record<string, unknown>): FrameRect {
  const r: FrameRect = { x: Number(m.x), y: Number(m.y), w: Number(m.w), h: Number(m.h) };
  if (typeof m.radius === "number" && Number.isFinite(m.radius)) r.radius = Math.max(0, m.radius);
  return r;
}

/**
 * What the host sends as `webview.event` (CONTRACT § 3.1): `event` names it (`navigated`, `title`, `loading`, `loaded`,
 * `newWindow`, `download`, `closed`, `permission`, `authRequest`, `dialog`, `fileChooser`, `console` …). `kind` is the same
 * value under the name older SDK versions used; read `event`.
 */
export interface WebviewEvent {
  id: string;
  event: string;
  /** Same as `event`. */
  kind: string;
  url?: string; title?: string; loading?: boolean;
  /** `navigated`. */
  canGoBack?: boolean; canGoForward?: boolean;
  /** `download`: started | completed | failed. */
  state?: string; filename?: string | null; path?: string | null;
  /** `permission`, `authRequest`, `dialog` and `fileChooser`: the page waits for the matching `answer*` op (CONTRACT § 3.1.1). */
  requestId?: string;
  [k: string]: unknown;
}

export interface WebviewCreateOptions {
  url: string;
  /** Window-coordinate bounds for a native webview. Optional when `container` is given. */
  bounds?: Bounds;
  /** Element the webview should cover. Native webviews follow its rectangle; without a desktop host an `<iframe>` is created inside it. */
  container?: HTMLElement;
  /** A private page: its own non-persistent data store. */
  private?: boolean;
  /** An agent page: the separate persistent store the agent browses with. */
  agent?: boolean;
  /** The view instance that owns the page. Defaults to this view's `init.view.instance`, which keeps the page in the window of a pop-out (CONTRACT § 3.1, W2). */
  viewInstance?: string;
  /** `"system"` or an engine pack id (CONTRACT § 3.6); omit for the person's `browser.engine`. */
  engine?: string;
  /** Pixel ratio for off-screen engines. */
  scale?: number;
  thirdPartyCookies?: "allow" | "block";
  /** Show the native view as soon as it exists. Omitted: the host's default (hidden until `show`). */
  visible?: boolean;
  /** The project whose storage the page uses (a project storage key, e.g. `local:<id>`). Omitted: the app's own store. */
  project?: string;
  /** Downloads on this page wait for `answerDownload` where the engine can (CONTRACT § 3.1.1, F3-4). Omitted: they start at once. */
  holdDownloads?: boolean;
  /** While the person's look is dark, each new document stays behind this `#rrggbb` until the app has looked at it, 0.9 s at most (CONTRACT § 3.1 `create`; the built-in engine). */
  startGround?: string;
  /** Host names whose pages are not drawn until the app has looked at each new document, 0.5 s at most, so that what the app takes off a page does not show first (CONTRACT § 3.1 `create`; the built-in engine). */
  startHold?: string[];
  /** The app draws the right-click menu of this page itself, from the page's `contextMenu` event (CONTRACT § 3.1; the built-in engine on Linux). Omitted: the system's menu. */
  pageMenu?: boolean;
  /** A window that this page opens by script stays in touch with it: `newWindow` then names its page (`popup`) for a `create` of its own (CONTRACT § 3.1; the built-in engine on Linux). Omitted: `newWindow` gives the address alone. */
  popups?: boolean;
  /** Take the page of a window that another page opened (`popup` of its `newWindow` event), instead of making one. `not_found`: it has closed again. */
  popup?: string;
}

/** What the host answered to `host.webview/create`, beyond the id (CONTRACT § 3.1.1). Older hosts send only `id`. */
export interface WebviewCreated {
  id: string;
  /** The engine the host actually used. */
  engine?: string;
  kind?: string;
  offscreen?: boolean;
  /** The first navigation failed; the page exists and shows the host's error page. */
  navigationError?: string;
  loading?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  loadVersion?: number;
  [k: string]: unknown;
}

/** A page of this app as `host.webview/list` reports it. */
export interface WebviewInfo { id: string; url: string; title?: string; loading?: boolean }
export interface FindResult { found: boolean; count?: number; index?: number }

export interface Webview {
  readonly id: string;
  /** true = native desktop webview, false = `<iframe>` fallback (limited: no back/forward, no events beyond load). */
  readonly native: boolean;
  readonly iframe?: HTMLIFrameElement;
  /** The host's full answer to `create` (native only). */
  readonly created?: WebviewCreated;
  navigate(url: string): Promise<void>;
  /** `radius`: bottom-corner radius of the page in shell CSS px (0 or absent: square; hosts that cannot round ignore it). */
  setBounds(b: Bounds, radius?: number): Promise<void>;
  show(): Promise<void>;
  hide(): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  /** Stop loading. */
  stop(): Promise<void>;
  /** Page zoom, 1 = 100 %. */
  zoom(factor: number): Promise<void>;
  /** Find text in the page; resolves with whether it was found (and where, when the engine says). */
  find(text: string, backwards?: boolean): Promise<FindResult>;
  /** Evaluate an expression in the page (synchronous; the result must be JSON-serialisable). Native pages only. */
  eval<T = unknown>(script: string): Promise<T>;
  /** The page as it is on screen: base64 PNG (`png`/`data`). Native pages only. */
  capture(opts?: { area?: unknown; format?: "png" | "jpeg"; quality?: number }): Promise<{ png?: string; data?: string; mime?: string; width?: number; height?: number; scale?: number }>;
  /**
   * Print the page (CR IDE3). With no `toPdf` the system print dialog opens over the page and the promise resolves once
   * it is shown; with `toPdf` the page comes back as a base64 PDF. On macOS the PDF is the page at its own size, so
   * `pageSize`, `margins` and `landscape` answer `unsupported`; on Linux they are followed. Windows answers `unsupported`
   * for both for now. Native pages only.
   */
  print(opts?: { toPdf?: boolean | { pageSize?: string | { width: number; height: number }; margins?: number | { top: number; right: number; bottom: number; left: number }; landscape?: boolean } }): Promise<{ mime?: string; data?: string }>;
  /**
   * Any other `host.webview` op on this page with its id filled in (`snapshot`, `input`, `console`, `network`,
   * `answerPermission` … CONTRACT § 3.1.1). An op the engine cannot do rejects `unsupported_role`.
   */
  call<T = unknown>(op: string, args?: Record<string, unknown>): Promise<T>;
  close(): Promise<void>;
  /** Page events: `e.event` is "navigated" | "title" | "loading" | "loaded" | "closed" | … (whatever the host emits as `webview.event`). */
  on(cb: (e: WebviewEvent) => void): () => void;
}

export interface WebviewDeps extends CapCaller {
  /** Subscribe to host events (`webview.event`). */
  hostEvent(type: string, cb: (e: MiniEvent) => void): () => void;
  /** The iframe's rectangle in window coordinates as reported by the shell. */
  rect(): Promise<FrameRect>;
  /** Subscribe to shell `rect` pushes. */
  onRect(cb: (r: FrameRect) => void): () => void;
  getDocument?: () => Document | undefined;
  /** This view's instance id (`init.view.instance`), passed as `viewInstance` unless the caller gives one. */
  viewInstance?: () => string | undefined;
}

const FALLBACK_CODES = new Set(["unsupported_role"]);

export function makeWebview(d: WebviewDeps) {
  async function boundsOf(el: HTMLElement | undefined, given?: Bounds): Promise<Bounds> {
    if (given) return given;
    if (!el) throw new MiniApiError("invalid_input", "mini.webview.create needs `bounds` or a `container` element.");
    const b = el.getBoundingClientRect();
    let off = { x: 0, y: 0, w: 0, h: 0 };
    try { off = await d.rect(); } catch { /* shell did not answer: use iframe-relative coordinates */ }
    return { x: Math.round(off.x + b.left), y: Math.round(off.y + b.top), w: Math.round(b.width), h: Math.round(b.height) };
  }

  async function create(opts: WebviewCreateOptions): Promise<Webview> {
    let created: WebviewCreated;
    try {
      const viewInstance = opts.viewInstance ?? d.viewInstance?.();
      const r = await d.cap<WebviewCreated>("host.webview", "create", {
        url: opts.url, bounds: await boundsOf(opts.container, opts.bounds),
        ...(opts.visible !== undefined ? { visible: !!opts.visible } : {}),
        ...(opts.private !== undefined ? { private: !!opts.private } : {}), ...(opts.agent !== undefined ? { agent: !!opts.agent } : {}),
        ...(viewInstance ? { viewInstance } : {}), ...(opts.project ? { project: opts.project } : {}), ...(opts.holdDownloads !== undefined ? { holdDownloads: !!opts.holdDownloads } : {}), ...(opts.startGround ? { startGround: opts.startGround } : {}), ...(opts.startHold?.length ? { startHold: opts.startHold } : {}), ...(opts.pageMenu !== undefined ? { pageMenu: !!opts.pageMenu } : {}), ...(opts.popups !== undefined ? { popups: !!opts.popups } : {}), ...(opts.popup ? { popup: opts.popup } : {}),
        ...(opts.engine ? { engine: opts.engine } : {}), ...(opts.scale ? { scale: opts.scale } : {}), ...(opts.thirdPartyCookies ? { thirdPartyCookies: opts.thirdPartyCookies } : {}),
      });
      created = { ...r, id: String(r.id) };
    } catch (e) {
      if (e instanceof MiniApiError && FALLBACK_CODES.has(e.code) && opts.container) return iframeWebview(opts);
      throw e;
    }
    const id = created.id;
    let offRo: (() => void) | undefined;
    // Keep the native view glued to the container: resize/scroll of the container and shell-reported moves of the iframe.
    if (opts.container && !opts.bounds) {
      let last: Bounds | null = null;
      let pendingFrame: number | null = null;
      let disposed = false;
      const flushBounds = () => {
        pendingFrame = null;
        if (disposed) return;
        void boundsOf(opts.container).then((b) => {
          if (disposed) return;
          if (last && last.x === b.x && last.y === b.y && last.w === b.w && last.h === b.h) return;
          last = b;
          return d.cap("host.webview", "setBounds", { id, bounds: b });
        }).catch(() => {});
      };
      const sync = () => {
        if (disposed) return;
        if (typeof requestAnimationFrame === "function") {
          if (pendingFrame === null) pendingFrame = requestAnimationFrame(flushBounds);
        } else {
          flushBounds();
        }
      };
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
      ro?.observe(opts.container);
      const offRect = d.onRect(sync);
      offRo = () => {
        disposed = true;
        if (pendingFrame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
        ro?.disconnect();
        offRect();
      };
    }
    return nativeWebview(id, created, offRo);
  }

  /** A handle on a native page this app already has open (by id), for example one it adopted or created in an earlier
   *  frame. Nothing is sent to the host until an op is called; ops on a page the app does not own fail as the host says. */
  function attach(id: string): Webview {
    if (typeof id !== "string" || !id) throw new MiniApiError("invalid_input", "mini.webview.attach needs a page id.");
    return nativeWebview(id, undefined);
  }

  function nativeWebview(id: string, created: WebviewCreated | undefined, offRo?: () => void): Webview {
    // Listen to the host only while someone is subscribed, so a page whose events nobody reads (or that is closed by id
    // through `call`, never through `close()`) leaves no listener behind.
    const subs = new Set<(e: WebviewEvent) => void>();
    let offHost: (() => void) | undefined;
    const offEvents = () => { offHost?.(); offHost = undefined; };
    const callRaw = <T = unknown>(op: string, args: Record<string, unknown> = {}) => d.cap<T>("host.webview", op, { ...args, id });
    const call = (op: string, args: Record<string, unknown> = {}) => callRaw(op, args).then(() => undefined);
    return {
      id, native: true, created,
      navigate: (url) => call("navigate", { url }),
      setBounds: (bounds, radius) => call("setBounds", { bounds, ...(radius !== undefined ? { radius } : {}) }),
      show: () => call("show"), hide: () => call("hide"),
      back: () => call("back"), forward: () => call("forward"), reload: () => call("reload"), stop: () => call("stop"),
      zoom: (factor) => call("zoom", { factor }),
      find: async (text, backwards) => { const r = await callRaw<Partial<FindResult> | null>("find", { text, ...(backwards !== undefined ? { backwards } : {}) }); return { ...r, found: !!r?.found }; },
      eval: async <T = unknown>(script: string) => (await callRaw<{ result: T }>("eval", { script })).result,
      capture: (o = {}) => callRaw("capture", o as Record<string, unknown>),
      print: (o = {}) => callRaw("print", o as Record<string, unknown>),
      call: callRaw,
      async close() { offRo?.(); offEvents(); subs.clear(); await call("close"); },
      on(cb) {
        subs.add(cb);
        offHost ??= d.hostEvent("webview.event", (e) => { if (e.id === id) { const ev = withKind(e); for (const f of subs) f(ev); } });
        return () => { subs.delete(cb); if (subs.size === 0) offEvents(); };
      },
    };
  }

  function iframeWebview(opts: WebviewCreateOptions): Webview {
    const doc = d.getDocument?.() ?? document;
    const frame = doc.createElement("iframe");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-same-origin");
    frame.style.cssText = "border:0;width:100%;height:100%;display:block;background:#fff";
    const subs = new Set<(e: WebviewEvent) => void>();
    const id = `iframe_${Math.random().toString(36).slice(2, 8)}`;
    let current = opts.url;
    const emit = (e: { event: string } & Partial<WebviewEvent>) => subs.forEach((cb) => cb({ id, kind: e.event, url: current, ...e } as WebviewEvent));
    frame.addEventListener("load", () => emit({ event: "loading", loading: false }));
    frame.src = opts.url;
    opts.container!.appendChild(frame);
    const unsupported = (what: string) => Promise.reject(new MiniApiError("unsupported_role", `${what} is not available for the iframe fallback (it needs the Mini desktop app).`));
    return {
      id, native: false, iframe: frame,
      async navigate(url) { current = url; frame.src = url; emit({ event: "navigated", url }); },
      async setBounds() { /* the iframe follows its container */ },
      async show() { frame.style.display = "block"; },
      async hide() { frame.style.display = "none"; },
      back: () => unsupported("back()"), forward: () => unsupported("forward()"),
      async reload() { const s = frame.src; frame.src = "about:blank"; frame.src = s; },
      async stop() { try { frame.contentWindow?.stop(); } catch { /* cross-origin: nothing to stop */ } },
      zoom: () => unsupported("zoom()"), find: () => unsupported("find()"), eval: () => unsupported("eval()"), capture: () => unsupported("capture()"),
      print: () => unsupported("print()"),
      call: (op) => unsupported(`The "${op}" op`),
      async close() { subs.clear(); frame.remove(); },
      on(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    };
  }

  /** The pages this app has open (`host.webview/list`). */
  async function list(): Promise<WebviewInfo[]> {
    const r = await d.cap<{ webviews?: WebviewInfo[] } | WebviewInfo[]>("host.webview", "list", {});
    return Array.isArray(r) ? r : r?.webviews ?? [];
  }

  return { create, attach, list };
}

/** The host sends `event`; older SDK code read `kind`. Deliver both. */
function withKind(e: MiniEvent): WebviewEvent {
  const raw = e as unknown as { event?: unknown; kind?: unknown };
  const name = typeof raw.event === "string" ? raw.event : typeof raw.kind === "string" ? raw.kind : "";
  return { ...(e as unknown as WebviewEvent), event: name, kind: name };
}
