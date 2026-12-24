// The `voice.session` interface (docs/INTEGRATION.md, CONTRACT § 3.11): what the Voice app tells whoever shows a voice session (the
// Island app, its own view), and the calls they may make back. Version 1.0.0. Fields are only ever added; a reader ignores what it
// does not know and fills what is missing, so a newer Voice works with an older Island and the other way round.
import { isRecord } from "./protocol";

export const VOICE_SESSION_LINK = "voice.session";
export const VOICE_SESSION_VERSION = "1.0.0";
/** What an Island can count on from Voice 1.x. Optional features are added to Voice's `features` and asked for in `consume`. */
export const VOICE_SESSION_FEATURES = ["level-signal", "controls", "history", "calls", "messages"] as const;

export type VoicePhase = "off" | "starting" | "ready" | "listening" | "thinking" | "answering" | "error";
export type VoiceFace = VoicePhase | "muted";
const PHASES: readonly string[] = ["off", "starting", "ready", "listening", "thinking", "answering", "error"];

export interface VoiceSessionState {
  v: 1;
  /** Counts sessions; a change means a new one started. */
  n: number;
  phase: VoicePhase;
  /** The phase, or `muted` while the session is open with the microphone off. */
  face: VoiceFace;
  muted: boolean;
  /** `hold`: letting go sends. `toggle`: keeps listening. */
  mode: "hold" | "toggle" | null;
  engine: "server" | "browser" | null;
  /** Words as they are heard / what was asked / what Mini says back. */
  interim: string;
  heard: string;
  reply: string;
  replyKind: "confirm" | "reply" | null;
  agent: string | null;
  /** `steps` (VOI-05, optional): what the person does themselves to fix it, in order (at most 6, each up to 160 characters). */
  error: { kind: string; message: string; steps?: string[] } | null;
  /** Mini is talking. */
  speaking: boolean;
  /** Listening, and the person has begun to speak. An older Voice never sets it. */
  hearing: boolean;
  /** The words for the face, from Voice (one place decides the wording): a small label, the text, whether it is placeholder, one button. */
  status: string;
  text: string;
  soft: boolean;
  action: { id: "retry" | "settings"; label: string } | null;
  muteLabel: "Mute" | "Unmute";
  wake: "listen" | "tap";
  /** Which recogniser is in use, for a "set up" hint. */
  engineLabel: string;
  /** What was asked (`text`) and, once Mini answered, what it said back (`reply`, empty until then). */
  history: { id: string; text: string; at: number; agent: string | null; reply: string }[];
  shortcut: { accelerator: string; supported: boolean; registered: boolean; reason?: string };
  /**
   * When the open session closes for silence (epoch ms), set only during the last stretch before it does (VOI-02), else null. A presenter
   * counts down to it ("Closing in N s") and offers the `keep` call. An older Voice never sets it.
   */
  closesAt: number | null;
  /** The session is a call (feature `calls`): with whom, and since when (epoch ms, 0 while it rings). An older Voice never sets it. */
  call: { title: string; kind: "agent" | "bot" | "chat"; since: number } | null;
  /**
   * A text is being read aloud in Voice's own view: the id that view gave this reading, "" when none is. A view that reads and finds
   * another id here stops: a talk with Mini began, somebody asked for quiet, or another view reads. An older Voice never sets it.
   */
  reading: string;
}

export const emptyVoiceSession = (): VoiceSessionState => ({
  v: 1, n: 0, phase: "off", face: "off", muted: false, mode: null, engine: null, interim: "", heard: "", reply: "", replyKind: null, agent: null, error: null,
  speaking: false, hearing: false, status: "", text: "", soft: true, action: null, muteLabel: "Mute", wake: "listen", engineLabel: "", history: [],
  shortcut: { accelerator: "", supported: true, registered: false }, closesAt: null, call: null, reading: "",
});

/** The most of what was heard that is published: all of a long turn when a presenter takes the words (`voice.sayit`), else 400. */
export const HEARD_MAX = 4000;

const str = (v: unknown, max: number, d = "") => (typeof v === "string" ? v.slice(0, max) : d);
const bool = (v: unknown, d = false) => (typeof v === "boolean" ? v : d);

/** Read a published state. Tolerant: unknown fields are dropped, missing or wrong ones become the empty value. Null only for a non-object. */
export function parseVoiceSession(d: unknown): VoiceSessionState | null {
  if (!isRecord(d)) return null;
  const e = emptyVoiceSession();
  const phase = PHASES.includes(d.phase as string) ? (d.phase as VoicePhase) : "off";
  const face = d.face === "muted" || PHASES.includes(d.face as string) ? (d.face as VoiceFace) : phase;
  const act = isRecord(d.action) && (d.action.id === "retry" || d.action.id === "settings") ? { id: d.action.id as "retry" | "settings", label: str(d.action.label, 40) } : null;
  const steps = isRecord(d.error) && Array.isArray(d.error.steps) ? d.error.steps.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 6).map((x) => x.slice(0, 160)) : [];
  const err = isRecord(d.error) ? { kind: str(d.error.kind, 24, "other"), message: str(d.error.message, 400), ...(steps.length ? { steps } : {}) } : null;
  const sc = isRecord(d.shortcut) ? { accelerator: str(d.shortcut.accelerator, 64), supported: bool(d.shortcut.supported, true), registered: bool(d.shortcut.registered), ...(typeof d.shortcut.reason === "string" ? { reason: d.shortcut.reason.slice(0, 200) } : {}) } : e.shortcut;
  return {
    v: 1, n: typeof d.n === "number" && Number.isFinite(d.n) ? d.n : 0, phase, face, muted: bool(d.muted),
    mode: d.mode === "hold" || d.mode === "toggle" ? d.mode : null, engine: d.engine === "server" || d.engine === "browser" ? d.engine : null,
    interim: str(d.interim, 400), heard: str(d.heard, HEARD_MAX), reply: str(d.reply, 800), replyKind: d.replyKind === "confirm" || d.replyKind === "reply" ? d.replyKind : null,
    agent: typeof d.agent === "string" ? d.agent.slice(0, 24) : null, error: err, speaking: bool(d.speaking), hearing: bool(d.hearing),
    status: str(d.status, 40), text: str(d.text, 800), soft: bool(d.soft, true), action: act, muteLabel: d.muteLabel === "Unmute" ? "Unmute" : "Mute",
    wake: d.wake === "tap" ? "tap" : "listen", engineLabel: str(d.engineLabel, 80),
    history: Array.isArray(d.history) ? d.history.slice(0, 5).filter(isRecord).map((h) => ({ id: str(h.id, 40), text: str(h.text, 200), at: typeof h.at === "number" && Number.isFinite(h.at) ? h.at : 0, agent: typeof h.agent === "string" ? h.agent.slice(0, 24) : null, reply: str(h.reply, 300) })) : [],
    shortcut: sc, closesAt: typeof d.closesAt === "number" && Number.isFinite(d.closesAt) && d.closesAt > 0 ? d.closesAt : null,
    call: isRecord(d.call) && (d.call.kind === "agent" || d.call.kind === "bot" || d.call.kind === "chat") ? { title: str(d.call.title, 60), kind: d.call.kind, since: typeof d.call.since === "number" && Number.isFinite(d.call.since) && d.call.since > 0 ? d.call.since : 0 } : null,
    reading: str(d.reading, 40),
  };
}

/** The calls a consumer may make with `link.call`. Voice answers `{ok:true}` (or, for `say`, `{spoken, reason?}`). */
/** `start` may carry `{call: {id, title, kind: "bot" | "chat"}}` to call that bot or chat, or `{call: {}}` for the main Agent (feature `calls`). `{message: ...}`, named the same way, leaves a voice message instead (feature `messages`). */
/** `keep`: the person wants the open session to stay (the "Keep listening" of the closing countdown); it starts the silence clock again. */
export const VOICE_CALLS = ["start", "press", "release", "orb", "done", "mute", "retry", "end", "stopSpeaking", "say", "keep"] as const;
export type VoiceCall = (typeof VOICE_CALLS)[number];
export const isVoiceCall = (v: unknown): v is VoiceCall => typeof v === "string" && (VOICE_CALLS as readonly string[]).includes(v);

/** Keep a state inside the link's 8 KB cap: long texts are cut, the history thinned. */
export function fitVoiceSession(s: VoiceSessionState, maxChars = 7000): VoiceSessionState {
  let cur = s;
  const len = (x: VoiceSessionState) => JSON.stringify(x).length;
  if (len(cur) <= maxChars) return cur;
  cur = { ...cur, history: cur.history.slice(0, 2).map((h) => ({ ...h, text: h.text.slice(0, 80), reply: h.reply.slice(0, 120) })) };
  if (len(cur) <= maxChars) return cur;
  return { ...cur, history: [], reply: cur.reply.slice(0, 300), text: cur.text.slice(0, 300), interim: cur.interim.slice(-200), heard: cur.heard.slice(0, 200) };
}

/** Whole seconds left before a session with `closesAt` closes for silence (never below 0), or null when it is not closing. */
export function closingSeconds(closesAt: number | null, now: number): number | null {
  if (closesAt === null || !Number.isFinite(closesAt)) return null;
  return Math.max(0, Math.ceil((closesAt - now) / 1000));
}
