// Loose-coupling availability checks in Canvas (handoff.ts): Canvas works standalone and explains in plain words
// when Agent, Creative, or Builder is not installed or turned off instead of silently opening a broken view.
import { describe, expect, it, vi } from "vitest";
import { APP_ID, appProblem, sendTo } from "../src/handoff";

describe("Canvas peer app availability checks", () => {
  it("reports missing or disabled peer apps in plain words without calling openView", async () => {
    const openView = vi.fn();
    const onlyCanvas = { request: vi.fn(async () => [{ id: APP_ID.canvas, enabled: true }]), openView };

    expect(await sendTo("agent", { conversationId: "c1" }, onlyCanvas)).toEqual({
      ok: false,
      message: "Agent is not installed here. Install it from the Library, then try again.",
    });
    expect(await sendTo("builder", { project: "p1" }, onlyCanvas)).toEqual({
      ok: false,
      message: "Builder is not installed here. Install it from the Library, then try again.",
    });
    expect(await sendTo("creative", { session: "s1" }, onlyCanvas)).toEqual({
      ok: false,
      message: "Creative is not installed here. Install it from the Library, then try again.",
    });
    expect(openView).not.toHaveBeenCalled();

    const agentOff = { request: vi.fn(async () => [{ id: APP_ID.agent, enabled: false }]) };
    expect(await appProblem({ id: APP_ID.agent, name: "Agent" }, agentOff)).toBe(
      "Agent is turned off. Turn it on in the Library, then try again.",
    );
  });

  it("opens cleanly when peer app is enabled, and degrades to opening when the apps list cannot be read", async () => {
    const openView = vi.fn();
    const okHost = { request: vi.fn(async () => [{ id: APP_ID.agent, enabled: true }]), openView };
    expect(await sendTo("agent", { conversationId: "c1" }, okHost)).toEqual({ ok: true });
    expect(openView).toHaveBeenCalledWith({ app: APP_ID.agent, view: "main", params: { conversationId: "c1" } });

    const fallbackHost = { request: vi.fn(async () => { throw new Error("network"); }), openView: vi.fn() };
    expect(await sendTo("agent", { conversationId: "c2" }, fallbackHost)).toEqual({ ok: true });
    expect(fallbackHost.openView).toHaveBeenCalledTimes(1);
  });
});
