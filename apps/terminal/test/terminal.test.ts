import { ADD_EVENT, OPEN_TIME, PLANNED, UNDO_EVENT } from "../src/runtime/plan";
import { ORIGIN_EVENTS } from "../src/plan";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { parseAgent } from "../src/agents";
import { agentPrompt, basename, inTabOrder, lastLines, orderSessions, rowState, rowTip, shellPrefix, shortCwd, subline, titleFor, toView } from "../src/sessions";

describe("session helpers", () => {
  it("lists sessions in the order of the tabs and their panes, the rest after", () => {
    const s = ["a", "b", "c", "d"].map((id) => toView({ id }));
    expect(inTabOrder(s, ["b", "d", "a"]).map((v) => v.id)).toEqual(["b", "d", "a", "c"]);
  });
  it("titles come from the host, else shell · folder", () => {
    expect(titleFor({ id: "p1", title: "cargo watch" })).toBe("cargo watch");
    expect(titleFor({ id: "p1", shell: "/bin/zsh", cwd: "/Users/v/mini" })).toBe("zsh · mini");
    expect(titleFor({ id: "p1" })).toBe("shell");
    expect(basename("/")).toBe("/");
    expect(titleFor({ id: "p1", shell: "C:\\Windows\\System32\\cmd.exe", cwd: "C:\\Users\\x\\proj" })).toBe("Command Prompt · proj");
    expect(basename("C:\\")).toBe("C:");
    expect(basename("C:\\Users\\x\\proj\\")).toBe("proj");
    expect(shortCwd("/Users/v/mini", "/Users/v")).toBe("~/mini");
    expect(shortCwd("/opt/x", "/Users/v")).toBe("/opt/x");
  });
  it("names the foreground program over the shell's title, but not over a name the person gave", () => {
    const fg = { name: "vim", cwd: "/w" };
    expect(titleFor({ id: "p1", oscTitle: "me@host: ~/w", foreground: fg })).toBe("vim");
    expect(titleFor({ id: "p1", oscTitle: "me@host: ~/w", foreground: null })).toBe("me@host: ~/w");
    expect(titleFor({ id: "p1", customName: "api", foreground: fg })).toBe("api");
    expect(titleFor({ id: "p1", shell: "/bin/zsh", cwd: "/w", foreground: { name: "  " } })).toBe("zsh · w");
    const v = toView({ id: "p1", status: "running", pid: 7, foreground: fg });
    expect(v).toMatchObject({ title: "vim", fg: "vim" });
    expect(subline(v, false)).toBe("Running vim");
    expect(rowTip(v)).toBe("vim · process 7");
    expect(toView({ id: "p1", status: "running" }).fg).toBeUndefined();
  });
  it("understands running/exited states", () => {
    expect(toView({ id: "a", status: "running" }).ended).toBe(false);
    expect(toView({ id: "a", status: "exited", exitCode: 3 })).toMatchObject({ ended: true, exitCode: 3 });
    expect(toView({ id: "a", exitCode: 0 }).ended).toBe(true);
    expect(toView({ id: "a" }).ended).toBe(false);
  });
  it("orders running before ended, then by creation", () => {
    const o = orderSessions([{ id: "c", status: "exited", createdAt: 1 }, { id: "b", status: "running", createdAt: 5 }, { id: "a", status: "running", createdAt: 2 }]);
    expect(o.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });
  it("sub lines", () => {
    expect(subline({ id: "a", title: "t", cwd: "", pid: 4121, ended: false, exitCode: null }, true)).toBe("In view");
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null }, false)).toBe("Background");
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null, lastExit: 2 }, false)).toBe("Last command failed");
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null, running: true }, false)).toBe("Running a command");
    expect(subline({ id: "a", title: "t", cwd: "", ended: true, exitCode: 0 }, false)).toBe("Ended");
    expect(subline({ id: "a", title: "t", cwd: "", ended: true, exitCode: null }, false)).toBe("Ended");
    expect(subline({ id: "a", title: "t", cwd: "", ended: true, exitCode: 3 }, false)).toBe("Ended with an error");
    // An idle session out of view says when it started, a pane of a split tab says which, and an agent says what it needs.
    const noon = new Date(2026, 4, 3, 12, 0).getTime();
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null, startedAt: noon }, false, undefined, noon + 60_000)).toMatch(/^Started 12:00/);
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null, startedAt: noon }, false, undefined, noon + 86_400_000)).toMatch(/^Started .*3/);
    expect(subline({ id: "a", title: "t", cwd: "", ended: false, exitCode: null }, true, 2)).toBe("Pane 2 · In view");
    const agent = parseAgent({ id: "codex", status: "waiting", reason: "permission", tool: "Bash" });
    if (!agent) throw new Error("no agent");
    const asking = { id: "a", title: "Codex", cwd: "", ended: false, exitCode: null, running: true, agent };
    expect(subline(asking, true)).toBe("Waiting for permission: Bash");
    expect([rowState(asking), rowState({ ...asking, agent: { ...agent, status: "done" } }), rowState({ ...asking, agent: undefined })]).toEqual(["waiting", "idle", "busy"]);
  });
  it("finds the shell in front of a folder's name, and only there", () => {
    const v = { id: "a", title: "zsh · site", cwd: "/w/site", shell: "/bin/zsh", ended: false, exitCode: null };
    expect(shellPrefix(v)).toBe("zsh · ");
    expect([shellPrefix({ ...v, customName: "zsh · site" }), shellPrefix({ ...v, title: "vim · site" }), shellPrefix(undefined)]).toEqual(["", "", ""]);
  });
  it("row tooltips carry the process id and exit code the sub line leaves out", () => {
    expect(rowTip({ id: "a", title: "zsh · w", cwd: "", pid: 4121, ended: true, exitCode: 3 })).toBe("zsh · w · process 4121 · exit code 3");
    expect(rowTip({ id: "a", title: "zsh · w", cwd: "", ended: false, exitCode: null, lastExit: 1 })).toBe("zsh · w · exit code 1");
    expect(rowTip({ id: "a", title: "t", cwd: "", ended: false, exitCode: null })).toBe("t");
  });
  it("lastLines trims trailing blanks and keeps the tail", () => {
    expect(lastLines("a\nb\nc\n\n\n", 2)).toBe("b\nc");
    expect(lastLines("only", 5)).toBe("only");
  });
  it("agent prompt wraps the selection in a code fence", () => {
    expect(agentPrompt("error: boom\n", "zsh · mini")).toContain("```\nerror: boom\n```");
  });
});

describe("terminal manifest and worker", () => {
  it("worker implements exactly the worker actions", () => {
    expect(Object.keys(worker)).toEqual(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id));
  });
  it("ui actions are the ones the view answers", () => {
    expect(manifest.actions.filter((a) => a.handler === "ui").map((a) => a.id).sort()).toEqual(["terminal.clear.v1", "terminal.last.ask.v1", "terminal.last.repeat.v1", "terminal.last.run.v1", "terminal.output.v1", "terminal.scripts.v1", "terminal.show.v1", "terminal.start.v1", "terminal.themes.open.v1", "terminal.view.v1"]);
  });
  it("asks only for host.pty, storage.kv for its own tabs/profiles/snippets, shell.views for the Ask-agent hand-off, model for the Labs that ask one, shell.sidebar for its sessions, to read (never write) the workspace folder for its scripts, and of other apps' actions only a new file for a table four of Notes, for the note it works through, four of Schedule, for a planned command, and the one that says which events were made from a runbook", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["host.pty", "storage.kv", "shell.views", "host.fs", "model", "actions.invoke", "shell.sidebar"]);
    expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: ["files.create.v1", "notes.list.v1", "notes.get.v1", "notes.append.v1", "notes.append.undo.v1", OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED, ORIGIN_EVENTS] });
    expect(manifest.capabilities.find((c) => c.id === "host.fs")).toMatchObject({ mode: "r", roots: [WORKSPACE] });
    expect(manifest.requires).toEqual(["host.pty"]);
  });

  it("tells Notes, and no agent, whether a note can be opened as steps", async () => {
    const ask = (kind: string, settings?: Record<string, unknown>) => worker["terminal.steps.ready.v1"]({}, { actor: { kind }, settings } as unknown as WorkerCtx);
    expect(await ask("app", { labsNoteSteps: true })).toEqual({ on: true });
    expect([await ask("app", { labsNoteSteps: "yes" }), await ask("app")]).toEqual([{ on: false }, { on: false }]);
    for (const kind of ["agent", "externalAgent", "external_agent"]) await expect(ask(kind, { labsNoteSteps: true })).rejects.toThrow("This is for the Notes app");
  });

  it("the sessions widget says what each session is doing and for how long, the ones that wait for you first (AK8)", async () => {
    const now = Date.now();
    const sessions = [
      { id: "idle", cwd: "/w/mini", shell: "/bin/bash", status: "running", startedAt: now - 3 * 3_600_000 },
      { id: "gone", status: "exited", exitCode: 1 },
      { id: "busy", cwd: "/w/site", shell: "/bin/bash", status: "running", startedAt: now - 600_000, commandRunning: true, foreground: { name: "node" } },
      { id: "bad", cwd: "/w/api", shell: "/bin/bash", status: "running", lastExitCode: 2 },
      { id: "asks", cwd: "/w/app", shell: "/bin/bash", status: "running", agent: { id: "claude", status: "waiting", reason: "permission", tool: "Bash", since: now - 240_000 } },
      { id: "did", cwd: "/w/app", shell: "/bin/bash", status: "running", agent: { id: "codex", status: "done", since: now - 60_000 } },
    ];
    const ctx = (reply: unknown) => ({ cap: async () => reply }) as unknown as WorkerCtx;
    const w = await worker["terminal.widget.sessions.v1"]({}, ctx({ sessions }));
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.id, i.subtitle, i.badge])).toEqual([
      ["asks", "Waiting for permission: Bash · 4 min · /w/app", "Needs you"],
      ["bad", "Last command failed (exit code 2) · /w/api", "Failed"],
      ["busy", "Running node · open 10 min · /w/site", "Running"],
      ["did", "Finished · 1 min · /w/app", "Finished"],
      ["idle", "Ready · open 3 h · /w/mini", undefined],
      ["gone", "Ended with an error (exit code 1)", "Ended"],
    ]);
    expect(w.items?.[0]?.open).toEqual({ app: "dev.mini.terminal", view: "main", params: { sessionId: "asks" } });
    expect([w.value, w.subtitle, w.glance]).toEqual([1, "needs you", { text: "1 needs you", icon: "term", tint: "warn" }]);
    expect((await worker["terminal.widget.sessions.v1"]({}, ctx(sessions.slice(0, 1)))).glance?.text).toBe("1 open");
  });

  it("the sessions widget starts a new session, also when none is open", async () => {
    const none = await worker["terminal.widget.sessions.v1"]({}, { cap: async () => [] } as unknown as WorkerCtx);
    expect(checkWidgetData(none)).toBeNull();
    expect(none.kind).toBe("empty");
    expect(none.actions).toEqual([{ id: "terminal.start.v1", label: "New session", icon: "plus", input: {}, done: "Session started" }]);
    expect(manifest.actions.find((a) => a.id === "terminal.start.v1")?.sideEffect).toBe("local");
    const wd = manifest.widgets[0] as { placements: string[]; preview: unknown };
    expect(wd.placements).toEqual(["sidebar", "dashboard"]);
    expect(checkWidgetData(wd.preview)).toBeNull();
  });

  it("terminal.sessions.v1 reads host.pty/list through ctx.cap (array or {sessions})", async () => {
    const calls: unknown[][] = [];
    const sessions = [{ id: "pty_1", pid: 9, cwd: "/w", shell: "/bin/bash", status: "running" }, { id: "pty_2", status: "exited", exitCode: 1 }];
    for (const reply of [sessions, { sessions }]) {
      const ctx = { cap: async (...a: unknown[]) => { calls.push(a); return reply; } } as unknown as WorkerCtx;
      const out = await worker["terminal.sessions.v1"]({}, ctx);
      expect(out.sessions).toEqual([
        { id: "pty_1", title: "bash · w", cwd: "/w", pid: 9, status: "running", exitCode: null },
        { id: "pty_2", title: "shell", cwd: "", pid: undefined, status: "ended", exitCode: 1 },
      ]);
    }
    expect(calls[0]).toEqual(["host.pty", "list", {}]);
  });

  it("terminal.sessions.v1 says which sessions are idle, only where the shell tells, and never what runs", async () => {
    const sessions = [
      { id: "idle", status: "running", shellIntegration: true, commandRunning: false, lastExitCode: 2, command: null },
      { id: "busy", status: "running", shellIntegration: true, commandRunning: true, lastExitCode: null, command: "curl -H 'Authorization: Bearer x'" },
      { id: "quiet", status: "running", shellIntegration: false, commandRunning: false, lastExitCode: null },
      { id: "over", status: "exited", exitCode: 0, shellIntegration: true, commandRunning: false, lastExitCode: 0 },
    ];
    const out = await worker["terminal.sessions.v1"]({}, { cap: async () => sessions } as unknown as WorkerCtx);
    const by = (id: string) => out.sessions.find((s) => s.id === id);
    expect(by("idle")).toMatchObject({ busy: false, lastExitCode: 2 });
    expect(by("busy")).toMatchObject({ busy: true, lastExitCode: null });
    for (const id of ["quiet", "over"]) { expect(by(id)).not.toHaveProperty("busy"); expect(by(id)).not.toHaveProperty("lastExitCode"); }
    expect(JSON.stringify(out)).not.toContain("curl");
    const said = Object.keys(manifest.actions.find((a) => a.id === "terminal.sessions.v1")?.output.properties.sessions?.items.properties ?? {});
    for (const key of out.sessions.flatMap((s) => Object.keys(s))) expect(said).toContain(key);
  });
});

import { explainIntent } from "../src/sessions";
describe("Explain this error (ask.agent intent)", () => {
  it("sends the selection as a terminal attachment with a prefilled prompt", () => {
    const i = explainIntent("error: boom\n\n", "zsh · mini");
    expect(i.intent).toBe("ask.agent");
    expect(i.data.prompt).toContain("zsh · mini");
    expect(i.data.attachments).toEqual([{ kind: "terminal", title: "zsh · mini", text: "error: boom" }]);
    expect(explainIntent("x".repeat(50_000), "t").data.attachments[0].text).toHaveLength(40_000);
    expect(explainIntent("e", "t", "/p", 2).data.prompt).toContain("The last command exited with code 2.");
    expect(explainIntent("e", "t", "/p").data.prompt).not.toContain("exited with code");
  });
});
