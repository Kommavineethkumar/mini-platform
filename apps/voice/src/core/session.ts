// The state machine behind the island. A pure reducer: every transition is an event, illegal ones are ignored, so a late callback
// (a recording that finishes after Done, a transcript for a session that was closed) can never push the island into a state it left.
import type { CallWith } from "./call";
import type { AgentStatus, Engine, Face, Phase, Session, VoiceError } from "./types";

export const initial = (): Session => ({ phase: "off", muted: false, source: "", mode: null, engine: null, interim: "", heard: "", reply: "", replyKind: null, agent: null, error: null, call: null, leaving: null, dictating: false, follow: "", n: 0 });

export type Event =
  | { type: "open"; source: string; call?: CallWith; leaving?: CallWith; dictating?: true; follow?: string }
  | { type: "picked"; at: number }                        // a call: it stops ringing and the talk begins
  | { type: "ready" }                                     // open, not recording (wake = tap, after an error, after a reply)
  | { type: "listening"; engine: Engine; mode: "hold" | "toggle" }
  | { type: "toggle" }                                    // a quick press: keep listening, letting go no longer sends
  | { type: "interim"; text: string }
  | { type: "stopped" }                                   // recording ended: transcription / hand-off begins
  | { type: "heard"; text: string }                       // we have the words
  | { type: "again" }                                     // Try again, or words the person corrected: straight to work, nothing to hear
  | { type: "answer"; text: string; kind: "confirm" | "reply" }
  | { type: "agent"; status: AgentStatus }
  | { type: "mute" }
  | { type: "unmute" }
  | { type: "fail"; error: VoiceError }
  | { type: "close" };

const OPEN: ReadonlySet<Phase> = new Set(["starting", "ready", "listening", "thinking", "answering", "error"]);
export const isOpen = (s: Session) => OPEN.has(s.phase);

/** What the person sees. Muted is a face, not a phase: the session stays open, the microphone is off. */
export function face(s: Session): Face {
  if (s.phase === "off") return "off";
  if (s.muted && (s.phase === "starting" || s.phase === "ready" || s.phase === "listening")) return "muted";
  return s.phase;
}

export function reduce(s: Session, e: Event): Session {
  switch (e.type) {
    case "open":
      // A session already open is kept (the shortcut pressed twice is not a second session); an error is replaced.
      if (isOpen(s) && s.phase !== "error") return s;
      return { ...initial(), phase: "starting", source: e.source, n: s.n + 1, muted: false, ...(e.call ? { call: { ...e.call, since: 0 } } : {}), ...(e.leaving ? { leaving: e.leaving } : {}), ...(e.dictating ? { dictating: true } : {}), ...(e.follow ? { follow: e.follow } : {}) };
    case "picked":
      return s.call && !s.call.since ? { ...s, call: { ...s.call, since: e.at } } : s;
    case "ready":
      return isOpen(s) ? { ...s, phase: "ready", mode: null, engine: null, interim: "", error: null } : s;
    case "listening":
      // Also from answering / thinking: talking over Mini's reply is a barge-in and starts a fresh turn.
      if (!isOpen(s) || s.muted) return s;
      return { ...s, phase: "listening", mode: e.mode, engine: e.engine, interim: "", heard: "", reply: "", replyKind: null, agent: null, error: null };
    case "toggle":
      return s.phase === "listening" && s.mode === "hold" ? { ...s, mode: "toggle" } : s;
    case "interim":
      return s.phase === "listening" ? { ...s, interim: e.text } : s;
    case "stopped":
      return s.phase === "listening" ? { ...s, phase: "thinking", mode: null } : s;
    case "heard":
      return s.phase === "thinking" || s.phase === "listening" ? { ...s, phase: "thinking", mode: null, heard: e.text, interim: "" } : s;
    case "again":
      return s.phase === "error" || s.phase === "starting" ? { ...s, phase: "thinking", mode: null, interim: "", error: null } : s;
    case "answer":
      return s.phase === "off" || s.phase === "listening" ? s : { ...s, phase: "answering", mode: null, reply: e.text, replyKind: e.kind, error: null, leaving: null };
    case "agent":
      return isOpen(s) ? { ...s, agent: e.status } : s;
    case "mute":
      return isOpen(s) ? { ...s, muted: true, ...(s.phase === "listening" ? { phase: "ready" as const, mode: null, engine: null, interim: "" } : {}) } : s;
    case "unmute":
      return isOpen(s) && s.muted ? { ...s, muted: false } : s;
    case "fail":
      return isOpen(s) ? { ...s, phase: "error", mode: null, engine: null, interim: "", error: e.error } : s;
    case "close":
      return s.phase === "off" ? s : { ...initial(), n: s.n };
  }
}
