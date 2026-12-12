// The agent bar's rules (agentBar.ts): what it says, which buttons fit the agent's state, and what a message becomes.
import { describe, expect, it } from "vitest";
import { parseAgent, type AgentInfo } from "../src/agents";
import { barActions, barPlaceholder, barStatus, canMessage, messageKeys } from "../src/agentBar";
import { shortcutFor, shortcutLabel } from "../src/keys";

const agent = (extra: Record<string, unknown> = {}): AgentInfo => {
  const a = parseAgent({ id: "claude", label: "Claude Code", status: "working", rich: true, since: 1, ...extra });
  if (!a) throw new Error("no agent");
  return a;
};

describe("what the bar says", () => {
  it("names the state in a few words, with the tool when the agent said", () => {
    expect(barStatus(agent({ tool: "Bash" }))).toBe("Working: Bash");
    expect(barStatus(agent({ status: "waiting", reason: "permission", tool: "Edit" }))).toBe("Needs permission: Edit");
    expect(barStatus(agent({ status: "waiting", reason: "question" }))).toBe("Has a question");
    expect(barStatus(agent({ status: "waiting", reason: "input" }))).toBe("Waiting for you");
    expect(barStatus(agent({ status: "done" }))).toBe("Finished");
    expect(barStatus(agent({ status: "failed" }))).toBe("Failed");
    expect(barStatus(agent({ status: "cancelled" }))).toBe("Stopped");
    expect(barStatus(agent({ status: "something-new" }))).toBe("Running");
  });
});

describe("the buttons", () => {
  it("offers Stop while the agent works: Esc for a full-screen agent, Ctrl+C for one it does not know", () => {
    expect(barActions(agent())).toMatchObject([{ id: "stop", keys: "\x1b" }]);
    expect(barActions(agent({ id: "aider", label: "Aider" }))).toMatchObject([{ id: "stop", keys: "\x03" }]);
    expect(barActions(agent({ id: "nobody" }))).toMatchObject([{ id: "stop", keys: "\x03" }]);
    expect(barActions(agent())[0]?.hint).toContain("Esc");
  });

  it("offers Allow and Deny on Claude Code's permission request, and nothing it cannot be sure of", () => {
    const ask = { status: "waiting", reason: "permission", tool: "Bash" };
    expect(barActions(agent(ask)).map((x) => [x.id, x.keys])).toEqual([["allow", "1"], ["deny", "\x1b"]]);
    // Another agent's prompt is not known, and a state guessed from the command name is not trusted with an answer.
    expect(barActions(agent({ ...ask, id: "codex", label: "Codex" }))).toEqual([]);
    expect(barActions(agent({ ...ask, rich: false }))).toEqual([]);
  });

  it("offers nothing once the turn is over or the agent asks in words", () => {
    for (const status of ["done", "failed", "cancelled"]) expect(barActions(agent({ status }))).toEqual([]);
    expect(barActions(agent({ status: "waiting", reason: "question" }))).toEqual([]);
  });
});

describe("the message field", () => {
  it("is closed during a permission request, so a message is never read as its answer", () => {
    const ask = agent({ status: "waiting", reason: "permission" });
    expect(canMessage(ask)).toBe(false);
    expect(barPlaceholder(ask)).toBe("Allow or deny the request first");
    expect(barPlaceholder(agent({ status: "waiting", reason: "permission", id: "codex", label: "Codex" }))).toBe("Answer the request in the terminal first");
    expect(canMessage(agent({ status: "waiting", reason: "question" }))).toBe(true);
    expect(barPlaceholder(agent({ status: "done" }))).toBe("Message Claude Code…");
  });

  it("turns a message into plain keystrokes without control characters", () => {
    expect(messageKeys("  fix the test  ", false)).toBe("fix the test");
    expect(messageKeys("a\x1b[201~b\x03c\x00", true)).toBe("a[201~bc");
    expect(messageKeys("  \n ", true)).toBeNull();
    expect(messageKeys("x".repeat(20_000), false)).toHaveLength(16_384);
  });

  it("keeps several lines together: one bracketed paste where the program takes it, joined with spaces otherwise", () => {
    expect(messageKeys("one\r\ntwo\nthree", true)).toBe("\x1b[200~one\ntwo\nthree\x1b[201~");
    expect(messageKeys("one\r\n  two\n\nthree", false)).toBe("one two three");
  });
});

describe("the shortcut", () => {
  it("is Cmd+L on a Mac and Ctrl+Shift+L elsewhere", () => {
    const k = (key: string, mods: Record<string, boolean>) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
    expect(shortcutFor(k("l", { metaKey: true }), "mac", false)).toBe("agentBar");
    expect(shortcutFor(k("L", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("agentBar");
    expect(shortcutFor(k("l", { ctrlKey: true }), "linux", false)).toBeNull();
    expect(shortcutLabel("agentBar", "mac")).toBe("⌘L");
  });
});
