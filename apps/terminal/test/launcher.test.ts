// "Switch to a terminal session" in Mini's launcher: the manifest's commands, and the screen its action answers.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { LAUNCHER_SESSIONS } from "../src/launcherScreen";

const screen = async (sessions: unknown[], settings = {}) => {
  const ctx = { settings, cap: async () => ({ sessions }), log() {} } as unknown as Parameters<(typeof worker)["terminal.launcher.sessions.v1"]>[1];
  const s = await worker["terminal.launcher.sessions.v1"](undefined, ctx) as unknown as { items: LauncherItem[]; empty: { title: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const session = (id: string, o: Record<string, unknown> = {}) => ({ id, shell: "/bin/zsh", cwd: `/home/v/${id}`, status: "running", startedAt: 1, ...o });

describe("Terminal in the launcher", () => {
  it("declares its sessions, a new one and the last command", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["sessions", "screen", "terminal.launcher.sessions.v1"], ["new", "run", "terminal.start.v1"], ["again", "run", "terminal.last.run.v1"], ["ask", "run", "terminal.last.ask.v1"]]);
  });

  it("lists running sessions first, with their state in words", async () => {
    const s = await screen([session("old", { status: "exited", exitCode: 0 }), session("mini", { commandRunning: true }), session("site", { lastExitCode: 1, customName: "Site\u0007 build" })]);
    expect(s.items.map((i) => [i.title, i.tags?.[0]?.text])).toEqual([["zsh · mini", "Running"], ["Site build", "Last command failed"], ["zsh · old", "Ended"]]);
    expect(s.items[0]?.actions).toMatchObject([
      { title: "Go to session", view: "main", params: { sessionId: "mini" } }, { title: "Copy folder path", text: "/home/v/mini" }, { title: "Open another session here", action: "terminal.start.v1", input: { cwd: "/home/v/mini" } }]);
    expect((await screen([])).empty.title).toBe("No terminal sessions");
  });

  it("says when a coding agent waits, unless recognition is off", async () => {
    const agent = { id: "claude", label: "Claude Code", status: "waiting", since: 1 };
    expect((await screen([session("a", { agent })])).items[0]).toMatchObject({ icon: "agent", tags: [{ text: "Waiting for you", tone: "warn" }] });
    expect((await screen([session("a", { agent })], { agentDetect: false })).items[0]?.icon).toBe("term");
  });

  it("stays a screen Mini can draw whole with many sessions in long folders", async () => {
    expect((await screen(Array.from({ length: 150 }, (_, i) => session(`s${i}`, { cwd: `/${"漢".repeat(900)}`, title: "題".repeat(500) })))).items).toHaveLength(LAUNCHER_SESSIONS);
  });
});
