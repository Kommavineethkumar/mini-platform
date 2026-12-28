// Runtime wiring of the island's moving parts to the real shell: the link broker (state/islandLink.ts) to the app frames, the activity
// registry (state/islandActivities.ts) to host events. Kept apart from the pure modules so those run under plain vitest.
import { effect, signal, untracked } from "@preact/signals";
import type { BrokerApp, BrokerFrame } from "./islandLink";
import { heartbeat, LinkBroker } from "./islandLink";
import { api } from "../api/client";
import { CLOSED_KEY } from "./islandKept";
import { activityState, catchUp, closedElsewhere, forgetApp, receiveActivity, shellActivities, sweepEnded, sweepNow } from "./islandActivities";
import { ISLAND_ID } from "./island";
import { ISLAND_HINT_KEY, islandSwitch, switchNotice } from "./islandChoice";
import { openAdd } from "./addOpen";
import { apps, eventTaps, navigate, toast } from "./store";
import { callFrame, frameById, handleCentrally, post, type FrameCtx } from "../frame/bridge";
import type { AppMessage } from "./bridgeMsg";
import { wireTalkPoint } from "./talkPointLive";
import { wireSayIt } from "./sayItStore";
import { wireReminderTimers } from "./reminderTimers";
import { wireStopwatch } from "./stopwatch";
import { wireHanded } from "./handed";
import { wireTheyFinished } from "./theyFinished";
import { wireWithYou } from "./withYou";

/** Whose "entry" the presenter opens for the page with everything in progress (`ISLAND_PLACE` in @mini/sdk/island). */
const PLACE_OWNER = "core.progress";
/** The same for adding something to an app made in Builder (`ISLAND_ADD`). */
const ADD_OWNER = "core.add";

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

/** `link.*` messages from app frames, validated by the shell's one dispatcher (frame/bridge.ts, state/bridgeMsg.ts). */
export function onLinkMessage(ctx: FrameCtx, m: Extract<AppMessage, { type: `link.${string}` }>) {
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
  for (const t of ["link.hello", "link.bye", "link.ping", "link.publish", "link.call"] as const) handleCentrally(t, onLinkMessage);
  eventTaps.add((ev) => {
    if (ev.type === "island.activity") receiveActivity(ev as unknown as Record<string, unknown>);
    // The stream is open (the first time, or again), or events were lost: what is up now comes from the host. `hello` is sent once the
    // host listens for this window, so nothing falls between the two.
    else if (ev.type === "hello" || ev.type === "events.lagged" || ev.type === "island.ended") void catchUp(api.liveActivities);
    else if (ev.type === "apps.changed" && ev.appId && ["stopped", "disabled", "uninstalled"].includes(String(ev.change))) forgetApp(String(ev.appId));
  });
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === CLOSED_KEY) closedElsewhere(e.newValue); });
  // The stream may have said hello before anyone here listened.
  void catchUp(api.liveActivities);
  shellActivities.set(PLACE_OWNER, () => navigate("progress"));
  shellActivities.set(ADD_OWNER, () => { openAdd(); });
  // What ended goes in its time in any case; heartbeat and housekeeping are once a second, and rest while the window is hidden. Shown
  // again they begin a second later, not at once (state/visibleInterval.ts): the app frames were asleep too, and say they are there first.
  // Each has its usual time for that (`awake`), since its next word may be a few seconds away.
  sweepEnded();
  let beat: ReturnType<typeof setInterval> | undefined;
  const sweep = heartbeat(broker);
  const rest = () => {
    clearInterval(beat);
    if (typeof document !== "undefined" && document.hidden) return;
    broker.awake();
    beat = setInterval(() => {
      sweep(Date.now());
      const items = activityState.peek().items;
      for (const _ in items) { sweepNow(); break; }
    }, 1000);
  };
  rest();
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", rest);
  effect(() => { void apps.value; untracked(() => broker.appsChanged()); });
  watchIslandSwitch();
  wireTalkPoint(broker); // Talk and point (Labs): follows Voice's session to know when it listens
  wireReminderTimers(); // A reminder that is close counts down in the band
  wireStopwatch(); // The stopwatch counts up in it
  wireHanded(); // What a teammate handed over waits in the band
  wireTheyFinished(); // What the person handed over is done
  wireWithYou(); // Who follows this person, with one press to go on alone
  wireSayIt(broker); // Say it, see it (Labs): follows Voice's session for the command bar's spoken mode
}

/**
 * Tell the person what happened when the Island app is installed, removed, enabled or disabled: the band switches by itself (IslandHost
 * mounts or drops the app's frame as soon as the apps list changes), this adds the first-use hint and the way back.
 * Armed by the host's `apps.changed` event for the Island app, so a plain page load never toasts.
 */
function watchIslandSwitch() {
  let armed: { prev: typeof apps.value; timer: ReturnType<typeof setTimeout> } | null = null;
  eventTaps.add((ev) => {
    if (ev.type !== "apps.changed" || ev.appId !== ISLAND_ID || armed) return;
    armed = { prev: apps.value, timer: setTimeout(() => { armed = null; }, 6000) };
  });
  effect(() => {
    const now = apps.value;
    if (!armed || now === armed.prev) return;
    const sw = islandSwitch(armed.prev, now);
    clearTimeout(armed.timer);
    armed = null;
    let seen = true;
    try { seen = localStorage.getItem(ISLAND_HINT_KEY) === "1"; if (sw === "to-island") localStorage.setItem(ISLAND_HINT_KEY, "1"); } catch { /* private mode: show it every time */ seen = false; }
    const text = switchNotice(sw, seen);
    if (text) untracked(() => toast(text, { icon: "check" }));
  });
}
