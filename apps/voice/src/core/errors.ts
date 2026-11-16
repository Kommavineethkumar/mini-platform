// Plain-words errors. Everything shown to a person goes through here.
import type { VoiceError } from "./types";

const code = (e: unknown) => (e as { code?: string })?.code;
const msg = (e: unknown) => (e as { message?: string })?.message ?? String(e);

export const SETUP: VoiceError = { kind: "setup", message: "Set up a voice model in Settings › Models. Add an OpenAI provider, or a local Whisper server that speaks the OpenAI API." };

/** A failed `model/transcribe` call. */
export function explainTranscribe(e: unknown): VoiceError {
  switch (code(e)) {
    case "not_found": return SETUP;
    case "capability_not_granted":
    case "capability_not_declared": return { kind: "transcribe", message: "Voice Island is not allowed to use your speech model. Allow its Model permission in Settings › Permissions." };
    case "upstream_error": return { kind: "transcribe", message: `The speech provider could not transcribe that: ${msg(e)}` };
    case "invalid_input": return { kind: "transcribe", message: msg(e) };
    case "timeout": return { kind: "transcribe", message: "The speech provider took too long. Try a shorter message." };
    case "network_error": return { kind: "transcribe", message: "Can't reach Mini right now. Is it still running?" };
    case "request_denied": return { kind: "transcribe", message: "Sending your voice to the speech provider was not allowed." };
    case "request_expired": return { kind: "transcribe", message: "Nobody answered the approval request in time." };
    default: return { kind: "transcribe", message: msg(e) || "Something went wrong while transcribing." };
  }
}

export const MIC_GRANT: VoiceError = { kind: "mic_grant", message: "Voice is not allowed to use your microphone yet. Allow it, then talk." };

/** A failed getUserMedia / MediaRecorder start. */
export function explainMic(e: unknown): VoiceError {
  const name = (e as { name?: string })?.name;
  // The shell refuses an app that has no microphone grant with its own words: that is fixed in the Library, not in System Settings.
  if (/have not allowed this app|did not ask to use the microphone/i.test(msg(e))) return MIC_GRANT;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return { kind: "mic_denied", message: "Mini can't use the microphone. Allow it in your system's privacy settings (on a Mac: System Settings › Privacy & Security › Microphone), then try again." };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") {
    return { kind: "mic_missing", message: "No microphone found. Plug one in, or pick another input device in Voice Island's settings." };
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return { kind: "mic_missing", message: "The microphone is busy in another app. Close it there and try again." };
  }
  if (name === "unsupported") return { kind: "mic_denied", message: "This window can't record audio, so Voice Island can't hear you here." };
  return { kind: "other", message: `Could not start the microphone: ${msg(e)}` };
}

/** Web Speech API `error` event codes. */
export function explainWebSpeech(errorCode: string): VoiceError {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed": return explainMic({ name: "NotAllowedError" });
    case "audio-capture": return explainMic({ name: "NotFoundError" });
    case "no-speech": return { kind: "no_speech", message: "I didn't hear anything. Check that the right microphone is selected, then try again." };
    case "network": return { kind: "transcribe", message: "Browser speech recognition needs an internet connection and could not reach its service. Set up a voice model in Settings › Models to transcribe locally or with your own provider." };
    default: return { kind: "transcribe", message: `Browser speech recognition stopped: ${errorCode}.` };
  }
}

export const NO_SPEECH: VoiceError = { kind: "no_speech", message: "I didn't catch anything. Check that the right microphone is selected, then try again." };
export const TOO_SHORT: VoiceError = { kind: "too_short", message: "That was too short. Hold the key a little longer, or tap once to start and tap again to finish." };

/** A failed hand-off to the Agent. */
export const explainSend = (e: unknown): VoiceError => ({ kind: "send", message: `Could not hand that to the Agent: ${msg(e)}` });
