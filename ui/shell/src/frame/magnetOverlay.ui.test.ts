// @vitest-environment happy-dom
// The window-to-window magnet (magnetic-layout-and-runtimes.md § 2.7): edge glow, landing preview, and a banner on
// both windows (Merge, Show/Hide preview, Switch side, Dismiss). Nothing merges on a timer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { MagnetOverlay, landingEdge, previewBox } from "./MagnetOverlay";
import { ARM_MS, magnet, type MagnetState } from "../state/magnet";
import { resetRuntimeBus, type RuntimeBus } from "../state/runtimeBus";
import type { ViewItem } from "../state/layout";
import { apps, layout, peerWindows, winW } from "../state/store";

const item = (appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot }) as ViewItem;
const root = document.createElement("div");
document.body.appendChild(root);
let send: ReturnType<typeof vi.fn>;
let pullAll: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  send = vi.fn(async () => ({ accepted: [0] }));
  pullAll = vi.fn();
  resetRuntimeBus({ self: "main", peers: signal([]), send, onAbsorb() {}, onSendAll() {}, focus() {}, pull: pullAll, publish() {}, close() {} } as unknown as RuntimeBus);
  winW.value = 1400;
  apps.value = [];
  layout.value = { mode: 1, items: [item("a")] };
  peerWindows.value = [{ windowId: "win_2", title: "Agent", views: [{ appId: "g", viewId: "main" }], focusedAt: 0 }];
  act(() => render(h(MagnetOverlay, {}), root));
});
afterEach(() => {
  act(() => { magnet.value = null; });
  act(() => render(null, root));
  vi.useRealTimers(); resetRuntimeBus(); peerWindows.value = []; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const offer = (m: Partial<MagnetState> = {}) => act(() => { magnet.value = { role: "target", peer: "win_2", peerTitle: "Agent", side: "right", gap: 0, ...m }; });
const q = (s: string) => root.querySelector<HTMLElement>(s);
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
const click = (text: string) => act(() => { button(text)!.click(); });
const pressEscape = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

describe("the receiving window", () => {
  it("shows nothing without an offer", () => { expect(q(".magnet")).toBeNull(); });
  it("glows on the facing edge, brighter the closer the windows are", () => {
    offer({ gap: 0 });
    expect(q(".magnet")!.dataset.role).toBe("target");
    expect(q(".magnet-edge")!.dataset.side).toBe("right");
    expect(q(".magnet-edge")!.style.getPropertyValue("--pull")).toBe("1");
    offer({ gap: 28 });
    expect(q(".magnet-edge")!.style.getPropertyValue("--pull")).toBe("0.35");
  });
  it("has the same controls as the dragged window, and Merge pulls the other window's views here", () => {
    offer({ side: "right" });
    const b = q(".magnet-banner")!;
    expect(b.getAttribute("role")).toBe("status");
    expect(b.textContent).toContain("Merge Agent here");
    for (const name of ["Merge", "Hide preview", "Switch side", "Dismiss"]) expect(button(name), name).toBeTruthy();
    click("Merge");
    expect(pullAll).toHaveBeenCalledOnce();
    expect(pullAll).toHaveBeenCalledWith("win_2", "right");
    expect(send).not.toHaveBeenCalled();
    expect(magnet.value).toBeNull();
  });
  it("a window below is pulled into the dock", () => {
    offer({ side: "bottom" });
    click("Merge");
    expect(pullAll).toHaveBeenCalledWith("win_2", "dock");
  });
  it("cannot merge here when there is no room, but can still switch side", () => {
    act(() => { layout.value = { mode: 3, items: [item("a"), item("b"), item("c"), item("d", "dock")] }; });
    offer({ side: "right" });
    expect((button("Merge") as HTMLButtonElement).disabled).toBe(true);
    click("Switch side");
    expect((button("Merge") as HTMLButtonElement).disabled).toBe(false);
  });
  it("previews the exact column the views would land in", () => {
    offer({ side: "right" });
    const p = q(".magnet-preview")!;
    expect(p.dataset.kind).toBe("column");
    expect(p.textContent).toBe("Agent attaches here");
    expect([p.style.left, p.style.width]).toEqual(["50%", "50%"]);
    offer({ side: "left" });
    expect([q(".magnet-preview")!.style.left, q(".magnet-preview")!.style.width]).toEqual(["0%", "50%"]);
  });
  it("previews the dock for a window below, and says when there is no room", () => {
    offer({ side: "bottom" });
    expect(q(".magnet-preview")!.dataset.kind).toBe("dock");
    act(() => { layout.value = { mode: 3, items: [item("a"), item("b"), item("c"), item("d", "dock")] }; });
    offer({ side: "right" });
    expect(q(".magnet-preview")!.dataset.kind).toBe("none");
    expect(q(".magnet-preview")!.textContent).toBe("No room for Agent here");
  });
  it("previewBox is what absorb would produce", () => {
    const m: MagnetState = { role: "target", peer: "win_2", peerTitle: "Agent", side: "right", gap: 0 };
    expect(previewBox(m)).toEqual({ kind: "column", left: 0.5, width: 0.5, count: 1 });
    peerWindows.value = [{ windowId: "win_2", title: "Agent", views: [{ appId: "g", viewId: "main" }, { appId: "h", viewId: "main" }], focusedAt: 0 }];
    expect(previewBox(m)).toMatchObject({ kind: "column", count: 2 });
    expect(previewBox(m)!.width).toBeCloseTo(2 / 3);
    expect(landingEdge({ ...m, side: "left" })).toBe("right");
    expect(landingEdge({ ...m, side: "right" })).toBe("left");
    expect(landingEdge({ ...m, side: "bottom" })).toBe("dock");
  });
});

describe("the window being dragged", () => {
  it("offers Merge, and one click merges everything into the other window", async () => {
    offer({ role: "source", side: "right" });
    const b = q(".magnet-banner")!;
    expect(b.getAttribute("role")).toBe("status");
    expect(b.textContent).toContain("Merge into Agent");
    expect(q(".magnet-preview")).toBeNull();
    for (const name of ["Merge", "Show preview", "Switch side", "Dismiss"]) expect(button(name), name).toBeTruthy();
    await act(async () => { button("Merge")!.click(); });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toMatchObject({ to: "win_2", edge: "left", views: [{ appId: "a", viewId: "main" }] });
    expect(pullAll).not.toHaveBeenCalled();
    expect(magnet.value).toBeNull();
    expect(layout.value.items).toEqual([]);
  });
  it("never merges on its own, however long it rests after being let go", async () => {
    vi.useFakeTimers();
    offer({ role: "source", armed: true });
    expect(q(".magnet-banner")!.classList.contains("armed")).toBe(false);
    expect(q(".magnet-banner .ring")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(ARM_MS + 10); });
    await act(async () => { vi.advanceTimersByTime(ARM_MS * 10); });
    expect(send).not.toHaveBeenCalled();
    expect(pullAll).not.toHaveBeenCalled();
    expect(magnet.value).not.toBeNull();
    expect(button("Merge")).toBeTruthy();
    // The same for the window it rests beside.
    offer({ role: "target" });
    await act(async () => { vi.advanceTimersByTime(ARM_MS * 10); });
    expect(send).not.toHaveBeenCalled();
    expect(pullAll).not.toHaveBeenCalled();
  });
});

describe("Switch side", () => {
  it("turns the dragged window into the one that receives", () => {
    offer({ role: "source", side: "right" });
    click("Switch side");
    expect(q(".magnet")!.dataset.role).toBe("source");
    expect(q(".magnet")!.dataset.merge).toBe("target");
    expect(q(".magnet-banner")!.textContent).toContain("Merge Agent here");
    expect(q(".magnet-preview")!.textContent).toBe("Agent attaches here");
    click("Merge");
    expect(pullAll).toHaveBeenCalledWith("win_2", "right");
    expect(send).not.toHaveBeenCalled();
  });
  it("turns the receiving window into the one that leaves, and back", async () => {
    offer({ role: "target", side: "left" });
    click("Switch side");
    expect(q(".magnet-banner")!.textContent).toContain("Merge into Agent");
    click("Switch side");
    expect(q(".magnet-banner")!.textContent).toContain("Merge Agent here");
    click("Switch side");
    await act(async () => { button("Merge")!.click(); });
    expect(send.mock.calls[0]![0]).toMatchObject({ to: "win_2", edge: "right" });
    expect(pullAll).not.toHaveBeenCalled();
  });
  it("is kept while the gap changes and forgotten when the windows part", () => {
    offer({ role: "source", gap: 10 });
    click("Switch side");
    offer({ role: "source", gap: 4 });
    offer({ role: "source", gap: 2, armed: true });
    expect(q(".magnet-banner")!.textContent).toContain("Merge Agent here");
    act(() => { magnet.value = null; });
    offer({ role: "source", gap: 10 });
    expect(q(".magnet-banner")!.textContent).toContain("Merge into Agent");
  });
});

describe("Show preview", () => {
  it("toggles the preview on the dragged window and stays as chosen while the offer updates", () => {
    offer({ role: "source", side: "right", gap: 10 });
    expect(q(".magnet-preview")).toBeNull();
    expect(button("Show preview")!.getAttribute("aria-pressed")).toBe("false");
    click("Show preview");
    expect(q(".magnet-preview")!.dataset.kind).toBe("out");
    expect(q(".magnet-preview")!.textContent).toBe("Moves into Agent");
    expect(button("Hide preview")!.getAttribute("aria-pressed")).toBe("true");
    for (const gap of [8, 6, 4]) { offer({ role: "source", side: "right", gap }); expect(q(".magnet-preview"), `gap ${gap}`).not.toBeNull(); }
    offer({ role: "source", side: "right", gap: 4, armed: true });
    expect(q(".magnet-preview")).not.toBeNull();
    click("Hide preview");
    expect(q(".magnet-preview")).toBeNull();
    for (const gap of [3, 2]) { offer({ role: "source", side: "right", gap }); expect(q(".magnet-preview"), `gap ${gap}`).toBeNull(); }
    expect(q(".magnet-banner")).not.toBeNull();
  });
  it("is on by default on the receiving window, and can be hidden", () => {
    offer({ side: "right" });
    expect(q(".magnet-preview")).not.toBeNull();
    click("Hide preview");
    expect(q(".magnet-preview")).toBeNull();
    offer({ side: "right", gap: 3 });
    expect(q(".magnet-preview")).toBeNull();
    click("Show preview");
    expect(q(".magnet-preview")!.dataset.kind).toBe("column");
  });
});

describe("dismissing", () => {
  it("Dismiss hides the offer until the windows part, whatever the gap or side does meanwhile", async () => {
    vi.useFakeTimers();
    offer({ role: "source", armed: true, gap: 10 });
    click("Dismiss");
    expect(q(".magnet")).toBeNull();
    offer({ role: "source", gap: 6 });
    offer({ role: "source", gap: 2, side: "bottom" });
    offer({ role: "target", gap: 2 });
    expect(q(".magnet")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(ARM_MS * 2); });
    expect(send).not.toHaveBeenCalled();
    act(() => { magnet.value = null; });
    offer({ role: "source", gap: 10 });
    expect(q(".magnet-banner")).not.toBeNull();
  });
  it("Escape does the same, on either window", () => {
    offer({ role: "target", gap: 10 });
    pressEscape();
    expect(q(".magnet")).toBeNull();
    offer({ role: "target", gap: 5 });
    expect(q(".magnet")).toBeNull();
    act(() => { magnet.value = null; });
    offer({ role: "target", gap: 5 });
    expect(q(".magnet-banner")).not.toBeNull();
    expect(q(".magnet-preview")).not.toBeNull();
  });
  it("an offer from a different window is shown", () => {
    peerWindows.value = [...peerWindows.value, { windowId: "win_3", title: "Notes", views: [{ appId: "n", viewId: "main" }], focusedAt: 0 }];
    offer({ role: "source" });
    click("Dismiss");
    offer({ role: "source", peer: "win_3", peerTitle: "Notes" });
    expect(q(".magnet-banner")!.textContent).toContain("Merge into Notes");
  });
});
