// @vitest-environment happy-dom
// Labs Stain on the glance surfaces: the menu bar popover's "Needs you" rows and the notch island's request row draw the
// hint the main shell puts in the glance model ("Carries a value from shop.example"), only with the lab on and a request
// that carries values a page showed, and never the value itself. Display only: the row's buttons are the same.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { buildGlance, type GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { MenuBarPopover } from "./MenuBarPopover";
import { NotchIsland } from "../island/NotchIsland";

const RAW = "refunds@claims.example";
const SITE = "harbourferries.example";
const HINT = `Carries a value from ${SITE}`;
const req = (id: string, detail: unknown): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } as never, appId: "dev.mini.agent", summary: `Send the refund form ${id}`,
  detail, risk: "medium", status: "pending", limits: null, createdAt: 1000, expiresAt: 9000, routedTo: "user",
});
const stained = req("s", { input: { to: RAW }, stain: { from: [SITE], foundBy: "host", values: [{ kind: "address", value: RAW, at: "to", from: [SITE] }] } });
const declared = req("d", { input: { to: RAW }, stain: { from: [SITE] } });
const model = (stainLab: boolean, requests = [stained]): GlanceModel => buildGlance({
  audience: "open", requests, activities: [], status: [], widgets: [], actions: [], nameOf: () => "Agent", stainLab,
});
const snapshot = { locked: false, services: 2, routines: 1, pendingApprovals: 1, pausedUntil: null, keepRunning: true };

let root: HTMLElement;
const hints = () => [...root.querySelectorAll("[data-stain-hint]")];
const buttons = () => [...root.querySelectorAll("button")].map((b) => [b.textContent?.trim(), b.getAttribute("aria-label")]);

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation((async () => ({ ok: true })) as never);
  vi.spyOn(bridge, "requestMenubarReady").mockImplementation(() => {});
  vi.spyOn(bridge, "requestIslandReady").mockImplementation(() => {});
  vi.spyOn(bridge, "setIslandExpanded").mockImplementation(() => {});
});
afterEach(async () => {
  await act(() => { render(null, root); });
  root.remove(); presenter.glance.value = null; vi.restoreAllMocks();
});

describe("the menu bar popover's Stain hint", () => {
  const show = async (m: GlanceModel) => {
    await act(() => { presenter.glance.value = m; bridge.menubarSession.value = { shown: true, snapshot: snapshot as never }; });
    await act(() => { render(h(MenuBarPopover, {}), root); });
  };

  it("shows the site under a stained request with the lab on, and names it to a screen reader", async () => {
    await show(model(true));
    expect(hints().map((x) => x.textContent)).toEqual([HINT]);
    expect(hints()[0]?.querySelector(".stain-hint-mark")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector("[aria-label^='Review in Mini']")?.getAttribute("aria-label")).toBe(`Review in Mini: Agent, Send the refund form s. ${HINT}`);
    expect(root.innerHTML).not.toContain(RAW);
  });

  it("shows nothing with the lab off or without values a page showed, and the buttons stay the same", async () => {
    await show(model(true));
    const on = buttons().map(([t]) => t);
    await act(() => { presenter.glance.value = model(false); });
    expect(hints()).toEqual([]);
    expect(buttons().map(([t]) => t)).toEqual(on);
    await act(() => { presenter.glance.value = model(true, [declared]); });
    expect(hints()).toEqual([]);
    expect(root.innerHTML).not.toContain(RAW);
  });
});

describe("the notch island's Stain hint", () => {
  const show = async (m: GlanceModel) => {
    await act(() => { presenter.glance.value = m; presenter.islandShape.value = { notch: true, safeTop: 32, expanded: true }; });
    await act(() => { render(h(NotchIsland, {}), root); });
  };

  it("shows the site on the expanded card with the lab on, never the value", async () => {
    await show(model(true));
    expect(hints().map((x) => x.textContent)).toEqual([HINT]);
    expect(root.querySelector("[aria-label^='Review in Mini']")?.getAttribute("aria-label")).toContain(HINT);
    expect(root.innerHTML).not.toContain(RAW);
  });

  it("shows nothing with the lab off, and offers the same buttons", async () => {
    await show(model(true));
    const on = buttons().map(([t]) => t);
    await act(() => { presenter.glance.value = model(false); });
    expect(hints()).toEqual([]);
    expect(buttons().map(([t]) => t)).toEqual(on);
    expect(on).toContain("Review");
    expect(on).not.toContain("Allow once");
  });
});
