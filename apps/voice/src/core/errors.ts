// Plain-words errors. Everything shown to a person goes through here.
import type { VoiceError } from "./types";

const code = (e: unknown) => (e as { code?: string })?.code;
const msg = (e: unknown) => (e as { message?: string })?.message ?? String(e);

const NO_ANSWER = "Mini did not answer. Try again in a moment.";
/** What went wrong, in the words it came with; one that never reached Mini names an address nobody can use, so it is said plainly. */
export const said = (e: unknown): string => (code(e) === "network_error" || /https?:\/\//i.test(msg(e)) ? NO_ANSWER : msg(e) || NO_ANSWER);

export const SETUP: VoiceError = { kind: "setup", message: "Voice needs a speech model to understand you. Add one in Settings › Agent › Models." };

/** What the island's one line says before the provider's own words. The card has it in its title. */
const NOT_READ = "The speech service could not turn that into text: ";
/** A failed `model/transcribe` call. */
export function explainTranscribe(e: unknown): VoiceError {
  if (/has no API key/i.test(msg(e))) return { kind: "transcribe", message: "The speech service has no API key yet. Add one in Settings › Agent › Models." };
  switch (code(e)) {
    case "not_found": return SETUP;
    case "capability_not_granted":
    case "capability_not_declared": return { kind: "transcribe", message: "Voice is not allowed to use your speech model. Allow its Model permission in Library › Installed › Voice." };
    case "upstream_error": return { kind: "transcribe", message: `${NOT_READ}${msg(e)}` };
    case "invalid_input": return { kind: "transcribe", message: msg(e) };
    case "timeout": return { kind: "transcribe", message: "The speech service took too long. Try a shorter message." };
    case "network_error": return { kind: "transcribe", message: "Can't reach Mini right now. Is it still running?" };
    case "request_denied": return { kind: "transcribe", message: "Sending your voice to the speech service was not allowed." };
    case "request_expired": return { kind: "transcribe", message: "Nobody answered the approval request in time." };
    default: return { kind: "transcribe", message: said(e) };
  }
}

const STILL_HEARD = "Voice still has what you said, for 5 minutes, so there is no need to repeat it.";
/** The longest message a presenter is sent (session/provider.ts). */
const MESSAGE_MAX = 400;
/** The error of a recording that could not be read and is still there for Try again (controller.ts RECORDING_WAITS_MS). */
export const stillHeard = (e: VoiceError): VoiceError => {
  const room = MESSAGE_MAX - STILL_HEARD.length - 1;
  return { ...e, message: `${e.message.length > room ? `${e.message.slice(0, room - 1).trimEnd()}…` : e.message} ${STILL_HEARD}` };
};
/** That recording is still there, so Say it again is a choice of its own. */
export const isStillHeard = (e: { message: string }): boolean => e.message.endsWith(STILL_HEARD);

export const MIC_GRANT: VoiceError = { kind: "mic_grant", message: "Voice is not allowed to use your microphone yet. Allow it, then talk." };

/**
 * What it can touch (Labs): the person took Voice's microphone away on Mini's map while it was listening. The shell stops the
 * recording and says so (`mic.error`, NotAllowedError), and tells Voice with `access.changed`. Fixed in the Library, like a
 * missing grant, so it keeps that kind and its Allow Microphone button, which only opens the Library.
 */
export const MIC_TAKEN: VoiceError = { kind: "mic_grant", message: "You took Voice's microphone away, so it stopped listening and kept nothing it heard. Allow it again in the Library to talk." };

/** The shell's words when it stopped a recording because the person revoked the microphone (ui/shell state/mic.ts). */
export const isMicTaken = (e: unknown): boolean => /took the microphone away/i.test(msg(e));

/** The operating system, for words that name its settings. */
export type Os = "mac" | "windows" | "linux" | "other";

/** Which system this window runs on, from what the browser reports. */
export function osOf(platform: string, userAgent = ""): Os {
  const p = `${platform} ${userAgent}`.toLowerCase();
  if (/mac|iphone|ipad/.test(p)) return "mac";
  if (/win/.test(p)) return "windows";
  if (/linux|x11|cros/.test(p)) return "linux";
  return "other";
}

const currentOs = (): Os => {
  const nav = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { userAgentData?: { platform?: string } });
  return nav ? osOf(nav.userAgentData?.platform ?? nav.platform ?? "", nav.userAgent ?? "") : "other";
};

/**
 * VOI-05: where the person allows the microphone, step by step. Mini has no way to open the system's privacy pane (the desktop host opens
 * only web links), so the card says so and lists the exact steps instead of an "Open System Settings" button.
 */
export const NO_DEEP_LINK = "Mini can't open these settings for you.";

/** A settings path never starts a line with its "›". For the screen; the words that are published keep plain spaces. */
export const path = (t: string) => t.replace(/ ›/g, "\u00a0›");

export function micSteps(kind: "denied" | "missing", os: Os): string[] {
  if (kind === "denied") {
    switch (os) {
      case "mac": return ["Open System Settings from the Apple menu.", "Choose Privacy & Security, then Microphone.", "Turn on Mini.", "If macOS asks, quit and reopen Mini.", "Press Try again."];
      case "windows": return ["Open Settings (Windows key + I).", "Choose Privacy & security, then Microphone.", "Turn on Microphone access and Let desktop apps access your microphone.", "Press Try again."];
      case "linux": return ["Open your desktop's Settings.", "Under Privacy (on GNOME: Privacy & Security › Microphone), turn on microphone access.", "Check that the input is not muted in Sound settings.", "Press Try again."];
      default: return ["Open your system's privacy settings.", "Allow Mini to use the microphone.", "Press Try again."];
    }
  }
  const sound = os === "mac" ? "System Settings › Sound › Input" : os === "windows" ? "Settings › System › Sound › Input" : "your system's Sound settings, under Input";
  return ["Plug in a microphone or headset.", `Check that it shows in ${sound} and is not muted.`, "Or pick another input device in Voice's settings.", "Press Try again."];
}

/** A failed getUserMedia / MediaRecorder start. */
export function explainMic(e: unknown, os: Os = currentOs()): VoiceError {
  const name = (e as { name?: string })?.name;
  // The shell refuses an app that has no microphone grant with its own words: that is fixed in the Library, not in System Settings.
  if (isMicTaken(e)) return MIC_TAKEN;
  if (/have not allowed this app|did not ask to use the microphone/i.test(msg(e))) return MIC_GRANT;
  if (name === "NotAllowedError" || name === "SecurityError") {
    const where = os === "mac" ? "System Settings › Privacy & Security › Microphone" : os === "windows" ? "Settings › Privacy & security › Microphone" : "your system's privacy settings";
    return { kind: "mic_denied", message: `Mini can't use the microphone. Allow it in ${where}, then try again. ${NO_DEEP_LINK}`, steps: micSteps("denied", os) };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") {
    return { kind: "mic_missing", message: "No microphone found. Plug one in, or pick another input device in Voice's settings.", steps: micSteps("missing", os) };
  }
  // Mini waited a minute: the system's own question is still open, or was never seen.
  if (/did not answer in time/i.test(msg(e))) return { kind: "mic_missing", message: "The microphone did not open. If your computer asks whether Mini may use it, allow it, then try again." };
  if (name === "NotReadableError" || name === "AbortError") {
    return { kind: "mic_missing", message: "The microphone is busy in another app. Close it there and try again." };
  }
  if (name === "unsupported") return { kind: "mic_denied", message: "This window can't record audio, so Voice can't hear you here." };
  return { kind: "other", message: `Could not start the microphone: ${msg(e)}` };
}

/** Web Speech API `error` event codes. */
export function explainWebSpeech(errorCode: string): VoiceError {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed": return explainMic({ name: "NotAllowedError" });
    case "audio-capture": return explainMic({ name: "NotFoundError" });
    case "no-speech": return { kind: "no_speech", message: "I didn't hear anything. Check that the right microphone is selected, then try again." };
    case "network": return { kind: "transcribe", message: "Browser speech recognition needs an internet connection and could not reach its service. Or add a speech model in Settings › Agent › Models: one on this computer, or your own AI service." };
    default: return { kind: "transcribe", message: `Browser speech recognition stopped: ${errorCode}.` };
  }
}

export const NO_SPEECH: VoiceError = { kind: "no_speech", message: "I didn't catch anything. Check that the right microphone is selected, then try again." };
export const TOO_SHORT: VoiceError = { kind: "too_short", message: "That was too short. Hold the key a little longer, or tap once to start and tap again to finish." };

/** An error as Voice's own card says it: a title of its own, whether it is only a slip (nothing is broken: say it again), and the words. */
export interface ErrorCard { title: string; text: string; slip: boolean }

/** Pure. The island has room for one label ("Needs attention") and the message; the card names what happened and leaves out what its steps say. */
export function errorCard(e: { kind: string; message: string; steps?: readonly string[] }): ErrorCard {
  const steps = !!e.steps?.length;
  switch (e.kind) {
    case "no_speech": return { title: "I didn't catch that", text: "Check that the right microphone is selected, then try again.", slip: true };
    case "too_short": return { title: "That was too short", text: path(e.message.replace(/^That was too short\.\s*/, "")), slip: true };
    case "mic_denied": return { title: "Mini can't use the microphone", text: steps ? `${NO_DEEP_LINK} Here is how to turn it on yourself:` : path(e.message), slip: false };
    case "mic_missing": return steps ? { title: "No microphone found", text: "Mini needs one to hear you. Here is what to check:", slip: false } : { title: "The microphone did not start", text: path(e.message), slip: false };
    case "mic_grant": return { title: "Voice needs your microphone", text: path(e.message), slip: false };
    case "transcribe": return { title: "Your words were not turned into text", text: path(e.message.startsWith(NOT_READ) ? e.message.slice(NOT_READ.length) : e.message), slip: false };
    case "send": return { title: "Your words were not sent", text: path(e.message), slip: false };
    default: return { title: "Needs attention", text: path(e.message), slip: false };
  }
}

/** The Agent has nothing to answer with: the words are fine, and can still become a note, a task or an event. */
export const NO_MODEL: VoiceError = { kind: "send", message: "The Agent has no AI model to answer with yet. Add one in Settings › Agent › Models, or keep your words as something else." };
export const needsModel = (e: { message: string }): boolean => e.message === NO_MODEL.message;
/** A failed hand-off to the Agent. */
export const explainSend = (e: unknown): VoiceError => (/no models? (?:configured|provider)|add a model|no model is set up/i.test(msg(e)) ? NO_MODEL : { kind: "send", message: `Could not hand that to the Agent: ${said(e)}` });
/** Ask more, about a request whose chat was deleted since. */
export const CHAT_GONE: VoiceError = { kind: "send", message: "That chat was deleted in Agent. Send again to ask in a new one." };
/** A voice message that could not be kept. */
export const explainKeep = (e: unknown): VoiceError => ({ kind: "send", message: `Could not keep that message: ${said(e)}` });
