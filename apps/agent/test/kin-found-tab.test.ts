// Kin, "the Agent run that found it": a tab the Agent opens names the chat whose run opened it (core/kinFound.ts), filled in
// by the guard on browser.navigate.v1, never by the model. The same guard names the chat on a note or file a run creates (`made`).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KIN_FROM_ACTIONS, RunGuard } from "../src/core/guard";
import { chatKinOfRun, runMayName } from "../src/core/kinFound";
import { runTurn } from "../src/core/loop";
import type { ActionInfo } from "../src/core/types";
import { runMayShare } from "../src/ui/sidebar";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const props = { url: { type: "string" }, runId: { type: "string" }, tabId: { type: "string" }, newTab: { type: "boolean" }, incognito: { type: "boolean" }, kinFrom: { type: "string" } };
const nav: ActionInfo = { ...action("browser.navigate.v1", "external", "browser"), input: { type: "object", properties: props } };
const oldNav: ActionInfo = { ...nav, input: { type: "object", properties: { url: { type: "string" }, runId: { type: "string" }, newTab: { type: "boolean" } } } };
const read: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { ...props } } };

describe("chatKinOfRun", () => {
  it("names the run's chat, or a sub-agent's root chat", () => {
    expect(chatKinOfRun({ conversationId: "c1", steps: [] })).toBe("c1");
    expect(chatKinOfRun({ conversationId: "sub1", rootConversationId: "c1", steps: [] })).toBe("c1");
    expect(chatKinOfRun(undefined)).toBeUndefined();
    expect(chatKinOfRun({ conversationId: "  ", steps: [] })).toBeUndefined();
  });

  it("names nothing for a run walled in a Room, private or Incognito", () => {
    expect(chatKinOfRun({ conversationId: "c1", context: { room: "rm_birch", roomName: "Client Birch" }, steps: [] })).toBeUndefined();
    expect(chatKinOfRun({ conversationId: "c1", context: { incognito: true }, steps: [] })).toBeUndefined();
    expect(chatKinOfRun({ conversationId: "c1", steps: [{ kind: "tool", input: { private: true } } as never] })).toBeUndefined();
    // The hallway is no Room: a run there may name its chat.
    expect(chatKinOfRun({ conversationId: "c1", context: { room: "_hallway" }, steps: [] })).toBe("c1");
  });

  it("is the same rule the Agent's found rows use", () => {
    const runs = [{ context: { room: "rm_birch", roomName: "Birch" } }, { context: { private: true } }, { context: undefined, steps: [{ kind: "tool", output: { incognito: true } }] }, {}];
    for (const r of runs) expect(runMayShare(r as never)).toBe(runMayName(r as never));
  });
});

describe("RunGuard.scope fills in kinFrom", () => {
  const g = () => new RunGuard("full", undefined);

  it("puts the chat on a navigate whose schema takes it, over anything the model wrote", () => {
    expect(g().scope(nav, { url: "https://a.example/" }, "run1", "Task", "c1")).toMatchObject({ kinFrom: "c1", newTab: true, runId: "run1" });
    expect(g().scope(nav, { url: "https://a.example/", kinFrom: "someone-else" }, "run1", "Task", "c1")).toMatchObject({ kinFrom: "c1" });
  });

  it("takes out what the model wrote when the run may name no chat, or the page is Incognito", () => {
    expect(g().scope(nav, { url: "https://a.example/", kinFrom: "c9" }, "run1", "Task")).not.toHaveProperty("kinFrom");
    expect(g().scope(nav, { url: "https://a.example/", incognito: true }, "run1", "Task", "c1")).not.toHaveProperty("kinFrom");
  });

  it("adds nothing for a Browser that does not take it, or to another action", () => {
    expect(g().scope(oldNav, { url: "https://a.example/" }, "run1", "Task", "c1")).not.toHaveProperty("kinFrom");
    expect(g().scope(read, {}, "run1", "Task", "c1")).not.toHaveProperty("kinFrom");
  });
});

describe("RunGuard.scope fills in kinFrom on a note the run creates (Kin `made`)", () => {
  const g = () => new RunGuard("full", undefined);
  const create: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { text: { type: "string" }, pinned: { type: "boolean" }, kinFrom: { type: "string" } } } };
  const oldCreate: ActionInfo = { ...create, input: { type: "object", properties: { text: { type: "string" } } } };
  const update: ActionInfo = { ...action("notes.update.v1", "local", "notes"), input: { type: "object", properties: { id: { type: "string" }, kinFrom: { type: "string" } } } };

  it("puts the chat on notes.create.v1 over anything the model wrote, and nothing else changes", () => {
    expect(g().scope(create, { text: "Plan" }, "run1", "Task", "c1")).toEqual({ text: "Plan", kinFrom: "c1" });
    expect(g().scope(create, { text: "Plan", kinFrom: "someone-else" }, "run1", "Task", "c1")).toEqual({ text: "Plan", kinFrom: "c1" });
  });

  it("takes out what the model wrote when the run may name no chat", () => {
    expect(g().scope(create, { text: "Plan", kinFrom: "c9" }, "run1", "Task")).toEqual({ text: "Plan" });
  });

  it("leaves a Notes that does not take it, and other Notes actions, as they were", () => {
    expect(g().scope(oldCreate, { text: "Plan" }, "run1", "Task", "c1")).toEqual({ text: "Plan" });
    expect(g().scope(update, { id: "n_1", kinFrom: "x" }, "run1", "Task", "c1")).toEqual({ id: "n_1", kinFrom: "x" });
  });

  it("a run's note names the chat the run belongs to, never what the model wrote", async () => {
    const p = new FakePlatform({
      actions: [create],
      script: [[tool("t1", "notes__create__v1", { text: "Plan", kinFrom: "made-up" }), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "ok", output: { id: "n_1", note: { id: "n_1", text: "Plan" } } }),
    });
    const r = await runTurn(p, { text: "go", options: opts() });
    expect(p.invocations[0].input).toMatchObject({ text: "Plan", kinFrom: r.conversation.id });
  });
});

describe("RunGuard.scope fills in kinFrom on a file the run writes with the Editor (Kin `made`)", () => {
  const g = () => new RunGuard("full", undefined);
  const write: ActionInfo = { ...action("editor.write.v1", "local", "editor"), input: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, createDirs: { type: "boolean" }, kinFrom: { type: "string" } } } };
  const oldWrite: ActionInfo = { ...write, input: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } } };
  const readFile: ActionInfo = { ...action("editor.read.v1", "none", "editor"), input: { type: "object", properties: { path: { type: "string" }, kinFrom: { type: "string" } } } };

  it("is one of the actions whose kinFrom the guard fills in", () => {
    expect(KIN_FROM_ACTIONS.has("editor.write.v1")).toBe(true);
    expect(KIN_FROM_ACTIONS.has("editor.read.v1")).toBe(false);
  });

  it("puts the chat on editor.write.v1 over anything the model wrote", () => {
    expect(g().scope(write, { path: "a.ts", content: "x" }, "run1", "Task", "c1")).toEqual({ path: "a.ts", content: "x", kinFrom: "c1" });
    expect(g().scope(write, { path: "a.ts", content: "x", kinFrom: "someone-else" }, "run1", "Task", "c1")).toEqual({ path: "a.ts", content: "x", kinFrom: "c1" });
  });

  it("takes out what the model wrote when the run may name no chat (a Room, private or Incognito run)", () => {
    expect(g().scope(write, { path: "a.ts", content: "x", kinFrom: "c9" }, "run1", "Task")).toEqual({ path: "a.ts", content: "x" });
  });

  it("leaves an Editor that does not take it, and other Editor actions, as they were", () => {
    expect(g().scope(oldWrite, { path: "a.ts", content: "x" }, "run1", "Task", "c1")).toEqual({ path: "a.ts", content: "x" });
    expect(g().scope(readFile, { path: "a.ts", kinFrom: "x" }, "run1", "Task", "c1")).toEqual({ path: "a.ts", kinFrom: "x" });
  });

  it("the Editor's own manifest declares kinFrom on editor.write.v1", () => {
    const m = JSON.parse(readFileSync(new URL("../../editor/manifest.json", import.meta.url), "utf8")) as { actions: { id: string; input?: { properties?: Record<string, { type?: string }>; required?: string[] } }[] };
    const w = m.actions.find((a) => a.id === "editor.write.v1");
    expect(w?.input?.properties?.kinFrom).toMatchObject({ type: "string" });
    expect(w?.input?.required).not.toContain("kinFrom");
  });

  it("a run's write names the chat the run belongs to, never what the model wrote", async () => {
    const p = new FakePlatform({
      actions: [write],
      script: [[tool("t1", "editor__write__v1", { path: "a.ts", content: "x", kinFrom: "made-up" }), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "ok", output: { path: "a.ts", bytes: 1 } }),
    });
    const r = await runTurn(p, { text: "go", options: opts() });
    const call = p.invocations.find((i) => i.action === "editor.write.v1");
    expect(call?.input).toMatchObject({ path: "a.ts", kinFrom: r.conversation.id });
  });
});

describe("RunGuard.scope fills in kinFrom on a shell the run starts with the Terminal (Kin `opened`, round one hundred and forty-four)", () => {
  const g = () => new RunGuard("full", undefined);
  const start: ActionInfo = { ...action("terminal.start.v1", "local", "terminal"), input: { type: "object", properties: { cwd: { type: "string" }, name: { type: "string" }, kinFrom: { type: "string", maxLength: 200 } } } };
  const oldStart: ActionInfo = { ...start, input: { type: "object", properties: { cwd: { type: "string" }, name: { type: "string" } } } };
  const input: ActionInfo = { ...action("terminal.input.v1", "local", "terminal"), input: { type: "object", properties: { text: { type: "string" }, kinFrom: { type: "string" } } } };

  it("is one of the actions whose kinFrom the guard fills in", () => {
    expect(KIN_FROM_ACTIONS.has("terminal.start.v1")).toBe(true);
    expect(KIN_FROM_ACTIONS.has("terminal.input.v1")).toBe(false);
  });

  it("puts the chat on terminal.start.v1 over anything the model wrote, and changes nothing else", () => {
    expect(g().scope(start, { cwd: "/w" }, "run1", "Task", "c1")).toEqual({ cwd: "/w", kinFrom: "c1" });
    expect(g().scope(start, { cwd: "/w", name: "x", kinFrom: "someone-else" }, "run1", "Task", "c1")).toEqual({ cwd: "/w", name: "x", kinFrom: "c1" });
    expect(g().scope(start, undefined, "run1", "Task", "c1")).toEqual({ kinFrom: "c1" });
  });

  it("takes out what the model wrote when the run may name no chat (a Room, private or Incognito run)", () => {
    expect(g().scope(start, { cwd: "/w", kinFrom: "c9" }, "run1", "Task")).toEqual({ cwd: "/w" });
  });

  it("leaves a Terminal that does not take it, and other Terminal actions, as they were", () => {
    expect(g().scope(oldStart, { cwd: "/w" }, "run1", "Task", "c1")).toEqual({ cwd: "/w" });
    expect(g().scope(input, { text: "ls", kinFrom: "x" }, "run1", "Task", "c1")).toEqual({ text: "ls", kinFrom: "x" });
  });

  it("the Terminal's own manifest declares an optional kinFrom on terminal.start.v1", () => {
    const m = JSON.parse(readFileSync(new URL("../../terminal/manifest.json", import.meta.url), "utf8")) as { actions: { id: string; input?: { properties?: Record<string, { type?: string }>; required?: string[] } }[] };
    const s = m.actions.find((a) => a.id === "terminal.start.v1");
    expect(s?.input?.properties?.kinFrom).toMatchObject({ type: "string" });
    expect(s?.input?.required ?? []).not.toContain("kinFrom");
  });

  it("a run's start names the chat the run belongs to, never what the model wrote", async () => {
    const p = new FakePlatform({
      actions: [start],
      script: [[tool("t1", "terminal__start__v1", { cwd: "/w", kinFrom: "made-up" }), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "ok", output: { sessionId: "pty_1" } }),
    });
    const r = await runTurn(p, { text: "go", options: opts() });
    const call = p.invocations.find((i) => i.action === "terminal.start.v1");
    expect(call?.input).toMatchObject({ cwd: "/w", kinFrom: r.conversation.id });
  });
});

describe("a run's navigate carries its chat", () => {
  it("names the chat the run belongs to", async () => {
    const p = new FakePlatform({
      actions: [nav],
      script: [[tool("t1", "browser__navigate__v1", { url: "https://a.example/", kinFrom: "made-up" }), done("tool_use")], [text("ok"), done()]],
      invoke: () => ({ status: "ok", output: { ok: true, tabId: "agent-tab-1", url: "https://a.example/", title: "A" } }),
    });
    const r = await runTurn(p, { text: "go", options: opts() });
    expect(p.invocations[0].input).toMatchObject({ url: "https://a.example/", kinFrom: r.conversation.id });
  });
});

describe("RunGuard.scope fills in kinFrom on the tab a web search opens", () => {
  const search: ActionInfo = { ...action("browser.search.v1", "external", "browser"), input: { type: "object", properties: { query: { type: "string" }, newTab: { type: "boolean" }, tabId: { type: "string" }, runId: { type: "string" }, kinFrom: { type: "string", maxLength: 200 } } } };

  it("is one of the actions whose kinFrom the guard fills in", () => {
    expect(KIN_FROM_ACTIONS.has("browser.search.v1")).toBe(true);
  });

  it("puts the chat on the search over anything the model wrote", () => {
    const out = new RunGuard("full", undefined).scope(search, { query: "q", kinFrom: "someone-else" }, "run1", "Task", "c1") as Record<string, unknown>;
    expect(out).toMatchObject({ query: "q", kinFrom: "c1", runId: "run1" });
  });
});
