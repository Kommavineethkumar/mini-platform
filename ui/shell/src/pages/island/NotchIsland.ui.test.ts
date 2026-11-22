// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { compactOf, ISLAND_COLLAPSE_MS, NotchIsland } from "./NotchIsland";

const model = (over: Partial<GlanceModel> = {}): GlanceModel => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 0, urgent: 0, activities: 0 }, ...over,
});
const activity = { key: "dev.mini.notes/a", appId: "dev.mini.notes", appName: "Notes", title: "Exporting", subtitle: "12 of 40", progress: 0.3, compact: "30%", icon: "zap",
  actions: [{ id: "stop", label: "Stop" }, { id: "pause", label: "Pause" }, { id: "third", label: "Third" }] };
const request = (over: Record<string, unknown> = {}) => ({ id: "r1", appId: "dev.mini.notes", appName: "Notes", summary: "Send the file", risk: "low" as const, inPlace: true, ...over });
const one = { counts: { requests: 0, urgent: 0, activities: 1 }, activities: [activity] };

let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;
let expandSpy: ReturnType<typeof vi.fn>;
const show = async (m: GlanceModel | null, shape: Partial<presenter.IslandShape> = {}) => {
  await act(() => { presenter.glance.value = m; presenter.islandShape.value = { notch: true, safeTop: 32, expanded: false, ...shape }; });
};
const text = () => root.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

beforeEach(async () => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.appendChild(root);
  send = vi.fn(async () => ({ ok: true }));
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(send as never);
  vi.spyOn(bridge, "requestIslandReady").mockImplementation(() => {});
  expandSpy = vi.fn();
  vi.spyOn(bridge, "setIslandExpanded").mockImplementation(expandSpy as never);
  await act(() => { render(h(NotchIsland, {}), root); });
});
afterEach(async () => {
  await act(() => { render(null, root); });
  root.remove();
  presenter.glance.value = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the notch island", () => {
  it("asks for the model when it mounts and draws nothing without one", async () => {
    expect(bridge.requestIslandReady).toHaveBeenCalledTimes(1);
    await show(null);
    expect(root.querySelector("button")).toBeNull();
    await show(model());
    expect(root.querySelector("button")).toBeNull();
  });

  it("compact shows the first activity", async () => {
    await show(model(one));
    const c = root.querySelector<HTMLButtonElement>(".isl-compact")!;
    expect(c.getAttribute("aria-label")).toBe("Notes: Exporting");
    expect(c.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".isl-ear.right")!.textContent).toBe("30%");
    expect(text()).not.toContain("12 of 40");
  });

  it("compact falls back to what is waiting", () => {
    expect(compactOf(model())).toBeNull();
    expect(compactOf(model({ counts: { requests: 2, urgent: 1, activities: 0 }, requests: [request()] }))).toMatchObject({ icon: "bell", text: "2", tint: "warn" });
    expect(compactOf(model({ ...one, activities: [{ ...activity, compact: undefined, progress: 0.456 }] }))!.text).toBe("46%");
    expect(compactOf(model({ ...one, activities: [{ ...activity, compact: undefined, progress: null }], counts: { requests: 3, urgent: 0, activities: 1 } }))!.text).toBe("3");
    expect(compactOf(model({ audience: "locked", counts: { requests: 1, urgent: 0, activities: 2 } }))).toMatchObject({ icon: "lock", text: "3" });
  });

  it("expands on hover and folds back a moment after the pointer leaves", async () => {
    await show(model(one));
    const isl = root.querySelector(".isl")!;
    await act(() => { isl.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(expandSpy).toHaveBeenLastCalledWith(true);
    await show(model(one), { expanded: true });
    expect(text()).toContain("Notes · 12 of 40");
    expect(root.querySelector("[role=progressbar]")!.getAttribute("aria-valuenow")).toBe("30");
    await act(() => { isl.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(expandSpy).toHaveBeenCalledTimes(1);
    // Coming back in time keeps it open.
    await act(() => { isl.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(ISLAND_COLLAPSE_MS * 2); });
    expect(expandSpy).toHaveBeenCalledTimes(1);
    await act(() => { isl.dispatchEvent(new MouseEvent("mouseleave")); vi.advanceTimersByTime(ISLAND_COLLAPSE_MS); });
    expect(expandSpy).toHaveBeenLastCalledWith(false);
  });

  it("shows at most two actions, and an action sends an activity act", async () => {
    await show(model(one), { expanded: true });
    expect(button("Third")).toBeUndefined();
    await act(async () => { button("Stop")!.click(); });
    expect(send).toHaveBeenCalledWith({ kind: "activity", key: "dev.mini.notes/a", action: "stop" });
  });

  it("decides a low-risk request in place and reports a failure", async () => {
    send.mockResolvedValueOnce({ ok: false, message: "No longer available" });
    await show(model({ counts: { requests: 3, urgent: 0, activities: 0 }, requests: [request()] }), { expanded: true });
    expect(text()).toContain("2 more requests");
    await act(async () => { button("Allow")!.click(); });
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "allow" });
    expect(root.querySelector("[role=alert]")!.textContent).toBe("No longer available");
  });

  it("sends a request that needs the full sheet to Mini and folds", async () => {
    await show(model({ counts: { requests: 1, urgent: 1, activities: 0 }, requests: [request({ risk: "high", inPlace: false })] }), { expanded: true });
    expect(button("Allow")).toBeUndefined();
    await act(async () => { button("Review")!.click(); });
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "requests" });
    expect(expandSpy).toHaveBeenLastCalledWith(false);
  });

  it("shows no content while Mini is locked", async () => {
    await show(model({ audience: "locked", counts: { requests: 1, urgent: 0, activities: 1 } }), { expanded: true });
    expect(text()).toContain("Mini is locked");
    expect(button("Allow")).toBeUndefined();
    await act(async () => { button("Open Mini")!.click(); });
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "mini" });
  });

  it("Escape folds it at once", async () => {
    await show(model(one), { expanded: true });
    await act(() => { root.querySelector(".isl")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(expandSpy).toHaveBeenLastCalledWith(false);
  });

  it("takes its shape from the desktop and refuses anything else", () => {
    expect(presenter.receiveIslandShape({ notch: true, safeTop: 38, expanded: true })).toBe(true);
    expect(presenter.islandShape.value).toEqual({ notch: true, safeTop: 38, expanded: true });
    expect(presenter.receiveIslandShape({ notch: false, safeTop: 9999, expanded: false })).toBe(true);
    expect(presenter.islandShape.value.safeTop).toBe(80);
    for (const bad of [null, "x", {}, { notch: "yes", expanded: true }, { notch: true }]) expect(presenter.receiveIslandShape(bad)).toBe(false);
  });
});
