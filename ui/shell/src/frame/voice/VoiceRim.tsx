// The voice rim (flow VOI-01; docs/design/mini-vision/command.html, the "rim and tide" language): while Voice is listening, a thin
// voice-tinted light runs around the inside edge of the window, so the person sees from anywhere on the screen that the microphone is
// taking words. It follows Voice's published session (`voice.session`, read by state/talkPointLive.ts into `voiceLive`), so it is lit
// exactly while Voice listens and not muted, and goes out the moment it stops. Display only: it reads nothing new and sends nothing.
// Reduced motion makes it a still light; forced colours a solid system-colour ring. It stays lit when the window is not focused: the
// design does not dim it, and a microphone that is on should be visible from the app the person moved to. Native pages are drawn by
// the desktop above the shell, so the rim shows around them only where the shell's own chrome is (the same limit as the Ambient rim).
import { voiceLive } from "../../state/talkPointLive";

/** The rim is lit: Voice is listening with the microphone on. */
export const voiceRimLit = (): boolean => voiceLive.value.listening;

export function VoiceRim() {
  if (!voiceRimLit()) return null;
  return <div class="voice-rim" data-testid="voice-rim" aria-hidden="true" />;
}
