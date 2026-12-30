// `host.webview` for the Browser: native views placed over a measured container, driven through `mini.webview`.
//
// Pages are created through the SDK's `mini.webview.create` (private, agent, project and engine stores included) and
// then driven by id through `mini.webview.attach(id)`, which also carries the Browser-only page ops (adopt, input,
// marks, x-ray…) via the handle's `call`. The SDK's iframe fallback is not used: it cannot be read or searched by the Browser's
// agent actions, so without a desktop host `create` rejects `unsupported_role` and pages.ts switches to its own
// sandboxed <iframe> mode (see docs/CHANGE_REQUESTS.md, Browser row on the SDK webview helper).
import { type Bounds, MiniApiError, type WebviewCreated } from "@mini/sdk";
import type { Snapshot } from "./core/automation";
import type { ClearArgs, ClearResult } from "./core/clearData";
import type { LiveMark } from "./core/highlightsLive";
import { createPageTurns } from "./core/pageTurns";
import { mini, viewInstance } from "./mini";

export interface WebviewEvent {
  type: "webview.event"; appId?: string; id: string;
  event: "navigated" | "starting" | "title" | "loading" | "loaded" | "newWindow" | "peekLink" | "peekDismiss" | "download" | "closesItself" | "closed" | "permission" | "authRequest" | "dialog" | "fileChooser" | "console" | "audible" | "sharing" | "progress" | "cursor" | "loadError" | "muteState" | "domChanged" | "overlayGrab" | "marksPressed" | "contextMenu"
    /** The host's memory governor closed a hidden page to free RAM (CEF): the tab now sleeps and reloads when shown. */
    | "hibernated";
  url?: string; title?: string; loading?: boolean; loadVersion?: number; reason?: string; error?: string;
  /** `newWindow`: the page of that window, made already and in touch with this one; a tab takes it with `create {popup}`. */
  popup?: string;
  /** `newWindow`: the engine it was made in; the built-in one does not say. */
  engine?: string;
  /** `newWindow`: the person opened the link with Ctrl, Cmd or the middle button, so its tab stays behind this one. */
  behind?: boolean;
  /** `download`: started | progress | completed | failed (the desktop sends `filename` and `path`; `name` is accepted too; `nameCleaned` says hidden characters were taken out of the name it saves). */
  downloadId?: string; suggestedFilename?: string; nameCleaned?: boolean; receivedBytes?: number; totalBytes?: number;
  /**
   * `download` `started` on a page created with `holdDownloads` (CONTRACT § 3.1.1): `awaitsAnswer` when the engine waits for
   * `answerDownload` before the file lands, `held` when it also paused the transfer. `denied` on the `failed` of a denied one.
   */
  held?: boolean; awaitsAnswer?: boolean; denied?: boolean;
  /** `download` `completed`: the host's id for {@link wv.keepDownload}. Absent for private and agent pages, and from an older host. */
  keepId?: string;
  state?: "started" | "progress" | "completed" | "failed" | "confirmed"; filename?: string | null; name?: string | null; path?: string | null;
  /** `navigated` (CR B3c). */
  canGoBack?: boolean; canGoForward?: boolean;
  /** `navigated` (Chromium pack): the page there is the site's own (`true`) or the engine's error page for an address that did not open. */
  opened?: boolean;
  /** `progress` (0..1, optional: without it the bar trickles) and `audible`. */
  progress?: number; audible?: boolean;
  /** `sharing`: whether the page shares its screen (a live `getDisplayMedia` video track), latest wins. */
  sharing?: boolean;
  /** `audible` and `muteState` (off-screen engine): the page's mute; `muteState` also carries `state` confirmed | failed and `error`. */
  muted?: boolean;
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
  /** `loadError` when the engine went away (reason `helper_restarted`): `crashed`, and how many of the page's dialogs and requests it dropped. */
  crashed?: boolean; promptsDropped?: number;
  /**
   * `contextMenu`, on a page created with `pageMenu`: where the pointer was, in page CSS pixels of a page `vw` × `vh` large. Without
   * `x` and `y` a key asked for the menu (`byKey`). `selected`: words are selected there.
   */
  x?: number; y?: number; vw?: number; vh?: number; byKey?: boolean; selected?: boolean; linkUrl?: string; srcUrl?: string; mediaType?: string;
}

/**
 * `setMuted` (CONTRACT, Muting): `confirmed` once every frame's running document applied it; `pending` while some has not
 * answered, settled by a later `muteState` page event (unless a newer `setMuted` superseded it). A refusal rejects with
 * `upstream_error`. Older hosts answer `{ok, muted}` without `state`.
 *
 * `requestId` is the caller's correlation id: a current host echoes it in the answer and in the `muteState` event, so a
 * same-value event of an earlier request is never taken as this one's. `superseded`: a later `setMuted` took over before
 * every frame was reached, so this request's outcome is unknown.
 */
export interface MuteResult { ok?: boolean; muted?: boolean; state?: "confirmed" | "pending" | "failed" | "superseded"; documents?: number; pending?: number; error?: string; requestId?: string }

/** Arguments of the `input` op (CONTRACT § 3.1.1). `point` is in viewport CSS pixels. */
export type InputAction = "click" | "dblclick" | "rightclick" | "hover" | "focus" | "type" | "fill" | "press" | "select" | "check" | "uncheck" | "scroll" | "drag";
export interface InputArgs {
  action: InputAction; ref?: string; point?: { x: number; y: number }; text?: string; key?: string; values?: string[];
  delta?: { x: number; y: number }; to?: { ref?: string; point?: { x: number; y: number } };
  modifiers?: ("Shift" | "Control" | "Alt" | "Meta")[]; clear?: boolean;
}
/**
 * Result of the `input` op (CONTRACT § 3.1.1). `settled` is only sent by engines that can return before the
 * page finished the action (Chromium script path: a dialog opened mid-action and the engine stopped waiting).
 * `settled: false` means the action was issued but its outcome is unknown — it may still complete once the
 * dialog is answered, so it must not be reported as done nor retried blindly. Absent means `true`.
 */
/** What `capture` answers: `mime` + base64 `data`; older hosts give `png` or `dataUrl` instead. */
export interface CaptureResult { mime?: string; data?: string; png?: string; dataUrl?: string; width?: number; height?: number; scale?: number }
export interface Performed { trusted: boolean; navigated?: boolean; settled?: boolean }
export interface ConsoleEntry { seq: number; level: string; text: string; source?: string; line?: number; ts: number }
/** X-ray (`origins`): one other origin the page's current document sent requests to. Origins and counts only. */
export interface OriginCount { origin: string; count: number; failed: number; kinds: string[] }
/** X-ray, "Stored about you" (`stored`): what this device keeps for the page's sites, as counts. Never a name or a value. */
export interface StoredCookies { count: number; session: number; longestDays: number; domains: { domain: string; count: number; session: number; longestDays: number; own: boolean }[]; otherDomains: number }
export interface StorageSize { keys: number; bytes: number; partial?: boolean }
/** Other kinds of site data kept for a domain: `databases`, `workers`, `caches`, `httpCache`; `bytes` null where the engine does not know. */
export interface StoredData { sites: { domain: string; own: boolean; kinds: string[]; bytes: number | null }[]; otherDomains: number }
/** `data` is absent from engines built before it, and null where the engine cannot list it. */
export interface StoredResult { top: string | null; cookies: StoredCookies | null; data?: StoredData | null; local: StorageSize | null; session: StorageSize | null }
/** Look again (`docCache`): what the top document's own response said about keeping a copy; nulls where the engine does not know. */
/** `print`: the PDF the host wrote, by path and file name (an engine pack); `{}` once the built-in engine's print dialog is shown. */
export interface PrintResult { path?: string; name?: string; bytes?: number }
export interface DocCacheResult { top: string | null; noStore: boolean | null; private: boolean | null }
export interface OriginsResult { top: string | null; origins: OriginCount[]; other: number; since: number; complete: boolean }
/** Ask from where it asked (`anchor`): what on the page raised a permission request, as the engine's page layer found it.
 *  `armed` says whether the page was remembering presses; a control is named only then. */
export interface AnchorResult { kind: "element" | "frame" | "none"; box?: { x: number; y: number; w: number; h: number }; name?: string; vw: number; vh: number; armed: boolean }
export type AnchorArgs = { arm: boolean } | { clear: true; key?: string } | { origin: string; pressedWithin?: number; draw?: boolean; key?: string };
/** Gathered highlights on the live page (`marks`): the person's marks, found as text and drawn by the engine's page layer. */
export type MarksArgs = { set: LiveMark[]; presses?: boolean } | { focus: string } | { take: true } | { clear: true };
/** `key` answers `take`: the mark the person pressed in the last 3 s (once), or null. */
export interface MarksResult { found?: boolean[] | boolean; key?: string | null }
export interface NetworkEntry { seq: number; method?: string; url: string; status?: number; type?: string; ms?: number; bytes?: number; ts: number; failed?: boolean }
/** `trail`, `grab` and `hint` are Visible hands (Labs), sent only for pages the engine draws in place (overlay.ts). `xray`
 *  (Labs) outlines what the page loads from other sites until turned off or cleared (ui/XraySection.tsx); `xrayHold` arms
 *  holding Option (Alt) on the page to show them while held (xrayHold.ts). */
export interface OverlayArgs {
  cursor?: { x: number; y: number }; highlight?: string; label?: string; frame?: "agent" | "person" | null; clear?: true;
  trail?: { x: number; y: number; box?: { x: number; y: number; w: number; h: number } }[]; grab?: boolean; hint?: string | null; xray?: boolean; xrayHold?: boolean;
}

export interface NavigationResult { navigated?: boolean; canGoBack?: boolean; canGoForward?: boolean; loading?: boolean; loadVersion?: number }
export interface InspectOptions { mode?: "open" | "pick" | "point"; x?: number; y?: number }
/** `isEditable`: a text field. `menuTaken` (asked with `menu`): the page has a menu of its own for this right-click. */
export interface HitTest { linkUrl?: string; srcUrl?: string; mediaType?: string; selectionText?: string; isEditable?: boolean; menuTaken?: boolean }

// Every op on one page goes through the SDK's handle for it (`mini.webview.attach(id).call`); the few store-wide ops
// with no page id (syncCookies, setStorePolicy) are not page ops and go to `host.webview` directly.
const call = <T = any>(op: string, args: Record<string, unknown>): Promise<T> =>
  typeof args.id === "string" ? mini.webview.attach(args.id).call<T>(op, args) : mini.cap<T>("host.webview", op, args);
const turn = createPageTurns(() => new MiniApiError("timeout", "The page took too long to answer."));
/** An op that the page itself answers: a page that hangs must not take every connection of Mini's window with it (core/pageTurns.ts). */
const ask = <T = any>(op: string, args: Record<string, unknown> & { id: string }): Promise<T> => turn(args.id, () => call<T>(op, args));
export const toBounds = (r: Bounds) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });

const listeners = new Map<(e: WebviewEvent) => void, () => void>();

export const wv = {
  /** `engine` is `"system"` or an engine pack's id (CONTRACT § 3.6); without it the host uses `browser.engine`. `scale` is the display's pixel ratio for off-screen engines. */
  // Through the SDK's `mini.webview.create` (no container, so no iframe fallback: `unsupported_role` reaches pages.ts).
  // The page is then driven by id; the SDK handle is dropped, which leaves nothing behind (it listens only when subscribed).
  create: async (a: { url: string; bounds: Bounds; visible?: boolean; private?: boolean; agent?: boolean; project?: string; engine?: string; scale?: number; thirdPartyCookies?: "allow" | "block"; startGround?: string; startHold?: string[]; popup?: string }): Promise<WebviewCreated> => {
    const made = await mini.webview.create({
      url: a.url, bounds: toBounds(a.bounds), visible: !!a.visible, private: !!a.private, agent: !!a.agent, viewInstance: viewInstance(),
      // Every download of a Browser page waits for its answer where the engine can (pages.ts answers at once, by the
      // organization's rule); an engine that cannot ignores it and the download runs as before.
      holdDownloads: true,
      // The Browser draws the right-click menu of the person's own pages (nativePageMenu.ts).
      pageMenu: !a.agent,
      // "Sign in with …" opens a window that has to tell this page how it went.
      popups: true, ...(a.popup ? { popup: a.popup } : {}),
      ...(a.project ? { project: a.project } : {}),
      ...(a.engine ? { engine: a.engine } : {}), ...(a.scale ? { scale: a.scale } : {}), ...(a.thirdPartyCookies ? { thirdPartyCookies: a.thirdPartyCookies } : {}), ...(a.startGround ? { startGround: a.startGround } : {}), ...(a.startHold ? { startHold: a.startHold } : {}),
    });
    return made.created ?? { id: made.id };
  },
  navigate: (id: string, url: string) => call<NavigationResult>("navigate", { id, url }),
  syncCookies: (fromEngine: string, toEngine: string, store: string) => call("syncCookies", { fromEngine, toEngine, store }),
  /**
   * Bind a live page to this view. `fence`: the take's fencing token (its owner record's epoch, handoffClaim.ts). A host
   * that enforces it adopts only with a token above every token it adopted that page with before, and echoes it back
   * (`fence`); otherwise it answers `{adopted: false, reason: "fenced", fence: <highest so far>}`. A host without fencing
   * ignores the token and does not echo it. `streamError`: the page was rebound but its frame stream did not restart
   * (a `show` restarts it; pages.ts `restartStream`).
   */
  adopt: (id: string, opts: { fence?: number } = {}) =>
    call<{ adopted: boolean; engine?: string; kind?: string; loading?: boolean; muted?: boolean; reason?: string; fence?: number; generation?: number; streamError?: string }>("adopt", { id, ...(opts.fence !== undefined ? { fence: opts.fence } : {}) }),
  /**
   * Does the host enforce adoption fencing for pages like `likeId`? Asked before the first adoption under a take, so
   * an older host never sees a live adoption it would apply without the token. Side-effect free: it adopts a page id
   * that does not exist with an invalid token. A fencing host validates the token before it looks the page up
   * (`invalid_input` naming `fence`, CONTRACT § 3.1.1); an older host ignores the token and answers that there is no
   * such page. `unknown`: the call failed some other way (ask again later; until then, do not adopt under a take).
   */
  probeAdoptFencing: async (likeId: string): Promise<"yes" | "no" | "unknown"> => {
    try {
      await call("adopt", { id: `${likeId}_fenceprobe`, fence: -1 });
      return "no"; // answered without checking the token
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      const message = String((e as Error)?.message ?? e);
      if (code === "invalid_input" && /fence/i.test(message)) return "yes";
      if (code === "not_found" || code === "invalid_input" || code === "unsupported_role") return "no";
      return "unknown";
    }
  },
  /** `menu`: it is for a right-click just made there, so the answer also says whether the page took it (`menuTaken`). */
  hitTest: (id: string, x: number, y: number, menu = false) => ask<HitTest>("hitTest", { id, x, y, ...(menu ? { menu } : {}) }),
  edit: (id: string, action: "copy" | "cut" | "paste" | "selectAll", text?: string) => call<{ text?: string }>("edit", { id, command: action, action, ...(text !== undefined ? { text } : {}) }),
  /** `radius`: bottom-corner radius of the page in shell CSS px (macOS rounds the page container; other hosts ignore it). Omitted when unknown, so an older host sees the same message as before. */
  setBounds: (id: string, b: Bounds, scale?: number, radius?: number) => {
    const bounds = toBounds(b);
    if (scale !== undefined && (mini as { sendFrameBounds?: (id: string, w: number, h: number, scale?: number, viewInstance?: string) => boolean }).sendFrameBounds?.(id, bounds.w, bounds.h, scale, viewInstance())) {
      return Promise.resolve({});
    }
    return call("setBounds", { id, bounds, ...(scale ? { scale } : {}), ...(radius !== undefined ? { radius } : {}) });
  },
  /** `front`: above the window's other pages too (a live piece over the page it lies on). A desktop without it only shows the page. */
  show: (id: string, opts?: { front?: boolean }) => call("show", opts?.front ? { id, front: true } : { id }),
  /** `reason: "occluded"`: the window is off screen or behind another; the host throttles the page and never hibernates it for that. */
  hide: (id: string, opts?: { reason?: "occluded" }) => call("hide", opts?.reason ? { id, reason: opts.reason } : { id }),
  back: (id: string) => call<NavigationResult>("back", { id }),
  forward: (id: string) => call<NavigationResult>("forward", { id }),
  reload: (id: string) => call<NavigationResult>("reload", { id }),
  stop: (id: string) => call("stop", { id }),
  cancelDownload: (id: string, downloadId: string) => call<{ ok?: boolean }>("cancelDownload", { id, downloadId }),
  /** Answer a download whose `started` event said `awaitsAnswer` (CONTRACT § 3.1.1). An engine that does not wait rejects `unsupported_role`. */
  answerDownload: (id: string, downloadId: string, allow: boolean) => call<Record<string, never>>("answerDownload", { id, downloadId, allow }),
  /** Put a copy of a finished download in the folder of `workspace` (CONTRACT § 3.1.1). The path that comes back is the one in that folder. */
  keepDownload: (args: { keepId: string; folder: string; name?: string; workspace?: string }) => call<{ path?: unknown; size?: unknown; copied?: unknown }>("keepDownload", args),
  /** See {@link MuteResult}. An older host answers without `state`; one without the op rejects it as unknown (`not_found` "no operation", or `unsupported_role`), and only then does the caller fall back to eval. */
  setMuted: (id: string, muted: boolean, requestId?: string) => call<MuteResult>("setMuted", requestId === undefined ? { id, muted } : { id, muted, requestId }),
  close: (id: string) => call("close", { id }),
  /** Ask the host's memory governor to keep a hidden page alive (it plays sound or holds unsent form input). Only critical
   *  RAM pressure still hibernates it. Engines without a governor answer that they ignored it. */
  setKeepAlive: (id: string, on: boolean) => call<{ ok?: boolean; applied?: boolean }>("setKeepAlive", { id, on }),
  list: () => call<{ webviews: { id: string; loading?: boolean }[] }>("list", {}),
  zoom: (id: string, factor: number) => call("zoom", { id, factor }),
  find: (id: string, text: string, backwards?: boolean) => ask<{ found: boolean; count?: number; index?: number }>("find", { id, text, backwards }),
  eval: async <T = any>(id: string, script: string): Promise<T> => (await ask<{ result: T }>("eval", { id, script })).result,
  /** The page as an image. Without options the host answers a PNG; `format`/`quality` ask for a smaller JPEG (CONTRACT § 3.1.1). */
  capture: (id: string, a: { area?: "viewport" | "fullPage"; format?: "png" | "jpeg"; quality?: number; thumbnail?: boolean } = {}) => ask<CaptureResult>("capture", { id, ...a }),
  /** Off-screen engines: acknowledge a `webview.frame` so the host sends the next (CONTRACT § 3.6). */
  frameAck: (id: string, seq: number, generation?: number) => {
    if ((mini as { ackFrame?: (id: string, seq: number, generation?: number) => boolean }).ackFrame?.(id, seq, generation)) return Promise.resolve({});
    return call("frameAck", { id, seq, ...(generation !== undefined ? { generation } : {}) });
  },
  /** Off-screen engines: pointer, wheel, key, text and IME events for the page. */
  input: (id: string, events: unknown[], scroll?: "start" | "end") => {
    if ((mini as { sendFrameInput?: (id: string, events: unknown[], scroll?: string, viewInstance?: string) => boolean }).sendFrameInput?.(id, events, scroll, viewInstance())) {
      return Promise.resolve({});
    }
    return call("input", { id, events, ...(scroll ? { scroll } : {}) });
  },
  // ---- Automation, prompts and inspection (CONTRACT § 3.1.1). An engine that cannot do one answers `unsupported`.
  /** The page as an accessibility-style tree with refs. */
  snapshot: (id: string, a: { frameId?: string; maxNodes?: number; includeHidden?: boolean; bounds?: boolean } = {}) => ask<Snapshot>("snapshot", { id, ...a }),
  /** Click, type, fill, press, select, hover, scroll … on a ref (or a point). Same op name as the off-screen `input` above: this shape has `action`, that one `events`. */
  perform: (id: string, a: InputArgs) => call<Performed>("input", { id, ...a }),
  frames: (id: string) => ask<{ frames: { frameId: string; parentId?: string; url: string; origin: string; name?: string; crossOrigin: boolean }[] }>("frames", { id }),
  consoleLog: (id: string, a: { since?: number; levels?: string[]; limit?: number } = {}) => call<{ entries: ConsoleEntry[]; next: number }>("console", { id, ...a }),
  network: (id: string, a: { since?: number; limit?: number } = {}) => call<{ entries: NetworkEntry[]; next: number; complete: boolean }>("network", { id, ...a }),
  /** X-ray: the other origins the page's current document sent requests to, as counts (read by the host, not the page). */
  origins: (id: string) => call<OriginsResult>("origins", { id }),
  /** X-ray: cookie counts per domain for the hosts the page reached, and its storage sizes (no names, no values). */
  stored: (id: string) => ask<StoredResult>("stored", { id }),
  /** Look again: whether the page's own response asked that no copy be kept (`no-store`) or was meant for one person (`private`). */
  docCache: (id: string) => call<DocCacheResult>("docCache", { id }),
  /** Print the page: an engine pack saves it as a PDF in the Downloads folder, the built-in engine opens the system print dialog. Only an engine whose row says `features.page.print` serves it. */
  print: (id: string) => call<PrintResult>("print", { id }),
  /** X-ray, cut a site (BRW-20): the page loads nothing more from these hosts (and hosts under them) while it is another site; `[]` lifts it. */
  setBlocked: (id: string, hosts: string[]) => call<{ ok: boolean; blocked: number }>("setBlocked", { id, hosts }),
  /** Ask from where it asked: arm the page to remember the person's last press, find what raised a request, or clear its outline. */
  anchor: <T = AnchorResult>(id: string, a: AnchorArgs) => ask<T>("anchor", { id, ...a }),
  marks: <T = MarksResult>(id: string, a: MarksArgs) => ask<T>("marks", { id, ...a }),
  /** The agent cursor, a highlight with a label and the frame around the viewport (drawn in the page's isolated world). */
  overlay: (id: string, a: OverlayArgs) => call("overlay", { id, ...a }),
  /** While a wait is pending: the page sends `domChanged` events (at most every 40 ms) for `ms` (at most 120000); `0` stops. */
  watch: (id: string, ms: number) => call<{ ok: true; armed: boolean }>("watch", { id, ms: Math.max(0, Math.round(ms)) }),
  inspect: (id: string, opts: InspectOptions = {}) => call("inspect", { id, ...opts }),
  /** Delete every bit of site data of one project profile, in every engine (Prompt 33). The Browser closes its tabs first. */
  clearStore: (store: string) => call<{ store: string; cleared: string[] }>("clearStore", { store }),
  /**
   * Clear cookies and site data (CONTRACT § 3.1.1 `data.clear`, PAR10): cookies, cached files or site data of one store, for every site
   * or the origins named, from `since` on or for all time; in `engine`, else the host's default. An engine that cannot do what
   * was asked refuses with `unsupported` and `detail.reason` (core/clearData.ts says it in words); it never pretends.
   */
  clearData: (a: ClearArgs) => call<ClearResult>("data.clear", { ...a }),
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
