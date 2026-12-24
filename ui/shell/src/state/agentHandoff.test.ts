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

describe("a tab another app asked for in the Terminal is opened once", () => {
  const TERMINAL = "dev.mini.terminal", asked = { intent: "open.terminal", data: { cwd: "/w", command: "npm test" }, from: "dev.mini.files" };
  it("leaves the pane once its frame has it, and is not kept in anything saved", () => {
    expect(withoutHandoff(TERMINAL, asked)).toBeUndefined();
    expect(withoutHandoff(TERMINAL, { ...asked, sessionId: "s1" })).toEqual({ sessionId: "s1" });
    expect(restingParams(TERMINAL, asked)).toBeUndefined();
    const l = fromLayout(toLayout({ mode: 1, items: [{ id: "a", appId: TERMINAL, viewId: "main", slot: "pane", params: asked }] }));
    expect(l.items[0]?.params).toBeUndefined();
  });
  it("shows the changes another app asked for once, too", () => {
    const changes = { intent: "show.changes", data: { paths: ["/w/a.ts"] }, from: "dev.mini.agent" };
    expect(withoutHandoff("dev.mini.editor", changes)).toBeUndefined();
    expect(restingParams("dev.mini.editor", { ...changes, path: "b.ts" })).toEqual({ path: "b.ts" });
  });
  it("does not touch a file or link another app opened", () => {
    const file = { intent: "open.file", data: { path: "/w/a.ts" }, from: TERMINAL };
    expect(withoutHandoff("dev.mini.editor", file)).toBe(file);
    expect(restingParams("dev.mini.editor", file)).toBe(file);
  });
});

describe("someone's details sent to People are used once", () => {
  const PEOPLE = "dev.mini.people", text = { intent: "share.text", data: { text: "Asha Rao, asha@example.com" }, from: "dev.mini.browser" };
  it("leaves the pane once its frame has them, and is not kept in anything saved", () => {
    expect(withoutHandoff(PEOPLE, text)).toBeUndefined();
    expect(withoutHandoff(PEOPLE, { intent: "share.file", data: { name: "a.vcf", mime: "text/vcard", base64: "QQ==" }, from: "dev.mini.files" })).toBeUndefined();
    const l = toLayout({ mode: 1, items: [{ id: "a", appId: PEOPLE, viewId: "main", slot: "pane", params: text }] });
    expect(fromLayout(l).items[0]?.params).toBeUndefined();
  });
  it("does not touch who was open, or text sent to another app", () => {
    const who = { person: "c_1" };
    expect(withoutHandoff(PEOPLE, who)).toBe(who);
    expect(withoutHandoff("dev.mini.notes", text)).toBe(text);
    expect(restingParams("dev.mini.notes", text)).toBe(text);
  });
});

describe("words or a page sent to a Creative session are used once", () => {
  const CREATIVE = "dev.mini.creative", text = { intent: "share.text", data: { text: "- Venue\n- Food" }, from: "dev.mini.notes" };
  it("leaves the pane once its frame has them, so a layout put back does not ask again", () => {
    expect(withoutHandoff(CREATIVE, text)).toBeUndefined();
    expect(withoutHandoff(CREATIVE, { intent: "share.url", data: { url: "https://example.com" }, from: "dev.mini.browser" })).toBeUndefined();
    const l = toLayout({ mode: 1, items: [{ id: "a", appId: CREATIVE, viewId: "main", slot: "pane", params: text }] });
    expect(fromLayout(l).items[0]?.params).toBeUndefined();
  });
  it("does not touch which session was open", () => {
    const session = { session: "s-1", title: "Planning", kind: "meeting" };
    expect(withoutHandoff(CREATIVE, session)).toBe(session);
    expect(restingParams(CREATIVE, session)).toBe(session);
  });
});
