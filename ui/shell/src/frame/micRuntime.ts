// Wires the microphone bridge (state/mic.ts) to the real browser, the host's grants and the app frames.
import { api } from "../api/client";
import { createMicBridge, micAccess, type MicCapture, type MicFrame } from "../state/mic";
import { hooks } from "../state/store";
import { listInputs, openCapture } from "./micCapture";
import { post, type FrameCtx } from "./bridge";

/** Another window of Mini that records for this one while the person talks there (state/glanceBoot.ts). */
let elsewhere: { on(): boolean; open: (deviceId: string) => Promise<MicCapture> } = { on: () => false, open: openCapture };
export function setMicElsewhere(e: typeof elsewhere): void { elsewhere = e; }

export const micBridge = createMicBridge({
  // Asked on every use, so a revoked grant takes effect at once.
  gate: async (appId) => {
    const app = await api.app(appId);
    return micAccess(app, app.grants ?? []);
  },
  open: (deviceId) => (elsewhere.on() ? elsewhere.open(deviceId) : openCapture(deviceId)),
  elsewhere: () => elsewhere.on(),
  devices: listInputs,
  visible: () => document.visibilityState === "visible" || elsewhere.on(),
});
export const micActive = micBridge.active;

const frames = new WeakMap<FrameCtx, MicFrame>();
/** The bridge's handle for a frame: one object per frame, so audio can only go back to who asked. */
export function micFrameOf(ctx: FrameCtx): MicFrame {
  let f = frames.get(ctx);
  if (!f) { f = { appId: ctx.appId, post: (msg) => post(ctx, msg) }; frames.set(ctx, f); }
  return f;
}

// The window went to the background: let go of the microphone (what was said so far is delivered), so nothing listens unseen.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") micBridge.windowHidden(); });

// An app that is stopped, turned off or removed loses the microphone straight away.
hooks.appChanged = (appId, change) => {
  if (change === "stopped" || change === "disabled" || change === "uninstalled") micBridge.releaseApp(appId, "error");
};
