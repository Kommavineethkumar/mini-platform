// The state machine behind the Voice view. A pure reducer: every transition is an event, illegal ones are ignored,
// so a late callback (a recorder that finishes after Cancel) can never push the UI into a state it has left.
import type { AgentStatus, Engine, HistoryItem, Snapshot, VoiceError } from "./types";

export const LEVEL_BARS = 36;

export const initial = (): Snapshot => ({
  state: "idle",
  mode: null,
  engine: null,
  transcript: "",
  interim: "",
  error: null,
  speaking: null,
  interrupted: false,
  levels: new Array(LEVEL_BARS).fill(0),
  history: [],
});

export type Event =
  | { type: "start"; engine: Engine; mode: "hold" | "toggle" }
  | { type: "toggle" } // a quick press: keep listening, release no longer stops
  | { type: "interim"; text: string }
  | { type: "level"; value: number }
  | { type: "stop" } // recording ended; transcription begins
  | { type: "transcript"; text: string } // we have the words: send them
  | { type: "sent" }
  | { type: "speak"; text: string; kind: "confirm" | "reply" }
  | { type: "spoken" }
  | { type: "fail"; error: VoiceError }
  | { type: "cancel" }
  | { type: "reset" }
  | { type: "history-add"; item: HistoryItem }
  | { type: "history"; id: number; agent: AgentStatus };

const BUSY = new Set(["listening", "transcribing", "sending"]);
const clip = (a: number[], v: number) => [...a.slice(1), Math.max(0, Math.min(1, v))];

export function reduce(s: Snapshot, e: Event): Snapshot {
  switch (e.type) {
    case "start":
      // Starting to talk while Voice is speaking interrupts it (barge-in); while busy it does nothing.
      if (BUSY.has(s.state)) return s;
      return { ...s, state: "listening", mode: e.mode, engine: e.engine, transcript: "", interim: "", error: null, speaking: null, interrupted: s.state === "speaking", levels: initial().levels };
    case "toggle":
      return s.state === "listening" && s.mode === "hold" ? { ...s, mode: "toggle" } : s;
    case "interim":
      return s.state === "listening" ? { ...s, interim: e.text } : s;
    case "level":
      return s.state === "listening" ? { ...s, levels: clip(s.levels, e.value) } : s;
    case "stop":
      return s.state === "listening" ? { ...s, state: "transcribing", mode: null, levels: initial().levels } : s;
    case "transcript":
      // From listening too: Web Speech can finish by itself when the person stops talking.
      return s.state === "transcribing" || s.state === "listening" ? { ...s, state: "sending", mode: null, transcript: e.text, interim: "", levels: initial().levels } : s;
    case "sent":
      return s.state === "sending" ? { ...s, state: "idle" } : s;
    case "speak":
      // Never talk over a recording or a hand-off in progress.
      return s.state === "idle" || s.state === "sending" || s.state === "speaking" || s.state === "error" ? { ...s, state: "speaking", speaking: { text: e.text, kind: e.kind }, error: null } : s;
    case "spoken":
      return s.state === "speaking" ? { ...s, state: "idle", speaking: null } : s;
    case "fail":
      return { ...s, state: "error", mode: null, error: e.error, speaking: null, interim: "", levels: initial().levels };
    case "cancel":
      return s.state === "idle" ? s : { ...s, state: "idle", mode: null, interim: "", speaking: null, error: null, levels: initial().levels };
    case "history-add":
      return { ...s, history: [e.item, ...s.history].slice(0, 5) };
    case "history":
      return { ...s, history: s.history.map((h) => (h.id === e.id ? { ...h, agent: e.agent } : h)) };
    case "reset":
      return s.state === "error" ? { ...s, state: "idle", error: null } : s;
  }
}
