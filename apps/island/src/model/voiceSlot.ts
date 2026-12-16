// The one Voice button beside Done, the same in the bar and on the stage: a Voice action (like "Open settings") wins, then
// Keep listening while the session is closing for silence, then Mute while a session is on. Nothing when Voice is off.
import type { VoiceFace } from "@mini/sdk/voice-session";

export type VoiceSlot = "action" | "keep" | "mute" | null;

export function voiceSlot(o: { action: boolean; closing: boolean; face: VoiceFace }): VoiceSlot {
  if (o.action) return "action";
  if (o.closing) return "keep";
  return o.face === "off" ? null : "mute";
}
