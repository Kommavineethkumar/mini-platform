// What an agent run in a terminal is doing (Labs: Agent status). Pure: no DOM, no SDK calls.
// This is the only place that turns evidence into what is shown, so a guess can never be worded as a fact.
import type { PtySession } from "@mini/sdk";

export type AgentState = "working" | "needs-you" | "done" | "error" | "idle";
/** `reported`: the program said so (OSC 7501). `title`: Mini is guessing from the window title. */
export type AgentEvidence = "reported" | "title";
export type AgentKind = "permission" | "question" | "auth";

export interface AgentView {
  /** `Claude`, `Codex`, or null when the program is not one Mini knows. */
  name: string | null;
  state: AgentState;
  kind?: AgentKind;
  evidence: AgentEvidence;
  /** Said "working" but printed nothing for `QUIET_MS`. */
  quiet: boolean;
  /** Said needs-you, done or error, then the terminal printed more with no new report. */
  stale: boolean;
  msg?: string;
  progress?: number;
  /** When the reported state last changed (ms since the epoch). */
  since?: number;
  /** Whole minutes since the terminal last printed anything; set only for a quiet view. */
  quietMin?: number;
  /** When a working view turns quiet unless the terminal prints again (ms since the epoch); set only while it works and is not quiet. */
  quietAt?: number;
}

/** A working agent animates a spinner, so this long without output means the report is probably out of date. */
export const QUIET_MS = 90_000;
/** Output this long after a report (ms) with no new report means the report is history, not the present. */
export const STALE_GRACE_MS = 5000;
const MSG_MAX = 60;
const TITLE_MAX = 60;

// A closed list. The id is chosen by whatever printed the report and the name becomes an Island card title, so
// showing it as sent would let any printed text raise "Mini needs you" outside Terminal.
const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini", opencode: "OpenCode", grok: "Grok", pi: "pi", kimi: "Kimi" };

export function agentName(app: string | null | undefined): string | null {
  if (typeof app !== "string") return null;
  const id = app.trim().toLowerCase().replace(/-(code|cli)$/, "");
  return Object.hasOwn(NAMES, id) ? NAMES[id] : null;
}

/**
 * A guess from the window title. Two rules only, and neither is documented by a CLI vendor: a braille spinner glyph
 * in front means something is working, and Claude Code titles its window with U+2733 while it waits.
 */
export function fromTitle(title: string | null | undefined): { state: "working" | "idle"; name: string | null } | null {
  if (typeof title !== "string") return null;
  const first = title.codePointAt(0);
  if (first !== undefined && first >= 0x2800 && first <= 0x28ff && title.charAt(1) === " ") return { state: "working", name: null };
  if (title === "✳" || title.startsWith("✳ ")) return { state: "idle", name: "Claude" };
  return null;
}

const STATES: Record<string, AgentState> = { working: "working", blocked: "needs-you", done: "done", error: "error", idle: "idle" };
const KINDS: readonly string[] = ["permission", "question", "auth"];

/**
 * How long to wait (ms) before looking at the sessions again because a working agent may have gone quiet, or null when
 * none can. Nothing arrives when a program stops printing, so "quiet" has to be looked for; the wait is to just past the
 * earliest moment one could be, and never shorter than a second.
 */
export function quietCheckIn(agents: readonly (AgentView | undefined)[], now: number): number | null {
  let first: number | null = null;
  for (const a of agents) if (a && typeof a.quietAt === "number" && (first === null || a.quietAt < first)) first = a.quietAt;
  return first === null ? null : Math.max(1000, first - now + 1);
}

/** The shell is gone: the host said so, or it has an exit code and is not running. */
export const sessionEnded = (s: PtySession): boolean => s.status === "exited" || s.status === "ended" || (s.exitCode !== undefined && s.exitCode !== null && s.status !== "running");

/** What the session's program is doing, or null when nothing says an agent runs there. A report always beats the title. */
export function resolveAgent(s: PtySession, now: number): AgentView | null {
  if (sessionEnded(s)) return null;
  const p: unknown = s.program;
  if (p && typeof p === "object") {
    const r = p as Record<string, unknown>;
    const state = typeof r.state === "string" && Object.hasOwn(STATES, r.state) ? STATES[r.state] : null;
    if (state) {
      const out = typeof s.lastOutputAt === "number" ? s.lastOutputAt : null;
      const at = typeof r.at === "number" ? r.at : null;
      // A program that says the same thing again has not gone quiet about it: what was printed is measured against the
      // last time it said so (`seen`), not against when the state began (`at`, which also dates "waiting since").
      const said = typeof r.seen === "number" && (at === null || r.seen >= at) ? r.seen : at;
      const quiet = state === "working" && out !== null && now - out > QUIET_MS;
      const stale = (state === "needs-you" || state === "done" || state === "error") && out !== null && said !== null && out - said > STALE_GRACE_MS;
      return {
        name: agentName(typeof r.app === "string" ? r.app : null),
        state,
        ...(state === "needs-you" && typeof r.kind === "string" && KINDS.includes(r.kind) ? { kind: r.kind as AgentKind } : {}),
        evidence: "reported",
        quiet,
        stale,
        ...(typeof r.msg === "string" && r.msg ? { msg: r.msg } : {}),
        ...(typeof r.progress === "number" && r.progress >= 0 && r.progress <= 100 ? { progress: Math.round(r.progress) } : {}),
        ...(at !== null ? { since: at } : {}),
        ...(quiet && out !== null ? { quietMin: Math.floor((now - out) / 60_000) } : {}),
        ...(state === "working" && !quiet && out !== null ? { quietAt: out + QUIET_MS } : {}),
      };
    }
  }
  // The shell has shown it is back at a prompt, so whatever the title says is left over.
  if (s.commandRunning === false && typeof s.lastExitCode === "number") return null;
  const guess = fromTitle(typeof s.oscTitle === "string" ? s.oscTitle : null);
  return guess ? { name: guess.name, state: guess.state, evidence: "title", quiet: false, stale: false } : null;
}

const needsWords = (kind: AgentKind | undefined, past: boolean): string => {
  if (kind === "permission") return past ? "it needs your approval" : "needs your approval";
  if (kind === "question") return past ? "it has a question" : "has a question";
  if (kind === "auth") return past ? "it needs you to sign in" : "needs you to sign in";
  return past ? "it needs you" : "needs you";
};

/** The session row's second line. Sentence case, and nothing Mini cannot back: a guess reads "Looks like". */
export function agentLine(a: AgentView): string {
  if (a.evidence === "title") return a.state === "working" ? `Looks like ${a.name ?? "an agent"} is working` : `Looks like ${a.name ?? "an agent"}, idle`;
  const name = a.name ?? "An agent";
  if (a.state === "needs-you") return a.stale ? `${name} · last said ${needsWords(a.kind, true)}` : `${name} · ${needsWords(a.kind, false)}`;
  if (a.state === "done") return a.stale ? `${name} · last said it finished` : `${name} · finished`;
  if (a.state === "error") return a.stale ? `${name} · last said it stopped with an error` : `${name} · stopped with an error`;
  if (a.state === "idle") return `${name} · idle`;
  if (a.quiet) return `${name} · said working, quiet for ${a.quietMin ?? 1} min`;
  return `${name} · working${typeof a.progress === "number" ? ` · ${a.progress}%` : ""}${a.msg ? ` · ${a.msg.slice(0, MSG_MAX)}` : ""}`;
}

/**
 * What to tell the host when an agent starts waiting for you or finishes (`mini.activities.trigger`). Only for a state
 * the program reported itself, only on a change, and only when you were looking elsewhere. An error raises nothing: the
 * dot turns red. The program's own note never leaves Terminal, so neither `data` nor `fallback` carries it.
 */
export function agentAlert(prev: AgentView | undefined, next: AgentView | undefined, title: string, looking: boolean) {
  if (!next || looking || next.evidence !== "reported" || next.stale || prev?.state === next.state) return null;
  const what = next.state === "needs-you" ? ("needs-you" as const) : next.state === "done" && prev?.state === "working" ? ("done" as const) : null;
  if (!what) return null;
  const agent = next.name ?? "An agent";
  const session = title.slice(0, TITLE_MAX);
  const words = what === "done" ? "finished" : needsWords(next.kind, false);
  return {
    name: "agent.attention" as const,
    data: { title: session, agent, what, line: `${words.charAt(0).toUpperCase()}${words.slice(1)}` },
    // An older host has no proactive activities: the single line it can show.
    fallback: { title: `${agent} ${what === "done" ? "finished" : "needs you"}: ${session}`, priority: (what === "done" ? "normal" : "high") as "normal" | "high" },
  };
}
