// `agent.changes` v1 (docs/INTEGRATION.md): putting one file back to how it was before a run of the Agent, from the Editor's review of
// what that run changed. A frame link relayed by the shell: the Agent provides, the Editor consumes.
//
// The Agent keeps the copies and does the writing, by the rules of its own Undo: a file that changed since the run is left alone until
// the person has seen what would be lost. The Editor names the chat, the run and the file as `show.changes` named them (`run`), and
// asks only on the person's press. Nothing of a file crosses the link but the text `before` answers with, and never one of a file that
// may hold passwords or keys.
//
//   link.on("state", check);                                          // something was put back or changed again
//   parseFileBack(await link.call(CHANGES_CHECK, { chat, run, path }));

export const AGENT_CHANGES_LINK = "agent.changes";
export const AGENT_CHANGES_VERSION = "1.0.0";
export const AGENT_CHANGES_RANGE = "^1.0.0";
/** How the file stands now. Changes nothing. */
export const CHANGES_CHECK = "check";
/** Its text from before the run, to compare with. Answers `BeforeText`. */
export const CHANGES_BEFORE = "before";
/** Put it back. With `seen`, also a file that changed since: only while it is still what `before` was asked about. */
export const CHANGES_BACK = "back";
/** Undo that. */
export const CHANGES_AGAIN = "again";
export const CHANGES_LIMITS = { id: 200, path: 4096, seen: 80, say: 300, text: 400_000 } as const;

/** A run of the Agent, by its own ids: opaque to everyone else, and never shown. */
export interface AgentRunRef { chat: string; run: string }
export interface FileAsk extends AgentRunRef { /** As `show.changes` named it. */ path: string; seen?: string }

/**
 * - `there`: as the run left it, so it can go back. `made`: the run made this file, so going back moves it to the Trash.
 * - `back`: it was put back, and that can be undone.
 * - `changed`: something changed it after the run.
 * - `waiting`: a rule makes Mini ask first; the state moves on when it is done.
 * - `no`: it can't be put back from here, with why in `say` when that helps.
 */
export interface FileBack { is: "there" | "back" | "changed" | "waiting" | "no"; made?: true; say?: string }
/** `seen`: which text of the file the person is comparing with, for `back`. */
export type BeforeText = { ok: true; text: string; seen: string } | { ok: false; say: string };
/** `n` counts what was done; `failed` is why the last one that had to wait did not happen. */
export interface AgentChangesState { v: 1; n: number; failed?: { path: string; say: string } }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const id = (v: unknown): string | null => (typeof v === "string" && /^[\x21-\x7e]{1,200}$/.test(v) ? v : null);
const words = (v: unknown): string => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").trim().slice(0, CHANGES_LIMITS.say) : "");

/** The run a hand-off names, or undefined when any of it is malformed. */
export function parseRunRef(v: unknown): AgentRunRef | undefined {
  const r = rec(v), chat = id(r?.chat), run = id(r?.run);
  return chat && run ? { chat, run } : undefined;
}

/** What a consumer asks about, as the provider reads it; null when any of it is malformed. */
export function parseFileAsk(v: unknown): FileAsk | null {
  const r = rec(v), ref = parseRunRef(v), path = r?.path, seen = r?.seen;
  if (!ref || typeof path !== "string" || !path || path.length > CHANGES_LIMITS.path || /\p{Cc}/u.test(path)) return null;
  if (seen !== undefined && !(typeof seen === "string" && seen.length <= CHANGES_LIMITS.seen && /^[\w:-]+$/.test(seen))) return null;
  return { ...ref, path, ...(seen ? { seen } : {}) };
}

const IS = new Set(["there", "back", "changed", "waiting", "no"]);
/** An answer about a file, as the consumer reads it. Never throws: anything else is a `no`. */
export function parseFileBack(v: unknown): FileBack {
  const r = rec(v), say = words(r?.say);
  if (typeof r?.is !== "string" || !IS.has(r.is)) return { is: "no" };
  return { is: r.is as FileBack["is"], ...(r.made === true ? { made: true as const } : {}), ...(say ? { say } : {}) };
}

export function parseBeforeText(v: unknown): BeforeText {
  const r = rec(v);
  if (r?.ok === true && typeof r.text === "string" && r.text.length <= CHANGES_LIMITS.text && typeof r.seen === "string" && r.seen) return { ok: true, text: r.text, seen: r.seen };
  return { ok: false, say: words(r?.say) || "The Agent could not show how it was." };
}

/** Why the last thing that had to wait did not happen, when the state says so of this file. */
export function parseChangesFailed(v: unknown): { path: string; say: string } | undefined {
  const s = rec(v), f = s?.v === 1 ? rec(s.failed) : null, say = words(f?.say);
  return typeof f?.path === "string" && say ? { path: f.path, say } : undefined;
}
