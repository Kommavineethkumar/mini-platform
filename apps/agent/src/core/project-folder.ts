/**
 * A chat's project folder: where a coding agent (Claude Code, Codex, another agent Mini starts) builds, in place of the empty
 * folder it gets otherwise. The person picks it for one chat. The host checks the folder again and sets what the agent may do
 * there (docs/AGENT_HARNESSES.md, "In a project folder"). Pure.
 */
import type { InteractionMode, Mode } from "./types";

/** The name rule of `mini app new` and the Platform app's projects: 3 to 40 lowercase letters, digits and dashes. */
const PROJECT = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;

/** Agents Mini starts are registered under `acp_` ids (`agent_autoreg::model_providers`). `model` is a provider id or a model key. */
export const isCodingAgent = (model: string | undefined): boolean => model?.startsWith("acp_") === true;

/** The folders of the workspace a chat may be given, by name, from what `host.fs list` answered. */
export function projectFoldersFrom(listed: unknown): string[] {
  const entries = typeof listed === "object" && listed ? (listed as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((e: { name?: unknown; kind?: unknown } | null) => (e?.kind === "dir" && typeof e.name === "string" && PROJECT.test(e.name) ? [e.name] : []));
}

/** How long a coding agent may be silent in a project folder: the host ends its turn after 30 minutes of work, and a question to the person can wait 10 more. */
export const PROJECT_SILENCE_MS = 45 * 60_000;

/**
 * How long a coding agent may be silent after it asked the person (`agent_asks`), in any chat: its card waits 10 minutes, and
 * the host gives the turn 3 of its own. Giving up sooner would take the card away while the person reads it.
 */
export const ASKED_SILENCE_MS = 15 * 60_000;

/**
 * What the model call says about the folder, or nothing. A chat that only looks, plans or reviews gives the folder without
 * leave to change files in it, so the agent asks before each change.
 */
export function projectFor(folder: string | undefined, provider: string | undefined, how: { mode: Mode; interaction: InteractionMode }): { folder: string; edit?: boolean } | undefined {
  if (!folder || !isCodingAgent(provider)) return undefined;
  return how.mode !== "read" && how.interaction === "act" ? { folder, edit: true } : { folder };
}
