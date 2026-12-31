// Labs: Shades (app setting `labsShades`, off by default; Settings › Labs). After a design post, "50 shades of composer":
// one message box that changes shape with what is going on, instead of status, requests and tools living elsewhere.
// This file is the pure part: what the live line over the box says, what is said once a request is answered, and the
// shorter words the box shows while a run goes. Nothing here answers a request: a request is still allowed or denied in
// the shell's review, exactly as from the card in the thread (see AskCard.tsx).
import { platformKind, type PlatformKind } from "@mini/kit";
import { numbersMasked } from "../core/stain-number";
import { failureLine } from "../core/run-failure";
import type { RiskClass, Run, Step } from "../core/types";
import { haltedWhy } from "./halted";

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
      // Round two hundred and fifty-four: the agent's question with a card or routing number masked, as its card shows it.
      const prompt = numbersMasked(waiting.ask?.prompt?.replace(/\s+/g, " ").trim() ?? "");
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
  if (step.status === "denied") return `Not allowed: ${name}`;
  return `Allowed: ${name}`;
}

/** The box's shorter words while a run goes; the full hint about Alt+Enter moves to the box's title. `ask`: the setting
 *  asks Steer now or Queue for next when the message is sent (flow AGT-04). */
export function runningPlaceholder(followUp: "ask" | "queue" | "steer"): string {
  return followUp === "steer" ? "Steer the run" : followUp === "queue" ? "Queue a follow-up" : "Message while it works";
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

/** Where this system keeps the microphone switch, in its own words. */
const microphonePlace = (p: PlatformKind): string =>
  p === "windows" ? "Settings › Privacy & security › Microphone" : p === "linux" ? "your system's privacy settings" : "System Settings › Privacy & Security › Microphone";

/** Why dictation stopped, in words, for a code the recognizer gave. */
export function dictationError(code: string, p: PlatformKind = platformKind()): string {
  switch (code) {
    case "not-allowed": case "service-not-allowed": return `Dictation needs the microphone. Allow it for Mini in ${microphonePlace(p)}.`;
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

/**
 * The key that starts and stops dictation in the message box. Not Mod+Shift+U: GTK and IBus take that on Linux to type a
 * Unicode code point, so it never reached the app there. J is free for the system, the shell, the Browser and text editing on
 * every platform, so one chord does for all three.
 */
export const DICTATE_CHORD = "Mod+Shift+J";

/** `withDictation` for tidied words: a mark or a line break joins straight on ("Fix" and ", then" give "Fix, then"), and a line break said last stays. */
export function joinDictation(base: string, tidied: string): string {
  const joined = /^[,.?!\n]/.test(tidied) ? base.replace(/[ \t]+$/, "") + tidied.trimEnd() : withDictation(base, tidied);
  return joined + (/\n+$/.exec(tidied)?.[0] ?? "");
}

/** The microphone is offered where the device has speech recognition and the Look's Dictation (or the Shades lab) asks for it. */
export function dictationOffered(look: { dictation: string }, shades: boolean, ctor: unknown): boolean {
  return !!ctor && (shades || look.dictation === "on");
}

/** What the box says under it when listening ended without the person stopping it (nothing when they did). */
export function dictationEndNote(heard: boolean, byPerson: boolean): string | undefined {
  if (byPerson) return undefined;
  return heard ? "Stopped listening. Press the microphone to carry on." : "Nothing heard. Press the microphone to try again.";
}

const SPOKEN = /\b(comma|question\s+mark|exclamation\s+(?:mark|point)|full\s+stop|new\s+line|new\s+paragraph)\b(?!-)/gi;
const MARK: Record<string, string> = { comma: ",", "question mark": "?", "exclamation mark": "!", "exclamation point": "!", "full stop": ".", "new line": "\n", "new paragraph": "\n\n" };
/** A spoken mark is a word when it follows one of these ("a comma", "the question mark", "extra new line"). */
const TALKED_ABOUT = new Set(["the", "a", "an", "this", "that", "each", "every", "no", "extra", "missing", "trailing", "leading", "serial", "oxford", "word", "literal"]);
const lastWord = (t: string) => /([\p{L}\p{N}']+)[^\p{L}\p{N}']*$/u.exec(t)?.[1]?.toLowerCase() ?? "";
const ABBREVIATION = /(?:^|\s)(?:(?:[a-z]\.)+[a-z]|vs|etc|mr|mrs|ms|dr|prof|st)$/i;

/**
 * What the device heard, with the marks a person spoke and with capitals. Pure and English only: another language comes
 * back as heard. `before` is the text already in the box (never changed; it says whether a sentence just ended). Said
 * again on its own output it gives the same text, so it can be run on every update from the raw words.
 */
export function tidyDictation(heard: string, before: string, lang: string): string {
  if (!/^en/i.test(lang)) return heard;
  let out = "";
  let at = 0;
  for (const m of heard.matchAll(SPOKEN)) {
    const start = m.index ?? 0;
    const so_far = out + heard.slice(at, start);
    const prev = lastWord(so_far.trim() ? so_far : before + so_far);
    if (TALKED_ABOUT.has(prev)) continue;
    const mark = MARK[(m[1] ?? "").toLowerCase().replace(/\s+/g, " ")] ?? "";
    out = so_far.replace(/[ \t]+$/, "");
    // The device often puts a mark of its own where one was spoken: the spoken one replaces it.
    if (!mark.startsWith("\n")) out = out.replace(/[,.?!]$/, "");
    out += mark;
    at = start + m[0].length;
    // A mark the device put right after the spoken one ("comma," or "full stop.") is the same mark, not a second one.
    if (/[,.?!]/.test(heard[at] ?? "")) at++;
    while (heard[at] === " " || heard[at] === "\t") at++;
    if (!mark.startsWith("\n") && at < heard.length) out += " ";
  }
  out += heard.slice(at);
  if (/(?:^|[.?!\n])[ \t]*$/.test(before)) out = out.replace(/^(\s*)(\p{Ll})/u, (_, w: string, l: string) => w + l.toUpperCase());
  out = out.replace(/([.?!]\s+|\n\s*)(\p{Ll})/gu, (all, gap: string, l: string, offset: number) =>
    ABBREVIATION.test(out.slice(0, offset)) ? all : gap + l.toUpperCase());
  return out.replace(/(^|[\s(])i(?=$|[\s,?!;:)]|\.(?:\s|$)|'(?:m|ll|ve|d)\b)/g, "$1I");
}

// ---------------------------------------------------------------- how a run ended, and its crew

/** What the box says once a run has ended: a run that failed or was stopped stays until you dismiss it or send again;
 *  one that finished is said for a moment. `stopped` is your own stop, which is no fault: it carries no warning. */
export type EndLine =
  | { kind: "failed" | "stopped"; runId: string; text: string; retry: boolean }
  | { kind: "limit"; runId: string; text: string }
  | { kind: "done"; runId: string; text: string };

const ENDED: ReadonlySet<Run["status"]> = new Set(["done", "stopped", "interrupted", "error"]);

/** Requests you allowed during a run: a step that waited on a request (not a question) and then went on. */
export function allowedCount(run: Pick<Run, "steps">): number {
  return (run.steps ?? []).filter((st) => !!st.request && st.virtual !== "ask" && (st.status === "ok" || st.status === "running")).length;
}

const oneLine = (s: string, max = 160): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Whether you ended this run: Stop in a view, or your stop point. A run with no view (`worker`) records the same reason when
 *  its time runs out or another device takes it over, so that one is yours only when you pressed Stop on it here (`asked`). */
export function youStopped(run: Pick<Run, "id" | "status" | "reason" | "origin">, asked?: string): boolean {
  return run.status === "stopped" && (run.reason === "stop_point" || (run.reason === "stopped" && (run.origin === "ui" || run.id === asked)));
}

/** The line for an ended run, or nothing while it still goes (or for a sub-agent's own run, which its lead reports). `asked`: the run you pressed Stop on here. */
export function endLine(run: Run | undefined, asked?: string): EndLine | undefined {
  if (!run || !ENDED.has(run.status) || run.parentRunId) return undefined;
  const retry = !!run.prompt?.trim();
  if (run.status === "error") {
    const why = run.error?.trim();
    return { kind: "failed", runId: run.id, text: why ? `The run failed: ${oneLine(failureLine(why))}` : "The run failed", retry };
  }
  if (run.status === "stopped") {
    if (youStopped(run, asked)) return { kind: "stopped", runId: run.id, text: run.reason === "stop_point" ? "You ended the run at your stop point" : "You stopped the run", retry };
    return { kind: "failed", runId: run.id, text: run.reason && run.reason !== "stopped" ? haltedWhy(run).replace(/\.$/, "") : "The run was stopped before it finished", retry };
  }
  if (run.status === "interrupted") return { kind: "failed", runId: run.id, text: "The run was cut off before it finished", retry };
  if (run.reason === "max_steps") return { kind: "limit", runId: run.id, text: `Stopped at its limit of ${run.maxSteps} steps` };
  if (run.reason === "max_tokens") return { kind: "limit", runId: run.id, text: "Ran out of room to finish its answer" };
  const steps = (run.steps ?? []).filter((st) => st.kind !== "model").length;
  const allowed = allowedCount(run);
  const took = run.endedAt && run.endedAt >= run.startedAt ? ` in ${elapsed(run.endedAt - run.startedAt)}` : "";
  const parts = [`Done${took}`];
  if (steps) parts.push(`${steps} ${steps === 1 ? "step" : "steps"}`);
  if (allowed) parts.push(`you allowed ${allowed}`);
  return { kind: "done", runId: run.id, text: parts.join(" · ") };
}

/** The chat's latest run, from the thread's items (the box speaks for the turn you just had). */
export function latestRunId(items: readonly { kind: string; runId?: string }[] | undefined): string | undefined {
  if (!items) return undefined;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === "run" && it.runId) return it.runId;
  }
  return undefined;
}

/** One crew member as the box shows it: its place in the crew (which keeps its colour) and where it is. */
export interface CrewDot { index: number; phase: "queued" | "working" | "returned" | "failed" | "stopped"; task: string }
export interface CrewLine { stepId: string; text: string; dots: CrewDot[] }

const PHASE_OF: Record<Run["status"], CrewDot["phase"]> = { waiting: "queued", running: "working", done: "returned", error: "failed", stopped: "stopped", interrupted: "stopped" };

/**
 * While the run's crew (a split across sub-agents) is out: a dot per member and the count in words, the newest split
 * first. Nothing when there is no split under way.
 */
export function crewLine(run: Run | undefined): CrewLine | undefined {
  if (!run || (run.status !== "running" && run.status !== "waiting")) return undefined;
  const steps = run.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    const kids = st?.children ?? [];
    if (!st || !kids.length) continue;
    if (st.status !== "running" && st.status !== "waiting") return undefined;
    const dots = kids.map((k, index) => ({ index, phase: PHASE_OF[k.status] ?? "working", task: oneLine(k.task ?? "", 80) }));
    const n = (p: CrewDot["phase"]) => dots.filter((d) => d.phase === p).length;
    const said = ([["working", "working"], ["queued", "waiting"], ["returned", "returned"], ["failed", "failed"], ["stopped", "stopped"]] as const)
      .filter(([p]) => n(p) > 0).map(([p, w]) => `${n(p)} ${w}`);
    return { stepId: st.id, text: `Helpers: ${said.join(", ")}`, dots };
  }
  return undefined;
}
