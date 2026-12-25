// Starting a voice session from the shell: the island's Voice button, the shortcut, a native menu command.
// The Voice app's session frame answers; with only the retired Voice Island app installed it answers instead; with neither, the Voice
// app's own view is opened when there is one.
import { apps, launchable, openView, toast } from "../../state/store";
import { voiceCommandApp, voiceSessionApp } from "../../state/island";
import { frameById, post, waitReady, type FrameCtx } from "../bridge";
import { ISLAND_ITEM_ID, SESSION_ITEM_ID } from "./hostState";
import { bringVoiceFrames, voiceFramesDue } from "./afterPage";

export type StartSource = "button" | "shortcut" | "native" | "home";

/** The Voice app, when installed (its own view is the fallback when the session frame is not up). */
export const voiceApp = () => launchable.value.find((a) => a.id === "dev.mini.voice" || a.id.split(".").pop() === "voice") ?? null;
/** True when something can answer the Voice button / shortcut. */
export const voiceAvailable = () => !!voiceCommandApp(apps.value) || !!voiceApp();

/** The frame that holds the voice session now. */
export function voiceFrame(): FrameCtx | undefined {
  if (voiceSessionApp(apps.value)) return frameById(SESSION_ITEM_ID);
  if (voiceCommandApp(apps.value)) return frameById(ISLAND_ITEM_ID);
  return undefined;
}

function fallback() {
  const v = voiceApp();
  if (v) openView({ appId: v.id });
  else toast("Voice is not installed. Install Voice from the Library.", { icon: "warn" });
}

/** Run `go` on the session frame once it can hear us; open the Voice app's own view if it never comes up. */
function toSession(go: (ctx: FrameCtx) => void) {
  if (!voiceCommandApp(apps.value)) return fallback();
  const ctx = voiceFrame();
  if (ctx?.ready) return go(ctx);
  void sessionFrame().then((c) => { if (c) go(c); else fallback(); });
}
/** The session frame once it is ready. Asked for before the page on screen was ready, it loads now instead of after it. */
async function sessionFrame(): Promise<FrameCtx | null> {
  const loading = !voiceFramesDue.peek();
  bringVoiceFrames();
  for (let i = 0; loading && !voiceFrame() && i < 20; i++) await new Promise((r) => setTimeout(r, 50));
  const ctx = voiceFrame();
  return ctx && (await waitReady(ctx, 4000)) ? ctx : null;
}

/** Start a session (button, menu): the app begins listening. Pressing again while it listens ends the recording. */
export function startVoice(source: StartSource) {
  toSession((ctx) => post(ctx, { type: "command", name: "voice.start", args: { source } }));
}
/** Shortcut key went down / up: hold to talk, tap to keep listening (the app tells them apart). */
export function pressVoice(source: StartSource) {
  toSession((ctx) => post(ctx, { type: "command", name: "voice.press", args: { source } }));
}
export function releaseVoice() {
  const ctx = voiceFrame();
  if (ctx?.ready) post(ctx, { type: "command", name: "voice.release", args: {} });
}
/** End / mute the session from the keyboard (⌘. and ⇧⌘M) without going through the island. */
export function voiceCommand(name: "voice.end" | "voice.mute") {
  const ctx = voiceFrame();
  if (ctx?.ready) post(ctx, { type: "command", name, args: {} });
}
