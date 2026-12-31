// Running a project's command for another app (terminal.task.run.v1 and terminal.task.follow.v1): the pure half. The worker does
// the host calls. A command runs in a session of its own, named after it, so the person can look at it any time; whoever started
// it follows it with a mark: how many commands that session had finished, and how much it had printed, just before.
import { MAX_INPUT_CHARS, MAX_SESSION_ID_CHARS } from "./input";
import { CLEAR_LINE, hasControl, RUN_WAIT, RUN_WAIT_MAX } from "./run";

/** What the host keeps of a session's output (crates/mini-caps/src/pty.rs SCROLLBACK_BYTES): at this much, older output is gone. */
export const SCROLLBACK_MAX = 1024 * 1024;
/** The end of the output that is handed over: a failure's own words are near the end, and more than this is a log. */
export const TASK_OUTPUT_BYTES = 256 * 1024;
/** The end of what a command still running has printed: enough to see where it is, small enough to ask for again. */
export const RUNNING_OUTPUT_BYTES = 4 * 1024;
export { CLEAR_LINE };
const NAME_MAX = 80;

export interface Mark { ended: number; bytes: number }
export const markOf = (m: Mark): string => `${m.ended}:${m.bytes}`;
export function parseMark(raw: string): Mark | null {
  const m = /^(\d{1,12}):(\d{1,12})$/.exec(raw);
  return m && { ended: Number(m[1]), bytes: Number(m[2]) };
}

/** The session's name: the command, cut where a tab would cut it. */
export const taskName = (command: string): string => { const c = command.trim(); return c.length > NAME_MAX ? `${c.slice(0, NAME_MAX - 1)}…` : c; };

/** Whether a session called `name` was opened to run `command`. */
export const madeFor = (name: string | null | undefined, command: string | null): boolean => !!name && command !== null && taskName(command) === name;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const extra = (o: Record<string, unknown>, known: readonly string[]) => { const x = Object.keys(o).filter((k) => !known.includes(k)); return x.length ? `Unknown input: ${x.join(", ")}.` : null; };
const record = (raw: unknown): Record<string, unknown> | null => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);

export function parseTask(raw: unknown, unsaid = 0): Parsed<{ command: string; cwd?: string; sessionId?: string; earlier?: string; onlyThere: boolean; waitSeconds: number }> {
  const o = record(raw);
  if (!o) return { ok: false, error: "Input must be an object with a command." };
  const no = extra(o, ["command", "cwd", "sessionId", "earlier", "onlyThere", "waitSeconds"]);
  if (no) return { ok: false, error: no };
  if (typeof o.command !== "string" || !o.command.trim()) return { ok: false, error: "command must be a non-empty string." };
  if (hasControl(o.command)) return { ok: false, error: "command must be a single line of plain text, without newlines, tabs or control characters." };
  if (o.command.length > MAX_INPUT_CHARS) return { ok: false, error: `command is too long (at most ${MAX_INPUT_CHARS} characters).` };
  if (o.cwd !== undefined && (typeof o.cwd !== "string" || !o.cwd || o.cwd.length > 4096 || hasControl(o.cwd))) return { ok: false, error: "cwd must be a folder's path." };
  if (o.sessionId !== undefined && (typeof o.sessionId !== "string" || o.sessionId.length > MAX_SESSION_ID_CHARS)) return { ok: false, error: "sessionId must be a session id from an earlier terminal.task.run.v1." };
  if (o.earlier !== undefined && (typeof o.earlier !== "string" || !o.earlier.trim() || o.earlier.length > MAX_INPUT_CHARS || !o.sessionId)) return { ok: false, error: "earlier must be the command that session ran, given with its sessionId." };
  if (o.onlyThere !== undefined && typeof o.onlyThere !== "boolean") return { ok: false, error: "onlyThere must be true or false." };
  if (o.onlyThere === true && !o.sessionId) return { ok: false, error: "onlyThere needs the sessionId it is about." };
  if (o.waitSeconds !== undefined && (typeof o.waitSeconds !== "number" || !Number.isFinite(o.waitSeconds))) return { ok: false, error: "waitSeconds must be a number." };
  return { ok: true, value: { waitSeconds: Math.min(RUN_WAIT_MAX, Math.max(0, (o.waitSeconds as number | undefined) ?? unsaid)), onlyThere: o.onlyThere === true, command: o.command.trim(), ...(typeof o.cwd === "string" ? { cwd: o.cwd } : {}), ...(o.sessionId ? { sessionId: o.sessionId as string } : {}), ...(o.earlier ? { earlier: o.earlier as string } : {}) } };
}

export function parseFollow(raw: unknown): Parsed<{ sessionId: string; mark: string; waitSeconds: number }> {
  const o = record(raw);
  if (!o) return { ok: false, error: "Input must be an object with sessionId and mark." };
  const no = extra(o, ["sessionId", "mark", "waitSeconds"]);
  if (no) return { ok: false, error: no };
  if (typeof o.sessionId !== "string" || !o.sessionId || o.sessionId.length > MAX_SESSION_ID_CHARS) return { ok: false, error: "sessionId must be a session id from terminal.task.run.v1." };
  if (typeof o.mark !== "string") return { ok: false, error: "mark must be the one terminal.task.run.v1 returned." };
  if (o.waitSeconds !== undefined && (typeof o.waitSeconds !== "number" || !Number.isFinite(o.waitSeconds))) return { ok: false, error: "waitSeconds must be a number." };
  return { ok: true, value: { sessionId: o.sessionId, mark: o.mark, waitSeconds: o.waitSeconds === undefined ? RUN_WAIT : Math.min(RUN_WAIT_MAX, Math.max(0, o.waitSeconds as number)) } };
}

/** What is asked of a listed session. */
interface Listed { status?: string; exitCode?: number | null; customName?: string | null; cwd?: string; startCwd?: string; commandRunning?: boolean; shellIntegration?: boolean; agent?: unknown }

/**
 * Whether a run of the command called `name` may go into `s` again: started for it, still in the folder it was started in, and
 * with its shell saying that nothing runs. Without shell integration nobody can tell, so such a session is never taken.
 */
export function reusable(s: Listed & object, name: string): boolean {
  if (s.status !== undefined && s.status !== "running") return false;
  if (s.customName !== name || s.shellIntegration !== true || s.commandRunning !== false || s.agent) return false;
  return !!s.startCwd && s.cwd === s.startCwd;
}

/**
 * The output after the line that started the command, looked for only where `command` is given. `cut`: the text starts somewhere in the
 * middle, so that line may be gone. `lost`: how long the line was that the cut went through, which is left out.
 */
export function afterCommand(text: string, command: string, cut: boolean): { text: string; truncated: boolean; lost: number } {
  const lines = text.replace(/\s+$/, "").split("\n");
  const line = command.endsWith("…") ? command.slice(0, -1) : command;
  if (!cut) return { text: lines.join("\n"), truncated: false, lost: 0 };
  // The typed line ends with the command. What a program prints may name it too ("Re-run npm test with …"), so that counts only without one.
  for (const typed of line ? [(l: string) => l.trimEnd().endsWith(line), (l: string) => l.includes(line)] : [])
    for (let i = lines.length - 1; i >= 0; i--) if (typed(lines[i] ?? "")) return { text: lines.slice(i + 1).join("\n"), truncated: false, lost: 0 };
  return { text: lines.slice(1).join("\n"), truncated: true, lost: lines[0]?.length ?? 0 };
}
