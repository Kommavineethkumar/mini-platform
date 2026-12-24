// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { restingParams, withoutHandoff } from "./agentHandoff";
import { fromLayout, toLayout } from "./layout";
import { captureLayout, parseSavedLayout } from "./savedLayouts";

const AGENT = "dev.mini.agent";

describe("a hand-off to the Agent is used once", () => {
  it("leaves only what says where the view is once its frame has it", () => {
    expect(withoutHandoff(AGENT, { prompt: "Tidy", send: true, source: "palette", conversationId: "c1" })).toEqual({ conversationId: "c1" });
    expect(withoutHandoff(AGENT, { attachments: [{ kind: "terminal", text: "ls" }], source: "pair" })).toBeUndefined();
    expect(withoutHandoff(AGENT, { skills: true })).toBeUndefined();
  });

  it("so is something sent to the phone: Remote's view keeps nothing of it, and nothing saved is ever sent", () => {
    const REMOTE = "dev.mini.remote", sent = { intent: "share.url", data: { url: "https://a.test" }, from: "dev.mini.browser" };
    expect(withoutHandoff(REMOTE, sent)).toBeUndefined();
    expect(withoutHandoff(REMOTE, { ...sent, pairAt: 1 })).toEqual({ pairAt: 1 });
    expect(restingParams(REMOTE, sent)).toBeUndefined();
    const at = { pairAt: 1 };
    expect(restingParams(REMOTE, at)).toBe(at);
    // The Browser's own hand-offs are its own to read.
    expect(withoutHandoff("dev.mini.browser", sent)).toBe(sent);
  });

  it("does not touch params without a hand-off, or another app's", () => {
    const at = { conversationId: "c1", agents: "1", agentRun: "r1" }, note = { text: "hello", prompt: "x" };
    expect(withoutHandoff(AGENT, at)).toBe(at);
    expect(withoutHandoff("dev.mini.notes", note)).toBe(note);
    expect(withoutHandoff(AGENT, undefined)).toBeUndefined();
  });

  it("never sends a question found in something saved: it waits as a draft", () => {
    expect(restingParams(AGENT, { prompt: "Tidy", send: true, source: "dashboard" })).toEqual({ prompt: "Tidy", source: "dashboard" });
    expect(restingParams(AGENT, { prompt: "Tidy", source: "palette" })).toEqual({ prompt: "Tidy" });
    expect(restingParams("dev.mini.browser", { url: "https://a.test", source: "palette" })).toEqual({ url: "https://a.test", source: "palette" });
    expect(restingParams("core", { app: AGENT, view: "main", context: { workspace: "w2" }, params: { prompt: "Tidy", send: true } }))
      .toEqual({ app: AGENT, view: "main", context: { workspace: "w2" }, params: { prompt: "Tidy" } });
  });

  it("holds for a restored window: panes, dock and side panel", () => {
    const params = { prompt: "Tidy", send: true, source: "sidebar" };
    const l = fromLayout(toLayout({ mode: 1, items: [
      { id: "a", appId: AGENT, viewId: "main", slot: "pane", params },
      { id: "b", appId: AGENT, viewId: "main", slot: "dock", params },
      { id: "c", appId: AGENT, viewId: "panel", slot: "sidebar-panel", params },
    ] }));
    expect(l.items.map((i) => i.params)).toEqual(Array(3).fill({ prompt: "Tidy", source: "sidebar" }));
  });

  it("holds for a room or saved layout that kept one", () => {
    const l = { mode: 1 as const, items: [{ id: "a", appId: AGENT, viewId: "main", slot: "pane" as const, params: { prompt: "Tidy", source: "palette", conversationId: "c1" } }] };
    const saved = captureLayout(l, 3, { id: "s", name: "Desk", kind: "bundle", pinned: false, now: 1 });
    expect(saved.panes?.[0]?.params).toEqual({ prompt: "Tidy", conversationId: "c1" });
    expect(parseSavedLayout({ ...saved, panes: [{ ...saved.panes![0], params: { prompt: "Tidy", send: true } }] })?.panes?.[0]?.params).toEqual({ prompt: "Tidy" });
  });
});
