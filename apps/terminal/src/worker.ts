// Headless action: list shell sessions straight from the host's PTY registry (no window needed).
import type { PtySession } from "@mini/sdk";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { parseInput, utf8Bytes } from "./input";
import { refusal } from "./refusal";
import { asksForMore, DROP_LINE, parseRun, RUN_WAIT, runTail, UNRUN_MS, UNRUN_NOTE } from "./run";
import { coverText } from "./sendTo";
import { agentSummary } from "./agents";
import { afterCommand, CLEAR_LINE, type Mark, markOf, parseFollow, parseMark, parseTask, reusable, RUNNING_OUTPUT_BYTES, SCROLLBACK_MAX, TASK_OUTPUT_BYTES, taskName } from "./task";
import { sessionsWidget, toView } from "./sessions";
import { sessionsScreen } from "./launcherScreen";
import { WORK_KEY } from "./atwork/key";
import { workList } from "./atwork/list";
import type { LauncherAnswer } from "@mini/types";

/** What terminal.run reads from a session beyond the shared PtySession fields; the host sets these when shell integration is on. */
type RunLook = PtySession & { commandRunning?: boolean; shellIntegration?: boolean; commandsEnded?: number; lastExitCode?: number; commandStartedAt?: number | null };

export type TerminalActions = {
  "terminal.sessions.v1": { input: Record<string, never>; output: { sessions: { id: string; title: string; cwd: string; pid?: number; status: "running" | "ended"; exitCode: number | null; lastExitCode?: number | null; busy?: boolean; agent?: ReturnType<typeof agentSummary> }[] } };
  "terminal.input.v1": { input: { sessionId: string; data: string; appendNewline?: boolean }; output: { ok: boolean; sessionId: string; bytes: number } };
  "terminal.run.v1": { input: { sessionId: string; command: string; waitSeconds?: number }; output: { ok: boolean; sessionId: string; finished: boolean; exitCode: number | null; output: string; truncated: boolean; covered: boolean; shellIntegration: boolean; note?: string } };
  "terminal.task.run.v1": { input: { command: string; cwd?: string; sessionId?: string; earlier?: string; onlyThere?: boolean; waitSeconds?: number }; output: TaskStart & Partial<TaskLook> };
  "terminal.task.follow.v1": { input: { sessionId: string; mark: string; waitSeconds?: number }; output: TaskLook };
  "terminal.session.open.v1": { input: { sessionId: string }; output: { shown: boolean } };
  "terminal.widget.sessions.v1": { input: Record<string, never>; output: ReturnType<typeof sessionsWidget> };
  "terminal.launcher.sessions.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "terminal.steps.ready.v1": { input: Record<string, never>; output: { on: boolean } };
};

/** Where a command was started; or, asked to run only in its own session, that it was not: that one is busy or closed. */
export interface TaskStart { started: boolean; why?: "busy" | "closed"; sessionId: string; mark: string; cwd: string; shellIntegration: boolean; reused: boolean }
/** How one command stands: still `running`, `finished` with its exit code and what it printed, or its session is gone (`closed`). */
export interface TaskLook { state: "running" | "finished" | "closed"; exitCode: number | null; output: string; truncated: boolean; /** Something in `output` looked like a password, token or key, and is not in it. */ covered: boolean; /** Why there is no exit code, where that can be told. */ note?: string }

const listed = async (ctx: Pick<WorkerCtx, "cap">): Promise<RunLook[]> => {
  const r = await ctx.cap<RunLook[] | { sessions?: RunLook[] } | null>("host.pty", "list", {});
  return Array.isArray(r) ? r : r?.sessions ?? [];
};
const pause = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const endedCount = (s: RunLook) => (typeof s.commandsEnded === "number" ? s.commandsEnded : 0);
/** The shell is at its prompt: it says that nothing runs, and the host sees no other program in front of it. */
const atPrompt = (s: RunLook): boolean => s.shellIntegration === true && s.commandRunning === false && s.foreground === null;
/** How much a session has printed so far, as far as the host still keeps it. */
const printed = async (ctx: Pick<WorkerCtx, "cap">, id: string): Promise<number> => {
  const r = await ctx.cap<{ bytes?: unknown } | null>("host.pty", "snapshot", { id, maxBytes: 1 });
  return typeof r?.bytes === "number" ? r.bytes : 0;
};
/** A shell that has just started says it is ready with its first prompt; one with no shell integration never does. */
const READY_MS = 5_000;
/** The shells the host can have tell when a command ends (crates/mini-caps/src/shell_integration.rs). One of them that is not ready yet still will. */
const tells = (s: RunLook): boolean => /(?:^|[/-])(?:zsh|bash|fish)$/.test(String((s as { shell?: unknown }).shell ?? ""));
/** The host says that a shell is over a moment before it has read the last of what was printed. */
const DRAIN_MS = 300;

/** Whether to report coding agents: on unless the person turned recognition off. A host that hands over no settings counts as on. */
const detects = (ctx: { settings?: Record<string, unknown> }) => ctx.settings?.agentDetect !== false;

/** Labs, Sessions by what they are doing: the names Terminal kept, or undefined while the lab is off. A host that can't say has none. */
async function atWork(ctx: Pick<WorkerCtx, "cap"> & { settings?: Record<string, unknown> }): Promise<{ kept: unknown } | undefined> {
  if (ctx.settings?.labsAtWork !== true) return undefined;
  return { kept: (await ctx.cap<{ value?: unknown } | null>("storage.kv", "get", { key: WORK_KEY }).catch(() => null))?.value };
}

/**
 * Whether a command runs in a session now, and how its last one ended, only as far as the shell says: with no shell integration
 * both are left out, so a session that cannot tell is never taken for an idle one. The command's text is not given: it is terminal
 * text, which the host hands to the app that owns the session only (pty.rs), and any app or agent may call this list.
 */
function stands(s: RunLook, ended: boolean): { busy?: boolean; lastExitCode?: number | null } {
  if (ended || (s.shellIntegration !== true && s.commandRunning !== true)) return {};
  return { busy: s.commandRunning === true, lastExitCode: typeof s.lastExitCode === "number" ? s.lastExitCode : null };
}

/**
 * What a session printed since the mark, as far as the host keeps it: about the last `most` bytes of it. It looks further back when that
 * begins inside a line longer than all that comes after it (a progress bar that draws over itself, a page of JSON on one line): a line
 * is never handed over without its start, where the name of a secret stands. So it can be longer than `most`: cover it, then cut it.
 */
async function printedSince(ctx: Pick<WorkerCtx, "cap">, id: string, mark: Mark, most: number, command: string): Promise<{ text: string; truncated: boolean }> {
  const bytes = await printed(ctx, id), full = bytes >= SCROLLBACK_MAX;
  // Once older output is gone the mark only says that at least this much is new. In more than that, the typed line says where it begins.
  const since = Math.max(1, bytes - mark.bytes), all = full ? SCROLLBACK_MAX : since;
  let best: { text: string; truncated: boolean } | undefined;
  for (let size = Math.min(most, all); ; size = Math.min(all, size * 4)) {
    const snap = await ctx.cap<{ text?: unknown } | null>("host.pty", "snapshot", { id, maxBytes: size });
    const old = size > since, got = afterCommand(String(snap?.text ?? ""), old ? command : "", full || size < all);
    // Further back without the typed line may be what an earlier command printed.
    if (!best || !old || !got.truncated) best = { text: got.text, truncated: got.truncated };
    if (size >= all || !got.truncated || (got.text.trim() && got.lost <= got.text.length)) return best;
  }
}

/**
 * What a command printed, for the one who asked: what looks like a password, token or key is covered, as terminal.output.v1 covers it.
 * The Editor gets the words as they are: it shows the person the errors of a run they began there ("Unexpected token: '}'" would
 * read as a secret), in the app beside the terminal that says the same, and covers what goes on from there to a model (failedNow).
 */
const handed = (ctx: Pick<WorkerCtx, "actor">, text: string): { text: string; covered: boolean } => {
  const a = ctx.actor as { kind?: unknown; appId?: unknown } | null | undefined;
  return a?.kind === "app" && a.appId === "dev.mini.editor" ? { text, covered: false } : coverText(text);
};

/** Waits for the first command after `mark` in a session to end, at most `waitSeconds`. `typed`: the session as it was when it was typed, just now. */
async function followed(ctx: Pick<WorkerCtx, "cap" | "actor">, sessionId: string, mark: Mark, waitSeconds: number, typed?: RunLook): Promise<TaskLook> {
  const start = Date.now();
  let ran = false, quiet = start;
  // Covered before it is cut, as in terminal.run.v1.
  const since = async (s: RunLook, most: number) => {
    const { text, truncated } = await printedSince(ctx, sessionId, mark, most, toView(s).title), said = handed(ctx, text), end = runTail(said.text, Infinity, most);
    return { output: end.text, truncated: truncated || end.truncated, covered: said.covered };
  };
  for (;;) {
    const s = (await listed(ctx)).find((x) => String(x.id) === sessionId);
    if (!s) return { state: "closed", exitCode: null, output: "", truncated: false, covered: false };
    if (endedCount(s) > mark.ended) {
      // Only the first command after the mark is this one; when more have run since, the exit code is no longer its own.
      const exitCode = endedCount(s) === mark.ended + 1 && typeof s.lastExitCode === "number" ? s.lastExitCode : null;
      return { state: "finished", exitCode, ...(await since(s, TASK_OUTPUT_BYTES)) };
    }
    // The shell is over before it could say that the command is, as after `npm test || exit 1`: its last words and code are the command's.
    const view = toView(s);
    if (view.ended) {
      // Closing its tab ends the shell and then takes the session away: what can be read now is kept for when it is gone by the next look.
      const none = { output: "", truncated: false, covered: false }, now = await since(s, TASK_OUTPUT_BYTES).catch(() => none);
      await pause(DRAIN_MS);
      return { state: "closed", exitCode: view.exitCode, ...(await since(s, TASK_OUTPUT_BYTES).catch(() => now)) };
    }
    // No end was told and none will be: the line was never run, or this shell's prompt does not mark how a command ended.
    if (!atPrompt(s)) { ran ||= s.shellIntegration === true; quiet = Date.now(); }
    else if (Date.now() - quiet >= UNRUN_MS) {
      const said = await since(s, TASK_OUTPUT_BYTES), unrun = !!typed && !ran && s.commandStartedAt === typed.commandStartedAt;
      if (unrun && asksForMore(said.output)) await ctx.cap("host.pty", "write", { id: sessionId, data: DROP_LINE });
      return { state: "finished", exitCode: null, ...said, ...(unrun ? { note: UNRUN_NOTE } : {}) };
    }
    const spent = Date.now() - start, left = waitSeconds * 1000 - spent;
    // Its latest words, so a question it waits on or a step it is stuck at can be seen.
    if (left <= 0) return { state: "running", exitCode: null, ...(await since(s, RUNNING_OUTPUT_BYTES)) };
    // Quick at first, for the commands that end at once, then once a second.
    await pause(Math.min(left, spent < 3_000 ? 150 : spent < 15_000 ? 500 : 1_000));
  }
}

export default defineWorker<TerminalActions>({
  async "terminal.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
    const agents = detects(ctx);
    return { sessions: list.map((s) => { const v = toView(s, { agents }); return { id: v.id, title: v.title, cwd: v.cwd, pid: v.pid, status: v.ended ? ("ended" as const) : ("running" as const), exitCode: v.exitCode, ...stands(s, v.ended), ...(v.agent ? { agent: agentSummary(v.agent) } : {}) }; }) };
  },

  async "terminal.widget.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: PtySession[] = Array.isArray(r) ? r : r?.sessions ?? [], opts = { agents: detects(ctx) }, work = await atWork(ctx);
    return sessionsWidget(list, Date.now(), opts, work && workList(list, work.kept, opts));
  },

  async "terminal.launcher.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<PtySession[] | { sessions?: PtySession[] } | null>("host.pty", "list", {});
    const work = await atWork(ctx);
    return sessionsScreen(Array.isArray(r) ? r : r?.sessions ?? [], { agents: detects(ctx), ...(work ? { work } : {}) });
  },

  /** Labs, Work through a note's commands: Notes offers a note's commands to Terminal only while this is on. */
  async "terminal.steps.ready.v1"(_input, ctx) {
    const a = ctx.actor as { kind?: unknown } | null | undefined;
    if (a?.kind !== "app" && a?.kind !== "user") throw refusal("forbidden", "This is for the Notes app");
    return { on: ctx.settings?.labsNoteSteps === true };
  },

  async "terminal.input.v1"(input, ctx) {
    const p = parseInput(input);
    if (!p.ok) throw refusal("invalid_input", p.error);
    // Only write to a shell that is known and still running; the host's write takes `{ id, data }`.
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
    const view = list.map((s) => toView(s)).find((v) => v.id === p.value.sessionId);
    if (!view) throw refusal("not_found", `Session ${p.value.sessionId} does not exist`);
    if (view.ended) throw refusal("conflict", `Session ${p.value.sessionId} has ended`);
    // Log the id and size only: the data can be a password.
    ctx.log(`terminal.input session=${p.value.sessionId} bytes=${utf8Bytes(p.value.data)}`);
    await ctx.cap("host.pty", "write", { id: p.value.sessionId, data: p.value.data });
    return { ok: true, sessionId: p.value.sessionId, bytes: utf8Bytes(p.value.data) };
  },

  async "terminal.run.v1"(input, ctx) {
    const p = parseRun(input);
    if (!p.ok) throw refusal("invalid_input", p.error);
    const { sessionId, command, waitSeconds } = p.value;
    const look = async () => {
      const r = await ctx.cap<RunLook[] | { sessions?: RunLook[] } | null>("host.pty", "list", {});
      const list: RunLook[] = Array.isArray(r) ? r : r?.sessions ?? [];
      const s = list.find((x) => x?.id === sessionId);
      return s;
    };
    const ended = (s: RunLook) => (typeof s?.commandsEnded === "number" ? s.commandsEnded : 0);
    // The look and the write are two host calls, so a command the person starts between them gets this text typed into it.
    // That window is a few milliseconds; the host has no atomic "write if idle".
    const before = await look();
    if (!before) throw refusal("not_found", `Session ${sessionId} does not exist`);
    if (toView(before).ended) throw refusal("conflict", `Session ${sessionId} has ended`);
    if (before.commandRunning === true) throw refusal("conflict", `Session ${sessionId} is already running a command; wait for it or use another session`);
    const integrated = before.shellIntegration === true;
    const mark: Mark = { ended: ended(before), bytes: await printed(ctx, sessionId) };
    ctx.log(`terminal.run session=${sessionId} bytes=${utf8Bytes(command)}`);
    // What the person has half typed at the prompt goes first (the shell keeps it, Ctrl+Y brings it back): with it in front, another
    // line would run than the one that was allowed. Only a shell that says it is at its prompt is known to take these keys.
    await ctx.cap("host.pty", "write", { id: sessionId, data: `${integrated ? CLEAR_LINE : ""}${command}\r` });
    // Finished means the shell itself said so: it reported one more command end than before the write (a command that
    // started and ended between two looks still counts), or a running command stopped. Output alone proves nothing: the
    // echo of the typed line already changes it. Without shell integration the shell never says, so there is nothing to wait for.
    const start = Date.now();
    let sawRunning = false, finished = false, over = false, gone = false, unrun = false, last = before, quiet = start;
    while (integrated && Date.now() - start < waitSeconds * 1000) {
      await new Promise((r) => setTimeout(r, 250));
      const now = await look();
      gone = !now;
      over = !now || toView(now).ended;
      if (now) last = now;
      if (ended(last) > ended(before)) { finished = true; break; }
      if (last.commandRunning === true) sawRunning = true;
      else if (sawRunning) { finished = true; break; }
      // It ran: calling that a failure would have it run a second time.
      if (over) { finished = true; break; }
      if (!atPrompt(last) || last.commandStartedAt !== before.commandStartedAt) quiet = Infinity;
      if (Date.now() - quiet >= UNRUN_MS) { finished = unrun = true; break; }
    }
    if (!integrated) await new Promise((r) => setTimeout(r, 1_000));
    // Only what came since: a command that prints nothing must not hand over what the one before it printed.
    if (over) await pause(DRAIN_MS);
    const fresh = await printedSince(ctx, sessionId, mark, 32_768, command).catch(() => ({ text: "", truncated: false }));
    if (unrun && asksForMore(fresh.text)) await ctx.cap("host.pty", "write", { id: sessionId, data: DROP_LINE });
    // Covered before it is cut: a cut inside a value would leave the rest of it without the name that tells what it is.
    const { text, covered } = handed(ctx, fresh.text), tail = runTail(text);
    // The exit code is the one the shell reported for a command that ended after the write, never the previous command's.
    const exitCode = finished && ended(last) > ended(before) && typeof last.lastExitCode === "number" ? last.lastExitCode : over ? toView(last).exitCode : null;
    // A shell that ends stays in the list. One that is not there any more had its tab closed by the person.
    const note = unrun
      ? UNRUN_NOTE
      : gone
      ? "This session was closed while the command ran, so nobody can tell how it ended."
      : over
      ? "The command ended the shell, so this session is closed."
      : !integrated
      ? "This session has no shell integration, so Mini cannot tell when the command ends. It was typed and may still be running; read the output again with terminal.output.v1."
      : !finished
        ? "The wait ran out. The command was not cancelled and is still running in the session."
        : undefined;
    return { ok: true, sessionId, finished, exitCode, output: tail.text, truncated: tail.truncated || fresh.truncated, covered, shellIntegration: integrated, ...(note ? { note } : {}) };
  },

  // Labs "Run and fix" (the Editor): one project command in a session of its own, named after it. The next run says which session
  // that was and takes it again, unless it is running something now, has moved to another folder or was started for something else.
  async "terminal.task.run.v1"(input, ctx) {
    // An agent reads the result next, so it waits unless it says otherwise. An app follows the command itself.
    const agent = ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
    const p = parseTask(input, agent ? RUN_WAIT : 0);
    if (!p.ok) throw refusal("invalid_input", p.error);
    const { command, cwd, sessionId, earlier, onlyThere, waitSeconds } = p.value, name = taskName(command), wanted = ctx.settings?.shellIntegration !== false;
    const size = { cols: 120, rows: 30 };
    const before = sessionId ? (await listed(ctx)).find((x) => String(x.id) === sessionId) : undefined;
    let s = before && reusable(before, earlier ? taskName(earlier) : name) ? before : undefined;
    if (!s && onlyThere) return { started: false, why: !before || toView(before).ended ? "closed" : "busy", sessionId: sessionId ?? "", mark: "", cwd: "", shellIntegration: false, reused: false };
    const reused = s !== undefined;
    // Its tab says what runs in it now.
    if (s && earlier && taskName(earlier) !== name) await ctx.cap("host.pty", "rename", { id: String(s.id), name });
    if (!s) {
      const made = await ctx.cap<RunLook>("host.pty", "spawn", { ...size, ...(cwd ? { cwd } : {}), name, shellIntegration: wanted });
      const id = String(made.id);
      s = made;
      for (const until = Date.now() + READY_MS; wanted && s.shellIntegration !== true && Date.now() < until; ) {
        await pause(100);
        const now = (await listed(ctx)).find((x) => String(x.id) === id);
        if (!now || toView(now).ended) throw refusal("conflict", "The shell ended before the command could start.");
        s = now;
      }
    }
    const id = String(s.id), mark: Mark = { ended: endedCount(s), bytes: await printed(ctx, id) };
    ctx.log(`terminal.task.run session=${id} reused=${reused} bytes=${utf8Bytes(command)}`);
    // Whatever is half typed at the prompt goes first (the shell keeps it, Ctrl+Y brings it back), so the line is the command alone.
    await ctx.cap("host.pty", "write", { id, data: `${reused ? CLEAR_LINE : ""}${command}\r` });
    const integrated = s.shellIntegration === true;
    // Without shell integration the end is never told, so there is nothing to wait for. A shell still reading its start-up files will tell.
    const look: Partial<TaskLook> = waitSeconds > 0 && (integrated || (wanted && tells(s))) ? await followed(ctx, id, mark, waitSeconds, s) : {};
    const told = integrated || look.state === "finished" || (look.state === "running" && (await listed(ctx)).find((x) => String(x.id) === id)?.shellIntegration === true);
    return { started: true, sessionId: id, mark: markOf(mark), cwd: String((s as { startCwd?: unknown }).startCwd ?? s.cwd ?? ""), shellIntegration: told, reused, ...look };
  },

  async "terminal.task.follow.v1"(input, ctx) {
    const p = parseFollow(input);
    if (!p.ok) throw refusal("invalid_input", p.error);
    const { sessionId, waitSeconds } = p.value, mark = parseMark(p.value.mark);
    if (!mark) throw refusal("invalid_input", "mark must be the one terminal.task.run.v1 returned.");
    return followed(ctx, sessionId, mark, waitSeconds);
  },

  async "terminal.session.open.v1"(input, ctx) {
    const id = (input as { sessionId?: unknown } | null)?.sessionId;
    if (typeof id !== "string" || !(await listed(ctx)).some((x) => String(x.id) === id)) throw refusal("not_found", "That terminal session is closed.");
    await ctx.cap("shell.views", "open", { viewId: "main", params: { sessionId: id } });
    return { shown: true };
  },
});
