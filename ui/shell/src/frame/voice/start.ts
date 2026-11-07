// Starting a voice session from the shell: the island's Voice button, the shortcut, a native menu command.
// With Voice Island installed the session runs there; without it these fall back to the old Voice app.
import { apps, launchable, openView, toast } from "../../state/store";
import { voiceIslandApp } from "../../state/island";
import { frameById, post, waitReady } from "../bridge";
import { VOICE_ITEM_ID } from "./hostState";

export type StartSource = "button" | "shortcut" | "native" | "home";

/** The old push-to-talk Voice app (`dev.mini.voice`), when installed. */
export const oldVoiceApp = () => launchable.value.find((a) => a.id.split(".").pop() === "voice") ?? null;
/** True when something can answer the Voice button / shortcut. */
export const voiceAvailable = () => !!voiceIslandApp(apps.value) || !!oldVoiceApp();

function fallback() {
  const old = oldVoiceApp();
  if (old) openView({ appId: old.id });
  else toast("Voice is not installed. Install Voice Island from the Library.", { icon: "warn" });
}

/** Run `go` on the island's frame once it can hear us; fall back to the old Voice app if it never comes up. */
function toIsland(go: (ctx: NonNullable<ReturnType<typeof frameById>>) => void) {
  if (!voiceIslandApp(apps.value)) return fallback();
  const ctx = frameById(VOICE_ITEM_ID);
  if (!ctx) return fallback();
  if (ctx.ready) return go(ctx);
  void waitReady(ctx, 4000).then((ok) => { if (ok) go(ctx); else fallback(); });
}

/** Start a session (button, menu): the app begins listening. Pressing again while it listens ends the recording. */
export function startVoice(source: StartSource) {
  toIsland((ctx) => post(ctx, { type: "command", name: "voice.start", args: { source } }));
}
/** Shortcut key went down / up: hold to talk, tap to keep listening (the app tells them apart). */
export function pressVoice(source: StartSource) {
  if (!voiceIslandApp(apps.value)) return fallback();
  toIsland((ctx) => post(ctx, { type: "command", name: "voice.press", args: { source } }));
}
export function releaseVoice() {
  const ctx = frameById(VOICE_ITEM_ID);
  if (ctx?.ready) post(ctx, { type: "command", name: "voice.release", args: {} });
}
