// Runtime side of the app bridge (CONTRACT § 5): a registry of live app iframes and one global `message` listener.
// Validation lives in state/bridgeMsg.ts (pure, tested); this file only routes validated messages.
import type { Context, MiniEvent } from "@mini/types";
import { parseAppMessage, type AppMessage, type RawEvent } from "../state/bridgeMsg";

export interface FrameCtx {
  itemId: string;
  appId: string;
  win: Window;
  hostOrigin: string;
  context?: Context;
  /** True once the app said `hello` and got `init`. */
  ready: boolean;
  /** Called for every validated message except `commandResult` (handled here). */
  handler: (msg: AppMessage) => void;
  readyWaiters: (() => void)[];
  /** Host event types this frame subscribed to via `events.sub` (multiplexed over the shell's single WS). */
  eventSubs: Set<string>;
}

/** `localStorage["mini.debug.bridge"] = "1"` (then reload) logs every shell → app message with console.debug: what a window focus change sends to the frames. */
const DEBUG_BRIDGE = (() => { try { return typeof localStorage !== "undefined" && localStorage.getItem("mini.debug.bridge") === "1"; } catch { return false; } })();

const frames = new Map<Window, FrameCtx>();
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
const pending = new Map<string, { ctx: FrameCtx; resolve: (r: { output?: unknown; error?: { code?: string; message?: string } }) => void; timer: ReturnType<typeof setTimeout> }>();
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

function handle(ctx: FrameCtx, ev: RawEvent) {
  const msg = parseAppMessage(ev, ctx.win, ctx.hostOrigin);
  if (!msg) return;
  if (msg.type === "commandResult") {
    const p = pending.get(msg.re);
    if (p && p.ctx === ctx) {
      clearTimeout(p.timer);
      pending.delete(msg.re);
      p.resolve({ output: msg.output, error: msg.error });
    }
    return;
  }
  for (const t of taps) { try { t(ctx, msg); } catch (e) { console.error("[mini] bridge tap failed", e); } }
  const c = central.get(msg.type);
  try { if (c) c(ctx, msg); else ctx.handler(msg); } catch (e) { console.error("[mini] bridge handler failed", e); }
}

if (typeof window !== "undefined") window.addEventListener("message", onMessage);

export function registerFrame(ctx: Omit<FrameCtx, "ready" | "readyWaiters" | "eventSubs">): { ctx: FrameCtx; unregister: () => void } {
  const full: FrameCtx = { ...ctx, ready: false, readyWaiters: [], eventSubs: new Set() };
  frames.set(ctx.win, full);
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
      if (frames.get(ctx.win) === full) frames.delete(ctx.win);
      late.delete(ctx.win);
      for (const [id, p] of pending) if (p.ctx === full) { clearTimeout(p.timer); pending.delete(id); p.resolve({ error: { code: "internal", message: "The view was closed." } }); }
    },
  };
}

/** Messages to an app. The iframe origin is opaque (sandbox without same-origin), so the target origin must be "*". */
export function post(ctx: FrameCtx, msg: { type: string; [k: string]: unknown }) {
  if (DEBUG_BRIDGE) console.debug(`[mini:bridge] -> ${ctx.itemId} ${msg.type}${msg.type === "visibility" ? ` ${String(msg.visible)}` : ""}${msg.type === "lifecycle" ? ` ${String(msg.state)}` : ""}`);
  try { ctx.win.postMessage({ mini: 1, ...msg }, "*"); } catch { /* frame gone */ }
}

/** Called each time a frame's document got its `init` (every new document, a reload too): the layout editor's apply path. */
const readyTaps = new Set<(ctx: FrameCtx) => void>();
export function onFrameReady(fn: (ctx: FrameCtx) => void): () => void {
  readyTaps.add(fn);
  return () => { readyTaps.delete(fn); };
}

export function markReady(ctx: FrameCtx) {
  ctx.ready = true;
  const w = ctx.readyWaiters.splice(0);
  w.forEach((f) => f());
  for (const t of readyTaps) { try { t(ctx); } catch (e) { console.error("[mini] frame ready tap failed", e); } }
}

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

/** Forward a host event from the shell's single WebSocket to every subscribed, authorised app frame. */
export function forwardHostEvent(ev: MiniEvent) {
  let redacted: MiniEvent | null = null;
  for (const c of frames.values()) {
    if (!c.ready || (!c.eventSubs.has(ev.type) && !c.eventSubs.has("*"))) continue;
    if (!eventVisibleToApp(c.appId, ev)) continue;
    redacted ??= redactForApp(ev);
    post(c, { type: "host.event", event: redacted });
  }
}

export function broadcastEventsStatus(connected: boolean) {
  broadcast({ type: "events.status", connected });
}

/** Every registered frame of this window. */
export const allFrames = (): FrameCtx[] => [...frames.values()];
export const framesOf = (appId: string) => [...frames.values()].filter((c) => c.appId === appId);
export const frameById = (itemId: string) => [...frames.values()].find((c) => c.itemId === itemId);

/** Send a `command` and wait for the app's `commandResult` (matched by `re`). */
export function callFrame(ctx: FrameCtx, name: string, args: unknown, timeoutMs = 30_000, task?: string, meta?: { actor?: unknown; context?: unknown }): Promise<{ output?: unknown; error?: { code?: string; message?: string } }> {
  const id = `c${++seq}_${Date.now().toString(36)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); resolve({ error: { code: "timeout", message: "The app did not answer in time." } }); }, timeoutMs);
    pending.set(id, { ctx, resolve, timer });
    // `task` (the agent run, when there is one), `actor` and `context` travel beside `args` (CONTRACT § 4 "Run context in
    // handlers") so apps can tie a UI action to a run and to who asked.
    post(ctx, { type: "command", name, args, id, ...(task ? { task } : {}), ...(meta?.actor ? { actor: meta.actor } : {}), ...(meta?.context ? { context: meta.context } : {}) });
  });
}
