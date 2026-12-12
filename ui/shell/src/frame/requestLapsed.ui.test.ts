// @vitest-environment happy-dom
// Tide (command.html#tide) and a request that lapses (FLOWS.md NTF-06: "Nobody answers → countdown ends → request expires").
// With Tide on, a request this window showed as waiting that the host lets lapse at its own time leaves one plain notice,
// whose only button opens it on the Requests page. A request taken away early (withdrawn, its task ended, answered
// elsewhere) is not called a lapse. Nothing here answers, hides or snoozes a request. The island's row also says when a
// request expires once that is near, as its toast does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";

vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: () => null };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const nav = vi.hoisted(() => vi.fn());
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, navigate: nav };
});
const pages = vi.hoisted(() => ({ list: [{ id: "requests" }] as { id: string }[] }));
vi.mock("../state/pages", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/pages")>();
  return { ...mod, getPages: () => pages.list };
});

import { labTide, labTideSnooze } from "../state/labSignals";
import { apps, eventTaps, islandOpen, layout, pendingRequests, toasts } from "../state/store";
import { AGENT_APP, LAPSE_SLACK_MS, STEER_ACTION, agentRunOf, clearLapsedTold, lapsedOf, lapsedText, setLapsedDepsForTest, tellAgentId, tellAgentOutcome, tellAgentText, tellAgent } from "../state/requestLapsed";
import { clearSnoozes } from "../state/requestSnooze";
import { Toasts } from "./Overlays";
import { IslandCard } from "./Island";
import { presenter } from "../state/islandWire";

const MIN = 60_000;
const T0 = Date.parse("2026-12-09T10:00:00Z");
const req = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "app", appId: "dev.release.bot" }, summary: "git push to harbour/api", risk: "medium",
  status: "pending", limits: {}, createdAt: T0 - 10 * MIN, expiresAt: T0, routedTo: "user", detail: {}, ...over,
} as ApprovalRequest);
const decided = (r: ApprovalRequest, at = T0): MiniEvent => ({ type: "request.decided", at, request: { ...r, status: "expired" } });
const fire = (ev: MiniEvent) => act(() => { for (const tap of [...eventTaps]) tap(ev); });

let root: HTMLElement;
const draw = () => act(() => { render(h(Toasts, {}), root); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
  toasts.value = [];
  pendingRequests.value = [];
  clearLapsedTold();
  nav.mockReset();
  pages.list = [{ id: "requests" }];
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  labTide.value = false; labTideSnooze.value = false;
  pendingRequests.value = [];
  toasts.value = [];
  clearSnoozes();
  apps.value = [];
  setLapsedDepsForTest(null);
  vi.useRealTimers();
});

describe("what counts as a lapse", () => {
  const waiting = [{ id: "req_1" }];
  it("a request decided as expired at or after its own expiry, that was waiting here", () => {
    expect(lapsedOf(decided(req()), waiting, T0)?.id).toBe("req_1");
    expect(lapsedOf(decided(req(), T0 + 5 * MIN), waiting, T0 + 5 * MIN)?.id).toBe("req_1");
    // the host's clock a moment ahead of ours
    expect(lapsedOf(decided(req(), T0 - LAPSE_SLACK_MS + 1), waiting, T0)?.id).toBe("req_1");
  });
  it("not one taken away early (withdrawn, task ended), not one this window never showed, not an answer", () => {
    expect(lapsedOf(decided(req(), T0 - 3 * MIN), waiting, T0)).toBeNull();
    // delivered late: the event's own time decides, not when it arrived
    expect(lapsedOf(decided(req(), T0 - 3 * MIN), waiting, T0 + MIN)).toBeNull();
    expect(lapsedOf(decided(req()), [], T0)).toBeNull();
    expect(lapsedOf({ type: "request.decided", at: T0, request: { ...req(), status: "denied" } }, waiting, T0)).toBeNull();
    expect(lapsedOf({ type: "request.updated", at: T0, request: { ...req(), status: "expired" } }, waiting, T0)).toBeNull();
    expect(lapsedOf({ type: "request.decided", at: T0 }, waiting, T0)).toBeNull();
  });
  it("says who asked and that it was not allowed; a question was only not answered", () => {
    const name = (id: string) => (id === "dev.release.bot" ? "Release bot" : undefined);
    expect(lapsedText(req(), name)).toBe("A request from Release bot expired: git push to harbour/api. Nobody answered in time, so it was not allowed.");
    expect(lapsedText(req({ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }), () => "Agent"))
      .toBe("A request from the Agent (Agent) expired: git push to harbour/api. Nobody answered in time, so it was not allowed.");
    expect(lapsedText(req({ kind: "question", summary: "Which day works?" }), name)).toBe("A request from Release bot expired: Which day works? Nobody answered in time.");
  });
});

describe("the notice, under Tide", () => {
  it("with Tide on, a lapse leaves one notice whose button only opens the request on the Requests page", () => {
    labTide.value = true;
    pendingRequests.value = [req()];
    draw();
    fire(decided(req()));
    expect(toasts.value).toHaveLength(1);
    const t = toasts.value[0];
    expect(t.text).toContain("expired: git push to harbour/api. Nobody answered in time, so it was not allowed.");
    expect(t.private).toBe(true);
    expect(t.action).toBe("Show in Requests");
    expect(nav).not.toHaveBeenCalled();
    t.onAction?.();
    expect(nav).toHaveBeenCalledWith("requests/req_1");
    // the same event again (a reconnect replays it) tells nothing new
    fire(decided(req()));
    expect(toasts.value).toHaveLength(1);
  });

  it("with Tide off nothing is told, and turning it off stops watching", () => {
    pendingRequests.value = [req()];
    draw();
    fire(decided(req()));
    expect(toasts.value).toHaveLength(0);
    labTide.value = true;
    draw();
    labTide.value = false;
    draw();
    fire(decided(req()));
    expect(toasts.value).toHaveLength(0);
  });

  it("a withdrawal is not told, and neither is a lapse while the Requests page is open (it shows it already)", () => {
    labTide.value = true;
    pendingRequests.value = [req()];
    draw();
    fire(decided(req(), T0 - 4 * MIN));
    expect(toasts.value).toHaveLength(0);
    const before = layout.value;
    layout.value = { ...before, items: [...before.items, { id: "p1", appId: "core", viewId: "requests" } as (typeof before.items)[number]] };
    try {
      fire(decided(req()));
      expect(toasts.value).toHaveLength(0);
    } finally { layout.value = before; }
  });

  it("with no Requests page the notice has no button", () => {
    labTide.value = true;
    pages.list = [];
    pendingRequests.value = [req()];
    draw();
    fire(decided(req()));
    expect(toasts.value).toHaveLength(1);
    expect(toasts.value[0].action).toBeUndefined();
  });
});

describe("the island's row says when a request expires", () => {
  it("under Tide, once that is near; not with Tide off", () => {
    presenter.value = "builtin";
    const card = document.createElement("div");
    document.body.appendChild(card);
    const row = () => card.querySelector(".isl-need .s")?.textContent ?? "";
    pendingRequests.value = [req({ createdAt: T0 - 6 * MIN, expiresAt: T0 + 4 * MIN + 10_000 })];
    islandOpen.value = true;
    act(() => { render(h(IslandCard, {}), card); });
    expect(row()).not.toContain("expires");
    act(() => { labTide.value = true; });
    expect(row()).toContain("expires in 4 min");
    // further off than five minutes: nothing yet
    act(() => { pendingRequests.value = [req({ expiresAt: T0 + 8 * MIN })]; });
    expect(row()).not.toContain("expires");
    act(() => { render(null, card); });
    card.remove();
    islandOpen.value = false;
  });
});

// NTF-06's "Tell the agent": a lapse from a run of Mini's own Agent offers Tell the agent in place of Show in Requests. Only
// a press sends anything: one fixed line to that run through the Agent's own steer action, once, and never with Tide off.
describe("Tell the agent", () => {
  const agentApp = (over: { enabled?: boolean; actions?: string[] } = {}) => ({
    id: AGENT_APP, version: "1", enabled: over.enabled ?? true, required: false, scope: "global",
    manifest: { id: AGENT_APP, name: "Agent", actions: (over.actions ?? [STEER_ACTION]).map((id) => ({ id })) },
  }) as unknown as (typeof apps.value)[number];
  const agentReq = (over: Partial<ApprovalRequest> = {}) => req({ actor: { kind: "agent", runId: "run_7", appId: AGENT_APP }, ...over });
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  beforeEach(() => { labTideSnooze.value = true; });

  it("is not offered while \"Requests wait for an answer\" is off: the notice keeps Show in Requests", async () => {
    const steer = vi.fn(async () => ({ status: "ok", output: { steered: true }, invocation: "i" }) as const);
    setLapsedDepsForTest({ steer });
    labTide.value = true;
    labTideSnooze.value = false;
    apps.value = [agentApp()];
    pendingRequests.value = [agentReq()];
    draw();
    fire(decided(agentReq()));
    expect(toasts.value.at(-1)?.action).not.toBe("Tell the agent");
    await tellAgent(agentReq(), "run_7", true);
    expect(steer).not.toHaveBeenCalled();
  });

  it("is offered only for a run of Mini's own Agent that can be steered", () => {
    const map = (a: ReturnType<typeof agentApp> | null) => new Map(a ? [[AGENT_APP, a]] : []);
    expect(agentRunOf(agentReq(), map(agentApp()))).toBe("run_7");
    expect(agentRunOf(agentReq(), map(null))).toBeNull();
    expect(agentRunOf(agentReq(), map(agentApp({ enabled: false })))).toBeNull();
    expect(agentRunOf(agentReq(), map(agentApp({ actions: ["agent.ask.v1"] })))).toBeNull();
    expect(agentRunOf(req(), map(agentApp()))).toBeNull();
    expect(agentRunOf(req({ actor: { kind: "agent", runId: "r", appId: "dev.other.agent" } }), map(agentApp()))).toBeNull();
    expect(agentRunOf(req({ actor: { kind: "external", agentId: "x", name: "Claude" } }), map(agentApp()))).toBeNull();
  });

  it("sends fixed words in the person's voice, with one id per request", () => {
    expect(tellAgentText(req())).toBe("I missed your request (git push to harbour/api) before it expired, so it was not allowed. If it is still needed, ask me again.");
    expect(tellAgentText(req({ kind: "question", summary: "Which day works?" }))).toBe("I missed your question (Which day works) before it expired, so it went unanswered. If you still need an answer, ask me again.");
    expect(tellAgentText(req({ summary: "" }))).toBe("I missed your request before it expired, so it was not allowed. If it is still needed, ask me again.");
    expect(tellAgentId("req_1")).toBe("lapsed:req_1");
    expect(tellAgentId("a b/c")).toMatch(/^[A-Za-z0-9._:-]+$/);
    expect(tellAgentId("x".repeat(200))).toHaveLength(100);
  });

  it("says what became of it", () => {
    expect(tellAgentOutcome({ status: "ok", output: { steered: true }, invocation: "i" }).state).toBe("told");
    expect(tellAgentOutcome({ status: "ok", output: { steered: false, status: "done" }, invocation: "i" }).state).toBe("ended");
    expect(tellAgentOutcome({ status: "pending", request: "r", expiresAt: 0, invocation: "i" }).state).toBe("approval");
    const d = tellAgentOutcome({ status: "denied", error: { code: "denied", message: "A rule blocks it." }, invocation: "i" } as never);
    expect(d).toEqual({ state: "denied", say: "The agent was not told: A rule blocks it." });
  });

  it("the notice offers Tell the agent; nothing is sent until the press, and a second press sends nothing", async () => {
    const steer = vi.fn(async () => ({ status: "ok", output: { steered: true }, invocation: "i" }) as const);
    setLapsedDepsForTest({ steer });
    labTide.value = true;
    apps.value = [agentApp()];
    pendingRequests.value = [agentReq()];
    draw();
    fire(decided(agentReq()));
    expect(toasts.value).toHaveLength(1);
    const t = toasts.value[0];
    expect(t.action).toBe("Tell the agent");
    expect(t.private).toBe(true);
    expect(steer).not.toHaveBeenCalled();
    t.onAction?.();
    await flush();
    expect(steer).toHaveBeenCalledTimes(1);
    expect(steer).toHaveBeenCalledWith("run_7", tellAgentText(agentReq()), "lapsed:req_1");
    expect(nav).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)?.text).toBe("Told the agent. It reads this at its next step.");
    t.onAction?.();
    await flush();
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("a run that has ended is not told, and with no chat to find the toast offers Show in Requests", async () => {
    setLapsedDepsForTest({ steer: async () => ({ status: "ok", output: { steered: false, status: "done" }, invocation: "i" }), runGet: async () => { throw new Error("offline"); } });
    labTide.value = true;
    apps.value = [agentApp()];
    pendingRequests.value = [agentReq()];
    draw();
    fire(decided(agentReq()));
    toasts.value[0].onAction?.();
    await flush();
    const last = toasts.value.at(-1);
    expect(last?.text).toBe("That run has already ended, so the agent was not told.");
    expect(last?.action).toBe("Show in Requests");
    last?.onAction?.();
    expect(nav).toHaveBeenCalledWith("requests/req_1");
  });

  it("with Tide turned off before the press, nothing is sent; a failed send can be pressed again", async () => {
    const steer = vi.fn(async () => { throw new Error("offline"); });
    setLapsedDepsForTest({ steer });
    labTide.value = true;
    apps.value = [agentApp()];
    pendingRequests.value = [agentReq()];
    draw();
    fire(decided(agentReq()));
    const t = toasts.value[0];
    labTide.value = false;
    t.onAction?.();
    await flush();
    expect(steer).not.toHaveBeenCalled();
    labTide.value = true;
    t.onAction?.();
    await flush();
    expect(steer).toHaveBeenCalledTimes(1);
    expect(toasts.value.at(-1)?.text).toContain("Could not tell the agent");
    t.onAction?.();
    await flush();
    expect(steer).toHaveBeenCalledTimes(2);
  });

  it("an app's lapsed request keeps Show in Requests, even with the Agent installed", () => {
    labTide.value = true;
    apps.value = [agentApp()];
    pendingRequests.value = [req()];
    draw();
    fire(decided(req()));
    expect(toasts.value[0].action).toBe("Show in Requests");
  });
});
