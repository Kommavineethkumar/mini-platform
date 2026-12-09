// Labs: Shades (app setting `labsShades`, off by default; Settings › Labs). After a design post, "50 shades of composer":
// one message box that changes shape with what is going on, instead of status, requests and tools living elsewhere.
// This file is the pure part: what the live line over the box says, what is said once a request is answered, and the
// shorter words the box shows while a run goes. Nothing here answers a request: a request is still allowed or denied in
// the shell's review, exactly as from the card in the thread (see AskCard.tsx).
import type { RiskClass, Run, Step } from "../core/types";

/** Read like `labsStain`: only `true` turns it on. */
export const shadesOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsShades === true;

/** What the line over the box says while a run goes. */
export type NowLine =
  | { kind: "working"; text: string; since: number; step: number }
  | { kind: "thinking"; text: string; since: number; step: number }
  | { kind: "request"; text: string; what: string; since: number; stepId: string; request?: string; risk?: RiskClass }
  | { kind: "ask"; text: string; since: number; stepId: string };

/** A step's name without the detail after " · " (the same cut the request card makes). */
export const stepName = (s: Pick<Step, "title">): string => (s.title.split(" · ")[0] ?? s.title).trim() || "Working";

const lastWith = (steps: readonly Step[], status: Step["status"]): Step | undefined => {
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (st?.status === status) return st;
  }
  return undefined;
};

/**
 * The live line for a run, or nothing when there is nothing to say (no run, it has ended, or it holds for a reason the
 * box already shows: paused, taken over, or at its token budget).
 */
export function nowLine(run: Run | undefined): NowLine | undefined {
  if (!run || (run.status !== "running" && run.status !== "waiting")) return undefined;
  if (run.paused || run.takenOver || run.pause) return undefined;
  const steps = run.steps ?? [];
  const waiting = lastWith(steps, "waiting");
  if (waiting) {
    if (waiting.virtual === "ask") {
      const prompt = waiting.ask?.prompt?.replace(/\s+/g, " ").trim();
      return { kind: "ask", text: prompt ? `Asks you: ${prompt}` : "The agent asked you something", since: waiting.startedAt, stepId: waiting.id };
    }
    const what = stepName(waiting).replace(/^./, (x) => x.toLowerCase());
    return { kind: "request", text: `Allow ${what}?`, what, since: waiting.startedAt, stepId: waiting.id, request: waiting.request, ...(waiting.risk ? { risk: waiting.risk } : {}) };
  }
  const going = lastWith(steps, "running");
  if (going && going.kind !== "model") return { kind: "working", text: stepName(going), since: going.startedAt, step: steps.length };
  const last = steps[steps.length - 1];
  const since = going?.startedAt ?? last?.endedAt ?? run.startedAt;
  return { kind: "thinking", text: "Thinking", since, step: steps.length };
}

/** "4s", "1m 05s": how long the line has been saying what it says. Never negative (a clock that went back reads 0s). */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/**
 * What the box says for a few seconds once a request or question it showed is no longer waiting, from the step as it
 * now stands. A step that went on running or finished was allowed (or answered); one that stopped with the run was not
 * answered at all. Undefined: the step is still waiting, so there is nothing to say yet.
 */
export function afterword(step: Step | undefined, ask = false): string | undefined {
  if (!step || step.status === "waiting") return undefined;
  const name = stepName(step);
  if (step.status === "stopped") return `Not answered, the run stopped: ${name}`;
  if (ask) return step.status === "denied" ? "Skipped the question" : "Answered";
  if (step.status === "denied") return `Denied: ${name}`;
  return `Allowed: ${name}`;
}

/** The box's shorter words while a run goes; the full hint about Alt+Enter moves to the box's title. */
export function runningPlaceholder(followUp: "queue" | "steer"): string {
  return followUp === "steer" ? "Steer the run" : "Queue a follow-up";
}

/** Find a step in a run by id (the afterword reads the step that was waiting). */
export function stepById(run: Run | undefined, id: string | undefined): Step | undefined {
  if (!run || !id) return undefined;
  return (run.steps ?? []).find((s) => s.id === id);
}

// ---------------------------------------------------------------- dictation

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
export interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
export type RecognitionCtor = new () => Recognition;

/** The device's speech recognition (the same Web Speech API the Voice app falls back to), or null where there is none. */
export function recognitionCtor(win: unknown = typeof window === "undefined" ? undefined : window): RecognitionCtor | null {
  const w = win as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null;
}

/** Why dictation stopped, in words, for a code the recognizer gave. */
export function dictationError(code: string): string {
  switch (code) {
    case "not-allowed": case "service-not-allowed": return "Dictation needs the microphone. Allow it for Mini in System Settings › Privacy & Security › Microphone.";
    case "audio-capture": return "No microphone was found.";
    case "network": return "Dictation could not reach its speech service.";
    case "no-speech": return "No speech was heard.";
    default: return "Dictation stopped.";
  }
}

/** The text to show while dictating: what was in the box when dictation started, then the words heard so far. */
export function withDictation(base: string, heard: string): string {
  const h = heard.trim();
  if (!h) return base;
  if (!base) return h;
  return /\s$/.test(base) ? `${base}${h}` : `${base} ${h}`;
}
