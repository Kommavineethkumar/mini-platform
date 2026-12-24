// A project's own hook commands (`.mini/hooks.json`) and what the person said about them.
//
// The file comes with a project, often from someone else, and a command in it runs on the person's computer. So none runs
// until the person has seen the exact commands and pressed Allow (ui/Hooks.tsx). The answer is for that text: when any
// command, or when it runs, changes, Mini asks again. It cannot tell when a script that a command starts has changed.
import { sha256Hex } from "@mini/sdk/sha256";
import type { HookConfig, HookEvent, RunContext } from "./types";

export const HOOK_PROJECTS_KEY = "hook-projects";
const MAX_PROJECTS = 50;
/** Said at the start of a run, and by each step such a command would have checked. */
export const PROJECT_WAITS = "This project has its own checks, which run commands on this computer. They wait for your yes in Automatic checks.";

/** `allow`: they run. `skip`: Mini works without them. `ask`: nobody has said yet, so none runs. */
export type ProjectHookChoice = "allow" | "skip" | "ask";
export interface ProjectCommand { event: HookEvent; pattern?: string; line: string }
export interface ProjectHooks { key: string; hash: string; at: number; name?: string; commands: ProjectCommand[]; choice?: "allow" | "skip" }

/** Characters a command could hide something behind are written out, so what is shown is what runs. */
const visible = (text: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is written out here.
  text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
const word = (w: string) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

export const projectKey = (scope: RunContext | undefined): string => JSON.stringify([scope?.workspace ?? "", scope?.project ?? ""]);

/** The commands a project's hooks would run, as the person reads them, and the identity of that exact set. */
export function projectCommands(config: HookConfig | undefined): { hash: string; commands: ProjectCommand[] } | undefined {
  const commands: ProjectCommand[] = [];
  const exact: unknown[] = [];
  for (const [event, specs] of Object.entries(config?.events ?? {})) for (const spec of specs ?? []) {
    if (spec.handler.kind !== "command") continue;
    const { command, args } = spec.handler;
    exact.push([event, spec.id, spec.actionPattern ?? null, spec.timeoutMs ?? null, command, args ?? null]);
    commands.push({ event: event as HookEvent, ...(spec.actionPattern ? { pattern: visible(spec.actionPattern) } : {}), line: visible([command, ...(args ?? [])].map(word).join(" ")) });
  }
  return commands.length ? { hash: sha256Hex(JSON.stringify(exact)), commands } : undefined;
}

export function readProjectHooks(value: unknown): ProjectHooks[] {
  return Array.isArray(value)
    ? value.filter((e): e is ProjectHooks => !!e && typeof e === "object" && typeof e.key === "string" && typeof e.hash === "string" && typeof e.at === "number" && Array.isArray(e.commands))
    : [];
}

export function choiceFor(stored: unknown, key: string, hash: string): ProjectHookChoice {
  const entry = readProjectHooks(stored).find((e) => e.key === key);
  return entry?.hash === hash && (entry.choice === "allow" || entry.choice === "skip") ? entry.choice : "ask";
}

/** The list with this project's commands waiting for an answer; undefined when they are listed already. */
export function withFound(stored: unknown, found: Omit<ProjectHooks, "choice">): ProjectHooks[] | undefined {
  const list = readProjectHooks(stored);
  if (list.some((e) => e.key === found.key && e.hash === found.hash)) return undefined;
  return [found, ...list.filter((e) => e.key !== found.key)].slice(0, MAX_PROJECTS);
}

/** The list with the person's answer, for the commands they were shown; undefined when the project has others by now. */
export function withChoice(stored: unknown, key: string, hash: string, choice: "allow" | "skip" | undefined): ProjectHooks[] | undefined {
  const list = readProjectHooks(stored);
  if (!list.some((e) => e.key === key && e.hash === hash)) return undefined;
  return list.map((e) => {
    if (e.key !== key) return e;
    const { choice: _was, ...rest } = e;
    return choice ? { ...rest, choice } : rest;
  });
}
