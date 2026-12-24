// Visible hands (Labs): the layer over an off-screen page. Off by default and then empty; on, a press on the agent's cursor
// pauses the run through the control bar's own Pause and a hint says so by the cursor; the trail never shows under reduced motion.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const pauseAgent = vi.fn(async (_id: string) => {});
vi.mock("../state", () => ({ settings }));
vi.mock("../agent", () => ({ pauseAgent }));

const { HandsLayer, grabCursor } = await import("./HandsLayer");
const H = await import("../hands");
const { HINT_TEXT, HINT_MS } = await import("../core/hands");

const tab = (extra: Record<string, unknown> = {}) => ({ id: "ag", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: true, control: "agent", lastActive: 1, ...extra }) as any;
let root: HTMLElement;
const show = async (t: any) => { await act(() => { render(h(HandsLayer, { tab: t, wvId: "wv1" }), root); }); };
const walk = (...pts: [number, number][]) => { for (const [x, y] of pts) H.noteTarget("wv1", { x, y }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  pauseAgent.mockClear();
  settings.value = { ...DEFAULT_SETTINGS };
  H.handsTracks.value = {}; H.grabbedAt.value = {};
  document.documentElement.removeAttribute("data-motion");
});
afterEach(() => { render(null, root); root.remove(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

describe("with the switch off (the default)", () => {
  it("draws nothing and a grab does nothing", async () => {
    H.handsTracks.value = { wv1: { cursor: { x: 50, y: 60 }, trail: [{ x: 10, y: 10 }] } };
    await show(tab());
    expect(root.innerHTML).toBe("");
    expect(await grabCursor(tab())).toBe(false);
    expect(pauseAgent).not.toHaveBeenCalled();
  });
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsHands: true }; });

  it("puts a named, focusable press target on the cursor that pauses the run", async () => {
    walk([10, 10], [50, 60]);
    await show(tab());
    const grab = root.querySelector<HTMLButtonElement>("button.hands-grab")!;
    expect(grab).not.toBeNull();
    expect(grab.type).toBe("button");
    expect(grab.tabIndex).toBe(0);
    expect(grab.getAttribute("aria-label")).toBe("The agent's cursor. Press to pause the agent.");
    expect(grab.style.left).toBe("44px");
    expect(grab.style.top).toBe("54px");
    await act(() => { grab.click(); });
    expect(pauseAgent).toHaveBeenCalledWith("ag");
    expect(H.grabbedAt.value.ag).toBeTypeOf("number");
  });

  it("keeps the grab while the pause lands, so the hint shows once the tab reads as paused", async () => {
    walk([50, 60]);
    await show(tab());
    await act(() => { root.querySelector<HTMLButtonElement>("button.hands-grab")!.click(); });
    await show(tab({ control: "person", paused: true }));
    expect(root.querySelector(".hands-hint")?.textContent).toBe(HINT_TEXT);
  });

  it("after the grab, shows the hint by the cursor while paused, then lets it go", async () => {
    vi.useFakeTimers();
    walk([50, 60]);
    H.markGrabbed("ag", Date.now());
    await show(tab({ control: "person", paused: true }));
    const hint = root.querySelector(".hands-hint")!;
    expect(hint.textContent).toBe(HINT_TEXT);
    expect(hint.getAttribute("role")).toBe("status");
    expect(root.querySelector("button.hands-grab")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(HINT_MS + 10); });
    expect(root.querySelector(".hands-hint")).toBeNull();
    expect(H.grabbedAt.value.ag).toBeUndefined();
  });

  it("does not revive a Visible hands hint on a later pause without a new grab receipt", async () => {
    vi.useFakeTimers();
    const driving = tab({ control: "agent", paused: false });
    const paused = tab({ control: "person", paused: true });
    const hint = () => root.querySelector(".hands-hint");
    const readout = Date.now();
    H.handsTracks.value = { wv1: { cursor: { x: 50, y: 60 }, trail: [] } };
    H.grabbedAt.value = { ag: readout };
    await show(paused);
    expect(hint()?.textContent).toBe(HINT_TEXT);

    // Only the incoming display metadata changes here: no cursor, pause or resume action is invoked.
    await show(driving);
    expect(hint()).toBeNull();
    await show(paused);
    const revived = hint();

    await show(driving);
    await act(() => {
      vi.advanceTimersByTime(10);
      H.grabbedAt.value = { ag: Date.now() };
    });
    expect(Date.now() - readout).toBeLessThan(HINT_MS);
    expect(hint()).toBeNull(); // A real new receipt can wait for its first confirmed pause.
    await show(paused);
    expect(hint()?.textContent).toBe(HINT_TEXT);
    expect(pauseAgent).not.toHaveBeenCalled();
    expect(revived).toBeNull();
  });

  it("retires only the native-overlay grab whose hint timer expired", async () => {
    vi.useFakeTimers();
    const first = Date.now();
    expect(await H.runGrab(tab())).toBe(true);
    expect(H.grabbedAt.value.ag).toBe(first);
    vi.advanceTimersByTime(HINT_MS / 2);
    const second = Date.now();
    // The next driving metadata represents a resumed tab. pauseAgent is just the local recorder.
    expect(await H.runGrab(tab())).toBe(true);
    expect(H.grabbedAt.value.ag).toBe(second);
    vi.advanceTimersByTime(HINT_MS / 2);
    expect(H.grabbedAt.value.ag, "the earlier expiry does not erase the new hint").toBe(second);
    vi.advanceTimersByTime(HINT_MS / 2);
    expect(H.grabbedAt.value.ag, "the new hint still expires").toBeUndefined();
    expect(pauseAgent.mock.calls).toEqual([["ag"], ["ag"]]);
  });

  it("an expired overlay timer cannot remove a fresh same-clock grab after Off and On", async () => {
    vi.useFakeTimers();
    const at = Date.now();
    expect(await H.runGrab(tab())).toBe(true);
    settings.value = { ...DEFAULT_SETTINGS, labsHands: false };
    expect(H.grabbedAt.value.ag).toBeUndefined();
    expect(await H.runGrab(tab())).toBe(false);
    settings.value = { ...DEFAULT_SETTINGS, labsHands: true };
    // A different receipt can have the same clock timestamp; the fake second pause is still awaiting a receipt.
    let confirm!: () => void;
    pauseAgent.mockImplementationOnce(() => new Promise<void>(resolve => { confirm = resolve; }));
    const next = H.runGrab(tab());
    expect(H.grabbedAt.value.ag).toBe(at);
    vi.advanceTimersByTime(HINT_MS);
    expect(H.grabbedAt.value.ag, "the retired timer cannot remove its replacement").toBe(at);
    confirm();
    expect(await next).toBe(true);
    vi.advanceTimersByTime(HINT_MS);
    expect(H.grabbedAt.value.ag).toBeUndefined();
    expect(pauseAgent.mock.calls).toEqual([["ag"], ["ag"]]);
  });

  it("shows no hint when the person took over rather than pausing", async () => {
    walk([50, 60]);
    H.markGrabbed("ag");
    await show(tab({ control: "person" }));
    expect(root.querySelector(".hands-hint")).toBeNull();
  });

  it("draws the last three targets as fading marks while the agent drives", async () => {
    walk([10, 10], [20, 20], [30, 30], [40, 40], [50, 50]);
    H.handsTracks.value = { wv1: { ...H.handsTracks.value.wv1!, trail: [{ x: 40, y: 40, box: { x: 30, y: 30, w: 20, h: 20 } }, ...H.handsTracks.value.wv1!.trail.slice(1)] } };
    await show(tab());
    const marks = [...root.querySelectorAll<HTMLElement>(".hands-trail")];
    expect(marks).toHaveLength(3);
    expect(marks[0]!.classList.contains("box")).toBe(true);
    expect(marks[0]!.style.width).toBe("28px");
    expect(marks.map((m) => Number(m.style.opacity))).toEqual([0.55, 0.35, 0.18]);
  });

  it("draws no trail under Mini's own reduce-motion setting", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    walk([10, 10], [20, 20], [30, 30]);
    await show(tab());
    expect(root.querySelectorAll(".hands-trail")).toHaveLength(0);
    expect(root.querySelector("button.hands-grab")).not.toBeNull();
  });

  it("draws no trail when the system asks for reduced motion", async () => {
    const mm = vi.spyOn(globalThis, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }) as any);
    walk([10, 10], [20, 20]);
    await show(tab());
    expect(root.querySelectorAll(".hands-trail")).toHaveLength(0);
    mm.mockRestore();
  });

  it("pauses nothing on a tab the person already holds, and draws nothing on a tab that is not the agent's", async () => {
    walk([10, 10], [20, 20]);
    expect(await grabCursor(tab({ control: "person", paused: true }))).toBe(false);
    expect(pauseAgent).not.toHaveBeenCalled();
    await show(tab({ agent: false }));
    expect(root.innerHTML).toBe("");
  });
});
