// One window tells (Tide, command.html#tide; LABS-BUILT.md, Tide rounds thirty-six and thirty-nine, "Not built: each window
// raising its own notice").
//
// Every Mini window hears the host's `request.decided`, so with two or three windows open a request that lapsed, or was
// answered on the phone or by an admin, left the same notice in each of them: three toasts for one fact, and three Tell the
// agent buttons for one run. With Tide on, the window the person used last (focused, clicked or typed in) tells; the
// others stay quiet. A window that is not the last used waits a moment (TIDE_FALLBACK_MS) and tells only if no other window
// said it did, so the notice is never lost: when the last used window was not showing that request, or has gone, another
// one still tells. A window whose Requests page is open counts as having told, since that page shows the answer.
//
// It only chooses where an informational notice appears. Requests themselves, their toasts, island rows and the Requests
// page are untouched in every window: nothing is hidden, answered, snoozed or sent here. With Tide off nothing listens and
// nothing is waiting. Windows tell each other over a BroadcastChannel, open only while Tide is on; where there is none,
// each window tells as before.

/** The channel this origin's shell windows share for Tide. */
export const TIDE_WINDOWS_CHANNEL = "mini.tide.windows";
/** How long a window that is not the last used waits for another window to say it told, before telling itself. */
export const TIDE_FALLBACK_MS = 1_500;
const HEARD_MAX = 64;

/** One window was used at `at` (ms). */
export interface TideUsed { kind: "used"; id: string; at: number }
/** One window told (or showed on its Requests page) the notice about request `req`. */
export interface TideTold { kind: "told"; id: string; req: string }
export type TideWindowMsg = TideUsed | TideTold | { kind: "hello"; id: string };

export function isTideWindowMsg(v: unknown): v is TideWindowMsg {
  if (typeof v !== "object" || v === null) return false;
  const m = v as Record<string, unknown>;
  if (typeof m.id !== "string" || !m.id) return false;
  if (m.kind === "used") return typeof m.at === "number" && Number.isFinite(m.at);
  if (m.kind === "told") return typeof m.req === "string" && !!m.req;
  return m.kind === "hello";
}

const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
let mine = 0;
let other: { id: string; at: number } | null = null;
let channel: BroadcastChannel | null = null;
let watchers = 0;
let stopListening: (() => void) | null = null;
/** Requests some window said it told. */
const heard = new Set<string>();
/** Notices this window holds back while another window may tell them. */
const waiting = new Map<string, ReturnType<typeof setTimeout>>();

const remember = (req: string) => {
  heard.add(req);
  if (heard.size > HEARD_MAX) heard.delete(heard.values().next().value as string);
};

/** Whether this window is the one used last (always, with no other window heard). */
export function isLastUsed(): boolean {
  return !other || mine > other.at || (mine === other.at && me < other.id);
}

/** A message from another window. */
export function heardTideWindow(msg: TideWindowMsg): void {
  if (msg.id === me) return;
  if (msg.kind === "hello") { channel?.postMessage({ kind: "used", id: me, at: mine } satisfies TideUsed); return; }
  if (msg.kind === "used") {
    if (!other || msg.at >= other.at || msg.id === other.id) other = { id: msg.id, at: msg.at };
    return;
  }
  remember(msg.req);
  const t = waiting.get(msg.req);
  if (t !== undefined) { clearTimeout(t); waiting.delete(msg.req); }
}

/** The person used this window just now. */
export function claimTideWindow(now = Date.now()): void {
  if (isLastUsed() && now - mine < 1_000) return;
  mine = now;
  channel?.postMessage({ kind: "used", id: me, at: mine } satisfies TideUsed);
}

function told(req: string): void {
  remember(req);
  channel?.postMessage({ kind: "told", id: me, req } satisfies TideTold);
}

/**
 * Tell the notice about request `req` from one window only: now in the window used last, or with no other window heard;
 * after TIDE_FALLBACK_MS elsewhere, unless another window said it told. `tell` runs at most once for `req` per window. With
 * Tide's watch not running (no channel), it runs at once, as before.
 */
export function tellFromOneWindow(req: string, tell: () => void): void {
  if (!channel) { tell(); return; }
  if (heard.has(req) || waiting.has(req)) return;
  if (isLastUsed()) { tell(); told(req); return; }
  waiting.set(req, setTimeout(() => {
    waiting.delete(req);
    if (heard.has(req) || !channel) return;
    tell();
    told(req);
  }, TIDE_FALLBACK_MS));
}

function listen(): () => void {
  const hasFocus = typeof document !== "undefined" && typeof document.hasFocus === "function" && document.hasFocus();
  mine = hasFocus ? Date.now() : Math.floor(globalThis.performance?.timeOrigin ?? 0);
  other = null;
  const used = () => claimTideWindow();
  // A click into an app pane blurs the window and leaves its iframe as the active element.
  const onBlur = () => { if (document.activeElement?.tagName === "IFRAME") claimTideWindow(); };
  const onVisible = () => { if (document.visibilityState === "visible" && document.hasFocus()) claimTideWindow(); };
  const onMsg = (e: MessageEvent) => { if (isTideWindowMsg(e.data)) heardTideWindow(e.data); };
  if (typeof BroadcastChannel !== "undefined") {
    const ch = new BroadcastChannel(TIDE_WINDOWS_CHANNEL);
    (ch as unknown as { unref?: () => void }).unref?.();
    ch.addEventListener("message", onMsg);
    channel = ch;
    ch.postMessage({ kind: "used", id: me, at: mine } satisfies TideUsed);
    ch.postMessage({ kind: "hello", id: me });
  }
  globalThis.addEventListener?.("focus", used);
  globalThis.addEventListener?.("blur", onBlur);
  globalThis.document?.addEventListener("visibilitychange", onVisible);
  globalThis.addEventListener?.("pointerdown", used, { capture: true, passive: true });
  globalThis.addEventListener?.("keydown", used, { capture: true, passive: true });
  return () => {
    globalThis.removeEventListener?.("focus", used);
    globalThis.removeEventListener?.("blur", onBlur);
    globalThis.document?.removeEventListener("visibilitychange", onVisible);
    globalThis.removeEventListener?.("pointerdown", used, { capture: true });
    globalThis.removeEventListener?.("keydown", used, { capture: true });
    channel?.removeEventListener("message", onMsg);
    channel?.close();
    channel = null;
    other = null;
    for (const t of waiting.values()) clearTimeout(t);
    waiting.clear();
    heard.clear();
  };
}

/** Take part in choosing which window tells, while Tide is on. Returns the way to stop; the last stop closes the channel
 *  and drops any notice still held back. */
export function watchTideWindows(): () => void {
  if (watchers++ === 0) stopListening = listen();
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--watchers === 0) { stopListening?.(); stopListening = null; }
  };
}
