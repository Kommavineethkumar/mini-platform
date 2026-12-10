// Headless action: list shell sessions straight from the host's PTY registry (no window needed).
import { defineWorker } from "@mini/sdk/worker";
import { parseInput, utf8Bytes } from "./input";
import { sessionsWidget, toView } from "./sessions";

export type TerminalActions = {
  "terminal.sessions.v1": { input: Record<string, never>; output: { sessions: { id: string; title: string; cwd: string; pid?: number; status: "running" | "ended"; exitCode: number | null }[] } };
  "terminal.input.v1": { input: { sessionId: string; data: string; appendNewline?: boolean }; output: { ok: boolean; sessionId: string; bytes: number } };
  "terminal.widget.sessions.v1": { input: Record<string, never>; output: ReturnType<typeof sessionsWidget> };
};

export default defineWorker<TerminalActions>({
  async "terminal.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    const list: any[] = Array.isArray(r) ? r : r?.sessions ?? [];
    return { sessions: list.map((s) => { const v = toView(s); return { id: v.id, title: v.title, cwd: v.cwd, pid: v.pid, status: v.ended ? ("ended" as const) : ("running" as const), exitCode: v.exitCode }; }) };
  },

  async "terminal.widget.sessions.v1"(_input, ctx) {
    const r = await ctx.cap<any>("host.pty", "list", {});
    return sessionsWidget(Array.isArray(r) ? r : r?.sessions ?? []);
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
});
