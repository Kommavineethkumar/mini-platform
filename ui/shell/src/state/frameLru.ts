// Frame lifecycle policy (CONTRACT § 5, "Frame lifecycle").
//
// App frames are never re-created for a layout change. A view that leaves the layout without the person closing
// it (replaced by another app, a column dropped by a layout change, a workspace switch) is *parked*: its iframe
// stays alive, hidden. At most `limit` parked frames are kept (least recently used first out), except views
// whose manifest says `keepAlive: true`. A parked frame can be reused in its context and install generation.
import type { Context } from "@mini/types";
import type { ShellApp } from "../api/client";
import type { FrameCtx } from "../frame/bridge";
import type { ViewItem } from "./layout";

export const DEFAULT_KEEP_ALIVE = 6;
export const MAX_KEEP_ALIVE = 24;
/** Hard cap on parked `keepAlive: true` frames so 100+ installed apps cannot pin unbounded iframes in RAM. */
export const MAX_PINNED_KEEP_ALIVE = 8;
/** How long an app has to save after `lifecycle {state:"discarding"}` before its frame goes. */
export const DISCARD_GRACE_MS = 300;

/** A missing handler identifies the old Editor. A timeout or a failed handler is never an acknowledgement. */
export function checkpointDecision(reply: { output?: unknown; handled?: true; error?: { code?: string } }): "drop" | "legacy" | "keep" {
  if (reply.error?.code === "not_found" && !reply.handled) return "legacy";
  if (reply.error || !reply.output || typeof reply.output !== "object") return "keep";
  return "saved" in reply.output && reply.output.saved === true ? "drop" : "keep";
}

export interface Parked {
  item: ViewItem;
  /** When the frame was last on screen (or parked), ms. */
  lastActive: number;
  /** App install & workspace context when the frame was parked (keeps warm across workspace switches). */
  app?: ShellApp;
  context?: Context;
}

export function frameIdentity(context: Context | undefined, app: ShellApp): string {
  return JSON.stringify([
    context?.account || "", context?.org || "", context?.workspace || "", context?.project || "",
    app.id, app.version, app.scope?.kind, app.scope?.id || "", app.sha256, app.installedAt,
  ]);
}

/** The identity of the iframe document, independent of the layout item that currently uses its id. */
export const frameIdentities = new WeakMap<FrameCtx, string>();

// The store supplies the active binding check for every caller of the frame lifecycle's reuse hook.
let canReuse: (item: ViewItem) => boolean = () => true;
export function setFrameReuseCheck(check: (item: ViewItem) => boolean): void { canReuse = check; }

/** App views (not core pages) in `prev` that are not in `next` (by id). */
export function removedItems(prev: readonly ViewItem[], next: readonly ViewItem[], core = "core"): ViewItem[] {
  const ids = new Set(next.map((i) => i.id));
  return prev.filter((i) => i.appId !== core && !ids.has(i.id));
}

/**
 * The parked list after a layout change: views that left are parked (unless the person closed them), views that
 * came back are taken out. Most recent last.
 */
export function park(
  parked: readonly Parked[],
  left: readonly ViewItem[],
  inLayout: ReadonlySet<string>,
  closedByUser: ReadonlySet<string>,
  now: number,
  meta?: (item: ViewItem) => { app?: ShellApp; context?: Context } | undefined,
): Parked[] {
  const kept = parked.filter((p) => !inLayout.has(p.item.id) && !closedByUser.has(p.item.id));
  const known = new Set(kept.map((p) => p.item.id));
  for (const it of left) {
    if (!closedByUser.has(it.id) && !known.has(it.id)) {
      const m = meta?.(it);
      kept.push({ item: it, lastActive: now, ...(m?.app ? { app: m.app } : {}), ...(m?.context ? { context: m.context } : {}) });
      known.add(it.id);
    }
  }
  return kept;
}

/**
 * Which parked frames to discard: everything beyond the `limit` most recently used, never a keep-alive view and
 * never one already being discarded. Returns ids, least recently used first.
 */
export function planDiscard(parked: readonly Parked[], limit: number, keepAlive: (item: ViewItem) => boolean, discarding: ReadonlySet<string> = new Set()): string[] {
  const n = clampLimit(limit);
  const candidates = parked
    .filter((p) => !discarding.has(p.item.id) && !keepAlive(p.item))
    .sort((a, b) => b.lastActive - a.lastActive); // most recent first
  const pinned = parked
    .filter((p) => !discarding.has(p.item.id) && keepAlive(p.item))
    .sort((a, b) => b.lastActive - a.lastActive);
  return [
    ...candidates.slice(n).reverse().map((p) => p.item.id),
    ...pinned.slice(MAX_PINNED_KEEP_ALIVE).reverse().map((p) => p.item.id),
  ];
}

/** A parked frame showing the same app view that can take a new open: `want` when it is one, else the most recently used. */
export function reusable(parked: readonly Parked[], appId: string, viewId: string, discarding: ReadonlySet<string> = new Set(), want?: string): string | undefined {
  let best: Parked | undefined;
  for (const p of parked) {
    if (p.item.appId !== appId || p.item.viewId !== viewId || discarding.has(p.item.id) || !canReuse(p.item)) continue;
    if (p.item.id === want) return want;
    if (!best || p.lastActive >= best.lastActive) best = p;
  }
  return best?.item.id;
}

/** `core.frames.keepAlive` → a sane number (0 keeps nothing hidden alive; negative or garbage → default). */
export function clampLimit(v: unknown): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return DEFAULT_KEEP_ALIVE;
  return Math.min(MAX_KEEP_ALIVE, Math.floor(n));
}

/** Mark a parked frame as just used (it was on screen). */
export function touch(parked: readonly Parked[], id: string, now: number): Parked[] {
  return parked.map((p) => (p.item.id === id ? { ...p, lastActive: now } : p));
}
