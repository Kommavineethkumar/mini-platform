// Headless action: list shell sessions straight from the host's PTY registry (no window needed).
import type { PtySession } from "@mini/sdk";
import { defineWorker } from "@mini/sdk/worker";
import { parseInput, utf8Bytes } from "./input";
import { parseRun, runTail } from "./run";
import { agentSummary } from "./agents";
import { sessionsWidget, toView } from "./sessions";
import { sessionsScreen } from "./launcherScreen";
import type { LauncherAnswer } from "@mini/types";

/** What terminal.run reads from a session beyond the shared PtySession fields; the host sets these when shell integration is on. */
type RunLook = PtySession & { commandRunning?: boolean; shellIntegration?: boolean; commandsEnded?: number; lastExitCode?: number };

export type TerminalActions = {
  "terminal.sessions.v1": { input: Record<string, never>; output: { sessions: { id: string; title: string; cwd: string; pid?: number; status: "running" | "ended"; exitCode: number | null; lastExitCode?: number | null; busy?: boolean; agent?: ReturnType<typeof agentSummary> }[] } };
  "terminal.input.v1": { input: { sessionId: string; data: string; appendNewline?: boolean }; output: { ok: boolean; sessionId: string; bytes: number } };
  "terminal.run.v1": { input: { sessionId: string; command: string; waitSeconds?: number }; output: { ok: boolean; sessionId: string; finished: boolean; exitCode: number | null; output: string; truncated: boolean; shellIntegration: boolean; note?: string } };
  "terminal.widget.sessions.v1": { input: Record<string, never>; output: ReturnType<typeof sessionsWidget> };
  "terminal.launcher.sessions.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
};

/** Whether to report coding agents: on unless the person turned recognition off. A host that hands over no settings counts as on. */
const detects = (ctx: { settings?: Record<string, unknown> }) => ctx.settings?.agentDetect !== false;

/**
 * Whether a command runs in a session now, and how its last one ended, only as far as the shell says: with no shell integration
 * both are left out, so a session that cannot tell is never taken for an idle one. The command's text is not given: it is terminal
 * text, which the host hands to the app that owns the session only (pty.rs), and any app or agent may call this list.
 */
function stands(s: RunLook, ended: boolean): { busy?: boolean; lastExitCode?: number | null } {
  if (ended || (s.shellIntegration !== true && s.commandRunning !== true)) return {};
  return { busy: s.commandRunning === true, lastExitCode: typeof s.lastExitCode === "number" ? s.lastExitCode : null };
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
    return sessionsWidget(Array.isArray(r) ? r : r?.sessions ?? [], Date.now(), { agents: detects(ctx) });
  },

  async "terminal.launcher.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<PtySession[] | { sessions?: PtySession[] } | null>("host.pty", "list", {});
    return sessionsScreen(Array.isArray(r) ? r : r?.sessions ?? [], { agents: detects(ctx) });
  },

  async "terminal.input.v1"(input, ctx) {
    const p = parseInput(input);
    if (!p.ok) throw new Error(p.error);
    // Only write to a shell that is known and still running; the host's write takes `{ id, data }`.
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
    const view = list.map((s) => toView(s)).find((v) => v.id === p.value.sessionId);
    if (!view) throw new Error(`Session ${p.value.sessionId} does not exist`);
    if (view.ended) throw new Error(`Session ${p.value.sessionId} has ended`);
    // Log the id and size only: the data can be a password.
    ctx.log(`terminal.input session=${p.value.sessionId} bytes=${utf8Bytes(p.value.data)}`);
    await ctx.cap("host.pty", "write", { id: p.value.sessionId, data: p.value.data });
    return { ok: true, sessionId: p.value.sessionId, bytes: utf8Bytes(p.value.data) };
  },

  async "terminal.run.v1"(input, ctx) {
    const p = parseRun(input);
    if (!p.ok) throw new Error(p.error);
    const { sessionId, command, waitSeconds } = p.value;
    const look = async () => {
      const r = await ctx.cap<RunLook[] | { sessions?: RunLook[] } | null>("host.pty", "list", {});
      const list: RunLook[] = Array.isArray(r) ? r : r?.sessions ?? [];
      const s = list.find((x) => x?.id === sessionId);
      if (!s) throw new Error(`Session ${sessionId} does not exist`);
      if (toView(s).ended) throw new Error(`Session ${sessionId} has ended`);
      return s;
    };
    const ended = (s: RunLook) => (typeof s?.commandsEnded === "number" ? s.commandsEnded : 0);
    // The look and the write are two host calls, so a command the person starts between them gets this text typed into it.
    // That window is a few milliseconds; the host has no atomic "write if idle".
    const before = await look();
    if (before.commandRunning === true) throw new Error(`Session ${sessionId} is already running a command; wait for it or use another session`);
    const integrated = before.shellIntegration === true;
    ctx.log(`terminal.run session=${sessionId} bytes=${utf8Bytes(command)}`);
    await ctx.cap("host.pty", "write", { id: sessionId, data: `${command}\r` });
    // Finished means the shell itself said so: it reported one more command end than before the write (a command that
    // started and ended between two looks still counts), or a running command stopped. Output alone proves nothing: the
    // echo of the typed line already changes it. Without shell integration the shell never says, so there is nothing to wait for.
    const start = Date.now();
    let sawRunning = false, finished = false, last = before;
    while (integrated && Date.now() - start < waitSeconds * 1000) {
      await new Promise((r) => setTimeout(r, 250));
      last = await look();
      if (ended(last) > ended(before)) { finished = true; break; }
      if (last.commandRunning === true) sawRunning = true;
      else if (sawRunning) { finished = true; break; }
    }
    if (!integrated) await new Promise((r) => setTimeout(r, 1_000));
    const snap = await ctx.cap<{ text?: unknown } | null>("host.pty", "snapshot", { id: sessionId, maxBytes: 32_768 });
    const tail = runTail(String(snap?.text ?? ""));
    // The exit code is the one the shell reported for a command that ended after the write, never the previous command's.
    const exitCode = finished && ended(last) > ended(before) && typeof last.lastExitCode === "number" ? last.lastExitCode : null;
    const note = !integrated
      ? "This session has no shell integration, so Mini cannot tell when the command ends. It was typed and may still be running; read the output again with terminal.output.v1."
      : !finished
        ? "The wait ran out. The command was not cancelled and is still running in the session."
        : undefined;
    return { ok: true, sessionId, finished, exitCode, output: tail.text, truncated: tail.truncated, shellIntegration: integrated, ...(note ? { note } : {}) };
  },
});
