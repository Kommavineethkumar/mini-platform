// @vitest-environment happy-dom
// Tide (command.html#tide), NTF-06 "agent told": Tell the agent on a lapsed request whose run had already ended. The steer
// reaches no one, so the toast looks up that run's chat (a read) and offers Write in its chat. Only that press opens the
// Agent at that chat with the same fixed line as a draft (`source: "tide"`, never sent by the Agent). Nothing is sent a
// second time, nothing opens before the press, and nothing opens once Tide or the Agent is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest, InvokeResponse } from "@mini/types";

vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: () => null };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const spy = vi.hoisted(() => ({ nav: vi.fn(), open: vi.fn((_req: unknown) => "pane_agent" as string | null) }));
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, navigate: spy.nav, openView: spy.open };
});
vi.mock("../state/pages", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/pages")>();
  return { ...mod, getPages: () => [{ id: "requests" }] };
});

import { labTide, labTideSnooze } from "../state/labSignals";
import { apps, toasts } from "../state/store";
import { AGENT_APP, RUN_GET_ACTION, STEER_ACTION, clearLapsedTold, runChatOf, setLapsedDepsForTest, tellAgent, tellAgentText, writeInChat } from "../state/requestLapsed";

const T0 = Date.parse("2026-12-09T10:00:00Z");
const req = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "agent", runId: "run_7", appId: AGENT_APP }, summary: "git push to harbour/api", risk: "medium",
  status: "expired", limits: {}, createdAt: T0 - 600_000, expiresAt: T0, routedTo: "user", detail: {}, ...over,
} as ApprovalRequest);
const agentApp = (enabled = true) => ({
  id: AGENT_APP, version: "1", enabled, required: false, scope: "global",
  manifest: { id: AGENT_APP, name: "Agent", actions: [{ id: STEER_ACTION }, { id: RUN_GET_ACTION }] },
}) as unknown as (typeof apps.value)[number];
const ended: InvokeResponse = { status: "ok", output: { steered: false, status: "done" }, invocation: "i" };
const runRead = (conversationId: unknown): InvokeResponse => ({ status: "ok", output: { runId: "run_7", conversationId, status: "done" }, invocation: "i" });

beforeEach(() => {
  toasts.value = [];
  clearLapsedTold();
  spy.nav.mockReset();
  spy.open.mockClear();
  labTide.value = true;
  labTideSnooze.value = true;
  apps.value = [agentApp()];
});
afterEach(() => {
  labTide.value = false; labTideSnooze.value = false;
  toasts.value = [];
  apps.value = [];
  setLapsedDepsForTest(null);
});

describe("the chat a run belongs to", () => {
  it("is read only from an answer that names a plain id", () => {
    expect(runChatOf(runRead("conv_3"))).toBe("conv_3");
    expect(runChatOf(runRead(""))).toBeNull();
    expect(runChatOf(runRead("a b"))).toBeNull();
    expect(runChatOf(runRead("x".repeat(200)))).toBeNull();
    expect(runChatOf(runRead(42))).toBeNull();
    expect(runChatOf({ status: "ok", output: null, invocation: "i" } as never)).toBeNull();
    expect(runChatOf({ status: "pending", request: "r", expiresAt: 0, invocation: "i" })).toBeNull();
  });
});

describe("Write in its chat, when the run has already ended", () => {
  it("is offered after the run is found to have ended; only its press opens the chat with the line as a draft", async () => {
    const steer = vi.fn(async () => ended);
    const runGet = vi.fn(async () => runRead("conv_3"));
    setLapsedDepsForTest({ steer, runGet });
    await tellAgent(req(), "run_7", true);
    expect(steer).toHaveBeenCalledTimes(1);
    expect(runGet).toHaveBeenCalledWith("run_7");
    const t = toasts.value.at(-1);
    expect(t?.text).toBe("That run has already ended, so the agent was not told. You can put the line in its chat and send it yourself.");
    expect(t?.action).toBe("Write in its chat");
    expect(spy.open).not.toHaveBeenCalled();
    t?.onAction?.();
    expect(spy.open).toHaveBeenCalledTimes(1);
    expect(spy.open).toHaveBeenCalledWith({ appId: AGENT_APP, viewId: "main", params: { conversationId: "conv_3", prefill: tellAgentText(req()), source: "tide" } });
    expect(spy.nav).not.toHaveBeenCalled();
    // Opening the chat sends nothing to any run, and a second Tell the agent press sends nothing either.
    await tellAgent(req(), "run_7", true);
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("a run that was told is not read for its chat", async () => {
    const runGet = vi.fn(async () => runRead("conv_3"));
    setLapsedDepsForTest({ steer: async () => ({ status: "ok", output: { steered: true }, invocation: "i" }), runGet });
    await tellAgent(req(), "run_7", true);
    expect(runGet).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)?.action).toBeUndefined();
  });

  it("with no chat in the answer, the toast keeps Show in Requests", async () => {
    setLapsedDepsForTest({ steer: async () => ended, runGet: async () => runRead(undefined) });
    await tellAgent(req(), "run_7", true);
    expect(toasts.value.at(-1)?.action).toBe("Show in Requests");
  });

  it("nothing opens once Tide or the Agent is off at the press", async () => {
    setLapsedDepsForTest({ steer: async () => ended, runGet: async () => runRead("conv_3") });
    await tellAgent(req(), "run_7", true);
    const t = toasts.value.at(-1);
    labTide.value = false;
    t?.onAction?.();
    expect(spy.open).not.toHaveBeenCalled();
    labTide.value = true;
    apps.value = [agentApp(false)];
    t?.onAction?.();
    expect(spy.open).not.toHaveBeenCalled();
    expect(writeInChat(req(), "conv_3")).toBe(false);
    apps.value = [agentApp()];
    expect(writeInChat(req(), "conv_3")).toBe(true);
    expect(spy.open).toHaveBeenCalledTimes(1);
  });

  it("the run is not read with the Agent off, and the toast keeps Show in Requests", async () => {
    const runGet = vi.fn(async () => runRead("conv_3"));
    setLapsedDepsForTest({ steer: async () => ended, runGet });
    apps.value = [agentApp(false)];
    await tellAgent(req(), "run_7", true);
    expect(runGet).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)?.action).toBe("Show in Requests");
  });
});
