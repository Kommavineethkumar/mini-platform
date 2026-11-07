// Shared shapes for Voice. Pure data: nothing here touches the browser, so the core logic is testable in plain vitest.

export type VoiceState = "idle" | "listening" | "transcribing" | "sending" | "speaking" | "error";

/** Why we are in the `error` state. `setup` is not a failure: no speech engine exists yet (see providers.ts). */
export type ErrorKind = "setup" | "mic_denied" | "mic_missing" | "no_speech" | "too_short" | "transcribe" | "send" | "other";

export interface VoiceError { kind: ErrorKind; message: string }

/** `server`: record, then `model/transcribe`. `browser`: the Web Speech API. */
export type Engine = "server" | "browser";

export type PttKey = "Alt+Space" | "Ctrl+Space" | "Space" | "F9";
export const PTT_KEYS: PttKey[] = ["Alt+Space", "Ctrl+Space", "Space", "F9"];

export interface VoiceSettings {
  pttKey: PttKey;
  /** Device id from enumerateDevices; "" is the system default. */
  inputDevice: string;
  /** "" automatic, "browser" Web Speech, else a provider id from `model/models`. */
  provider: string;
  /** BCP-47 tag; "" follows the browser. */
  language: string;
  speakReplies: boolean;
  /** Voice name; "" is the device default. */
  voice: string;
  rate: number;
}

/** `unknown`: sent, but the Agent's runs cannot be listed so nothing can be confirmed. `unconfirmed`: runs can be listed and none started. */
export type AgentStatus = "starting" | "running" | "waiting" | "done" | "stopped" | "error" | "unknown" | "unconfirmed";

export interface HistoryItem {
  id: number;
  text: string;
  at: number;
  /** What happened to it. */
  agent: AgentStatus;
}

export interface Snapshot {
  state: VoiceState;
  /** How the current recording was started: `hold` (key or pointer down) or `toggle` (tap). */
  mode: "hold" | "toggle" | null;
  engine: Engine | null;
  /** Live words while listening (Web Speech), or the final words once we have them. */
  transcript: string;
  interim: string;
  error: VoiceError | null;
  /** Text being spoken, with who asked for it. */
  speaking: { text: string; kind: "confirm" | "reply" } | null;
  /** True when listening started while Voice was still talking (barge-in). */
  interrupted: boolean;
  /** Most recent input levels, 0..1, oldest first, for the meter. */
  levels: number[];
  history: HistoryItem[];
}
