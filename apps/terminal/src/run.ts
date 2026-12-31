// terminal.run.v1: type a command into a session, wait a bounded time for the shell to report it finished, and hand back
// its exit code and the tail of the output. Pure helpers here; the worker does the host calls.
import { MAX_INPUT_CHARS, MAX_SESSION_ID_CHARS } from "./input";

export const RUN_WAIT = 30;
export const RUN_WAIT_MAX = 55;
export const RUN_TAIL_LINES = 200;
export const RUN_TAIL_CHARS = 8_000;

/** True for any control character. Tab too: typed at a prompt it completes a name, so the shell would run another line than the one allowed. */
export const hasControl = (text: string): boolean =>
  [...text].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
/** Ctrl+E, a space, Ctrl+U: the whole line at the prompt goes, wherever the caret is, without a bell on an empty one. */
export const CLEAR_LINE = "\x05 \x15";

/**
 * A shell that says nothing of a line it was given, with no program in front of it, for this long did not run it: bash, zsh and fish tell
 * of no start and no end for a line with a mistake in it, or one that is not complete.
 */
export const UNRUN_MS = 3_000;
export const UNRUN_NOTE = "The shell never said that it ran this line and is waiting again. The line may have a mistake in it, such as a quote that is not closed; output has what the shell said.";
/** Ctrl+C at a prompt: the line goes, with the open quote before it. */
export const DROP_LINE = "\x03";
/** Does the shell ask for the rest of the line (`> `, `dquote> `)? The next command would become a part of this one. */
export const asksForMore = (output: string): boolean => { const lines = output.trimEnd().split("\n"); return lines.length <= 2 && /^(?:[a-z]+ ?)*>$/.test(lines.at(-1)?.trim() ?? ""); };

export type RunResult = { ok: true; value: { sessionId: string; command: string; waitSeconds: number } } | { ok: false; error: string };

export function parseRun(raw: unknown): RunResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "Input must be an object with sessionId and command." };
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => k !== "sessionId" && k !== "command" && k !== "waitSeconds");
  if (extra.length) return { ok: false, error: `Unknown input ${extra.length === 1 ? "property" : "properties"}: ${extra.join(", ")}.` };
  if (typeof o.sessionId !== "string" || !o.sessionId.trim() || o.sessionId.trim().length > MAX_SESSION_ID_CHARS) return { ok: false, error: "sessionId must be a session id from terminal.sessions.v1." };
  if (typeof o.command !== "string" || !o.command.trim()) return { ok: false, error: "command must be a non-empty string." };
  // One command only, typed as text: a newline would start a second command before the first has been seen to finish, and
  // other control bytes (Ctrl-C, Ctrl-D, escape sequences) would act on whatever else the session is doing.
  if (hasControl(o.command)) return { ok: false, error: "command must be a single line of plain text, without newlines, tabs or control characters." };
  if (o.command.length > MAX_INPUT_CHARS) return { ok: false, error: `command is too long (at most ${MAX_INPUT_CHARS} characters).` };
  let waitSeconds = RUN_WAIT;
  if (o.waitSeconds !== undefined) {
    if (typeof o.waitSeconds !== "number" || !Number.isFinite(o.waitSeconds)) return { ok: false, error: "waitSeconds must be a number." };
    waitSeconds = Math.min(RUN_WAIT_MAX, Math.max(1, Math.floor(o.waitSeconds)));
  }
  return { ok: true, value: { sessionId: o.sessionId.trim(), command: o.command, waitSeconds } };
}

/** The last lines of the output, bounded in lines and characters. */
export function runTail(text: string, maxLines = RUN_TAIL_LINES, maxChars = RUN_TAIL_CHARS): { text: string; truncated: boolean } {
  const lines = text.replace(/\s+$/, "").split("\n");
  let out = lines.slice(-maxLines).join("\n");
  let truncated = lines.length > maxLines;
  if (out.length > maxChars) {
    out = out.slice(out.length - maxChars);
    if ((out.charCodeAt(0) & 0xfc00) === 0xdc00) out = out.slice(1); // the cut fell inside a surrogate pair: drop the lone half
    truncated = true;
  }
  return { text: out, truncated };
}
