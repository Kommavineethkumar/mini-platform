// Runtime side of the app bridge (CONTRACT § 5): a registry of live app iframes and one global `message` listener.
// Validation lives in state/bridgeMsg.ts (pure, tested); this file only routes validated messages.
import { parseAppMessage, type AppMessage } from "../state/bridgeMsg";

export interface FrameCtx {
  itemId: string;
  appId: string;
  win: Window;
  hostOrigin: string;
  /** True once the app said `hello` and got `init`. */
  ready: boolean;
  /** Called for every validated message except `commandResult` (handled here). */
  handler: (msg: AppMessage) => void;
  readyWaiters: (() => void)[];
}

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
let listening = false;
let seq = 0;

function onMessage(ev: MessageEvent) {
  const ctx = ev.source ? frames.get(ev.source as Window) : undefined;
  if (!ctx) return; // not one of our iframes: ignore
  const msg = parseAppMessage({ data: ev.data, source: ev.source, origin: ev.origin }, ctx.win, ctx.hostOrigin);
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

export function registerFrame(ctx: Omit<FrameCtx, "ready" | "readyWaiters">): { ctx: FrameCtx; unregister: () => void } {
  if (!listening) { window.addEventListener("message", onMessage); listening = true; }
  const full: FrameCtx = { ...ctx, ready: false, readyWaiters: [] };
  frames.set(ctx.win, full);
  return {
    ctx: full,
    unregister() {
      frames.delete(ctx.win);
      for (const [id, p] of pending) if (p.ctx === full) { clearTimeout(p.timer); pending.delete(id); p.resolve({ error: { code: "internal", message: "The view was closed." } }); }
    },
  };
}

/** Messages to an app. The iframe origin is opaque (sandbox without same-origin), so the target origin must be "*". */
export function post(ctx: FrameCtx, msg: { type: string; [k: string]: unknown }) {
  try { ctx.win.postMessage({ mini: 1, ...msg }, "*"); } catch { /* frame gone */ }
}

export function markReady(ctx: FrameCtx) {
  ctx.ready = true;
  const w = ctx.readyWaiters.splice(0);
  w.forEach((f) => f());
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
