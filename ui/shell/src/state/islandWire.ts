// Runtime wiring of the island's moving parts to the real shell: the link broker (state/islandLink.ts) to the app frames, the activity
// registry (state/islandActivities.ts) to host events. Kept apart from the pure modules so those run under plain vitest.
import { effect, signal, untracked } from "@preact/signals";
import { parseLinkMessage } from "@mini/sdk/link";
import type { BrokerApp, BrokerFrame } from "./islandLink";
import { LinkBroker } from "./islandLink";
import { activityState, forgetApp, receiveActivity, sweepNow } from "./islandActivities";
import { ISLAND_ID } from "./island";
import { apps, eventTaps } from "./store";
import { callFrame, frameById, framesOf, post, type FrameCtx } from "../frame/bridge";

/** What the shell's built-in presenter can do; the Island app advertises its own list. */
export const BUILTIN_PRESENTER = { link: "island.activities", version: "1.0.0", features: ["actions", "compact", "expanded"] };

const toFrame = (ctx: FrameCtx): BrokerFrame => ({
  frameId: ctx.itemId,
  appId: ctx.appId,
  post: (m) => post(ctx, m as { type: string }),
  command: (name, args, ms) => callFrame(ctx, name, args, ms),
});

const raf = (fn: () => void) => {
  // A hidden window never paints: do not wait for it for long.
  let done = false;
  const run = () => { if (!done) { done = true; fn(); } };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  setTimeout(run, 50);
};

export const broker = new LinkBroker({
  now: () => Date.now(),
  apps: (): BrokerApp[] => apps.value.map((a) => ({ id: a.id, version: a.version, enabled: a.enabled, provides: a.manifest.provides, consumes: a.manifest.consumes })),
  frame: (id) => { const c = frameById(id); return c ? toFrame(c) : undefined; },
  schedule: raf,
  after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
}, { builtins: [BUILTIN_PRESENTER] });

/** Who presents the activities right now: the Island app once it has said hello and keeps pinging, else the shell itself. */
export const presenter = signal<"app" | "builtin">("builtin");
broker.onChange = () => { presenter.value = broker.provider("island.activities")?.appId === ISLAND_ID ? "app" : "builtin"; };

const ctxCache = new WeakMap<Window, FrameCtx>();
function ctxOf(source: MessageEventSource | null): FrameCtx | undefined {
  if (!source) return undefined;
  const hit = ctxCache.get(source as Window);
  if (hit && frameById(hit.itemId) === hit) return hit;
  for (const a of apps.value) for (const c of framesOf(a.id)) if (c.win === source) { ctxCache.set(source as Window, c); return c; }
  return undefined;
}

/** The shell's own `message` listener for `link.*` (the bridge drops types it does not know). Only frames the shell mounted are heard. */
export function onLinkMessage(ev: MessageEvent) {
  const d = ev.data as { mini?: number; type?: unknown } | null;
  if (!d || d.mini !== 1 || typeof d.type !== "string" || !d.type.startsWith("link.")) return;
  const ctx = ctxOf(ev.source);
  if (!ctx || (ev.origin !== "null" && ev.origin !== ctx.hostOrigin)) return;
  const m = parseLinkMessage(d);
  if (!m) { broker.stats.dropped++; return; }
  switch (m.type) {
    case "link.hello": broker.hello(toFrame(ctx), m); break;
    case "link.bye": broker.bye(ctx.itemId, m.link, m.role); break;
    case "link.ping": broker.ping(ctx.itemId, m.link, m.role); break;
    case "link.publish": broker.publish(ctx.itemId, m); break;
    case "link.call": void broker.call(ctx.itemId, m); break;
  }
}

let wired = false;
/** Idempotent. Called by the host component. */
export function wireIsland() {
  if (wired) return;
  wired = true;
  window.addEventListener("message", onLinkMessage);
  eventTaps.add((ev) => {
    if (ev.type === "island.activity") receiveActivity(ev as unknown as Record<string, unknown>);
    else if (ev.type === "apps.changed" && ev.appId && ["stopped", "disabled", "uninstalled"].includes(String(ev.change))) forgetApp(String(ev.appId));
  });
  // heartbeat and housekeeping: once a second, only while there is something to look after
  setInterval(() => {
    broker.tick();
    if (Object.keys(activityState.value.items).length) sweepNow();
  }, 1000);
  effect(() => { void apps.value; untracked(() => broker.appsChanged()); });
}
