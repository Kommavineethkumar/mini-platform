// `host.webview` for the Browser: native views placed over a measured container, driven through `mini.cap`.
//
// `mini.webview` from the SDK is not used here: its `create` has no `private`/`agent`/`viewInstance` (the Browser needs
// private and agent data stores), it has no zoom/stop/find/eval/capture, and its iframe fallback cannot be read or
// searched by the Browser's agent actions. Without a desktop host `create` rejects `unsupported_role` and pages.ts
// switches to its own sandboxed <iframe> mode (see docs/CHANGE_REQUESTS.md, Browser row on the SDK webview helper).
import type { Bounds } from "@mini/sdk";
import type { Snapshot } from "./core/automation";
import { mini, viewInstance } from "./mini";

export interface WebviewEvent {
  type: "webview.event"; appId?: string; id: string;
  event: "navigated" | "title" | "loading" | "loaded" | "newWindow" | "download" | "closed" | "permission" | "authRequest" | "dialog" | "fileChooser" | "console" | "audible" | "progress" | "cursor" | "loadError";
  url?: string; title?: string; loading?: boolean; loadVersion?: number; reason?: string; error?: string;
  /** `download`: started | progress | completed | failed (the desktop sends `filename` and `path`; `name` is accepted too). */
  downloadId?: string; suggestedFilename?: string; receivedBytes?: number; totalBytes?: number;
  state?: "started" | "progress" | "completed" | "failed"; filename?: string | null; name?: string | null; path?: string | null;
  /** `navigated` (CR B3c). */
  canGoBack?: boolean; canGoForward?: boolean;
  /** `progress` (0..1, optional: without it the bar trickles) and `audible`. */
  progress?: number; audible?: boolean;
  /** `cursor` (off-screen engines): a CSS cursor name. */
  cursor?: string;
  /** `permission`, `authRequest`, `dialog` and `fileChooser` (CONTRACT § 3.1.1). */
  requestId?: string; permission?: string; origin?: string; host?: string; realm?: string;
  /** `authRequest`. */
  scheme?: string; isProxy?: boolean;
  /** `dialog`: alert | confirm | prompt | beforeunload. */
  kind?: string; message?: string; defaultText?: string;
  /** `fileChooser`. */
  multiple?: boolean; accept?: string[];
  /** `console` (errors only, at most one a second). */
  seq?: number; level?: string;
}

/** Arguments of the `input` op (CONTRACT § 3.1.1). `point` is in viewport CSS pixels. */
export type InputAction = "click" | "dblclick" | "rightclick" | "hover" | "focus" | "type" | "fill" | "press" | "select" | "check" | "uncheck" | "scroll" | "drag";
export interface InputArgs {
  action: InputAction; ref?: string; point?: { x: number; y: number }; text?: string; key?: string; values?: string[];
  delta?: { x: number; y: number }; to?: { ref?: string; point?: { x: number; y: number } };
  modifiers?: ("Shift" | "Control" | "Alt" | "Meta")[]; clear?: boolean;
}
export interface ConsoleEntry { seq: number; level: string; text: string; source?: string; line?: number; ts: number }
export interface NetworkEntry { seq: number; method?: string; url: string; status?: number; type?: string; ms?: number; bytes?: number; ts: number; failed?: boolean }
export interface OverlayArgs { cursor?: { x: number; y: number }; highlight?: string; label?: string; frame?: "agent" | "person" | null; clear?: true }

export interface NavigationResult { navigated?: boolean; canGoBack?: boolean; canGoForward?: boolean; loading?: boolean; loadVersion?: number }
export interface InspectOptions { mode?: "open" | "pick" | "point"; x?: number; y?: number }
export interface HitTest { linkUrl?: string; srcUrl?: string; mediaType?: string; selectionText?: string }

const call = <T = any>(op: string, args: Record<string, unknown>) => mini.cap<T>("host.webview", op, args);
export const toBounds = (r: Bounds) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });

const listeners = new Map<(e: WebviewEvent) => void, () => void>();

export const wv = {
  /** `engine` is `"system"` or an engine pack's id (CONTRACT § 3.6); without it the host uses `browser.engine`. `scale` is the display's pixel ratio for off-screen engines. */
  create: (a: { url: string; bounds: Bounds; private?: boolean; agent?: boolean; engine?: string; scale?: number; thirdPartyCookies?: "allow" | "block" }) =>
    call<{ id: string; engine?: string; kind?: string; offscreen?: boolean; navigationError?: string; loading?: boolean; canGoBack?: boolean; canGoForward?: boolean; loadVersion?: number }>("create", {
      url: a.url, bounds: toBounds(a.bounds), private: !!a.private, agent: !!a.agent, viewInstance: viewInstance(),
      ...(a.engine ? { engine: a.engine } : {}), ...(a.scale ? { scale: a.scale } : {}), ...(a.thirdPartyCookies ? { thirdPartyCookies: a.thirdPartyCookies } : {}),
    }),
  navigate: (id: string, url: string) => call<NavigationResult>("navigate", { id, url }),
  syncCookies: (fromEngine: string, toEngine: string, store: "personal" | "agent") => call("syncCookies", { fromEngine, toEngine, store }),
  adopt: (id: string) => call<{ adopted: boolean; engine?: string; kind?: string; loading?: boolean; muted?: boolean; reason?: string }>("adopt", { id }),
  hitTest: (id: string, x: number, y: number) => call<HitTest>("hitTest", { id, x, y }),
  edit: (id: string, action: "copy" | "cut") => call<{ text?: string }>("edit", { id, command: action, action }),
  setBounds: (id: string, b: Bounds, scale?: number) => call("setBounds", { id, bounds: toBounds(b), ...(scale ? { scale } : {}) }),
  show: (id: string) => call("show", { id }),
  hide: (id: string) => call("hide", { id }),
  back: (id: string) => call<NavigationResult>("back", { id }),
  forward: (id: string) => call<NavigationResult>("forward", { id }),
  reload: (id: string) => call("reload", { id }),
  stop: (id: string) => call("stop", { id }),
  cancelDownload: (id: string, downloadId: string) => call<{ ok?: boolean }>("cancelDownload", { id, downloadId }),
  setMuted: (id: string, muted: boolean) => call<{ ok?: boolean; muted?: boolean }>("setMuted", { id, muted }),
  close: (id: string) => call("close", { id }),
  zoom: (id: string, factor: number) => call("zoom", { id, factor }),
  find: (id: string, text: string, backwards?: boolean) => call<{ found: boolean; count?: number; index?: number }>("find", { id, text, backwards }),
  eval: async <T = any>(id: string, script: string): Promise<T> => (await call<{ result: T }>("eval", { id, script })).result,
  capture: (id: string) => call<{ png?: string; dataUrl?: string }>("capture", { id }),
  /** Off-screen engines: acknowledge a `webview.frame` so the host sends the next (CONTRACT § 3.6). */
  frameAck: (id: string, seq: number, generation?: number) => call("frameAck", { id, seq, ...(generation !== undefined ? { generation } : {}) }),
  /** Off-screen engines: pointer, wheel, key, text and IME events for the page. */
  input: (id: string, events: unknown[]) => call("input", { id, events }),
  // ---- Automation, prompts and inspection (CONTRACT § 3.1.1). An engine that cannot do one answers `unsupported`.
  /** The page as an accessibility-style tree with refs. */
  snapshot: (id: string, a: { frameId?: string; maxNodes?: number; includeHidden?: boolean; bounds?: boolean } = {}) => call<Snapshot>("snapshot", { id, ...a }),
  /** Click, type, fill, press, select, hover, scroll … on a ref (or a point). Same op name as the off-screen `input` above: this shape has `action`, that one `events`. */
  perform: (id: string, a: InputArgs) => call<{ trusted: boolean; navigated?: boolean }>("input", { id, ...a }),
  frames: (id: string) => call<{ frames: { frameId: string; parentId?: string; url: string; origin: string; name?: string; crossOrigin: boolean }[] }>("frames", { id }),
  consoleLog: (id: string, a: { since?: number; levels?: string[]; limit?: number } = {}) => call<{ entries: ConsoleEntry[]; next: number }>("console", { id, ...a }),
  network: (id: string, a: { since?: number; limit?: number } = {}) => call<{ entries: NetworkEntry[]; next: number; complete: boolean }>("network", { id, ...a }),
  /** The agent cursor, a highlight with a label and the frame around the viewport (drawn in the page's isolated world). */
  overlay: (id: string, a: OverlayArgs) => call("overlay", { id, ...a }),
  inspect: (id: string, opts: InspectOptions = {}) => call("inspect", { id, ...opts }),
  /** Third-party cookie policy of a store; also accepted on `create`. */
  setStorePolicy: (store: "personal" | "agent", thirdPartyCookies: "allow" | "block") => call("setStorePolicy", { store, thirdPartyCookies }),
  /** Answer a page's permission prompt. `remember` is left to the Browser: it keeps the answers so they can be listed and taken back. */
  answerPermission: (id: string, requestId: string, allow: boolean, remember = false) => call("answerPermission", { id, requestId, allow, ...(remember ? { remember: true } : {}) }),
  /** Answer an HTTP authentication challenge. The password goes to the engine and nowhere else: never log or keep the arguments. */
  answerAuth: (id: string, requestId: string, a: { username?: string; password?: string; cancel?: boolean }) => call("answerAuth", { id, requestId, ...a }),
  answerDialog: (id: string, requestId: string, accept: boolean, text?: string) => call("answerDialog", { id, requestId, accept, ...(text !== undefined ? { text } : {}) }),
  /** `pick` opens the operating system's file dialog for the person; the Browser never sees the paths. */
  answerFileChooser: (id: string, requestId: string, a: { pick?: true; cancel?: true }) => call<{ picked?: number }>("answerFileChooser", { id, requestId, ...a }),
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
