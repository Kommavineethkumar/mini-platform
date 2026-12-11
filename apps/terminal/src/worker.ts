// Headless action: list shell sessions straight from the host's PTY registry (no window needed).
import { defineWorker } from "@mini/sdk/worker";
import { parseInput, utf8Bytes } from "./input";
import { parseRun, runTail } from "./run";
import { agentSummary } from "./agents";
import { sessionsWidget, toView } from "./sessions";

export type TerminalActions = {
  "terminal.sessions.v1": { input: Record<string, never>; output: { sessions: { id: string; title: string; cwd: string; pid?: number; status: "running" | "ended"; exitCode: number | null; agent?: ReturnType<typeof agentSummary> }[] } };
  "terminal.input.v1": { input: { sessionId: string; data: string; appendNewline?: boolean }; output: { ok: boolean; sessionId: string; bytes: number } };
  "terminal.run.v1": { input: { sessionId: string; command: string; waitSeconds?: number }; output: { ok: boolean; sessionId: string; finished: boolean; exitCode: number | null; output: string; truncated: boolean } };
  "terminal.widget.sessions.v1": { input: Record<string, never>; output: ReturnType<typeof sessionsWidget> };
};

/** Whether to report coding agents: on unless the person turned recognition off. A host that hands over no settings counts as on. */
const detects = (ctx: { settings?: Record<string, unknown> }) => ctx.settings?.agentDetect !== false;

export default defineWorker<TerminalActions>({
  async "terminal.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
    const agents = detects(ctx);
    return { sessions: list.map((s) => { const v = toView(s, { agents }); return { id: v.id, title: v.title, cwd: v.cwd, pid: v.pid, status: v.ended ? ("ended" as const) : ("running" as const), exitCode: v.exitCode, ...(v.agent ? { agent: agentSummary(v.agent) } : {}) }; }) };
  },

  async "terminal.widget.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    return sessionsWidget(Array.isArray(r) ? r : r?.sessions ?? [], Date.now(), { agents: detects(ctx) });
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
      const r = await ctx.cap<any>("host.pty", "list", {});
      const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
      const s = list.find((x) => x?.id === sessionId);
      if (!s) throw new Error(`Session ${sessionId} does not exist`);
      if (toView(s).ended) throw new Error(`Session ${sessionId} has ended`);
      return s;
    };
    const before = await look();
    if (before.commandRunning === true) throw new Error(`Session ${sessionId} is already running a command; wait for it or use another session`);
    ctx.log(`terminal.run session=${sessionId} bytes=${utf8Bytes(command)}`);
    await ctx.cap("host.pty", "write", { id: sessionId, data: `${command}\r` });
    const start = Date.now();
    let sawRunning = false, finished = false, last = before;
    while (Date.now() - start < waitSeconds * 1000) {
      await new Promise((r) => setTimeout(r, 250));
      last = await look();
      if (last.commandRunning === true) sawRunning = true;
      else if (sawRunning) { finished = true; break; }
      // A command quick enough to start and end between two looks: the output moved and nothing runs.
      else if (Date.now() - start > 1_500 && last.lastOutputAt !== before.lastOutputAt) { finished = true; break; }
    }
    const snap = await ctx.cap<any>("host.pty", "snapshot", { id: sessionId, maxBytes: 32_768 });
    const tail = runTail(String(snap?.text ?? ""));
    return { ok: true, sessionId, finished, exitCode: finished && typeof last.lastExitCode === "number" ? last.lastExitCode : null, output: tail.text, truncated: tail.truncated };
  },
});
