// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { GlanceModel } from "../../state/glanceModel";
import * as presenter from "../../state/glancePresenter";
import * as bridge from "../../state/desktopBridge";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { compactOf, ISLAND_COLLAPSE_MS, NotchIsland } from "./NotchIsland";

const model = (over: Partial<GlanceModel> = {}): GlanceModel => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 0, urgent: 0, activities: 0 }, ...over,
});
const activity = { key: "dev.mini.notes/a", appId: "dev.mini.notes", appName: "Notes", title: "Exporting", subtitle: "12 of 40", progress: 0.3, compact: "30%", icon: "zap",
  actions: [{ id: "stop", label: "Stop" }, { id: "pause", label: "Pause" }, { id: "third", label: "Third" }] };
const line = { what: "Edit 3 lines in Q3 plan", where: "Notes · Finance notebook", cost: "Free", undo: "Rewind restores it", undoState: "undoable" as const };
const request = (over: Record<string, unknown> = {}) => ({ id: "r1", appId: "dev.mini.notes", appName: "Notes", summary: "Edit the note Q3 plan", risk: "low" as const, inPlace: true, line, ...over });
const one = { counts: { requests: 0, urgent: 0, activities: 1 }, activities: [activity] };

let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;
let expandSpy: ReturnType<typeof vi.fn>;
const show = async (m: GlanceModel | null, shape: Partial<presenter.IslandShape> = {}) => {
  await act(() => { presenter.glance.value = m; presenter.islandShape.value = { notch: true, safeTop: 32, expanded: false, ...shape }; });
};
const text = () => root.textContent ?? "";
/** What the eye sees: the text without the words only a screen reader hears. */
const seen = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll(".sr-only").forEach((x) => x.remove()); return c.textContent?.replace(/\s+/g, " ").trim() ?? ""; };
/** The element, or a failed test when it is not there. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("not found"); return x; };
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
    expect(must(root.querySelector(".isl-ear.right")).textContent).toBe("30%");
    expect(text()).not.toContain("12 of 40");
  });

  it("an activity with no known amount sweeps: no value, still named", async () => {
    await show(model({ ...one, activities: [{ ...activity, progress: null }] }), { expanded: true });
    const bar = must(root.querySelector(".isl-bar[role=progressbar]"));
    expect(bar.classList.contains("busy")).toBe(true);
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(bar.getAttribute("aria-label")).toBe("Progress: Exporting");
  });

  it("at rest keeps its own size, so a window that is already the card's size is not a black box", async () => {
    await show(model(one), { width: 504 });
    const isl = must(root.querySelector<HTMLElement>(".isl"));
    expect(isl.classList.contains("open")).toBe(false);
    expect(isl.style.getPropertyValue("--isl-w")).toBe("504px");
    const css = readFileSync("src/pages/island/island.css", "utf8");
    const rule = (sel: string) => css.split("\n").join(" ").match(new RegExp(`(?:^|[\\s}])${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`))?.[1] ?? "";
    expect(rule(".isl")).toContain("width: min(100%, var(--isl-w, 100%)); height: min(100%, 28px)");
    expect(rule(".isl.notch")).toContain("height: min(100%, var(--isl-top))");
    expect(rule(".isl.open")).toContain("width: 100%; height: 100%");
  });

  it("compact falls back to what is waiting", () => {
    expect(compactOf(model())).toBeNull();
    expect(compactOf(model({ counts: { requests: 2, urgent: 1, activities: 0 }, requests: [request()] }))).toMatchObject({ icon: "bell", text: "2", tint: "warn" });
    expect(must(compactOf(model({ ...one, activities: [{ ...activity, compact: undefined, progress: 0.456 }] }))).text).toBe("46%");
    expect(must(compactOf(model({ ...one, activities: [{ ...activity, compact: undefined, progress: null }], counts: { requests: 3, urgent: 0, activities: 1 } }))).text).toBe("3");
    expect(compactOf(model({ audience: "locked", counts: { requests: 1, urgent: 0, activities: 2 } }))).toMatchObject({ icon: "lock", text: "3" });
  });

  it("expands on hover and folds back a moment after the pointer leaves", async () => {
    await show(model(one));
    const isl = must(root.querySelector(".isl"));
    await act(() => { isl.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(expandSpy).toHaveBeenLastCalledWith(true);
    await show(model(one), { expanded: true });
    expect(text()).toContain("Notes · 12 of 40");
    const bar = must(root.querySelector("[role=progressbar]"));
    expect(bar.getAttribute("aria-valuenow")).toBe("30");
    expect(bar.getAttribute("aria-label")).toBe("Progress: Exporting");
    expect(bar.classList.contains("busy")).toBe(false);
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
    await act(async () => { must(button("Stop")).click(); });
    expect(send).toHaveBeenCalledWith({ kind: "activity", key: "dev.mini.notes/a", action: "stop" });
  });

  it("shows a request in the Line form: What → Where, then Cost · Undo glyph and word (spec 5.11)", async () => {
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request()] }), { expanded: true });
    expect(seen(must(root.querySelector(".isl-req-l1")))).toBe("Edit 3 lines in Q3 plan → Notes · Finance notebook");
    const l2 = must(root.querySelector(".isl-req-l2"));
    expect(seen(l2)).toBe("Free · ↺ Rewind restores it");
    // A screen reader hears the cells by name (spec 5.10), not the arrow or the glyph.
    expect(must(root.querySelector(".isl-req-l1")).textContent).toContain("What: Edit 3 lines in Q3 plan");
    expect(l2.textContent).toContain(". Undo:");
    expect(must(l2.querySelector(".isl-req-glyph")).getAttribute("aria-hidden")).toBe("true");
  });

  it("ends line 2 with the Agent ID, the whole sentence on hover, and offers the same buttons (Labs)", async () => {
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request()] }), { expanded: true });
    expect(root.querySelector(".isl-req-agent")).toBeNull();
    const offers = [...root.querySelectorAll(".isl-req button")].map((b) => b.textContent?.trim());
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request({ line: { ...line, agent: { short: "agent/dev.mini.agent", text: SIGNS_IN } } })] }), { expanded: true });
    const l2 = must(root.querySelector(".isl-req-l2"));
    expect(seen(l2)).toBe("Free · ↺ Rewind restores it · agent/dev.mini.agent");
    expect(l2.textContent).toContain(". Agent ID: agent/dev.mini.agent");
    expect(l2.querySelector(".isl-req-agent")?.getAttribute("title")).toBe(SIGNS_IN);
    expect(root.querySelectorAll(".isl-req-text > span, .isl-req-text > b").length).toBe(3);
    expect([...root.querySelectorAll(".isl-req button")].map((b) => b.textContent?.trim())).toEqual(offers);
  });

  it("offers Allow once and Don't allow only, and Allow once waits out the click-through guard", async () => {
    send.mockResolvedValueOnce({ ok: false, message: "No longer available" });
    await show(model({ counts: { requests: 3, urgent: 0, activities: 0 }, requests: [request()] }), { expanded: true });
    expect(text()).toContain("2 more requests");
    const labels = [...root.querySelectorAll(".isl-req button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Don't allow", "Allow once"]);
    expect(text()).not.toMatch(/for this task|Always/);
    expect(must(button("Allow once")).disabled).toBe(true);
    await act(async () => { must(button("Allow once")).click(); });
    expect(send).not.toHaveBeenCalled();
    await act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS - 1); });
    expect(must(button("Allow once")).disabled).toBe(true);
    // Don't allow never waits.
    expect(must(button("Don't allow")).disabled).toBe(false);
    await act(() => { vi.advanceTimersByTime(1); });
    expect(must(button("Allow once")).disabled).toBe(false);
    await act(async () => { must(button("Allow once")).click(); });
    expect(send).toHaveBeenCalledWith({ kind: "decide", id: "r1", decision: "allow" });
    expect(must(root.querySelector("[role=alert]")).textContent).toBe("No longer available");
  });

  it("starts the guard again when a new request takes the row, and never takes focus", async () => {
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request()] }), { expanded: true });
    await act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    expect(must(button("Allow once")).disabled).toBe(false);
    const before = document.activeElement;
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request({ id: "r2", line: { ...line, what: "Delete the note Q3 plan" } })] }), { expanded: true });
    expect(must(button("Allow once")).disabled).toBe(true);
    expect(document.activeElement).toBe(before);
    await act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    expect(must(button("Allow once")).disabled).toBe(false);
  });

  it("sends a request that needs the full card to Mini and folds", async () => {
    await show(model({ counts: { requests: 1, urgent: 1, activities: 0 }, requests: [request({ risk: "high", inPlace: false })] }), { expanded: true });
    expect(button("Allow once")).toBeUndefined();
    expect(button("Don't allow")).toBeUndefined();
    await act(async () => { must(button("Review")).click(); });
    expect(send).toHaveBeenCalledWith({ kind: "open", target: { request: "r1" } });
    expect(expandSpy).toHaveBeenLastCalledWith(false);
  });

  it("a legacy request shows its summary and Review only", async () => {
    await show(model({ counts: { requests: 1, urgent: 0, activities: 0 }, requests: [request({ summary: "Do something", inPlace: false, line: undefined })] }), { expanded: true });
    expect(text()).toContain("Notes Do something");
    expect([...root.querySelectorAll(".isl-req button")].map((b) => b.textContent?.trim())).toEqual(["Review"]);
  });

  it("while presenting says only \"Needs you\", with Review", async () => {
    await show(model({ audience: "presenting", counts: { requests: 1, urgent: 0, activities: 0 }, requests: [{ id: "r1", appId: "", appName: "Mini", summary: "Needs you", risk: "low", inPlace: false, hidden: true }] }), { expanded: true });
    expect(must(root.querySelector(".isl-req")).textContent).toBe("Needs youReview");
    expect(must(button("Review")).getAttribute("aria-label")).toBe("Review in Mini: a request");
  });

  it("never shows an Agent ID on a presenting row (Labs)", async () => {
    await show(model({ audience: "presenting", counts: { requests: 1, urgent: 0, activities: 0 }, requests: [{ id: "r1", appId: "", appName: "Mini", summary: "Needs you", risk: "low", inPlace: false, hidden: true,
      line: { ...line, agent: { short: "agent/dev.mini.agent", text: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)" } } }] }), { expanded: true });
    expect(root.querySelector(".isl-req")?.textContent).toBe("Needs youReview");
    expect(root.querySelector(".isl-req-agent")).toBeNull();
  });

  it("shows no content while Mini is locked", async () => {
    await show(model({ audience: "locked", counts: { requests: 1, urgent: 0, activities: 1 } }), { expanded: true });
    expect(text()).toContain("Mini is locked");
    expect(button("Allow once")).toBeUndefined();
    await act(async () => { must(button("Open Mini")).click(); });
    expect(send).toHaveBeenCalledWith({ kind: "open", target: "mini" });
  });

  it("Escape folds it at once", async () => {
    await show(model(one), { expanded: true });
    await act(() => { must(root.querySelector(".isl")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(expandSpy).toHaveBeenLastCalledWith(false);
  });

  it("takes its shape from the desktop and refuses anything else", () => {
    expect(presenter.receiveIslandShape({ notch: true, safeTop: 38, expanded: true })).toBe(true);
    expect(presenter.islandShape.value).toEqual({ notch: true, safeTop: 38, expanded: true });
    expect(presenter.receiveIslandShape({ notch: true, safeTop: 32, width: 380, expanded: false })).toBe(true);
    expect(presenter.islandShape.value.width).toBe(380);
    expect(presenter.receiveIslandShape({ notch: false, safeTop: 9999, expanded: false })).toBe(true);
    expect(presenter.islandShape.value.safeTop).toBe(80);
    for (const bad of [null, "x", {}, { notch: "yes", expanded: true }, { notch: true }]) expect(presenter.receiveIslandShape(bad)).toBe(false);
  });
});
