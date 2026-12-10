// Kin, "the Agent run that found it": a tab the Agent opens names the chat whose run opened it (core/kinFound.ts), filled in
// by the guard on browser.navigate.v1, never by the model.
import { describe, expect, it } from "vitest";
import { RunGuard } from "../src/core/guard";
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
