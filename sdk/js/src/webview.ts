import type { MiniEvent } from "@mini/types";
import { MiniApiError } from "./errors";
import type { CapCaller } from "./caps";

export interface Bounds { x: number; y: number; w: number; h: number }

export interface WebviewEvent { id: string; kind: string; url?: string; title?: string; loading?: boolean; [k: string]: unknown }

export interface WebviewCreateOptions {
  url: string;
  /** Window-coordinate bounds for a native webview. Optional when `container` is given. */
  bounds?: Bounds;
  /** Element the webview should cover. Native webviews follow its rectangle; without a desktop host an `<iframe>` is created inside it. */
  container?: HTMLElement;
}

export interface Webview {
  readonly id: string;
  /** true = native desktop webview, false = `<iframe>` fallback (limited: no back/forward, no events beyond load). */
  readonly native: boolean;
  readonly iframe?: HTMLIFrameElement;
  navigate(url: string): Promise<void>;
  setBounds(b: Bounds): Promise<void>;
  show(): Promise<void>;
  hide(): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  close(): Promise<void>;
  /** Navigation events: "navigated" | "title" | "loading" | "closed" | … (whatever the host emits as `webview.event`). */
  on(cb: (e: WebviewEvent) => void): () => void;
}

export interface WebviewDeps extends CapCaller {
  /** Subscribe to host events (`webview.event`). */
  hostEvent(type: string, cb: (e: MiniEvent) => void): () => void;
  /** The iframe's rectangle in window coordinates as reported by the shell. */
  rect(): Promise<Bounds>;
  /** Subscribe to shell `rect` pushes. */
  onRect(cb: (r: Bounds) => void): () => void;
  getDocument?: () => Document | undefined;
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
    let id: string;
    try {
      const r = await d.cap<{ id: string }>("host.webview", "create", { url: opts.url, bounds: await boundsOf(opts.container, opts.bounds) });
      id = String(r.id);
    } catch (e) {
      if (e instanceof MiniApiError && FALLBACK_CODES.has(e.code) && opts.container) return iframeWebview(opts);
      throw e;
    }
    const subs = new Set<(e: WebviewEvent) => void>();
    const offEvents = d.hostEvent("webview.event", (e) => { if (e.id === id) subs.forEach((cb) => cb(e as unknown as WebviewEvent)); });
    let offRo: (() => void) | undefined;
    // Keep the native view glued to the container: resize/scroll of the container and shell-reported moves of the iframe.
    if (opts.container && !opts.bounds) {
      const sync = () => { void boundsOf(opts.container).then((b) => d.cap("host.webview", "setBounds", { id, bounds: b })).catch(() => {}); };
      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
      ro?.observe(opts.container);
      const offRect = d.onRect(sync);
      offRo = () => { ro?.disconnect(); offRect(); };
    }
    const call = (op: string, args: Record<string, unknown> = {}) => d.cap<void>("host.webview", op, { id, ...args }).then(() => undefined);
    return {
      id, native: true,
      navigate: (url) => call("navigate", { url }),
      setBounds: (bounds) => call("setBounds", { bounds }),
      show: () => call("show"), hide: () => call("hide"),
      back: () => call("back"), forward: () => call("forward"), reload: () => call("reload"),
      async close() { offRo?.(); offEvents(); subs.clear(); await call("close"); },
      on(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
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
    const emit = (e: Partial<WebviewEvent>) => subs.forEach((cb) => cb({ id, kind: "navigated", url: current, ...e } as WebviewEvent));
    frame.addEventListener("load", () => emit({ kind: "loading", loading: false }));
    frame.src = opts.url;
    opts.container!.appendChild(frame);
    const unsupported = (what: string) => Promise.reject(new MiniApiError("unsupported_role", `${what} is not available for the iframe fallback (it needs the Mini desktop app).`));
    return {
      id, native: false, iframe: frame,
      async navigate(url) { current = url; frame.src = url; emit({ kind: "navigated", url }); },
      async setBounds() { /* the iframe follows its container */ },
      async show() { frame.style.display = "block"; },
      async hide() { frame.style.display = "none"; },
      back: () => unsupported("back()"), forward: () => unsupported("forward()"),
      async reload() { const s = frame.src; frame.src = "about:blank"; frame.src = s; },
      async close() { subs.clear(); frame.remove(); },
      on(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    };
  }

  return { create };
}
