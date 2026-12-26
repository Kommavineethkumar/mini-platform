import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleOpenUrlIntent, type OpenUrlDeps } from "./openUrlIntent";
import type { LinkPlan } from "./core/identity";

const APP = "dev.mini.browser";
const url = "https://fixture.example/page";
let deps: OpenUrlDeps;
let plan: LinkPlan;
beforeEach(() => {
  plan = { open: { kind: "personal" }, why: "x" };
  deps = {
    appId: APP,
    planFor: vi.fn(() => plan),
    openIn: vi.fn(async () => "t1"),
    peekFromIntent: vi.fn(async () => true),
    ask: vi.fn(),
  };
});
const intent = (data: Record<string, unknown>, from?: unknown) => ({ intent: "open.url", data: { url, ...data }, ...(from ? { from } : {}) });

describe("without peek (today's behaviour)", () => {
  it("opens a tab in front in the planned profile", async () => {
    await handleOpenUrlIntent(intent({}), deps);
    expect(deps.openIn).toHaveBeenCalledWith(url, { kind: "personal" });
    expect(deps.peekFromIntent).not.toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
  });
  it("brings a page of this computer forward that is open already, and opens a tab when there is none", async () => {
    deps.showLocal = vi.fn(async () => true);
    await handleOpenUrlIntent(intent({}), deps);
    expect(deps.showLocal).toHaveBeenCalledWith(url);
    expect(deps.openIn).not.toHaveBeenCalled();
    deps.showLocal = vi.fn(async () => { throw new Error("gone"); });
    await handleOpenUrlIntent(intent({}), deps);
    expect(deps.openIn).toHaveBeenCalledTimes(1);
  });
  it("asks which profile when the plan says ask", async () => {
    plan = { ask: { projectId: "p1", projectName: "Plan", reason: "no_profile" }, why: "x" };
    await handleOpenUrlIntent(intent({ project: { id: "p1" } }), deps);
    expect(deps.ask).toHaveBeenCalledWith({ kind: "ask", url, ask: { projectId: "p1", projectName: "Plan", reason: "no_profile" } });
    expect(deps.openIn).not.toHaveBeenCalled();
  });
  it("ignores an intent that is not a web link", async () => {
    await handleOpenUrlIntent({ intent: "open.url", data: { url: "javascript:alert(1)" } }, deps);
    await handleOpenUrlIntent({ intent: "open.file", data: { url } }, deps);
    expect(deps.openIn).not.toHaveBeenCalled();
    expect(deps.ask).not.toHaveBeenCalled();
  });
  it("keeps Kin on the tab it opens", async () => {
    await handleOpenUrlIntent(intent({ kinFrom: "chat-1" }, "dev.mini.agent"), deps);
    expect(deps.openIn).toHaveBeenCalledWith(url, { kind: "personal" }, { openedBy: { appId: "dev.mini.agent", id: "chat-1" } });
  });
});

describe("with peek", () => {
  it("opens a preview and nothing else when one could be shown", async () => {
    await handleOpenUrlIntent(intent({ peek: true }), deps);
    expect(deps.peekFromIntent).toHaveBeenCalledWith(url, undefined);
    expect(deps.openIn).not.toHaveBeenCalled();
  });
  it("gives the preview the chat it came from", async () => {
    await handleOpenUrlIntent(intent({ peek: true, kinFrom: "chat-1" }, "dev.mini.agent"), deps);
    expect(deps.peekFromIntent).toHaveBeenCalledWith(url, { appId: "dev.mini.agent", id: "chat-1" });
  });
  it("opens a normal tab when the preview step throws", async () => {
    deps.peekFromIntent = vi.fn(async () => { throw new Error("boom"); });
    await handleOpenUrlIntent(intent({ peek: true }), deps);
    expect(deps.openIn).toHaveBeenCalledTimes(1);
  });
  it("falls back to a tab in front when no preview could be shown", async () => {
    vi.mocked(deps.peekFromIntent).mockResolvedValue(false);
    await handleOpenUrlIntent(intent({ peek: true }), deps);
    expect(deps.openIn).toHaveBeenCalledWith(url, { kind: "personal" });
  });
  it.each(["true", 1, "yes", {}, null])("treats peek %j as no peek", async (peek) => {
    await handleOpenUrlIntent(intent({ peek }), deps);
    expect(deps.peekFromIntent).not.toHaveBeenCalled();
    expect(deps.openIn).toHaveBeenCalled();
  });
  it("never previews in a project's or private profile; it asks or opens as planned", async () => {
    plan = { open: { kind: "project", key: "p1" }, why: "x" };
    await handleOpenUrlIntent(intent({ peek: true, project: { id: "p1" } }), deps);
    expect(deps.peekFromIntent).not.toHaveBeenCalled();
    expect(deps.openIn).toHaveBeenCalledWith(url, { kind: "project", key: "p1" });
  });
});

describe("with again", () => {
  it("goes to the tab that shows the page, at the words, and opens none", async () => {
    deps.again = vi.fn(async () => true);
    await handleOpenUrlIntent(intent({ again: true, quote: "Start with a bag" }), deps);
    expect(deps.again).toHaveBeenCalledWith(url, "Start with a bag");
    expect(deps.openIn).not.toHaveBeenCalled();
  });
  it("opens a tab when none shows it, when it fails, and never looks for another profile's page", async () => {
    deps.again = vi.fn(async () => false);
    await handleOpenUrlIntent(intent({ again: true }), deps);
    deps.again = vi.fn(async () => { throw new Error("no"); });
    await handleOpenUrlIntent(intent({ again: true }), deps);
    expect(deps.openIn).toHaveBeenCalledTimes(2);
    plan = { ask: { projectId: "p1", projectName: "Plan", reason: "no_profile" }, why: "x" };
    deps.again = vi.fn(async () => true);
    await handleOpenUrlIntent(intent({ again: true }), deps);
    expect(deps.again).not.toHaveBeenCalled();
  });
});
