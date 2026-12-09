// @vitest-environment happy-dom
// A decision the host refuses from the menu bar glance or the notch island (TRUST-HOST.md "Decide", Part 2): the main shell
// answers with the approval card's plain sentence, and the presenter shows it under the row, which keeps Allow once and Don't allow. Both
// presenters are driven with the answer `performGlanceAct` gives for a refused decide.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError } from "../api/client";
import * as bridge from "./desktopBridge";
import * as presenter from "./glancePresenter";
import { performGlanceAct } from "./glanceWire";
import { CLICK_GUARD_MS } from "./trustModel";
import type { GlanceAct, GlanceModel } from "./glanceModel";
import { NotchIsland } from "../pages/island/NotchIsland";
import { MenuBarPopover } from "../pages/menubar/MenuBarPopover";

const STAINED = "This has text from other sites, so it can only be allowed once.";
const request = {
  id: "r1", appId: "dev.mini.notes", appName: "Notes", summary: "Send the file", risk: "low" as const, inPlace: true,
  line: { what: "Send 1 file", where: "Mail · ada@halden.example", cost: "Free", undo: "Can't be undone", undoState: "no" as const },
};
const model: GlanceModel = {
  v: 1, audience: "open", requests: [request], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 1, urgent: 0, activities: 0 },
};
const refused = new HostError(400, { code: "invalid_input" as never, message: "invalid_input: stained", detail: { reason: "stained" } });
const env = { decide: vi.fn(async () => { throw refused; }), routeActivity: () => "ok" as const, invokeAction: async () => {}, open: () => {} };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  // The presenter's press goes straight to the main shell's handler, with the model the person was looking at.
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(((act: GlanceAct) => performGlanceAct(model, act, env)) as never);
  vi.spyOn(bridge, "requestIslandReady").mockImplementation(() => {});
  vi.spyOn(bridge, "requestMenubarReady").mockImplementation(() => {});
  vi.spyOn(bridge, "setIslandExpanded").mockImplementation(() => {});
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); presenter.glance.value = null; vi.restoreAllMocks(); });

const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const armed = () => act(() => new Promise<void>((r) => setTimeout(r, CLICK_GUARD_MS + 20)));
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe("a refused decide on a glance surface", () => {
  it("the island says the plain sentence and keeps Allow once and Don't allow", async () => {
    await act(() => { presenter.glance.value = model; presenter.islandShape.value = { notch: true, safeTop: 32, expanded: true }; });
    await act(() => { render(h(NotchIsland, {}), root); });
    await armed();
    await act(async () => { button("Allow once")!.click(); });
    await flush();
    expect(root.querySelector("[role=alert]")?.textContent).toBe(STAINED);
    expect(root.textContent).not.toContain("invalid_input");
    expect(button("Allow once")).toBeTruthy();
    expect(button("Don't allow")).toBeTruthy();
  });

  it("the menu bar says the plain sentence under the row and keeps Allow once and Don't allow", async () => {
    await act(() => { presenter.glance.value = model; bridge.menubarSession.value = { shown: true, snapshot: { locked: false, services: 0, routines: 0, pendingApprovals: 1, pausedUntil: null, keepRunning: true } as never }; });
    await act(() => { render(h(MenuBarPopover, {}), root); });
    await armed();
    await act(async () => { button("Allow once")!.click(); });
    await flush();
    expect(root.querySelector(".mb-req [role=alert]")?.textContent).toBe(STAINED);
    expect(button("Allow once")).toBeTruthy();
    expect(button("Don't allow")).toBeTruthy();
  });
});
