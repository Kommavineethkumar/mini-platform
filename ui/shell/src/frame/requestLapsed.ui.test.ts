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
import { eventTaps, islandOpen, layout, pendingRequests, toasts } from "../state/store";
import { LAPSE_SLACK_MS, clearLapsedTold, lapsedOf, lapsedText } from "../state/requestLapsed";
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
