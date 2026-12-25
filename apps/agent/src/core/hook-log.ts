// What the hooks did, newest first, for the person to read (ui/Hooks.tsx). Pure; hook-config.ts and the store do the I/O.
// It keeps which check acted, on which kind of step and when, never what the step carried: no path, message or command.
import { looksSecret } from "./memory/safety";
import type { HookEvent } from "./types";

export const HOOK_LOG_KEY = "hook-log";
/** The most entries kept; the oldest go first. */
export const HOOK_LOG_MAX = 100;
const MAX_TEXT = 200;

/**
 * `asked`: the person was asked first. `stopped`: the step did not go ahead. `checked`: the agent was sent back to look again.
 * `changed`: the step's input was rewritten. `added`: words were added for the agent. `ran`: a command ran and had nothing to
 * say. `failed`: it broke or took too long. `paused`: it failed too often, so this task goes on without it. `followed`: the agent
 * said one of the person's rules changed what it did.
 */
export type HookOutcome = "asked" | "stopped" | "checked" | "changed" | "added" | "ran" | "failed" | "paused" | "followed";
const OUTCOMES = new Set<string>(["asked", "stopped", "checked", "changed", "added", "ran", "failed", "paused", "followed"]);

export interface HookLogEntry {
  id: string;
  at: number;
  /** The hook's own id, and its name when it is one of the ready-made ones. */
  hook: string;
  ready?: string;
  /** One of the person's own rules (person-rules.ts); `hook` is then its id too. Its words are looked up, never kept here. */
  rule?: true;
  source: "user" | "project";
  event: HookEvent;
  outcome: HookOutcome;
  action?: string;
  text?: string;
  /** How many times in a row a command of one run looked and had nothing to say. */
  times?: number;
  conversationId?: string;
  runId?: string;
}

export function readHookLog(value: unknown): HookLogEntry[] {
  return Array.isArray(value)
    ? value.filter((e): e is HookLogEntry => !!e && typeof e === "object" && typeof e.id === "string" && typeof e.at === "number" && typeof e.hook === "string" && OUTCOMES.has(e.outcome)).slice(0, HOOK_LOG_MAX)
    : [];
}

/** A hook's words as the log may keep them: one short line, and nothing at all when it looks like a secret. */
export function logText(text: string | undefined): string | undefined {
  const line = text?.replace(/\s+/g, " ").trim();
  if (!line || looksSecret(line)) return undefined;
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
}

/** The log with `entry` first. A command that looks at every step is one row per run, so it never pushes the rest out. */
export function withEntry(log: unknown, entry: HookLogEntry): HookLogEntry[] {
  const had = readHookLog(log);
  const same = (e: HookLogEntry) => entry.outcome === "ran" && e.outcome === "ran" && !!e.runId && e.runId === entry.runId && e.hook === entry.hook && e.source === entry.source && e.event === entry.event;
  const before = had.find(same);
  return [before ? { ...entry, times: (before.times ?? 1) + 1 } : entry, ...had.filter((e) => e !== before)].slice(0, HOOK_LOG_MAX);
}

/** The log without a deleted chat's entries; undefined when it had none (nothing to write). */
export function withoutChat(log: unknown, conversationId: string): HookLogEntry[] | undefined {
  const had = readHookLog(log);
  const kept = had.filter((e) => e.conversationId !== conversationId);
  return kept.length === had.length ? undefined : kept;
}

/** The log without what the checks did in one run; undefined when it had none. */
export function withoutRun(log: unknown, runId: string): HookLogEntry[] | undefined {
  const had = readHookLog(log);
  const kept = had.filter((e) => e.runId !== runId);
  return kept.length === had.length ? undefined : kept;
}
