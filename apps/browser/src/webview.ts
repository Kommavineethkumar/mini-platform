// `host.webview` for the Browser: native views placed over a measured container, driven through `mini.cap`.
//
// `mini.webview` from the SDK is not used here: its `create` has no `private`/`agent`/`viewInstance` (the Browser needs
// private and agent data stores), it has no zoom/stop/find/eval/capture, and its iframe fallback cannot be read or
// searched by the Browser's agent actions. Without a desktop host `create` rejects `unsupported_role` and pages.ts
// switches to its own sandboxed <iframe> mode (see docs/CHANGE_REQUESTS.md, Browser row on the SDK webview helper).
import type { Bounds } from "@mini/sdk";
import { mini, viewInstance } from "./mini";

export interface WebviewEvent {
  type: "webview.event"; appId?: string; id: string;
  event: "navigated" | "title" | "loading" | "loaded" | "newWindow" | "download" | "closed" | "permission" | "authRequest" | "audible" | "progress" | "cursor";
  url?: string; title?: string; loading?: boolean;
  /** `download`: started | completed | failed (the desktop sends `filename` and `path`; `name` is accepted too). */
  state?: string; filename?: string | null; name?: string | null; path?: string | null;
  /** `navigated` (CR B3c). */
  canGoBack?: boolean; canGoForward?: boolean;
  /** `progress` (0..1, optional: without it the bar trickles) and `audible`. */
  progress?: number; audible?: boolean;
  /** `cursor` (off-screen engines): a CSS cursor name. */
  cursor?: string;
  /** `permission` and `authRequest` (CR B6). */
  requestId?: string; permission?: string; origin?: string; host?: string; realm?: string;
}

const call = <T = any>(op: string, args: Record<string, unknown>) => mini.cap<T>("host.webview", op, args);
export const toBounds = (r: Bounds) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });

const listeners = new Map<(e: WebviewEvent) => void, () => void>();

export const wv = {
  /** `engine` is `"system"` or an engine pack's id (CONTRACT § 3.6); without it the host uses `browser.engine`. `scale` is the display's pixel ratio for off-screen engines. */
  create: (a: { url: string; bounds: Bounds; private?: boolean; agent?: boolean; engine?: string; scale?: number }) =>
    call<{ id: string; engine?: string; kind?: string; offscreen?: boolean }>("create", {
      url: a.url, bounds: toBounds(a.bounds), private: !!a.private, agent: !!a.agent, viewInstance: viewInstance(),
      ...(a.engine ? { engine: a.engine } : {}), ...(a.scale ? { scale: a.scale } : {}),
    }),
  navigate: (id: string, url: string) => call("navigate", { id, url }),
  setBounds: (id: string, b: Bounds, scale?: number) => call("setBounds", { id, bounds: toBounds(b), ...(scale ? { scale } : {}) }),
  show: (id: string) => call("show", { id }),
  hide: (id: string) => call("hide", { id }),
  back: (id: string) => call("back", { id }),
  forward: (id: string) => call("forward", { id }),
  reload: (id: string) => call("reload", { id }),
  stop: (id: string) => call("stop", { id }),
  close: (id: string) => call("close", { id }),
  zoom: (id: string, factor: number) => call("zoom", { id, factor }),
  find: (id: string, text: string, backwards?: boolean) => call<{ found: boolean; count?: number; index?: number }>("find", { id, text, backwards }),
  eval: async <T = any>(id: string, script: string): Promise<T> => (await call<{ result: T }>("eval", { id, script })).result,
  capture: (id: string) => call<{ png?: string; dataUrl?: string }>("capture", { id }),
  /** Off-screen engines: acknowledge a `webview.frame` so the host sends the next (CONTRACT § 3.6). */
  frameAck: (id: string, seq: number) => call("frameAck", { id, seq }),
  /** Off-screen engines: pointer, wheel, key, text and IME events for the page. */
  input: (id: string, events: unknown[]) => call("input", { id, events }),
  /** Answer a page's permission prompt (CR B6). */
  permissionDecision: (id: string, requestId: string, allow: boolean) => call("permissionDecision", { id, requestId, allow }),
  /** Answer an HTTP authentication challenge (CR B6). Never log the arguments. */
  authRespond: (id: string, requestId: string, a: { username?: string; password?: string; cancel?: boolean }) => call("authRespond", { id, requestId, ...a }),
  /** Subscribe to this app's `webview.event`s (opens the events socket on first use). The same function is subscribed once. */
  onEvent(fn: (e: WebviewEvent) => void): () => void {
    const have = listeners.get(fn);
    if (have) return have;
    const off = mini.on("webview.event", (e: any) => { if (!e.appId || e.appId === mini.app.id) fn(e as WebviewEvent); });
    const unsub = () => { off(); listeners.delete(fn); };
    listeners.set(fn, unsub);
    return unsub;
  },
};
