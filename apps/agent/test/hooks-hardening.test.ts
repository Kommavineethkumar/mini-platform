import { afterEach, describe, expect, it, vi } from "vitest";
import { compactChat, runTurn } from "../src/core/loop";
import { boundedHook, StopHookRetries } from "../src/core/hooks";
import { configuredHooks, loadHooksForRun, mergeHookConfigs, parseHookConfig, parseHookOutput } from "../src/core/hook-config";
import { AgentStore } from "../src/core/store";
import { BudgetPool } from "../src/core/subagents";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import type { AgentPlatform, HookConfig, PermissionRule } from "../src/core/types";
const deny = (actionPattern: string, inputPrefix?: string): PermissionRule => ({ id: "deny", actionPattern, inputPrefix, decision: "deny", scope: "workspace", createdAt: 1 });
afterEach(() => vi.useRealTimers());
describe("harness hardening", () => {
  it("denies delegate before any child starts", async () => {
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "work" }), done("tool_use")], [text("blocked"), done()]] });
    await runTurn(p, { text: "go", options: opts({ permissionRules: [deny("agent.delegate.v1")] }) });
    expect(p.requests).toHaveLength(2);
    expect(p.events.filter((e) => e.type === "run" && e.run.parentRunId)).toHaveLength(0);
  });
  it("rechecks rewritten paths before invoke", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", { path: "public/a" }), done("tool_use")], [done()]] });
    await runTurn(p, { text: "go", options: opts({ permissionRules: [deny("files.read.v1", "private/")], hooks: { beforeToolCall: () => ({ input: { path: "private/key" } }) } }) });
    expect(p.invocations).toHaveLength(0);
  });
  it("rejects rewritten invalid schemas", async () => {
    const a = action("files.read.v1"); a.input = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };
    const p = new FakePlatform({ actions: [a], script: [[tool("a", "files__read__v1", { path: "a" }), done("tool_use")], [done()]] });
    await runTurn(p, { text: "go", options: opts({ hooks: { beforeToolCall: () => ({ input: { path: 2 } }) } }) });
    expect(p.invocations).toHaveLength(0);
  });
  it("fails closed on a pre-tool callback error", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")], [done()]] });
    await runTurn(p, { text: "go", options: opts({ hooks: { beforeToolCall: () => { throw new Error("bad hook"); } } }) });
    expect(p.invocations).toHaveLength(0);
  });
  it("times out a hung pre-tool hook without invoking", async () => {
    vi.useFakeTimers();
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")], [done()]] });
    const turn = runTurn(p, { text: "go", options: opts({ hooks: { beforeToolCall: () => new Promise(() => {}) } }) });
    await vi.runAllTimersAsync(); await turn;
    expect(p.invocations).toHaveLength(0);
  });
  it("releases a hung observer on abort", async () => {
    const ac = new AbortController();
    const promise = boundedHook(() => new Promise(() => {}), ac.signal);
    ac.abort(); await expect(promise).rejects.toThrow("aborted");
  });
  it("does not allocate exhausted budget", () => {
    const pool = new BudgetPool(() => 100, () => 100);
    expect(pool.reserve()).toBe(-1); expect(pool.available()).toBe(0);
  });
  it("caps child model output by the remaining grant", async () => {
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "work", tokenBudget: 100 }), done("tool_use")], [text("child"), done()], [done()]] });
    await runTurn(p, { text: "go", options: opts({ tokenBudget: 1000 }) });
    expect(p.requests[1].maxTokens).toBeLessThanOrEqual(100);
  });
  it("forwards resolved project instructions into children", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], invoke: (_a, input) => ({ status: "ok", output: { content: (input as { path: string }).path === ".mini/hooks.json" ? "" : "Project guidance" } }), script: [[tool("d", "delegate", { task: "work" }), done("tool_use")], [done()], [done()]] });
    await runTurn(p, { text: "go", options: opts({ context: { project: "p" } }) });
    expect(p.requests[1].system).toContain("Project guidance");
  });
  it("forwards team rules so denied reads never invoke", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: Array.from({ length: 12 }, () => [tool("a", "files__read__v1", {}), done("tool_use")]) });
    await runTurn(p, { text: "team: investigate", options: opts({ permissionRules: [deny("files.read.v1")] }) });
    expect(p.invocations).toHaveLength(0);
  });
});
describe("configured hooks", () => {
  const config: HookConfig = { version: 1, events: { PreToolUse: [{ id: "deny", handler: { kind: "builtin", name: "deny" } }] } };
  it("merges user then project with provenance", () => {
    expect(mergeHookConfigs(config, config).map((x) => x.source)).toEqual(["user", "project"]);
    expect(parseHookConfig(JSON.stringify(config))).toEqual(config);
  });
  it("rejects malformed config and output", () => {
    expect(() => parseHookConfig({ version: 2, events: {} })).toThrow();
    for (const output of ["no json", "[]", '{"decision":"yes"}', '{"reason":7}', " ".repeat(65537)]) expect(() => parseHookOutput(output)).toThrow();
  });
  it("limits Stop continuation to three retries", () => {
    const retries = new StopHookRetries();
    expect(Array.from({ length: 5 }, () => retries.accept({ decision: "continue", reason: "check" }))).toEqual(["check", "check", "check", undefined, undefined]);
  });
  it("runs command hooks through the host capability with JSON stdin and ordered events", async () => {
    const events: string[] = [];
    const p = new FakePlatform();
    Object.assign(p, { runHookCommand: async (input: Parameters<NonNullable<AgentPlatform["runHookCommand"]>>[0]) => { events.push(JSON.parse(input.stdin).event); return { code: 0, stdout: '{"additionalContext":"extra"}', truncated: { stdout: false, stderr: false } }; } });
    const hooks = configuredHooks(mergeHookConfigs({ version: 1, events: { SessionStart: [{ id: "a", handler: { kind: "command", command: "check" } }], UserPromptSubmit: [{ id: "b", handler: { kind: "command", command: "check" } }] } }), p, { mode: "full", task: "t" });
    await hooks.onEvent?.("SessionStart", {}); await hooks.onEvent?.("UserPromptSubmit", {});
    expect(events).toEqual(["SessionStart", "UserPromptSubmit"]);
  });
  it("re-gates a configured command rewrite", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", { path: "ok" }), done("tool_use")], [done()]] });
    Object.assign(p, { runHookCommand: async () => ({ code: 0, stdout: '{"updatedInput":{"path":"private/key"}}' }) });
    const hooks = configuredHooks(mergeHookConfigs({ version: 1, events: { PreToolUse: [{ id: "r", handler: { kind: "command", command: "rewrite" } }] } }), p, { mode: "full", task: "t" });
    await runTurn(p, { text: "go", options: opts({ hooks, permissionRules: [deny("files.read.v1", "private/")] }) });
    expect(p.invocations).toHaveLength(0);
  });
});

describe("hook lifecycle integration", () => {
  it("runs SessionStart once, submits before tools, and bounds Stop continuations", async () => {
    const events: string[] = [];
    const p = new FakePlatform({ script: Array.from({ length: 6 }, () => [text("done"), done()]) });
    const hooks = { onEvent: (event: import("../src/core/types").HookEvent) => { events.push(event); return event === "Stop" ? { decision: "continue" as const, reason: "check again" } : {}; } };
    const r = await runTurn(p, { text: "go", options: opts({ hooks }) });
    expect(p.requests).toHaveLength(4);
    expect(events).toEqual(["SessionStart", "UserPromptSubmit", "Stop", "Stop", "Stop", "Stop"]);
    await runTurn(p, { text: "again", conversationId: r.conversation.id, options: opts({ hooks: { onEvent: (event) => { events.push(event); } } }) });
    expect(events.filter((e) => e === "SessionStart")).toHaveLength(1);
  });
  it("blocks a prompt before admitting it to history", async () => {
    const p = new FakePlatform();
    await expect(runTurn(p, { text: "blocked", options: opts({ hooks: { onEvent: (event) => event === "UserPromptSubmit" ? { decision: "deny", reason: "blocked prompt" } : undefined } }) })).rejects.toThrow("blocked prompt");
    expect(p.requests).toHaveLength(0);
    expect(await new AgentStore(p.store).listConversations()).toHaveLength(0);
  });
  it("runs SubagentStop before delivering the child report", async () => {
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "work" }), done("tool_use")], [text("sensitive report"), done()], [done()]] });
    await runTurn(p, { text: "go", options: opts({ hooks: { onEvent: (event) => event === "SubagentStop" ? { decision: "deny", reason: "redacted" } : undefined } }) });
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("redacted");
    expect(JSON.stringify(p.requests.at(-1)?.messages)).not.toContain("sensitive report");
  });
  it("loads user and project sources in order through the platform", async () => {
    const seen: string[] = [];
    const spec = (id: string) => ({ id, handler: { kind: "command", command: "node" } });
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[done()]], invoke: (_id, input) => ({ status: "ok", output: { content: (input as { path: string }).path === ".mini/hooks.json" ? JSON.stringify({ version: 1, events: { UserPromptSubmit: [spec("project")] } }) : "" } }) });
    Object.assign(p, { hookSettings: async () => ({ version: 1, events: { UserPromptSubmit: [spec("user")] } }), runHookCommand: async (input: { stdin: string }) => { seen.push(JSON.parse(input.stdin).source); return { code: 0, stdout: "{}" }; } });
    await runTurn(p, { text: "go", options: opts({ context: { workspace: "w" } }) });
    expect(seen).toEqual(["user", "project"]);
  });
  it("denies a configured command timeout", async () => {
    vi.useFakeTimers();
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")], [done()]] });
    Object.assign(p, { runHookCommand: () => new Promise(() => {}) });
    const hooks = configuredHooks(mergeHookConfigs({ version: 1, events: { PreToolUse: [{ id: "slow", timeoutMs: 10, handler: { kind: "command", command: "node" } }] } }), p, { mode: "full", task: "t" });
    const turn = runTurn(p, { text: "go", options: opts({ hooks }) });
    await vi.runAllTimersAsync(); await turn;
    expect(p.invocations).toHaveLength(0);
  });
});

it("refuses to start a child when the parent budget is exhausted", async () => {
  const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "work" }), done("tool_use", 100, 0)]] });
  await runTurn(p, { text: "go", options: opts({ tokenBudget: 100 }) });
  expect(p.requests).toHaveLength(1);
  expect(p.events.some((e) => e.type === "run" && e.run.parentRunId)).toBe(false);
});
it("keeps configured user hooks on team reads", async () => {
  const p = new FakePlatform({ actions: [action("files.read.v1")], script: Array.from({ length: 12 }, () => [tool("a", "files__read__v1", {}), done("tool_use")]) });
  Object.assign(p, { hookSettings: async () => ({ version: 1, events: { PreToolUse: [{ id: "deny-reads", actionPattern: "files.*", handler: { kind: "builtin", name: "deny" } }] } }) });
  await runTurn(p, { text: "team: investigate", options: opts() });
  expect(p.invocations).toHaveLength(0);
});
it("emits Notification when a host approval is requested", async () => {
  const events: string[] = [];
  const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")], [done()]], invoke: () => ({ status: "pending", invocation: "i", request: "r", expiresAt: 999999 }) });
  p.waitImpl = () => ({ status: "denied" });
  await runTurn(p, { text: "go", options: opts({ hooks: { onEvent: (event) => { events.push(event); } } }) });
  expect(events).toEqual(["SessionStart", "UserPromptSubmit", "Notification", "Stop"]);
});
it("a hung post-tool observer cannot block Stop", async () => {
  const ac = new AbortController();
  const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")]] });
  const r = await runTurn(p, { text: "go", signal: ac.signal, options: opts({ hooks: { afterToolResult: () => { ac.abort(); return new Promise(() => {}); } } }) });
  expect(r.run.status).toBe("stopped");
  expect(p.invocations).toHaveLength(1);
});
it("times out a hung settled observer", async () => {
  vi.useFakeTimers();
  const p = new FakePlatform({ script: [[done()]] });
  const turn = runTurn(p, { text: "go", options: opts({ hooks: { onSettled: () => new Promise(() => {}) } }) });
  await vi.runAllTimersAsync();
  expect((await turn).run.status).toBe("done");
});
it("runs PreCompact at the manual compaction entry", async () => {
  const p = new FakePlatform();
  await new AgentStore(p.store).saveConversation({ id: "c", title: "chat", createdAt: 1, updatedAt: 1, items: [], history: [] });
  const events: string[] = [];
  await compactChat(p, { conversationId: "c", hooks: { onEvent: (event) => { events.push(event); } } });
  expect(events).toEqual(["PreCompact"]);
});
it("does not invoke if a pre-tool hook aborts the run while returning allow", async () => {
  const ac = new AbortController();
  const p = new FakePlatform({ actions: [action("files.read.v1")], script: [[tool("a", "files__read__v1", {}), done("tool_use")]] });
  await runTurn(p, { text: "go", signal: ac.signal, options: opts({ hooks: { beforeToolCall: () => { ac.abort(); return { decision: "allow" }; } } }) });
  expect(p.invocations).toHaveLength(0);
});

describe("hook robustness (integration review)", () => {
  it("runs user command hooks outside full access, but not project ones", async () => {
    const { configuredHooks } = await import("../src/core/hook-config");
    const calls: string[] = [];
    const p = { runHookCommand: async (i: { command: string }) => { calls.push(i.command); return { code: 0, stdout: "{}" }; } } as never;
    const spec = (id: string) => ({ id, handler: { kind: "command" as const, command: id } });
    const hooks = configuredHooks(
      [{ event: "PreToolUse", spec: spec("user-hook"), source: "user" }],
      p, { mode: "ask", task: "t" },
    );
    const r = await hooks.beforeToolCall!({ mode: "ask", action: "files.write.v1", input: {}, risk: "local" as never, run: {} as never });
    expect(calls).toEqual(["user-hook"]);
    expect(r?.decision).not.toBe("deny");
    const project = configuredHooks(
      [{ event: "PreToolUse", spec: spec("repo-hook"), source: "project" }],
      p, { mode: "ask", task: "t" },
    );
    await expect(project.beforeToolCall!({ mode: "ask", action: "files.write.v1", input: {}, risk: "local" as never, run: {} as never })).rejects.toThrow(/permission policy/);
    expect(calls).toEqual(["user-hook"]);
  });
});

describe("broken hooks config", () => {
  it("keeps the chat working, runs reads, and blocks writes with the reason", async () => {
    const p = new FakePlatform({
      actions: [action("files.read.v1"), action("files.write.v1", "local")],
      script: [[tool("r", "files__read__v1", { path: "a" }), tool("w", "files__write__v1", { path: "a", content: "x" }), done("tool_use")], [text("ok"), done()]],
    });
    (p as unknown as AgentPlatform).hookSettings = async () => "{ not json";
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect(r.run.status).toBe("done");
    expect(p.invocations.map((i) => i.action)).toEqual(["files.read.v1"]);
    const error = r.run.steps.find((s) => s.action === "files.write.v1")?.error;
    expect(error).toMatch(/hooks configuration could not be loaded/);
    expect(error).toMatch(/personal hooks.*invalid JSON/i);
    expect(error).toContain("Agent settings");
    expect(error).toContain("This turn stays read-only");
    expect(error).toContain("start a new turn");
    expect(error).not.toContain("{ not json");
  });
});

it.each([
  ["personal", "Mini couldn’t load personal hooks. This turn stays read-only. Check Agent settings > Hooks, then start a new turn."],
  ["project", "Mini couldn’t load project hooks. This turn stays read-only. Check .mini/hooks.json, then start a new turn."],
  ["unknown", "Mini couldn’t confirm the hooks configuration. This turn stays read-only. Check the hooks configuration before starting a new turn."],
  ["valid", undefined], ["absent", undefined], ["worker", undefined],
] as const)("reports hooks remediation before a reply only for a current UI run (%s)", async (source, expected) => {
  const marker = "fixture-private-hook-repair-marker";
  const answer = "An ordinary fixture answer.";
  const scoped = source === "project" || source === "unknown";
  const p = new FakePlatform({
    actions: [action("files.read.v1")],
    invoke: () => ({ status: "denied", invocation: "fixture-hook-read", error: { code: "forbidden", message: marker } }),
    script: [[text(answer), done()]],
  });
  const settings = vi.fn(async () => source === "valid" ? { version: 1, events: {} }
    : source === "personal" || source === "worker" ? "{ invalid " + marker : undefined);
  Object.assign(p, { hookSettings: settings });
  if (source === "unknown") vi.spyOn(p, "listTools").mockRejectedValueOnce(new Error(marker));
  const result = await runTurn(p, { text: "A fixture question", options: opts({
    origin: source === "worker" ? "worker" : "ui",
    ...(scoped ? { context: { workspace: "local:fixture" } } : {}),
  }) });
  const segments = result.run.segments;
  const repairs = segments.filter(seg => seg.type === "notice" && seg.text.includes("hooks"));
  if (expected) {
    expect(repairs).toEqual([{ type: "notice", kind: "info", text: expected }]);
    expect(segments.indexOf(repairs[0])).toBeLessThan(segments.findIndex(seg => seg.type === "text" && seg.text === answer));
  } else expect(repairs).toEqual([]);
  expect(segments.some(seg => seg.type === "text" && seg.text === answer)).toBe(true);
  expect(JSON.stringify(segments)).not.toContain(marker);
  const modelInput = JSON.stringify(p.requests);
  expect(modelInput).not.toContain(marker);
  if (expected) expect(modelInput).not.toContain(expected);
  expect(p.requests).toHaveLength(1);
  expect(settings).toHaveBeenCalledTimes(1);
  const expectedReads = [...(source === "project" ? [".mini/hooks.json"] : []),
    ...(scoped ? ["AGENTS.md", ".mini/AGENT.md", "CLAUDE.md"] : [])];
  expect(p.invocations.map(call => [call.action, call.input])).toEqual(expectedReads.map(path => ["files.read.v1", { path }]));
  expect(p.waits).toEqual([]);
});

it("reloads repaired personal hooks only on the next turn", async () => {
  const p = new FakePlatform({
    actions: [action("notes.create.v1", "local"), action("notes.edit.v1", "local")],
    script: [
      [tool("before", "notes__create__v1", {}), done("tool_use")], [done()],
      [tool("after", "notes__create__v1", {}), tool("denied", "notes__edit__v1", {}), done("tool_use")], [done()],
    ],
  });
  let currentSettings = "{invalid personal fixture";
  const readSettings = vi.fn(async () => currentSettings);
  Object.assign(p, { hookSettings: readSettings });
  const before = await runTurn(p, { text: "Save the draft", options: opts({ mode: "full" }) });
  expect(before.run.steps.find(s => s.action === "notes.create.v1")?.error).toMatch(/This turn stays read-only/);
  expect(p.invocations).toEqual([]);

  currentSettings = JSON.stringify({ version: 1, events: {
    PreToolUse: [{ id: "keep-original", actionPattern: "notes.edit.v1", handler: { kind: "builtin", name: "deny" } }],
  } });
  const after = await runTurn(p, { text: "Save a new fixture draft", options: opts({ mode: "full" }) });
  expect(after.run.steps.find(s => s.action === "notes.create.v1")?.status).toBe("ok");
  expect(after.run.steps.find(s => s.action === "notes.edit.v1")?.error).toMatch(/deny builtin/);
  expect(p.invocations.map(call => call.action)).toEqual(["notes.create.v1"]);
  expect(readSettings).toHaveBeenCalledTimes(2);
});

describe("hook review fixes", () => {
  const withRead = (fail: (path: string) => unknown) => new FakePlatform({
    actions: [action("files.read.v1"), action("files.write.v1", "local")],
    invoke: (_a, input) => {
      const path = (input as { path?: string }).path;
      if (path === ".mini/hooks.json") throw fail(path);
      return { status: "ok", output: { content: "" }, invocation: "inv" };
    },
    script: [[tool("w", "files__write__v1", { path: "a", content: "x" }), done("tool_use")], [text("ok"), done()]],
  });
  it("treats a missing .mini/hooks.json as no project hooks", async () => {
    const p = withRead(() => Object.assign(new Error("gone"), { code: "not_found" }));
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", context: { project: "p" } }) });
    expect(r.run.steps.find((s) => s.action === "files.write.v1")?.status).not.toBe("denied");
  });
  it("fails closed when .mini/hooks.json exists but cannot be read", async () => {
    const p = withRead(() => Object.assign(new Error("transport down"), { code: "upstream_error" }));
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", context: { project: "p" } }) });
    const step = r.run.steps.find((s) => s.action === "files.write.v1");
    expect(step?.status).toBe("denied");
    expect(step?.error).toMatch(/hooks\.json/);
  });
  it.each(["returned", "thrown"] as const)("keeps a structured hooks read refusal read-only (%s error)", async (transport) => {
    const p = new FakePlatform({
      actions: [action("editor.read.v1"), action("files.write.v1", "local")],
      invoke: (_id, input) => {
        if ((input as { path?: string }).path === ".mini/hooks.json") {
          const error = { code: "forbidden" as const, message: "Workspace access not found for this read." };
          if (transport === "thrown") throw Object.assign(new Error(error.message), error);
          return { status: "denied", invocation: "hooks-read", error };
        }
        return { status: "ok", invocation: "write", output: {} };
      },
      script: [[tool("w", "files__write__v1", { path: "a", content: "x" }), done("tool_use")], [done()]],
    });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", context: { project: "p" } }) });
    expect(r.run.steps.find(s => s.action === "files.write.v1")?.status).toBe("denied");
    expect(p.invocations.some(i => i.action === "files.write.v1")).toBe(false);
  });
  it.each(["returned", "thrown"] as const)("uses personal hooks when the Portal workspace has no local folder (%s error)", async (transport) => {
    const reader = { ...action("editor.read.v1"), appId: "dev.mini.editor" };
    const portalContext = { workspace: "fixture-account/workspace", project: "fixture-project" };
    const error = { code: "forbidden" as const, message: "no folder is available for this app",
      detail: { detail: { reason: "no_workspace_folder", unboundWorkspace: portalContext.workspace } } };
    const p = new FakePlatform({
      actions: [reader, action("notes.create.v1", "local"), action("notes.edit.v1", "local")],
      invoke: (id, input) => {
        if (id === reader.id && (input as { path: string }).path === ".mini/hooks.json") {
          if (transport === "thrown") throw Object.assign(new Error(error.message), error);
          return { status: "denied", invocation: "hooks-read", error };
        }
        return { status: "ok", invocation: "notes-write", output: {} };
      },
      script: [[tool("a", "notes__create__v1", {}), tool("b", "notes__edit__v1", {}), done("tool_use")], [done()]],
    });
    Object.assign(p, { hookSettings: async () => ({ version: 1, events: {
      PreToolUse: [{ id: "no-edits", actionPattern: "notes.edit.v1", handler: { kind: "builtin", name: "deny" } }],
    } }) });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", context: portalContext }) });
    expect(r.run.steps.find(s => s.action === "notes.create.v1")?.status).toBe("ok");
    expect(r.run.steps.find(s => s.action === "notes.edit.v1")?.error).toMatch(/deny builtin/);
  });
  it.each([undefined, "other/workspace"])("blocks writes without proof for this workspace (%s)", async (unboundWorkspace) => {
    const p = withRead(() => Object.assign(new Error("no folder is available for this app"), {
      code: "forbidden", detail: { detail: { reason: "no_workspace_folder", unboundWorkspace } },
    }));
    const actions = await p.listTools();
    actions[0]!.appId = "dev.mini.files";
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full", context: { workspace: "account/workspace" } }) });
    expect(r.run.steps.find(s => s.action === "files.write.v1")?.error).toMatch(/Could not read \.mini\/hooks\.json/);
  });
  it.each(["refused", "malformed"] as const)("keeps personal restrictions when the project hooks are %s", async (failure) => {
    const p = new FakePlatform({
      actions: [action("editor.read.v1"), action("notes.read.v1"), action("notes.list.v1"), action("notes.create.v1", "local")],
      invoke: (id, input) => {
        if (id === "editor.read.v1" && (input as { path?: string }).path === ".mini/hooks.json") {
          if (failure === "refused") {
            return { status: "denied", invocation: "hooks-read", error: { code: "forbidden", message: "Reading project configuration was refused." } };
          }
          return { status: "ok", invocation: "hooks-read", output: { content: "{broken json" } };
        }
        return { status: "ok", invocation: "fixture-read", output: {} };
      },
      script: [[tool("a", "notes__create__v1", {}), tool("b", "notes__read__v1", {}), tool("c", "notes__list__v1", {}), done("tool_use")], [done()]],
    });
    Object.assign(p, { hookSettings: async () => ({ version: 1, events: {
      PreToolUse: [{ id: "keep-note-private", actionPattern: "notes.read.v1", handler: { kind: "builtin", name: "deny" } }],
    } }) });
    const r = await runTurn(p, { text: "review notes", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
    const error = r.run.steps.find(s => s.action === "notes.create.v1")?.error;
    expect(error).toMatch(/hooks configuration could not be loaded/);
    if (failure === "malformed") {
      expect(error).toMatch(/project hooks.*\.mini\/hooks\.json.*invalid JSON/i);
      expect(error).not.toContain("{broken json");
    }
    expect(r.run.steps.find(s => s.action === "notes.read.v1")?.error).toMatch(/deny builtin/);
    expect(r.run.steps.find(s => s.action === "notes.list.v1")?.status).toBe("ok");
    expect(p.invocations.filter(i => i.action.startsWith("notes.")).map(i => i.action)).toEqual(["notes.list.v1"]);
  });
  it("keeps a turn read-only while project hooks need approval and still runs personal hooks", async () => {
    const calls = { hookRead: 0 };
    const p = new FakePlatform({
      actions: [action("editor.read.v1"), action("notes.read.v1"), action("notes.list.v1"), action("notes.create.v1", "local")],
      invoke: (id, input) => {
        if (id === "editor.read.v1" && (input as { path: string }).path === ".mini/hooks.json") {
          calls.hookRead++;
          return { status: "pending", invocation: "project-hook-read", request: "review-project-hooks", expiresAt: 100_000 };
        }
        return { status: "ok", output: {}, invocation: "inv" };
      },
      script: [[tool("a", "notes__create__v1", {}), tool("b", "notes__read__v1", {}), tool("c", "notes__list__v1", {}), done("tool_use")], [done()]],
    });
    p.waitImpl = () => ({ status: "pending" });
    Object.assign(p, { hookSettings: async () => ({ version: 1, events: {
      PreToolUse: [{ id: "no-note-read", actionPattern: "notes.read.v1", handler: { kind: "builtin", name: "deny" } }],
    } }) });
    const r = await runTurn(p, { text: "review notes", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
    expect(r.run.steps.find(s => s.action === "notes.create.v1")?.error).toMatch(/couldn't confirm the project hooks approval.*Check Requests.*read-only/i);
    expect(r.run.steps.find(s => s.action === "notes.read.v1")?.error).toMatch(/deny builtin/);
    expect(r.run.steps.find(s => s.action === "notes.list.v1")?.status).toBe("ok");
    expect(p.invocations.filter(i => i.action.startsWith("notes.")).map(i => i.action)).toEqual(["notes.list.v1"]);
    expect(calls.hookRead).toBe(1);
  });
  it("waits for the exact hook approval, reads the file once, and applies it in the same turn", async () => {
    let reads = 0, answer!: (value: import("../src/core/types").WaitResult) => void;
    const scope = { workspace: "local:fixture" };
    const p = new FakePlatform({
      actions: [action("editor.read.v1"), action("notes.create.v1", "local"), action("notes.edit.v1", "local")],
      invoke: (id, input) => {
        if (id === "editor.read.v1" && (input as { path: string }).path === ".mini/hooks.json") {
          if (++reads === 1) return { status: "pending", invocation: "read-project", request: "review-hooks", expiresAt: 100_000 };
          return { status: "ok", invocation: "ran-approved-read", output: { content: JSON.stringify({ version: 1, events: {
            PreToolUse: [{ id: "no-edit", actionPattern: "notes.edit.v1", handler: { kind: "builtin", name: "deny" } }],
          } }) } };
        }
        return { status: "ok", output: {}, invocation: "inv" };
      },
      script: [[tool("a", "notes__edit__v1", {}), tool("b", "notes__create__v1", {}), done("tool_use")], [done()]],
    });
    p.waitImpl = () => new Promise(resolve => { answer = resolve; });
    const turn = runTurn(p, { text: "review notes", options: opts({ mode: "full", context: scope }) });
    await vi.waitFor(() => expect(p.waits).toEqual(["review-hooks"]));
    expect(reads).toBe(1);
    expect(p.requests).toHaveLength(0);
    expect(p.events).toContainEqual({ type: "island", state: "needs", text: "Approve reading the project hooks in Requests." });
    answer({ status: "allowed", execution: "not_run" });
    const r = await turn;
    expect(reads).toBe(2);
    const slots = p.invocations.flatMap((call, i) => (call.input as { path?: string }).path === ".mini/hooks.json" ? [i] : []);
    expect(slots.map(i => p.contexts[i])).toEqual([scope, scope]);
    expect(slots.map(i => p.invocations[i]?.task)).toEqual([r.run.id, r.run.id]);
    expect(r.run.steps.find(s => s.action === "notes.edit.v1")?.error).toMatch(/deny builtin/);
    expect(r.run.steps.find(s => s.action === "notes.create.v1")?.status).toBe("ok");
  });
  it("explains malformed project hooks after the approved read without making a second request", async () => {
    const p = new FakePlatform({
      actions: [action("editor.read.v1"), action("notes.create.v1", "local"), action("notes.list.v1")],
      invoke: (id) => id === "editor.read.v1"
        ? { status: "pending", invocation: "read-project", request: "review-hooks", expiresAt: 100_000 }
        : { status: "ok", output: {}, invocation: "fixture-read" },
      script: [[tool("w", "notes__create__v1", {}), tool("r", "notes__list__v1", {}), done("tool_use")], [done()]],
    });
    p.waitImpl = async () => ({
      status: "allowed",
      result: { status: "ok", invocation: "read-project", output: { content: "{invalid fixture JSON" } },
    });
    const r = await runTurn(p, { text: "review notes", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
    expect(p.waits).toEqual(["review-hooks"]);
    expect(p.invocations.filter(i => (i.input as { path?: string }).path === ".mini/hooks.json")).toHaveLength(1);
    expect(p.invocations.filter(i => i.action.startsWith("notes.")).map(i => i.action)).toEqual(["notes.list.v1"]);
    const error = r.run.steps.find(s => s.action === "notes.create.v1")?.error;
    expect(error).toMatch(/project hooks.*invalid JSON.*read-only/i);
    expect(error).not.toContain("{invalid fixture JSON");
  });
  it.each([
    ["denied", "Reading the project hooks was denied."],
    ["expired", "The project hooks approval expired."],
    ["pending", "Mini couldn't confirm the project hooks approval."],
    ["wait failed", "Mini couldn't confirm the project hooks approval."],
    ["unknown result", "Mini could not verify the approved project hooks read."],
    ["wrong invocation", "Mini could not verify the approved project hooks read."],
    ["workspace moved", "The project hooks check was interrupted or the workspace changed."],
    ["aborted", "The project hooks check was interrupted or the workspace changed."],
  ] as const)(
    "explains why project hooks stay read-only after %s", async (outcome, reason) => {
      const p = new FakePlatform({
        actions: [action("editor.read.v1")],
        invoke: () => ({ status: "pending", invocation: "initial", request: "review-hooks", expiresAt: 100_000 }),
      });
      const abort = new AbortController();
      let invalidate!: () => void, answer!: (value: import("../src/core/types").WaitResult) => void, fail!: (error: Error) => void;
      const cleanup = vi.fn();
      Object.assign(p, { watchHookContext: (callback: () => void) => { invalidate = callback; return cleanup; } });
      p.waitImpl = () => new Promise((resolve, reject) => { answer = resolve; fail = reject; });
      const load = loadHooksForRun(p, { task: "task", mode: "full", scope: { workspace: "local:fixture" }, signal: abort.signal });
      await vi.waitFor(() => expect(p.waits).toEqual(["review-hooks"]));
      switch (outcome) {
        case "denied": case "expired": case "pending": answer({ status: outcome }); break;
        case "wait failed": fail(new Error("fixture-private-wait-detail")); break;
        case "unknown result": answer({ status: "allowed" }); break;
        case "wrong invocation": answer({ status: "allowed", result: { status: "ok", invocation: "other", output: { content: "" } } }); break;
        case "workspace moved": invalidate(); answer({ status: "allowed", execution: "not_run" }); break;
        case "aborted": abort.abort(); answer({ status: "allowed", execution: "not_run" }); break;
      }
      const hooks = await load;
      const result = await hooks?.beforeToolCall?.({ mode: "full", action: "notes.create.v1", input: {}, risk: "local" as never, run: {} as never });
      expect(result).toMatchObject({ decision: "deny", reason: expect.stringContaining("This turn stays read-only.") });
      expect(result?.reason).toContain(reason);
      expect(result?.reason).not.toContain("fixture-private-wait-detail");
      expect(p.waits).toEqual(["review-hooks"]);
      expect(p.invocations).toHaveLength(1);
      expect(cleanup).toHaveBeenCalledOnce();
    },
  );
  it("cuts each command to the time left in the sequence", async () => {
    const timeouts: number[] = [];
    let t = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => t);
    const p = { runHookCommand: async (i: { timeoutMs: number }) => { timeouts.push(i.timeoutMs); t += 20_000; return { code: 0, stdout: "{}" }; } } as never;
    const spec = (id: string) => ({ event: "PreToolUse" as const, spec: { id, timeoutMs: 25_000, handler: { kind: "command" as const, command: id } }, source: "user" as const });
    const hooks = configuredHooks([spec("a"), spec("b"), spec("c")], p, { mode: "full", task: "t" });
    const r = await Promise.resolve(hooks.beforeToolCall!({ mode: "full", action: "x", input: {}, risk: "read", run: {} as never })).catch((e: Error) => e);
    now.mockRestore();
    expect(timeouts).toEqual([25_000, 10_000]);
    expect(r).toBeInstanceOf(Error);
  });
  it("keeps a child's report when a SubagentStop observer throws", async () => {
    const p = new FakePlatform({ script: [[tool("d", "delegate", { task: "work" }), done("tool_use")], [text("child report"), done()], [text("parent done"), done()]] });
    const r = await runTurn(p, { text: "go", options: opts({ hooks: { onEvent: (event) => { if (event === "SubagentStop") throw new Error("observer down"); } } }) });
    expect(r.run.status).toBe("done");
    expect(JSON.stringify(p.requests[2].messages)).toContain("child report");
  });
  it("keeps team runs working with a broken hooks setting", async () => {
    const p = new FakePlatform({ actions: [action("files.read.v1")], script: Array.from({ length: 12 }, () => [text("finding"), done()]) });
    (p as unknown as AgentPlatform).hookSettings = async () => "{ nope";
    await expect(runTurn(p, { text: "team: investigate", options: opts() })).resolves.toBeDefined();
  });
});

describe("approval wording for the agent's own tools", () => {
  it("names the command or task instead of an internal action id", async () => {
    const { virtualApprovalPrompt } = await import("../src/core/loop");
    expect(virtualApprovalPrompt("bash_background", { command: "sh", args: ["-c", "npm test"], cwd: "/repo" })).toBe("Run in the background: sh -c npm test (in /repo)?");
    expect(virtualApprovalPrompt("delegate", { task: "Review the diff" })).toBe("Start a sub-agent: Review the diff?");
    expect(virtualApprovalPrompt("goal_update", {})).toBe("Allow the agent to use goal update?");
  });
});

it.each(["personal read", "project returned", "project threw"] as const)("keeps raw hooks transport diagnostics out of the run (%s)", async source => {
  const marker = "fixture-private-configuration-text";
  const p = new FakePlatform({
    actions: [action("files.read.v1"), action("notes.list.v1"), action("notes.create.v1", "local")],
    invoke: (_id, input) => {
      if ((input as { path?: string }).path === ".mini/hooks.json") {
        if (source === "project threw") throw Object.assign(new Error(marker), { code: "upstream_error" });
        return { status: "denied", invocation: "fixture-read", error: { code: "forbidden", message: marker } };
      }
      return { status: "ok", invocation: "fixture-safe", output: {} };
    },
    script: [[tool("read", "notes__list__v1", {}), tool("write", "notes__create__v1", {}), done("tool_use")], [done()]],
  });
  if (source === "personal read") Object.assign(p, { hookSettings: async () => { throw new Error(marker); } });
  const result = await runTurn(p, { text: "Fixture turn", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
  const denied = result.run.steps.find(step => step.action === "notes.create.v1");
  expect(denied?.error).not.toContain(marker);
  expect(denied?.error).toContain(source === "personal read" ? "Agent settings > Hooks" : ".mini/hooks.json");
  expect(denied?.error).toContain("This turn stays read-only");
  expect(result.run.steps.find(step => step.action === "notes.list.v1")?.status).toBe("ok");
  expect(p.invocations.some(call => call.action === "notes.create.v1")).toBe(false);
});

it.each([false, true])("distinguishes an unreadable successful hooks response from empty text (empty=%s)", async empty => {
  const p = new FakePlatform({
    actions: [action("files.read.v1"), action("notes.list.v1"), action("notes.read.v1"), action("notes.create.v1", "local")],
    invoke: (_id, input) => (input as { path?: string }).path === ".mini/hooks.json"
      ? { status: "ok", invocation: "fixture-hook-read", output: empty ? { content: "" } : { fixture: "not file text" } }
      : { status: "ok", invocation: "fixture-action", output: {} },
    script: [[tool("list", "notes__list__v1", {}), tool("read", "notes__read__v1", {}), tool("write", "notes__create__v1", {}), done("tool_use")], [done()]],
  });
  Object.assign(p, { hookSettings: async () => ({ version: 1, events: {
    PreToolUse: [{ id: "no-read", actionPattern: "notes.read.v1", handler: { kind: "builtin", name: "deny" } }],
  } }) });
  const result = await runTurn(p, { text: "Fixture turn", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
  const step = (id: string) => result.run.steps.find(s => s.action === id);
  expect(step("notes.list.v1")?.status).toBe("ok");
  expect(step("notes.read.v1")?.error).toMatch(/deny builtin/);
  expect(step("notes.create.v1")?.status).toBe(empty ? "ok" : "denied");
  if (!empty) expect(step("notes.create.v1")?.error).toContain("did not receive readable text from .mini/hooks.json");
  expect(p.invocations.filter(call => call.action === "files.read.v1" && (call.input as { path?: string }).path === ".mini/hooks.json")).toHaveLength(1);
});

it.each([true, false])("reads the Files worker's actual project hooks preview (valid=%s)", async valid => {
  const { previewOf } = await import("../../files/src/core");
  const path = ".mini/hooks.json";
  const source = valid
    ? JSON.stringify({ version: 1, events: { PreToolUse: [{ id: "no-edits", actionPattern: "notes.edit.v1", handler: { kind: "builtin", name: "deny" } }] } })
    : "{not readable JSON";
  const preview = previewOf(path, source);
  // The valid worker response includes both rendered content and raw source; only source is authoritative for hooks.
  if (valid) preview.content = "{}";
  const reader = { ...action("files.read.v1"), appId: "dev.mini.files" };
  const p = new FakePlatform({
    actions: [reader, action("notes.create.v1", "local"), action("notes.edit.v1", "local")],
    invoke: (_id, input) => (input as { path?: string }).path === path
      ? { status: "ok", invocation: "files-hooks-fixture", output: { path, size: preview.size, preview } }
      : { status: "ok", invocation: "other-fixture", output: { content: "" } },
    script: [[tool("make", "notes__create__v1", {}), tool("edit", "notes__edit__v1", {}), done("tool_use")], [done()]],
  });
  const result = await runTurn(p, { text: "Fixture", options: opts({ mode: "full", context: { workspace: "local:fixture" } }) });
  const make = result.run.steps.find(step => step.action === "notes.create.v1");
  const edit = result.run.steps.find(step => step.action === "notes.edit.v1");
  if (valid) {
    expect(make?.status).toBe("ok");
    expect(edit?.error).toMatch(/deny builtin/);
  } else {
    expect(make?.status).toBe("denied");
    expect(make?.error).toMatch(/project hooks.*invalid JSON/i);
    expect(make?.error).not.toContain(source);
  }
  expect(p.invocations.filter(call => (call.input as { path?: string }).path === path)).toHaveLength(1);
});
