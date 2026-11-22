// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { MenuBarPopover } from "./MenuBarPopover";

const model = (over: Partial<GlanceModel> = {}): GlanceModel => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 0, urgent: 0, activities: 0 }, ...over,
});
const req = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, appId: "dev.mini.notes", appName: "Notes", summary: `Do ${id}`, risk: "low" as const, inPlace: true, ...over });
const snapshot = (over: Record<string, unknown> = {}) =>
  ({ locked: false, services: 2, routines: 1, pendingApprovals: 3, pausedUntil: null, keepRunning: true, ...over });

let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;
let answer: (r: presenter.GlanceActResult) => void;
const show = async (m: GlanceModel | null, snap = snapshot()) => {
  await act(() => { presenter.glance.value = m; bridge.menubarSession.value = { shown: true, snapshot: snap as never }; });
};
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { await act(() => { button(name)!.click(); }); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  send = vi.fn(() => new Promise<presenter.GlanceActResult>((resolve) => { answer = resolve; }));
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(send as never);
  vi.spyOn(bridge, "requestMenubarReady").mockImplementation(() => {});
  await show(null);
  await act(() => { render(h(MenuBarPopover, {}), root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); presenter.glance.value = null; vi.restoreAllMocks(); });

describe("the menu bar popover", () => {
  it("draws today's rows when no model has arrived", () => {
    expect(text()).toContain("Approvals");
    expect(text()).toContain("Services");
    expect(text()).toContain("Global Command Palette");
    expect(text()).not.toContain("All quiet");
    expect(button("Customize…")).toBeUndefined();
  });

  it("all quiet when the model is empty", async () => {
    await show(model());
    expect(root.querySelector(".mb-quiet")?.textContent).toBe("All quiet");
    expect(root.querySelectorAll(".mb-sec").length).toBe(0);
    expect(text()).not.toContain("Approvals");
    expect(button("Open Mini")).toBeDefined();
    expect(button("Customize…")).toBeDefined();
    expect(button("Quit Mini")).toBeDefined();
  });

  it("allow sends a decide act and disables the buttons", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    await press("Allow");
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "allow" });
    expect(button("Allow")!.disabled).toBe(true);
    expect(button("Deny")!.disabled).toBe(true);
    await press("Allow");
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ ok: true }); await Promise.resolve(); });
    expect(button("Allow")!.disabled).toBe(false);
    expect(root.querySelector(".mb-err")).toBeNull();
  });

  it("deny sends a decide act", async () => {
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    await press("Deny");
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "deny" });
  });

  it("a failed act shows the message", async () => {
    await show(model({ requests: [req("r1"), req("r2")], counts: { requests: 2, urgent: 0, activities: 0 } }));
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".mb-req .btn.primary")[1].click(); });
    await act(async () => { answer({ ok: false, message: "No longer available" }); await Promise.resolve(); });
    const rows = root.querySelectorAll(".mb-req");
    expect(rows[1].querySelector(".mb-err")?.textContent).toBe("No longer available");
    expect(rows[0].querySelector(".mb-err")).toBeNull();
    expect(rows[1].querySelector<HTMLButtonElement>(".btn.primary")!.disabled).toBe(false);
  });

  it("high risk offers Review in Mini", async () => {
    await show(model({ requests: [req("r1", { risk: "high", inPlace: false })], counts: { requests: 1, urgent: 1, activities: 0 } }));
    expect(button("Allow")).toBeUndefined();
    await press("Review in Mini");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "requests" });
  });

  it("locked model shows counts and no actions", async () => {
    await show(model({ audience: "locked", counts: { requests: 2, urgent: 1, activities: 3 } }), snapshot({ locked: true }));
    expect(text()).toContain("Mini is locked");
    expect(text()).toContain("2 waiting for you · 3 running");
    expect(button("Allow")).toBeUndefined();
    expect(button("Deny")).toBeUndefined();
    expect(button("Customize…")).toBeUndefined();
    expect(button("Pause")).toBeUndefined();
    expect(button("Open & Unlock Mini")).toBeDefined();
  });

  it("does not draw an unlocked model once the desktop says Mini is locked", async () => {
    await show(model({ requests: [req("r1", { summary: "Send the payroll file" })], counts: { requests: 1, urgent: 0, activities: 0 } }), snapshot({ locked: true }));
    expect(text()).toContain("Mini is locked");
    expect(text()).not.toContain("payroll");
    expect(button("Allow")).toBeUndefined();
  });

  it("more row opens requests", async () => {
    await show(model({ requests: [req("r1")], requestsMore: 4, counts: { requests: 5, urgent: 0, activities: 0 } }));
    await press("4 more…");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "requests" });
  });

  it("draws activities, status, widgets and pinned actions, and sends their presses", async () => {
    await show(model({
      activities: [{ key: "dev.mini.notes/a", appId: "dev.mini.notes", appName: "Notes", title: "Exporting", progress: 0.5, actions: [{ id: "stop", label: "Stop" }] }],
      status: [{ appId: "dev.mini.ci", icon: "check", text: "Build #214" }],
      widgets: [{ appId: "dev.mini.capital", widget: "pnl", title: "Capital", text: "+2.1%" }],
      actions: [{ appId: "dev.mini.notes", id: "new", label: "New note" }],
      counts: { requests: 0, urgent: 0, activities: 1 },
    }));
    expect(root.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("50");
    expect(text()).toContain("Build #214");
    expect(text()).toContain("+2.1%");
    await press("Stop");
    expect(send).toHaveBeenLastCalledWith({ kind: "activity", key: "dev.mini.notes/a", action: "stop" });
    await press("New note");
    expect(send).toHaveBeenLastCalledWith({ kind: "action", appId: "dev.mini.notes", id: "new" });
    await act(() => { root.querySelector<HTMLButtonElement>(".mb-act-main")!.click(); });
    expect(send).toHaveBeenLastCalledWith({ kind: "open", target: { appId: "dev.mini.notes" } });
  });

  it("Customize asks the main window for the dialog", async () => {
    await show(model());
    await press("Customize…");
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "customize" });
  });

  it("announces a request that arrives while it is open, once", async () => {
    const live = () => root.querySelector("[aria-live=polite]")?.textContent;
    await show(model());
    expect(live()).toBe("");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }));
    expect(live()).toBe("New request from Notes");
    await show(model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 }, status: [{ appId: "a", icon: "check" }] }));
    expect(live()).toBe("New request from Notes");
  });

  it("puts the keyboard on the first request when it opens", async () => {
    await act(() => { bridge.menubarSession.value = { shown: false, snapshot: snapshot() as never }; presenter.glance.value = model({ requests: [req("r1")], counts: { requests: 1, urgent: 0, activities: 0 } }); });
    await act(() => { bridge.menubarSession.value = { shown: true, snapshot: snapshot() as never }; });
    expect(document.activeElement).toBe(button("Deny"));
  });
});
