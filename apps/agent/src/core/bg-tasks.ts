import type { AgentPlatform, Run, RunContext, ToolSpec } from "./types";

export type BgState = "running" | "exited" | "killed" | "timed_out" | "lost";
export interface BgTask { taskId: string; runId: string; command: string; state: BgState; outputCursor: number; exitCode?: number; tail: string; notified?: boolean }
export interface BgStatus { state: Exclude<BgState, "lost">; exitCode?: number; startedAt: number; endedAt?: number }
export interface BgRead { data: string; cursor: number; truncatedBefore: boolean }
/** How far a command reaches: the workspace folder only; that and web addresses; or everything the person can. */
export type BgAccess = "closed" | "internet" | "computer";
/** `access` left out reaches everything: that is for a script the person approved word for word, never for the model. */
export interface BgStart { command: string; args?: string[]; cwd?: string; timeoutMs?: number; access?: BgAccess }
const ACCESS: readonly BgAccess[] = ["closed", "internet", "computer"];
/** What the model asked for; the narrowest when it did not say. */
export function bgAccess(input: unknown): BgAccess {
  const a = input && typeof input === "object" && "access" in input ? input.access : undefined;
  if (a === undefined) return "closed";
  const known = ACCESS.find((x) => x === a);
  if (!known) throw new Error(`access must be one of: ${ACCESS.join(", ")}`);
  return known;
}
/** The host.process operation for a start. Each reach has its own, so a yes to one is never a yes to a wider one. */
export function bgOperation({ access, ...input }: BgStart): { op: "startClosed" | "startOnline" | "start"; input: Omit<BgStart, "access"> } {
  return { op: access === "closed" ? "startClosed" : access === "internet" ? "startOnline" : "start", input };
}
export const BG_NAMES = new Set(["bash_background", "task_output", "task_wait", "task_kill"]);
export const BG_SPECS: ToolSpec[] = [
  { name: "bash_background", description: "Start an allow-listed command in the background. Supply executable and arguments separately. It is held in: the workspace folder only (.git and tool settings read-only), no internet, no other programs.", inputSchema: { type: "object", properties: { command: { type: "string", minLength: 1 }, args: { type: "array", items: { type: "string" } }, cwd: { type: "string" }, access: { type: "string", enum: ACCESS, description: "Leave out unless the command needs more, and the person is asked for it: internet adds web addresses (installs); computer lifts every limit (a dev server they open, or a computer that cannot hold commands in)." } }, required: ["command"] } },
  ...["task_output", "task_wait", "task_kill"].map(name => ({ name, description: name === "task_wait" ? "Wait up to 120 seconds for a background task, returning its output tail and state." : name === "task_output" ? "Read new background output and state." : "Kill a background task.", inputSchema: { type: "object", properties: { taskId: { type: "string" }, cursor: { type: "integer", minimum: 0 }, timeoutMs: { type: "integer", minimum: 0, maximum: 120000 } }, required: ["taskId"] } })),
];
function missing(e: unknown): boolean { return !!e && typeof e === "object" && "code" in e && e.code === "not_found"; }
export async function refreshBg(p: AgentPlatform, task: BgTask, cursor = task.outputCursor): Promise<BgRead> {
  if (task.state === "lost") return { data: "", cursor: task.outputCursor, truncatedBefore: false };
  if (!p.bgStatus || !p.bgRead) { task.state = "lost"; return { data: "", cursor: task.outputCursor, truncatedBefore: false }; }
  try {
    const status = await p.bgStatus(task.taskId);
    const output = await p.bgRead(task.taskId, cursor);
    task.state = status.state;
    task.exitCode = status.exitCode;
    task.outputCursor = output.cursor;
    task.tail = (task.tail + output.data).slice(-8000);
    return output;
  } catch (e) { if (!missing(e)) throw e; task.state = "lost"; return { data: "", cursor: task.outputCursor, truncatedBefore: false }; }
}
export async function pollBg(p: AgentPlatform, run: Run): Promise<string[]> {
  const notices: string[] = [];
  for (const task of run.bgTasks ?? []) {
    if (task.state === "running") await refreshBg(p, task);
    if (task.state !== "running" && !task.notified) { task.notified = true; notices.push(`Background task ${task.taskId} (${task.command}): ${task.state}${task.exitCode == null ? "" : ` (exit ${task.exitCode})`}.`); }
  }
  return notices;
}
export async function execBg(p: AgentPlatform, run: Run, name: string, input: unknown, scope?: RunContext, signal?: AbortSignal): Promise<unknown> {
  if (!input || typeof input !== "object") throw new Error("Expected tool arguments");
  if (name === "bash_background") {
    if (!("command" in input) || typeof input.command !== "string" || !input.command) throw new Error("command is required");
    const args = "args" in input ? input.args : undefined;
    const cwd = "cwd" in input ? input.cwd : undefined;
    if (args !== undefined && (!Array.isArray(args) || !args.every((v): v is string => typeof v === "string"))) throw new Error("args must be strings");
    if (cwd !== undefined && typeof cwd !== "string") throw new Error("cwd must be a string");
    if (!p.bgStart) throw new Error("Background processes unavailable");
    const result = await p.bgStart({ command: input.command, args, cwd, access: bgAccess(input) }, scope);
    run.bgTasks ??= [];
    run.bgTasks.push({ ...result, runId: run.id, command: [input.command, ...(args ?? [])].join(" "), state: "running", outputCursor: 0, tail: "" });
    return result;
  }
  const task = "taskId" in input ? run.bgTasks?.find(t => t.taskId === input.taskId) : undefined;
  if (!task) throw new Error("Unknown background task for this run");
  if (name === "task_kill") { if (!p.bgKill) throw new Error("Background processes unavailable"); await p.bgKill(task.taskId); }
  let output = await refreshBg(p, task, "cursor" in input && typeof input.cursor === "number" ? input.cursor : undefined);
  if (name === "task_wait") {
    const ms = "timeoutMs" in input ? input.timeoutMs : 120000;
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0 || ms > 120000) throw new Error("timeoutMs must be between 0 and 120000");
    const until = Date.now() + ms;
    while (task.state === "running" && Date.now() < until && !signal?.aborted) {
      await new Promise(resolve => setTimeout(resolve, Math.min(100, until - Date.now())));
      output = await refreshBg(p, task);
    }
  }
  return { ...output, ...(name === "task_wait" ? { data: task.tail } : {}), state: task.state, exitCode: task.exitCode };
}
