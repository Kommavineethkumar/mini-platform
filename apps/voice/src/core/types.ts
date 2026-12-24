import type { Call, CallWith } from "./call";

// Shared shapes for Voice Island. Pure data: nothing here touches the browser, so the logic is testable in plain vitest.

/** What the session is doing. `off`: no session, the island is at rest. `ready`: open and waiting (not recording). */
export type Phase = "off" | "starting" | "ready" | "listening" | "thinking" | "answering" | "error";

/** What the person sees: the phase, or `muted` while the microphone is switched off in an open session. */
export type Face = Exclude<Phase, "off"> | "muted" | "off";

export type ErrorKind = "setup" | "mic_denied" | "mic_grant" | "mic_missing" | "no_speech" | "too_short" | "transcribe" | "send" | "other";
export interface VoiceError {
  kind: ErrorKind;
  message: string;
  /** Exact steps the person takes themselves (VOI-05): Mini has no way to open the system's privacy or sound settings for them. */
  steps?: string[];
}

/** `server`: record, then `model/transcribe`. `browser`: the Web Speech API. */
export type Engine = "server" | "browser";

/** An accelerator string such as `Mod+Shift+Space` or `Ctrl+Alt+Shift+Super+KeyM` (`@mini/sdk/shortcut`). */
export type Shortcut = string;

/** When a session starts: listen at once, or open the island and wait for a tap. */
export type Wake = "listen" | "tap";
/** What happens once Mini has answered: close the island, or listen for a follow-up. */
export type AfterReply = "close" | "listen";

/** `line`: one acknowledgement ("On it.") when the words go to the Agent. `steps`: that, and then a short line for each run step. */
export type Narration = "line" | "steps";

export interface VoiceSettings {
  shortcut: Shortcut;
  wake: Wake;
  afterReply: AfterReply;
  /** Send what was said after 2 s of silence. */
  autoSend: boolean;
  /** Device id from enumerateDevices; "" is the system default. */
  inputDevice: string;
  /** "" automatic, "browser" Web Speech, else a provider id from `model/models`. */
  provider: string;
  /** BCP-47 tag; "" follows the browser. */
  language: string;
  speakReplies: boolean;
  /** "" the browser's voice, else a provider id from `model/models` that speaks through `model/speak`. */
  speakProvider: string;
  /** Browser voice name; "" is the device default. A provider uses the voice it declares. */
  voice: string;
  rate: number;
  /** Say a short line ("On it.") while the agent works. */
  narrate: boolean;
  /** What "Say what it is doing" says: one line when the words go to the Agent, or a short line per run step as well (VOI-04). */
  narration: Narration;
  /** Labs, "Narrate each step" (off): without it `narration` reads as "line" whatever is saved. */
  labsNarrateSteps: boolean;
  /** "Hear my day" is on (Labs). */
  labsMyDay: boolean;
  /** Ignore the room's noise and Mini's own voice when deciding whether you are talking (core/gate.ts). */
  noiseGate: boolean;
  /** Keep the last 5 final transcripts in `voice.recent` for the widget (core/recent.ts). Off deletes them. */
  keepRecent: boolean;
  /** How many of them. */
  keepCount: 5 | 20 | 50;
}

/** `unknown`: sent, but the Agent's runs cannot be listed so nothing can be confirmed. `unconfirmed`: runs can be listed and none started. */
export type AgentStatus = "starting" | "running" | "waiting" | "done" | "stopped" | "error" | "unknown" | "unconfirmed";

export interface Session {
  phase: Phase;
  muted: boolean;
  /** Where the session came from (`button`, `shortcut`, `native`, `home`, `action`). */
  source: string;
  /** `hold`: key or pointer is down (letting go sends). `toggle`: keep listening until Done, silence or a second press. */
  mode: "hold" | "toggle" | null;
  engine: Engine | null;
  /** Live words while listening (Web Speech). */
  interim: string;
  /** The final words once we have them: what was asked. */
  heard: string;
  /** What Mini says back. */
  reply: string;
  replyKind: "confirm" | "reply" | null;
  agent: AgentStatus | null;
  error: VoiceError | null;
  /** The call this session is, or null for an ordinary session (core/call.ts). */
  call: Call | null;
  /** Who the words of this session are kept for as a voice message, or null (core/messages.ts). */
  leaving: CallWith | null;
  /** The words of this session are for a box in Voice's own view, and go nowhere else (core/ownCalls.ts `dictate`). */
  dictating: boolean;
  /** The chat this session goes on in ("Ask more" on a recent request), or "" (core/ownCalls.ts `more`). */
  follow: string;
  /** Bumped on every `open`, so a late callback of a previous session can be told apart. */
  n: number;
}
