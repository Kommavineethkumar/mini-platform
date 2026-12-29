// Runtime side of the app bridge (CONTRACT § 5): a registry of live app iframes and one global `message` listener.
// Validation lives in state/bridgeMsg.ts (pure, tested); this file only routes validated messages.
import type { Context, MiniEvent } from "@mini/types";
import { parseAppMessage, rejectedId, type AppMessage, type FrameCommandReply, type RawEvent } from "../state/bridgeMsg";
import { setRemoteEventInterest, type EventTopics, type EventTopicsSource } from "../state/events";
import { setLiveFrames } from "../state/liveFrames";
import { SIDE_PIECES_ITEM } from "../state/pieces";

export interface FrameCtx {
  itemId: string;
  appId: string;
  win: Window;
  hostOrigin: string;
  context?: Context;
  /** True once the app said `hello` and got `init`. */
  ready: boolean;
  /** When it last became ready (`performance.now()`). An app may take a moment more to register its handlers. */
  readyAt?: number;
  /** True when the app advertised `bundle: 1` on `hello` and already received look/appearance/state inside `init`. */
  bundledInit?: boolean;
  /** Called for every validated message except `commandResult` (handled here). */
  handler: (msg: AppMessage) => void;
  readyWaiters: (() => void)[];
  /** Host event types this frame subscribed to via `events.sub` (multiplexed over the shell's single WS). */
  eventSubs: Set<string>;
}

/** `localStorage["mini.debug.bridge"] = "1"` (then reload) logs every shell → app message with console.debug: what a window focus change sends to the frames. */
const DEBUG_BRIDGE = (() => { try { return typeof localStorage !== "undefined" && localStorage.getItem("mini.debug.bridge") === "1"; } catch { return false; } })();

const frames = new Map<Window, FrameCtx>();
const byItemId = new Map<string, FrameCtx>();
/** Mirror the registry into `state/liveFrames` (item id → app id) after each register and unregister. */
const noteLiveFrames = () => setLiveFrames([...frames.values()].map((c) => [c.itemId, c.appId] as const));

const REMOTE_APP_ID = "dev.mini.remote";

// ---- what the shell's socket asks the host for (`events.sub`, crates/mini-host/src/ws.rs)
/**
 * High-rate host event types the shell itself never reads (`shellTopics.test.ts` keeps that true): the shell socket asks
 * the host to leave them out unless a frame here subscribed to them. (`engine.progress` is read by Settings, but on its
 * own socket, pages/settings/engineLive.ts.)
 */
export const SHELL_UNREAD_TYPES: readonly string[] = ["webview.event", "webview.frame", "engine.progress", "storage.changed", "app.event"];

/**
 * The shell socket's `events.sub`. Always `"*"`: the shell's own readers (`store.eventTaps`, `handleEvent`) are not a
 * known list, so only the unread types can go, and only those no frame subscribed to. A frame that subscribed to `"*"`
 * keeps everything. Every frame counts, ready or not: a frame between `hello` and `init` loses nothing.
 */
export function shellEventTopics(): EventTopics {
  const wanted = new Set<string>();
  for (const c of frames.values()) {
    if (c.eventSubs.has("*")) return { types: ["*"] };
    for (const t of c.eventSubs) wanted.add(t);
  }
  // A binary frame names only its page; its owner is learnt from the page's `webview.event`s (`notePageOwner`).
  if (wanted.has("webview.frame")) wanted.add("webview.event");
  const except = SHELL_UNREAD_TYPES.filter((t) => !wanted.has(t));
  return except.length ? { types: ["*"], except } : { types: ["*"] };
}

const topicWatchers = new Set<() => void>();
let topicsQueued = false;
let lastTopics = JSON.stringify(shellEventTopics());

/** A frame subscribed, unsubscribed, reloaded or left: recompute once at the end of the task, and tell the socket if it changed. */
function topicsMayHaveChanged() {
  if (topicsQueued) return;
  topicsQueued = true;
  queueMicrotask(() => {
    topicsQueued = false;
    const next = JSON.stringify(shellEventTopics());
    if (next === lastTopics) return;
    lastTopics = next;
    for (const w of topicWatchers) { try { w(); } catch (e) { console.error("[mini] event topics watcher failed", e); } }
  });
}

/** For the shell's events client (`createEventClient({ topics })`, state/store.ts). */
export const shellTopics: EventTopicsSource = {
  current: shellEventTopics,
  watch(fn) {
    topicWatchers.add(fn);
    return () => { topicWatchers.delete(fn); };
  },
};

function updateRemoteEventInterest() {
  for (const frame of frames.values()) {
    if (frame.appId === REMOTE_APP_ID && (frame.eventSubs.has("remote.state") || frame.eventSubs.has("*"))) {
      setRemoteEventInterest(true);
      return;
    }
  }
  setRemoteEventInterest(false);
}

/** Messages the shell handles centrally instead of in the frame's own handler (intents: frame/IntentChooser.tsx). */
const central = new Map<string, (ctx: FrameCtx, msg: AppMessage) => void>();
export function handleCentrally<T extends AppMessage["type"]>(type: T, fn: (ctx: FrameCtx, msg: Extract<AppMessage, { type: T }>) => void) {
  central.set(type, fn as (ctx: FrameCtx, msg: AppMessage) => void);
}
/** Listeners for every validated message of every registered frame (the Island host reads `island.*` and `hello` here instead of keeping a second `window` listener). */
const taps = new Set<(ctx: FrameCtx, msg: AppMessage) => void>();
export function tapFrameMessages(fn: (ctx: FrameCtx, msg: AppMessage) => void): () => void {
  taps.add(fn);
  return () => { taps.delete(fn); };
}
const pending = new Map<string, { ctx: FrameCtx; resolve: (r: FrameCommandReply) => void; timer: ReturnType<typeof setTimeout> }>();
let seq = 0;

// ---- a `hello` that comes before its frame is registered
// A frame's document can load, and its SDK say `hello`, before the shell has registered the frame: in a new native
// window (the first paint, and with it the effects of a component, can be tens of milliseconds late, and much later
// in a window the OS has not shown yet) and in a busy shell. The browser does not queue a message nobody listens for,
// so the `hello` would be lost and the app would wait out its handshake timeout. The listener is therefore installed
// when this module loads, such a `hello` is remembered by the window that sent it, and `registerFrame` answers it.
interface Late { ev: RawEvent; at: number }
const late = new Map<Window, Late>();
const LATE_MAX = 32;
export const LATE_HELLO_TTL_MS = 15_000;

function noteLate(ev: MessageEvent) {
  const d = ev.data as { mini?: unknown; type?: unknown } | null;
  if (!ev.source || !d || typeof d !== "object" || d.mini !== 1 || d.type !== "hello") return;
  const now = Date.now();
  for (const [w, l] of late) if (now - l.at > LATE_HELLO_TTL_MS) late.delete(w);
  if (late.size >= LATE_MAX) { const first = late.keys().next(); if (!first.done) late.delete(first.value); }
  late.set(ev.source as Window, { ev: { data: ev.data, source: ev.source, origin: ev.origin }, at: now });
}

function onMessage(ev: MessageEvent) {
  const ctx = ev.source ? frames.get(ev.source as Window) : undefined;
  if (!ctx) { noteLate(ev); return; } // not (yet) one of our iframes
  handle(ctx, { data: ev.data, source: ev.source, origin: ev.origin });
}

const REFUSED = "The shell could not use this request.";
/**
 * Requests whose app promise waits for a reply, each with its own answer in the refused form: a request the shell
 * could not parse still gets one, or the app's promise hangs until its timer (10 minutes for intent.send).
 * developerMode.ask is not here: it parses whenever its id does.
 */
const REFUSALS = new Map<string, (re: string) => Parameters<typeof post>[1]>([
  ["intent.send", (re) => ({ type: "intent.result", re, ok: false, handler: null, error: { code: "invalid_input", message: REFUSED } })],
  ["contextMenu", (re) => ({ type: "commandResult", re, error: { code: "invalid_input", message: REFUSED } })],
  ["ui/engineAction", (re) => ({ type: "ui/engineAction.result", re, ok: false, error: REFUSED })],
  ["shared.pick", (re) => ({ type: "shared.picked", re, item: null })],
  ["shared.set", (re) => ({ type: "shared.set.result", re, ok: false, why: REFUSED })],
  ["shared.look", (re) => ({ type: "shared.looked", re, looked: null })],
  ["shared.find", (re) => ({ type: "shared.found", re, found: null })],
  ["links.of", (re) => ({ type: "links.result", re, links: [] })],
  ["addons.menu", (re) => ({ type: "addons.menu.result", re, items: [] })],
  ["addons.run", (re) => ({ type: "addons.run.result", re, ok: false, error: { code: "invalid_input", message: "That is too much to hand to an add-on." } })],
  ["appRecords.read", (re) => ({ type: "appRecords.read.result", re, read: { state: "none" } })],
  ["appRecords.change", (re) => ({ type: "appRecords.change.result", re, answer: { ok: false, says: "It could not be changed." } })],
  ["appPins.read", (re) => ({ type: "appPins.read.result", re, read: { state: "none", pins: [], apps: [] } })],
  ["appPins.change", (re) => ({ type: "appPins.change.result", re, answer: { ok: false, says: "It could not be changed." } })],
  ["places.read", (re) => ({ type: "places.read.result", re, answer: { ok: false, reason: "refused" } })],
  ["places.look", (re) => ({ type: "places.look.result", re, answer: { ok: false, reason: "refused" } })],
  ["places.take", (re) => ({ type: "places.take.result", re, answer: { ok: false, reason: "refused" } })],
  ["work.move", (re) => ({ type: "work.move.result", re, ok: false })],
  ["open.outside", (re) => ({ type: "open.outside.result", re, ok: false })],
  ["room.ask", (re) => ({ type: "room.ask.result", re, ok: false, reason: "refused" })],
]);

function refuseRequest(ctx: FrameCtx, ev: RawEvent) {
  if (ev.source !== ctx.win || (ev.origin !== "null" && ev.origin !== ctx.hostOrigin)) return;
  const d = ev.data as { mini?: unknown; type?: unknown } | null;
  if (!d || typeof d !== "object" || d.mini !== 1 || typeof d.type !== "string") return;
  const refusal = REFUSALS.get(d.type);
  const id = rejectedId(d);
  if (refusal && id) post(ctx, refusal(id));
}

function handle(ctx: FrameCtx, ev: RawEvent) {
  const msg = parseAppMessage(ev, ctx.win, ctx.hostOrigin);
  if (!msg) { refuseRequest(ctx, ev); return; }
  if (msg.type === "commandResult") {
    const p = pending.get(msg.re);
    if (p && p.ctx === ctx) {
      clearTimeout(p.timer);
      pending.delete(msg.re);
      p.resolve({ output: msg.output, error: msg.error, handled: msg.handled });
    }
    return;
  }
  for (const t of taps) { try { t(ctx, msg); } catch (e) { console.error("[mini] bridge tap failed", e); } }
  const c = central.get(msg.type);
  try { if (c) c(ctx, msg); else ctx.handler(msg); } catch (e) { console.error("[mini] bridge handler failed", e); }
  if (msg.type === "events.sub" || msg.type === "hello") {
    // `hello` too: a new document starts with no subscriptions (frame/AppFrame.tsx clears them).
    topicsMayHaveChanged();
    if (ctx.appId === REMOTE_APP_ID) updateRemoteEventInterest();
  }
}

if (typeof window !== "undefined") window.addEventListener("message", onMessage);

export function registerFrame(ctx: Omit<FrameCtx, "ready" | "readyWaiters" | "eventSubs">): { ctx: FrameCtx; unregister: () => void } {
  const full: FrameCtx = { ...ctx, ready: false, readyWaiters: [], eventSubs: new Set() };
  const replacedRemote = frames.get(ctx.win)?.appId === REMOTE_APP_ID;
  const replaced = frames.has(ctx.win);
  frames.set(ctx.win, full);
  if (replaced) topicsMayHaveChanged();
  if (replacedRemote) updateRemoteEventInterest();
  byItemId.set(ctx.itemId, full);
  noteLiveFrames();
  // The frame spoke first: answer it now that someone listens (after the caller has the registration in hand).
  const l = late.get(ctx.win);
  if (l) {
    late.delete(ctx.win);
    if (Date.now() - l.at <= LATE_HELLO_TTL_MS) {
      queueMicrotask(() => {
        if (frames.get(ctx.win) !== full) return;
        console.debug(`[mini] bridge: answering the hello that ${ctx.itemId} sent before it was registered (${Date.now() - l.at} ms ago)`);
        handle(full, l.ev);
      });
    }
  }
  return {
    ctx: full,
    unregister() {
      if (frames.get(ctx.win) === full) {
        frames.delete(ctx.win);
        noteLiveFrames();
        topicsMayHaveChanged();
        if (ctx.appId === REMOTE_APP_ID) updateRemoteEventInterest();
      }
      if (byItemId.get(ctx.itemId) === full) byItemId.delete(ctx.itemId);
      late.delete(ctx.win);
      for (const [id, p] of pending) if (p.ctx === full) { clearTimeout(p.timer); pending.delete(id); p.resolve({ error: { code: "internal", message: "The view was closed." } }); }
    },
  };
}

/**
 * Called each time the shell posted `context {context}` to an open frame: how a frame that stays open learns that its active
 * context changed (a workspace switch, CONTRACT § 5). The tap gets the context as posted; the message itself is unchanged.
 */
const contextTaps = new Set<(ctx: FrameCtx, context: unknown) => void>();
export function onFrameContext(fn: (ctx: FrameCtx, context: unknown) => void): () => void {
  contextTaps.add(fn);
  return () => { contextTaps.delete(fn); };
}

/** Messages to an app. The iframe origin is opaque (sandbox without same-origin), so the target origin must be "*". */
export function post(ctx: FrameCtx, msg: { type: string; [k: string]: unknown }) {
  if (DEBUG_BRIDGE) console.debug(`[mini:bridge] -> ${ctx.itemId} ${msg.type}${msg.type === "visibility" ? ` ${String(msg.visible)}` : ""}${msg.type === "lifecycle" ? ` ${String(msg.state)}` : ""}`);
  try { ctx.win.postMessage({ mini: 1, ...msg }, "*"); } catch { /* frame gone */ }
  if (msg.type === "context") for (const t of contextTaps) { try { t(ctx, msg.context); } catch (e) { console.error("[mini] frame context tap failed", e); } }
}

/** Called each time a frame's document got its `init` (every new document, a reload too): the layout editor's apply path. */
const readyTaps = new Set<(ctx: FrameCtx) => void>();
export function onFrameReady(fn: (ctx: FrameCtx) => void): () => void {
  readyTaps.add(fn);
  return () => { readyTaps.delete(fn); };
}

export function markReady(ctx: FrameCtx) {
  if (!ctx.ready) ctx.readyAt = performance.now();
  ctx.ready = true;
  const w = ctx.readyWaiters.splice(0);
  w.forEach((f) => f());
  for (const t of readyTaps) { try { t(ctx); } catch (e) { console.error("[mini] frame ready tap failed", e); } }
}

/**
 * An app says it is ready before it has registered what answers its rows and actions (the Browser reads its tabs first), and
 * until then it answers as one with no handler does. So a view that became ready less than this long ago is asked again.
 */
const STARTING_MS = 6000;
export const AGAIN_MS = 120;
export const starting = (c: FrameCtx): boolean => c.readyAt !== undefined && performance.now() - c.readyAt < STARTING_MS;

export function waitReady(ctx: FrameCtx, ms: number): Promise<boolean> {
  if (ctx.ready) return Promise.resolve(true);
  return new Promise((res) => {
    const t = setTimeout(() => res(false), ms);
    ctx.readyWaiters.push(() => { clearTimeout(t); res(true); });
  });
}

export function broadcast(msg: { type: string; [k: string]: unknown }, only?: (c: FrameCtx) => boolean) {
  for (const c of frames.values()) if (c.ready && (!only || only(c))) post(c, msg);
}

/** Host app-event visibility, including connection-level notices sent outside the Host's app filter. */
function eventVisibleToApp(appId: string, ev: MiniEvent): boolean {
  if (ev.appId === appId) return true;
  switch (ev.type) {
    case "events.lagged":
    case "context.changed":
    case "engine.changed":
    case "engine.progress":
    case "memoryPressure": // `{ level }` only; mirrors `ws.rs::visible`.
      return true;
    case "models.changed":
      return appId === "dev.mini.agent";
    case "request.created":
    case "request.decided": {
      const actor = (ev.request as { actor?: { kind?: unknown; appId?: unknown } } | undefined)?.actor;
      return !!actor && (actor.kind === "app" || actor.kind === "agent") && actor.appId === appId;
    }
    default:
      return false;
  }
}

/** Exact port of `crates/mini-host/src/ws.rs` redaction for non-user `engine.changed` / `engine.progress`. */
function redactForApp(ev: MiniEvent): MiniEvent {
  if (ev.type !== "engine.changed" && ev.type !== "engine.progress") return ev;
  const keys = ev.type === "engine.changed" ? ["from", "to"] : ["id", "phase", "received", "total"];
  const out: MiniEvent = { type: ev.type, at: ev.at, ...(ev.appId ? { appId: ev.appId } : {}) };
  for (const k of keys) if (ev[k] !== undefined) out[k] = ev[k];
  if (ev.error !== undefined && ev.error !== null) out.error = "Engine operation failed.";
  return out;
}

/** `<key>.t-<table>`: the room a made app shares the records of one table in (sdk/types/recordLinks.ts). */
const RECORDS_ROOM = /^([a-z0-9][a-z0-9.-]{1,99})\/[a-z0-9]{2,16}\.t-([a-z][a-z0-9_]{0,39})$/;
/**
 * `records.changed`, for Mini's own apps that show what a made app shares: which app and which table, so that they read it again the way
 * they read it before. Never what changed or who changed it.
 */
function tellRecordsChanged(ev: MiniEvent) {
  if (ev.type !== "portal.collab.ops") return;
  const at = RECORDS_ROOM.exec(String((ev.target as { id?: unknown } | undefined)?.id ?? ""));
  if (!at) return;
  tellMinisOwn({ type: "records.changed", at: ev.at, app: at[1], table: at[2] });
}
/** `widget.changed`, for the Dashboard: a widget it shows was read again, so it takes what Mini has now. Which one, never what it says. */
function tellWidgetChanged(ev: MiniEvent) {
  if (ev.type === "widget.changed" && typeof ev.appId === "string" && typeof ev.widget === "string") tellMinisOwn({ type: ev.type, at: ev.at, app: ev.appId, widget: ev.widget });
}
function tellMinisOwn(event: MiniEvent) {
  for (const c of frames.values()) if (c.ready && c.appId.startsWith("dev.mini.") && c.eventSubs.has(event.type)) post(c, { type: "host.event", event });
}

/** Forward a host event from the shell's single WebSocket to every subscribed, authorised app frame. */
export function forwardHostEvent(ev: MiniEvent) {
  notePageOwner(ev);
  tellRecordsChanged(ev);
  tellWidgetChanged(ev);
  let redacted: MiniEvent | null = null;
  for (const c of frames.values()) {
    if (!c.ready || (!c.eventSubs.has(ev.type) && !c.eventSubs.has("*"))) continue;
    if (!eventVisibleToApp(c.appId, ev)) continue;
    redacted ??= redactForApp(ev);
    post(c, { type: "host.event", event: redacted });
  }
}

// ---- binary `webview.frame`s from the shell's socket (`?frames=binary`)
// The host sends frames only to their own app's sockets today (ws.rs), so the shell socket gets none and each app's SDK
// takes them on its own socket (sdk/js/src/events.ts). This is the path for a frame that subscribed to `webview.frame`
// through the shell; a binary frame carries no app id, so it goes only to the app known to own its page, never to all.

/** Page id → the app that owns it, learnt from the page's text events (`webview.event`, a text `webview.frame`). */
const pageOwners = new Map<string, string>();
const PAGE_OWNERS_MAX = 1024;

function notePageOwner(ev: MiniEvent) {
  if (ev.type !== "webview.event" && ev.type !== "webview.frame") return;
  const { id, appId } = ev as { id?: unknown; appId?: unknown };
  if (typeof id !== "string" || typeof appId !== "string" || pageOwners.get(id) === appId) return;
  pageOwners.delete(id);
  pageOwners.set(id, appId);
  if (pageOwners.size > PAGE_OWNERS_MAX) {
    const oldest = pageOwners.keys().next();
    if (!oldest.done) pageOwners.delete(oldest.value);
  }
}

const FRAME_HEADER_LEN = 36;
const UTF8 = new TextDecoder();

/** The page id of a binary frame (`MWF1` header, byte 6 = id length, id from byte 36); null when it is not one. */
export function wireFramePage(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf);
  if (b.length < FRAME_HEADER_LEN || b[0] !== 0x4d || b[1] !== 0x57 || b[2] !== 0x46 || b[3] !== 0x31) return null;
  const end = FRAME_HEADER_LEN + (b[6] ?? 0);
  return end > b.length ? null : UTF8.decode(b.subarray(FRAME_HEADER_LEN, end));
}

/**
 * Hand a binary frame to the frames of its page's app that subscribed to `webview.frame`, as `host.frame {data}`. The
 * buffer is transferred, not copied, to the last of them; the others get a copy. A frame whose page has no known owner
 * is dropped.
 */
export function forwardHostBinary(buf: ArrayBuffer) {
  const page = wireFramePage(buf);
  const owner = page === null ? undefined : pageOwners.get(page);
  if (!owner) return;
  const to: FrameCtx[] = [];
  for (const c of frames.values()) if (c.ready && c.appId === owner && c.eventSubs.has("webview.frame")) to.push(c);
  to.forEach((c, i) => {
    const data = i === to.length - 1 ? buf : buf.slice(0);
    try { c.win.postMessage({ mini: 1, type: "host.frame", data }, "*", [data]); } catch { /* frame gone */ }
  });
}

export function broadcastEventsStatus(connected: boolean) {
  broadcast({ type: "events.status", connected });
}

/** Every registered frame of this window. */
export const allFrames = (): FrameCtx[] => [...frames.values()];
/** The frame of the sidebar's live pieces is not one of these: it shows no view of the app, so it has nothing to answer or open. */
export const framesOf = (appId: string) => [...frames.values()].filter((c) => c.appId === appId && c.itemId !== SIDE_PIECES_ITEM);
export const frameById = (itemId: string) => byItemId.get(itemId);

/** Send a `command` and wait for the app's `commandResult` (matched by `re`). */
export function callFrame(ctx: FrameCtx, name: string, args: unknown, timeoutMs = 30_000, task?: string, meta?: { actor?: unknown; context?: unknown }): Promise<FrameCommandReply> {
  const id = `c${++seq}_${Date.now().toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); resolve({ error: { code: "timeout", message: "The app did not answer in time." } }); }, timeoutMs);
    pending.set(id, { ctx, resolve, timer });
    // `task` (the agent run, when there is one), `actor` and `context` travel beside `args` (CONTRACT § 4 "Run context in
    // handlers") so apps can tie a UI action to a run and to who asked.
    post(ctx, { type: "command", name, args, id, ...(task ? { task } : {}), ...(meta?.actor ? { actor: meta.actor } : {}), ...(meta?.context ? { context: meta.context } : {}) });
  });
}
