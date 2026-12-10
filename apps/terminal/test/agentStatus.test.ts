// Labs: Agent status. What a session's program said about itself (OSC 7501, kept by the host) or, failing that, a guess from
// the window title, becomes one view; the line, the dot, the sidebar entry and the alert are all read from that view.
import type { PtySession } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { type AgentView, QUIET_MS, STALE_GRACE_MS, agentAlert, agentLine, agentName, fromTitle, quietCheckIn, resolveAgent } from "../src/agentStatus";
import { type SessionView, dotState, sidebarEntries, subline, toView } from "../src/sessions";

const NOW = 1_000_000;
const session = (extra: Record<string, unknown> = {}): PtySession => ({ id: "p1", status: "running", cwd: "/home/v/work", shell: "/bin/zsh", startedAt: 10, ...extra }) as PtySession;
const reported = (program: Record<string, unknown>, extra: Record<string, unknown> = {}) => session({ program: { at: NOW - 1000, ...program }, ...extra });
function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error("expected a value");
  return v;
}
const resolved = (s: PtySession) => must(resolveAgent(s, NOW));
const view = (extra: Partial<AgentView> = {}): AgentView => ({ name: "Claude", state: "working", evidence: "reported", quiet: false, stale: false, ...extra });
const row = (agent?: AgentView, extra: Partial<SessionView> = {}): SessionView => ({ id: "p1", title: "zsh · work", cwd: "/home/v/work", pid: 7, ended: false, exitCode: null, startedAt: 10, ...(agent ? { agent } : {}), ...extra });

describe("resolveAgent", () => {
  it("says nothing about a session that ended", () => {
    expect(resolveAgent(reported({ state: "working", app: "claude" }, { status: "exited", exitCode: 0 }), NOW)).toBeNull();
    expect(resolveAgent(reported({ state: "working" }, { status: "ended" }), NOW)).toBeNull();
    expect(resolveAgent(session({ status: "exited", oscTitle: "✳ Fix tests" }), NOW)).toBeNull();
  });
  it("maps each of the five reported states", () => {
    const state = (s: string) => resolveAgent(reported({ state: s, app: "claude" }), NOW);
    expect(state("working")).toEqual({ name: "Claude", state: "working", evidence: "reported", quiet: false, stale: false, since: NOW - 1000 });
    expect(state("blocked")?.state).toBe("needs-you");
    expect(state("done")?.state).toBe("done");
    expect(state("error")?.state).toBe("error");
    expect(state("idle")?.state).toBe("idle");
    for (const s of ["working", "blocked", "done", "error", "idle"]) expect(state(s)?.evidence).toBe("reported");
  });
  it("keeps what a blocked program waits for only when it is a kind Mini knows", () => {
    for (const kind of ["permission", "question", "auth"]) expect(resolveAgent(reported({ state: "blocked", kind }), NOW)?.kind).toBe(kind);
    const unknown = resolved(reported({ state: "blocked", kind: "network" }));
    expect(unknown.state).toBe("needs-you");
    expect("kind" in unknown).toBe(false);
    // A kind means something only while blocked.
    expect("kind" in resolved(reported({ state: "working", kind: "permission" }))).toBe(false);
  });
  it("carries the note and the progress, and drops a progress that is not 0 to 100", () => {
    expect(resolveAgent(reported({ state: "working", msg: "Running tests", progress: 40 }), NOW)).toMatchObject({ msg: "Running tests", progress: 40 });
    for (const progress of [-1, 101, "40", null, Number.NaN]) expect("progress" in resolved(reported({ state: "working", progress }))).toBe(false);
    for (const msg of ["", 7, null]) expect("msg" in resolved(reported({ state: "working", msg }))).toBe(false);
  });
  it("falls to the title for a state it does not know, and never throws on a malformed report", () => {
    expect(resolveAgent(reported({ state: "thinking", app: "claude" }), NOW)).toBeNull();
    expect(resolveAgent(reported({ state: "thinking" }, { oscTitle: "✳ Fix tests" }), NOW)).toMatchObject({ evidence: "title", state: "idle" });
    // `toString` is on every object: it is not a state.
    expect(resolveAgent(reported({ state: "toString" }), NOW)).toBeNull();
    for (const program of [null, "x", 7, [], {}, { state: 3 }]) expect(resolveAgent(session({ program }), NOW)).toBeNull();
  });
  it("is quiet only for `working`, and only past QUIET_MS without output", () => {
    const at = (state: string, lastOutputAt?: number) => resolved(reported({ state }, lastOutputAt === undefined ? {} : { lastOutputAt }));
    expect(at("working", NOW - QUIET_MS).quiet).toBe(false);
    expect(at("working", NOW - QUIET_MS - 1)).toMatchObject({ quiet: true, quietMin: 1 });
    expect(at("working", NOW - 200_000)).toMatchObject({ quiet: true, quietMin: 3 });
    expect(at("working").quiet).toBe(false);
    expect("quietMin" in at("working", NOW - 5)).toBe(false);
    expect(resolved(reported({ state: "working" }, { lastOutputAt: null })).quiet).toBe(false);
    for (const s of ["blocked", "done", "error", "idle"]) expect(at(s, NOW - QUIET_MS - 1).quiet).toBe(false);
  });
  it("says when a working view would turn quiet, so someone looks then even with Terminal in the background", () => {
    const at = (state: string, lastOutputAt?: number | null) => resolved(reported({ state }, lastOutputAt === undefined ? {} : { lastOutputAt }));
    expect(at("working", NOW - 30_000).quietAt).toBe(NOW - 30_000 + QUIET_MS);
    // Already quiet, never printed, or not working: nothing to wait for.
    for (const v of [at("working", NOW - QUIET_MS - 1), at("working", null), at("working"), at("blocked", NOW - 5), at("done", NOW - 5), at("idle", NOW - 5)]) expect("quietAt" in v).toBe(false);
    expect(quietCheckIn([], NOW)).toBeNull();
    expect(quietCheckIn([undefined, at("blocked", NOW - 5), at("working", NOW - QUIET_MS - 1)], NOW)).toBeNull();
    // The earliest one, just past the moment it turns quiet; then the view is quiet and nothing is waited for.
    const wait = must(quietCheckIn([at("working", NOW - 10_000), undefined, at("working", NOW - 30_000)], NOW));
    expect(wait).toBe(QUIET_MS - 30_000 + 1);
    const later = resolveAgent(reported({ state: "working" }, { lastOutputAt: NOW - 30_000 }), NOW + wait);
    expect(later?.quiet).toBe(true);
    expect(quietCheckIn([later ?? undefined], NOW + wait)).toBeNull();
    // Never a busy loop, whatever the clocks say.
    expect(quietCheckIn([view({ quietAt: NOW - 5000 })], NOW)).toBe(1000);
  });
});

describe("the title fallback", () => {
  it("reads a braille spinner as something working and Claude's mark as Claude, idle", () => {
    expect(fromTitle("⠐ Thinking")).toEqual({ state: "working", name: null });
    expect(fromTitle("⣿ x")).toEqual({ state: "working", name: null });
    expect(fromTitle("✳ Fix tests")).toEqual({ state: "idle", name: "Claude" });
    expect(fromTitle("✳")).toEqual({ state: "idle", name: "Claude" });
  });
  it("guesses nothing from any other title", () => {
    for (const t of ["zsh", "vim ✳ notes", "✳notes", "⠐", "⠐Thinking", "x ⠐ y", "", null, undefined]) expect(fromTitle(t)).toBeNull();
  });
  it("is used when nothing was reported, and worded as a guess", () => {
    expect(resolveAgent(session({ oscTitle: "⠐ Thinking" }), NOW)).toEqual({ name: null, state: "working", evidence: "title", quiet: false, stale: false });
    expect(resolveAgent(session({ oscTitle: "✳ Fix tests" }), NOW)).toEqual({ name: "Claude", state: "idle", evidence: "title", quiet: false, stale: false });
    expect(resolveAgent(session({ oscTitle: "zsh" }), NOW)).toBeNull();
    expect(resolveAgent(session(), NOW)).toBeNull();
  });
  it("is skipped once the shell has shown it is back at a prompt", () => {
    expect(resolveAgent(session({ oscTitle: "✳ Fix tests", commandRunning: false, lastExitCode: 0 }), NOW)).toBeNull();
    // Without an exit code the shell has no integration, so `commandRunning: false` says nothing.
    expect(resolveAgent(session({ oscTitle: "✳ Fix tests", commandRunning: false, lastExitCode: null }), NOW)?.evidence).toBe("title");
    expect(resolveAgent(session({ oscTitle: "✳ Fix tests", commandRunning: true, lastExitCode: 0 }), NOW)?.evidence).toBe("title");
  });
  it("never beats a report", () => {
    expect(resolveAgent(reported({ state: "blocked", app: "codex" }, { oscTitle: "✳ Fix tests" }), NOW)).toMatchObject({ evidence: "reported", name: "Codex", state: "needs-you" });
    // A report is the program speaking, so it stands at a prompt too (the host drops it when the shell is known to be back).
    expect(resolveAgent(reported({ state: "idle" }, { commandRunning: false, lastExitCode: 0 }), NOW)?.evidence).toBe("reported");
  });
});

describe("agentName", () => {
  it("names the programs Mini knows, whatever the case or the suffix", () => {
    expect(agentName("claude")).toBe("Claude");
    expect(agentName("Claude-Code")).toBe("Claude");
    expect(agentName("codex")).toBe("Codex");
    expect(agentName("codex-cli")).toBe("Codex");
    expect([agentName("gemini"), agentName("opencode"), agentName("grok"), agentName("pi"), agentName("kimi")]).toEqual(["Gemini", "OpenCode", "Grok", "pi", "Kimi"]);
  });
  it("never shows an id it does not know: the name becomes an Island card title", () => {
    for (const id of ["Mini", "1Password", "claude-desktop", "constructor", "toString", "__proto__", "", " ", null, undefined]) expect(agentName(id)).toBeNull();
  });
});

describe("staleness", () => {
  const blocked = (lastOutputAt: number) => resolved(reported({ state: "blocked", kind: "permission", app: "claude", at: 50_000 }, { lastOutputAt }));
  it("a report the terminal has printed past for more than the grace is history", () => {
    expect(blocked(50_000 + STALE_GRACE_MS).stale).toBe(false);
    expect(blocked(50_000 + STALE_GRACE_MS + 1).stale).toBe(true);
    for (const state of ["done", "error"]) expect(resolved(reported({ state, at: 50_000 }, { lastOutputAt: 60_000 })).stale).toBe(true);
    // A working or idle program is not waiting on anyone, and without either time there is nothing to compare.
    for (const state of ["working", "idle"]) expect(resolved(reported({ state, at: 50_000 }, { lastOutputAt: 60_000 })).stale).toBe(false);
    expect(resolved(reported({ state: "done", at: 50_000 })).stale).toBe(false);
    expect(resolved(session({ program: { state: "done" }, lastOutputAt: 60_000 })).stale).toBe(false);
  });
  it("a program that keeps saying the same thing is not history: output is measured from when it last said so", () => {
    // Blocked since 50 000, said so again at 56 000 with the rest of that chunk; the state began 6 s before the output.
    const repeated = (seen: unknown, lastOutputAt: number) => resolved(reported({ state: "blocked", kind: "permission", app: "claude", at: 50_000, seen }, { lastOutputAt }));
    expect(repeated(56_000, 56_000)).toMatchObject({ stale: false, since: 50_000 });
    expect(repeated(56_000, 56_000 + STALE_GRACE_MS).stale).toBe(false);
    // Then it really does print past it without reporting.
    expect(repeated(56_000, 56_000 + STALE_GRACE_MS + 1).stale).toBe(true);
    // An older host sends no `seen`, and a value that makes no sense is not believed: both fall back to `at`.
    for (const seen of [undefined, null, "56000", 49_000]) expect(repeated(seen, 56_000).stale).toBe(true);
    expect(sidebarEntries([row(repeated(56_000, 56_000))], null)[0]?.state).toEqual({ active: false, agent: true, loading: false, unread: true });
  });
  it("a stale view asks for nothing and is worded as what was last said", () => {
    const fresh = blocked(50_000 + STALE_GRACE_MS);
    const stale = blocked(50_000 + STALE_GRACE_MS + 1);
    expect(dotState(row(fresh))).toBe("attn");
    expect(dotState(row(stale))).toBe("idle");
    expect(dotState(row(stale, { running: true }))).toBe("busy");
    expect(dotState(row(view({ state: "error", stale: true })))).toBe("idle");
    expect(sidebarEntries([row(fresh)], null)[0]?.state?.unread).toBe(true);
    expect(sidebarEntries([row(stale)], null)[0]?.state).toEqual({ active: false });
    expect(agentAlert(view(), fresh, "zsh · work", false)).not.toBeNull();
    expect(agentAlert(view(), stale, "zsh · work", false)).toBeNull();
    expect(agentAlert(view(), view({ state: "done", stale: true }), "zsh · work", false)).toBeNull();
    expect(agentLine(stale)).toBe("Claude · last said it needs your approval");
    expect(agentLine(view({ state: "needs-you", kind: "question", stale: true }))).toBe("Claude · last said it has a question");
    expect(agentLine(view({ state: "needs-you", kind: "auth", stale: true }))).toBe("Claude · last said it needs you to sign in");
    expect(agentLine(view({ state: "needs-you", stale: true }))).toBe("Claude · last said it needs you");
    expect(agentLine(view({ state: "done", stale: true }))).toBe("Claude · last said it finished");
    expect(agentLine(view({ state: "error", stale: true, name: null }))).toBe("An agent · last said it stopped with an error");
  });
});

describe("agentLine", () => {
  it("words a report as what the program said", () => {
    expect(agentLine(view())).toBe("Claude · working");
    expect(agentLine(view({ progress: 40 }))).toBe("Claude · working · 40%");
    expect(agentLine(view({ progress: 0 }))).toBe("Claude · working · 0%");
    expect(agentLine(view({ progress: 40, msg: "Running tests" }))).toBe("Claude · working · 40% · Running tests");
    expect(agentLine(view({ msg: "x".repeat(61) }))).toBe(`Claude · working · ${"x".repeat(60)}`);
    expect(agentLine(view({ quiet: true, quietMin: 3, msg: "Running tests", progress: 40 }))).toBe("Claude · said working, quiet for 3 min");
    expect(agentLine(view({ state: "needs-you", kind: "permission" }))).toBe("Claude · needs your approval");
    expect(agentLine(view({ state: "needs-you", kind: "question" }))).toBe("Claude · has a question");
    expect(agentLine(view({ state: "needs-you", kind: "auth" }))).toBe("Claude · needs you to sign in");
    expect(agentLine(view({ state: "needs-you" }))).toBe("Claude · needs you");
    expect(agentLine(view({ state: "done" }))).toBe("Claude · finished");
    expect(agentLine(view({ state: "error" }))).toBe("Claude · stopped with an error");
    expect(agentLine(view({ state: "idle" }))).toBe("Claude · idle");
  });
  it("shows the program's note only while it works", () => {
    for (const state of ["needs-you", "done", "error", "idle"] as const) expect(agentLine(view({ state, msg: "Running tests" }))).not.toContain("Running tests");
  });
  it("words a guess as a guess", () => {
    expect(agentLine(view({ evidence: "title", name: null }))).toBe("Looks like an agent is working");
    expect(agentLine(view({ evidence: "title", state: "idle" }))).toBe("Looks like Claude, idle");
  });
  it("says `An agent` for a program it does not know", () => {
    expect(agentLine(view({ name: null }))).toBe("An agent · working");
    expect(agentLine(view({ name: null, state: "needs-you", kind: "permission" }))).toBe("An agent · needs your approval");
  });
});

describe("agentAlert", () => {
  const needs = view({ state: "needs-you", kind: "permission" });
  it("tells the host when a working agent starts waiting for you", () => {
    expect(agentAlert(view(), needs, "zsh · work", false)).toEqual({
      name: "agent.attention",
      data: { title: "zsh · work", agent: "Claude", what: "needs-you", line: "Needs your approval" },
      fallback: { title: "Claude needs you: zsh · work", priority: "high" },
    });
    expect(agentAlert(undefined, view({ state: "needs-you", name: null }), "t", false)).toMatchObject({ data: { agent: "An agent", line: "Needs you" } });
    expect(agentAlert(view({ state: "idle" }), view({ state: "needs-you", kind: "question" }), "t", false)?.data.line).toBe("Has a question");
    expect(agentAlert(view({ state: "done" }), view({ state: "needs-you", kind: "auth" }), "t", false)?.data.line).toBe("Needs you to sign in");
  });
  it("tells the host when a working agent finishes, quietly", () => {
    expect(agentAlert(view(), view({ state: "done" }), "zsh · work", false)).toEqual({
      name: "agent.attention",
      data: { title: "zsh · work", agent: "Claude", what: "done", line: "Finished" },
      fallback: { title: "Claude finished: zsh · work", priority: "normal" },
    });
    expect(agentAlert(view({ state: "idle" }), view({ state: "done" }), "t", false)).toBeNull();
    expect(agentAlert(view({ state: "needs-you" }), view({ state: "done" }), "t", false)).toBeNull();
    expect(agentAlert(undefined, view({ state: "done" }), "t", false)).toBeNull();
  });
  it("says nothing while you look at Terminal, on a guess, or when nothing changed", () => {
    expect(agentAlert(view(), needs, "t", true)).toBeNull();
    expect(agentAlert(view(), view({ state: "needs-you", evidence: "title" }), "t", false)).toBeNull();
    expect(agentAlert(needs, needs, "t", false)).toBeNull();
    expect(agentAlert(needs, view({ state: "needs-you", kind: "question" }), "t", false)).toBeNull();
    expect(agentAlert(view(), undefined, "t", false)).toBeNull();
    expect(agentAlert(needs, view(), "t", false)).toBeNull();
    expect(agentAlert(view(), view({ state: "idle" }), "t", false)).toBeNull();
  });
  it("never fires for an error: the dot turns red instead", () => {
    expect(agentAlert(view(), view({ state: "error" }), "t", false)).toBeNull();
    expect(agentAlert(undefined, view({ state: "error" }), "t", false)).toBeNull();
  });
  it("cuts the title to 60 like the shell-ended alert", () => {
    const a = must(agentAlert(view(), needs, "x".repeat(80), false));
    expect(a.data.title).toBe("x".repeat(60));
    expect(a.fallback.title).toBe(`Claude needs you: ${"x".repeat(60)}`);
  });
  it("never carries the program's own note out of Terminal", () => {
    const msg = "rm -rf everything";
    for (const next of [view({ state: "needs-you", kind: "permission", msg }), view({ state: "done", msg })]) {
      const a = agentAlert(view({ msg }), next, "zsh · work", false);
      expect(a).not.toBeNull();
      expect(JSON.stringify(a)).not.toContain(msg);
    }
    const agent = resolved(reported({ state: "working", app: "claude", msg }));
    expect(agent.msg).toBe(msg);
    expect(JSON.stringify(sidebarEntries([row(agent)], "p1"))).not.toContain(msg);
    expect(subline(row(agent), true)).toContain(msg);
  });
});

describe("the session row", () => {
  it("the dot asks for attention only on a report", () => {
    expect(dotState(row(view({ state: "needs-you" })))).toBe("attn");
    expect(dotState(row(view({ state: "needs-you", evidence: "title" })))).toBe("idle");
    expect(dotState(row(view({ state: "error" })))).toBe("failed");
    expect(dotState(row(view()))).toBe("busy");
    expect(dotState(row(view({ evidence: "title", name: null })))).toBe("busy");
    expect(dotState(row(view({ quiet: true, quietMin: 2 })))).toBe("idle");
    expect(dotState(row(view({ state: "done" })))).toBe("idle");
    expect(dotState(row(view({ state: "idle" }), { lastExit: 1 }))).toBe("failed");
    expect(dotState(row(view({ state: "needs-you" }), { ended: true }))).toBe("ended");
  });
  it("the second line is the agent's line, with the pid as before", () => {
    expect(subline(row(view({ state: "needs-you", kind: "permission" })), false)).toBe("Claude · needs your approval · pid 7");
    expect(subline(row(view({ evidence: "title", name: null }), { pid: undefined }), true)).toBe("Looks like an agent is working");
    expect(subline(row(view(), { ended: true, exitCode: 0 }), true)).toBe("Ended · exit 0");
    expect(subline(row(), true)).toBe("In view · pid 7");
  });
  it("a view carries an agent only when it is asked for one", () => {
    const s = reported({ state: "working", app: "claude" }, { oscTitle: "✳ Fix tests" });
    expect("agent" in toView(s)).toBe(false);
    expect("agent" in toView(session({ oscTitle: "✳ Fix tests" }))).toBe(false);
    expect(toView(s, NOW).agent).toMatchObject({ name: "Claude", state: "working", evidence: "reported" });
    expect("agent" in toView(session({ oscTitle: "zsh" }), NOW)).toBe(false);
  });
});
