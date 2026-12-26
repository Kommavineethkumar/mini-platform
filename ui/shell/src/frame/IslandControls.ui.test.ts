// @vitest-environment happy-dom
// One island as a controller on screen (labs.islandcc; command.html#island). With the lab off the island is as it was: a press
// of any length is a click. On, a click still opens the card (each entry names its app; Open lands in the app's pane, or beside
// the focused one); a press and hold, or a held Enter, turns the island into the control centre in its own place in the band.
// Every control is one of the shell's own switches; Pause all goes through the Agent's own pause action and Resume all brings
// back exactly the runs paused there. With the Pointer tail on, a press keeps the island where it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { applyMotion } from "@mini/kit";
import type { InvokeResponse } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "", invoke: vi.fn() } };
});

import { IslandCard, IslandView } from "./Island";
import { CC_COMMANDS, CC_OPEN, CC_PALETTE_COMMANDS } from "./islandControlsCommands";
import { labIslandControls, labPointerTail } from "../state/labSignals";
import { CC_HEADLESS_NOTE, CC_HOLD_MS, CC_SLOP } from "../state/islandControls";
import { APP_PRESS_MAX_MS, appHold, ccDeps, ccNote, ccOpen, ccPaused, ccPress, openControls, pressEnd, resetIslandControlsForTest, setCcDepsForTest, wireIslandControls, type CcDeps } from "../state/islandControlsStore";
import { AGENT_APP, runsFrom, type TailRun } from "../state/pointerTail";
import { presenting } from "../state/audience";
import { entries, sidebarEntries } from "../state/sidebar";
import { resetPointerTailForTest, setTailDepsForTest, tailFocused } from "../state/pointerTailStore";
import { activityState } from "../state/islandActivities";
import { emptyActivities, type LiveActivity } from "@mini/sdk/activities";
import { apps, coarsePointer, islandOpen, islands, toasts } from "../state/store";
import { presenter } from "../state/islandWire";
import { dock } from "./voice/hostState";
import { must } from "../testSupport";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const runOf = (runId: string, over: Partial<TailRun> = {}): TailRun => ({
  appId: AGENT_APP, runId, title: `Run ${runId}`, waiting: false,
  entry: { appId: AGENT_APP, id: `run:${runId}`, kind: "run", title: "Working…", state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run" }] },
  ...over,
});

const runs = signal<TailRun[]>([]);
const mic = signal(false), dndOn = signal(false), pres = signal(false), quiet = signal(false), voiceThere = signal(true);
let deps: { [K in keyof CcDeps]: ReturnType<typeof vi.fn> };
let pauseAnswer: (runId: string, resume: boolean) => InvokeResponse;
let root: HTMLElement;

const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const island = () => q<HTMLButtonElement>("button.island");
const cc = () => q('[data-testid="island-controls"]');
const card = () => q('.island-card[role="dialog"]');
const ctl = (id: string) => must(q<HTMLButtonElement>(`[data-cc="${id}"]`), id);
const fire = (el: EventTarget, type: string, init: Record<string, unknown> = {}) => act(() => {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(init)) Object.defineProperty(ev, k, { value: v });
  el.dispatchEvent(ev);
});
const down = (el: EventTarget, x = 10, y = 10) => fire(el, "pointerdown", { button: 0, pointerType: "mouse", clientX: x, clientY: y, pointerId: 1 });
const up = (el: EventTarget) => fire(el, "pointerup", { button: 0, pointerType: "mouse", pointerId: 1 });
const click = (el: HTMLElement) => act(() => { el.click(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
/** A press and release, as a mouse makes it: pointerdown, pointerup, then the click on the same button. */
const tap = (el: HTMLElement) => { down(el); up(el); click(el); };
const hold = (el: HTMLElement) => { down(el); wait(CC_HOLD_MS); };
const lab = (on: boolean) => act(() => { labIslandControls.value = on; });

beforeEach(() => {
  vi.useFakeTimers();
  applyMotion("full");
  apps.value = [app(AGENT_APP, "Agent"), app("dev.mini.browser", "Browser")];
  presenter.value = "builtin";
  coarsePointer.value = false;
  toasts.value = [];
  islandOpen.value = false;
  activityState.value = emptyActivities();
  islands.value = { [AGENT_APP]: { appId: AGENT_APP, kind: "working", text: "Tidying · 4 of 9", at: 2 } } as never;
  runs.value = [runOf("r1")];
  mic.value = false; dndOn.value = false; pres.value = false; quiet.value = false; voiceThere.value = true;
  pauseAnswer = (runId, resume) => ({ status: "ok", output: resume ? { requested: true, paused: false, runId } : { requested: true, paused: false, pausing: true, runId }, invocation: "inv" }) as InvokeResponse;
  resetIslandControlsForTest();
  resetPointerTailForTest();
  setTailDepsForTest({ focused: () => true, panes: () => [], view: () => ({ w: 1200, h: 800 }) });
  deps = {
    micOn: vi.fn(() => ({ on: mic.value, who: mic.value ? "Voice" : undefined })),
    voiceAvailable: vi.fn(() => voiceThere.value),
    startVoice: vi.fn(() => { mic.value = true; }),
    stopMic: vi.fn(() => { mic.value = false; }),
    dnd: vi.fn(() => dndOn.value),
    setDnd: vi.fn(async (on: boolean) => { dndOn.value = on; }),
    presenting: vi.fn(() => pres.value),
    setPresenting: vi.fn((on: boolean) => { pres.value = on; }),
    quietHour: vi.fn(() => quiet.value),
    runs: vi.fn(() => runs.value),
    pause: vi.fn(async (runId: string, resume: boolean) => pauseAnswer(runId, resume)),
    items: vi.fn(() => [{ id: "n1", appId: "dev.mini.notes", slot: "pane" }, { id: "a1", appId: AGENT_APP, slot: "pane" }]),
    focusedId: vi.fn(() => "n1"),
    focus: vi.fn(),
    openBeside: vi.fn(async () => true),
    route: vi.fn(),
  };
  setCcDepsForTest(deps as unknown as CcDeps);
  wireIslandControls();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h("div", { class: "topband" }, h("div", { class: "tb-center" }, h(IslandView, {})), h(IslandCard, {})), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labIslandControls.value = false; labPointerTail.value = false;
  resetIslandControlsForTest();
  setCcDepsForTest(null);
  setTailDepsForTest(null);
  resetPointerTailForTest();
  islands.value = {} as never; apps.value = []; toasts.value = []; dock.value = { w: 0, h: 0 }; islandOpen.value = false;
  applyMotion("system");
  vi.useRealTimers(); vi.clearAllMocks();
});

describe("One island as a controller", () => {
  it("does nothing with the lab off: a long press is still a click, no hint, no control centre, no command", () => {
    const b = must(island(), "island");
    expect(b.getAttribute("aria-describedby")).toBeNull();
    expect(q(".isl-cc-hint")).toBeNull();
    down(b); wait(CC_HOLD_MS * 2); up(b); click(b);
    expect(cc()).toBeNull();
    expect(card()).not.toBeNull();
    expect(q(".isl-cc-foot")).toBeNull();
    expect(must(CC_PALETTE_COMMANDS[0]).available()).toBe(false);
    act(() => { must(CC_COMMANDS[CC_OPEN])(); }); wait(1);
    expect(ccOpen.value).toBe(false);
  });

  it("a click still opens the card, which says a hold opens the controls and has a Controls button", () => {
    lab(true);
    const b = must(island(), "island");
    expect(q("#isl-cc-hint")?.textContent).toBe("Hold for controls");
    expect(b.getAttribute("aria-describedby")).toBe("isl-cc-hint");
    tap(b);
    expect(card()).not.toBeNull();
    expect(cc()).toBeNull();
    const foot = must(q(".isl-cc-foot"), "card footer");
    expect(foot.textContent).toContain("Hold the island, or hold Enter on it, for controls.");
    click(must([...foot.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Controls"), "Controls"));
    expect(card()).toBeNull();
    expect(cc()).not.toBeNull();
  });

  it("press and hold opens the control centre in the island's own place, and the release is not a click", () => {
    lab(true);
    const b = must(island(), "island");
    down(b);
    expect(q(".island-wrap")?.getAttribute("data-cc-press")).toBe("pressing");
    wait(CC_HOLD_MS - 1);
    expect(cc()).toBeNull();
    wait(1);
    const bar = must(cc(), "control centre");
    // In the band, in the island's place: inside the island's own wrap, never a dialog laid over the panes.
    expect(bar.closest(".island-wrap")).not.toBeNull();
    expect(bar.getAttribute("role")).toBe("toolbar");
    expect(island()).toBeNull();
    expect([...bar.querySelectorAll<HTMLButtonElement>("[data-cc]")].map((x) => x.textContent)).toEqual(["Mic", "Do Not Disturb", "Presenting", "Pause all"]);
    expect(document.activeElement).toBe(ctl("mic"));
    fire(window, "pointerup");
    expect(card()).toBeNull();
    expect(q(".island-wrap")?.getAttribute("data-cc-press")).toBeNull();
  });

  it("the hint showing on press moves the island under a still pointer: the press holds on, and a short one is still a click", () => {
    lab(true);
    const b = must(island(), "island");
    const captured: number[] = [];
    b.setPointerCapture = (id: number) => { captured.push(id); };
    down(b);
    expect(captured).toEqual([1]);
    // Seen live: the hint's appearance re-centres the wrap, and the browser reports the pointer as having left the button.
    fire(b, "pointerleave", { pointerId: 1 });
    expect(q(".island-wrap")?.getAttribute("data-cc-press")).toBe("pressing");
    up(b); click(b);
    expect(card()).not.toBeNull();
    expect(cc()).toBeNull();
  });

  it("moving away while pressing is not a hold, and not a click either", () => {
    lab(true);
    const b = must(island(), "island");
    down(b, 10, 10);
    fire(b, "pointermove", { clientX: 10 + CC_SLOP + 2, clientY: 10 });
    wait(CC_HOLD_MS * 2);
    expect(cc()).toBeNull();
    up(b); click(b);
    expect(card()).toBeNull();
  });

  it("holding Enter opens the control centre; a short Enter opens the card", () => {
    lab(true);
    let b = must(island(), "island");
    b.focus();
    fire(b, "keydown", { key: "Enter" }); fire(b, "keyup", { key: "Enter" });
    expect(card()).not.toBeNull();
    act(() => { islandOpen.value = false; });
    b = must(island(), "island");
    fire(b, "keydown", { key: "Enter" });
    fire(b, "keydown", { key: "Enter", repeat: true });
    wait(CC_HOLD_MS);
    expect(cc()).not.toBeNull();
    fire(window, "keyup", { key: "Enter" });
    expect(card()).toBeNull();
  });

  it("Escape and a press elsewhere fold it back into the island, with focus back on the island", () => {
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    fire(ctl("dnd"), "keydown", { key: "Escape" });
    expect(cc()).toBeNull();
    wait(20);
    expect(document.activeElement).toBe(island());
    hold(must(island(), "island")); fire(window, "pointerup");
    fire(document.body, "pointerdown");
    expect(cc()).toBeNull();
  });

  it.each([false, true])("Escape only restores focus if no newer control took it (%s)", (moveOutside) => {
    const outside = document.createElement("button");
    outside.textContent = "Other pane";
    root.appendChild(outside);
    lab(true);
    const opener = must(island(), "island");
    opener.focus();
    fire(opener, "keydown", { key: "Enter" });
    wait(CC_HOLD_MS);
    fire(window, "keyup", { key: "Enter" });
    expect(cc()).not.toBeNull();
    const active = ctl("mic");
    expect(document.activeElement).toBe(active);
    fire(active, "keydown", { key: "Escape" });
    expect(cc()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    if (moveOutside) {
      outside.focus();
      expect(outside.isConnected).toBe(true);
      expect(document.activeElement).toBe(outside);
    }
    wait(20);
    expect(deps.startVoice).not.toHaveBeenCalled();
    expect(deps.setPresenting).not.toHaveBeenCalled();
    expect(deps.pause).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(moveOutside ? outside : island());
  });

  it("only the latest toolbar visit can restore Island focus", () => {
    lab(true);
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    try {
      const fold = () => {
        act(() => { expect(openControls()).toBe(true); });
        const active = ctl("mic");
        expect(document.activeElement).toBe(active);
        fire(active, "keydown", { key: "Escape" });
        expect(cc()).toBeNull();
        expect(document.activeElement).toBe(document.body);
      };
      fold();
      fold();
      expect(frames).toHaveLength(2);
      act(() => { must(frames[0], "older restore")(0); });
      expect(document.activeElement).toBe(document.body);
      act(() => { must(frames[1], "latest restore")(1); });
      expect(document.activeElement).toBe(island());
    } finally {
      raf.mockRestore();
    }
  });

  it("arrow keys move along the toolbar", () => {
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    fire(ctl("mic"), "keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(ctl("dnd"));
    fire(ctl("dnd"), "keydown", { key: "ArrowLeft" });
    fire(ctl("mic"), "keydown", { key: "ArrowLeft" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close controls");
  });

  it("Mic, Do Not Disturb and Presenting are the shell's own switches", async () => {
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("mic"));
    expect(deps.startVoice).toHaveBeenCalledTimes(1);
    expect(ctl("mic").getAttribute("aria-pressed")).toBe("true");
    click(ctl("mic"));
    expect(deps.stopMic).toHaveBeenCalledTimes(1);
    click(ctl("dnd")); await flush();
    expect(deps.setDnd).toHaveBeenCalledWith(true);
    expect(ctl("dnd").getAttribute("aria-pressed")).toBe("true");
    expect(ccNote.value).toBe("Do Not Disturb is on until you turn it off.");
    click(ctl("presenting"));
    expect(deps.setPresenting).toHaveBeenCalledWith(true);
    expect(ctl("presenting").getAttribute("aria-pressed")).toBe("true");
    expect(q('[data-testid="island-controls"] [role="status"]')?.textContent).toBe("Presenting is on: private details are hidden.");
  });

  it("leaves out a control the shell has no state for, and only shows Do Not Disturb while a quiet hour holds it", () => {
    voiceThere.value = false; quiet.value = true;
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    expect(q('[data-cc="mic"]')).toBeNull();
    expect(ctl("dnd").disabled).toBe(true);
    click(ctl("dnd"));
    expect(deps.setDnd).not.toHaveBeenCalled();
  });

  it("Pause all pauses each working Agent run through the Agent's pause action; Resume all brings back exactly those", async () => {
    runs.value = [runOf("r1"), runOf("r2"), runOf("w", { waiting: true }), runOf("x", { appId: "dev.other.app" })];
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    expect(ctl("pause").textContent).toBe("Pause all");
    click(ctl("pause")); await flush();
    expect(deps.pause.mock.calls).toEqual([["r1", false], ["r2", false]]);
    expect([...ccPaused.value]).toEqual(["r1", "r2"]);
    expect(ctl("pause").textContent).toBe("Resume all");
    expect(ctl("pause").getAttribute("aria-pressed")).toBe("true");
    expect(ccNote.value).toBe("Paused 2 runs. Resume all brings them back.");
    // A run that ended meanwhile is not resumed.
    runs.value = [runOf("r1"), runOf("w", { waiting: true }), runOf("x", { appId: "dev.other.app" })];
    deps.pause.mockClear();
    click(ctl("pause")); await flush();
    expect(deps.pause.mock.calls).toEqual([["r1", true]]);
    expect(ccPaused.value.size).toBe(0);
    expect(ctl("pause").textContent).toBe("Pause all");
    expect(ccNote.value).toBe("Resumed 1 run.");
  });

  it("never resumes a run someone paused elsewhere, and approves nothing", async () => {
    runs.value = [runOf("r1"), runOf("p")];
    pauseAnswer = (runId, resume) => ({ status: "ok", output: { requested: true, paused: runId === "p" && !resume, runId }, invocation: "inv" }) as InvokeResponse;
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("pause")); await flush();
    expect([...ccPaused.value]).toEqual(["r1"]);
    deps.pause.mockClear();
    click(ctl("pause")); await flush();
    expect(deps.pause.mock.calls).toEqual([["r1", true]]);
    // Only the pause action, never anything that answers a request.
    expect(deps.route).not.toHaveBeenCalled();
  });

  it("a pause that needs an approval is not counted as paused here, and says so", async () => {
    pauseAnswer = () => ({ status: "pending", request: "req1", expiresAt: 0, invocation: "inv" }) as InvokeResponse;
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("pause")); await flush();
    expect(ccPaused.value.size).toBe(0);
    expect(toasts.value.map((t) => t.text)).toContain("This needs your approval. Open Requests to decide.");
    expect(ccNote.value).toBe("Could not pause the run.");
  });

  it("each card entry names its app, and Open lands in the app's pane or splits beside the focused one", async () => {
    activityState.value = { ...emptyActivities(), items: {} } as never;
    const a: LiveActivity = { id: "dl1", appId: "dev.mini.browser", kind: "download", title: "invoice.pdf", startedAt: 1, updatedAt: 1 } as never;
    activityState.value = { ...activityState.value, items: { "dev.mini.browser/dl1": { ...a, key: "dev.mini.browser/dl1" } } } as never;
    lab(true);
    tap(must(island(), "island"));
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".island-card .isl-run")];
    const browser = must(rows.find((r) => r.textContent?.includes("Browser")), "Browser row");
    click(browser); await flush();
    expect(deps.openBeside).toHaveBeenCalledWith("dev.mini.browser");
    expect(deps.route).toHaveBeenCalledWith("open", "dev.mini.browser/dl1");
    expect(card()).toBeNull();
    tap(must(island(), "island"));
    const agent = must([...document.querySelectorAll<HTMLButtonElement>(".island-card .isl-run")].find((r) => r.textContent?.includes("Agent")), "Agent row");
    click(agent); await flush();
    expect(deps.focus).toHaveBeenCalledWith("a1");
  });

  it("works with the Pointer tail: a press keeps the island in place, and the palette opens the controls while the tail shows", () => {
    lab(true);
    act(() => { labPointerTail.value = true; tailFocused.value = false; });
    const b = must(island(), "island");
    down(b);
    // Pressing focuses the window, which would hand the status to the tail: the island stays until it is let go.
    act(() => { tailFocused.value = true; });
    expect(island()).toBe(b);
    up(b); click(b);
    expect(card()).not.toBeNull();
    act(() => { islandOpen.value = false; });
    expect(island()).toBeNull(); // the tail has the status now
    expect(must(CC_PALETTE_COMMANDS[0]).available()).toBe(true);
    act(() => { must(CC_COMMANDS[CC_OPEN])(); }); wait(1);
    expect(cc()).not.toBeNull();
    act(() => { labIslandControls.value = false; });
    expect(cc()).toBeNull();
  });

  it("the Island app's own pill: a hold it reports (island.hold) opens the control centre, only with the lab on", () => {
    apps.value = [...apps.value, app("dev.mini.voice", "Voice")];
    act(() => { presenter.value = "app"; dock.value = { w: 140, h: 30 }; });
    // Off: nothing at all.
    act(() => { appHold("start"); appHold("held"); appHold("end"); });
    expect(ccPress.value).toBe("idle");
    expect(cc()).toBeNull();
    lab(true);
    act(() => { labPointerTail.value = true; tailFocused.value = true; });
    // The tail is the status, so the shell's quiet Voice pill stands in for the app's; pressing the app's pill keeps it in place.
    expect(q('[data-testid="island-rest"]')).not.toBeNull();
    act(() => { appHold("start"); });
    expect(ccPress.value).toBe("pressing");
    expect(q('[data-testid="island-rest"]')).toBeNull();
    act(() => { appHold("held"); });
    expect(cc()).not.toBeNull();
    expect(ccOpen.value).toBe(true);
    expect(document.activeElement).toBe(ctl("mic"));
    act(() => { appHold("end"); });
    expect(cc()).not.toBeNull(); // letting go leaves it open, as with the shell's own island
    // Every control is still only its own switch: opening approved, paused and answered nothing.
    expect(deps.pause).not.toHaveBeenCalled();
    fire(ctl("mic"), "keydown", { key: "Escape" });
    expect(cc()).toBeNull();
    // A short press is the app's own click (its card): the shell lets go and opens nothing.
    act(() => { appHold("start"); appHold("end"); });
    expect(ccPress.value).toBe("idle");
    expect(cc()).toBeNull();
  });

  it("lets go of an app press that never ended (its frame went away mid-press)", () => {
    lab(true);
    act(() => { presenter.value = "app"; appHold("start"); });
    expect(ccPress.value).toBe("pressing");
    wait(APP_PRESS_MAX_MS);
    expect(ccPress.value).toBe("idle");
    expect(cc()).toBeNull();
  });

  // ---- labs-verify round 27: what the control centre must not do by accident

  it("turning the lab off mid-hold drops the press: the hold opens nothing", () => {
    lab(true);
    const b = must(island(), "island");
    down(b);
    expect(ccPress.peek()).toBe("pressing");
    act(() => { labIslandControls.value = false; });
    expect(ccPress.peek()).toBe("idle");
    wait(CC_HOLD_MS * 2);
    expect(cc()).toBeNull();
  });

  it("a repeat of the Enter that opened it presses no switch", () => {
    lab(true);
    const b = must(island(), "island");
    b.focus();
    fire(b, "keydown", { key: "Enter" });
    wait(CC_HOLD_MS);
    // Focus is on the first switch now, and the key is still down and repeating there.
    const first = ctl("mic");
    expect(document.activeElement).toBe(first);
    const again = new Event("keydown", { bubbles: true, cancelable: true });
    Object.defineProperty(again, "key", { value: "Enter" });
    Object.defineProperty(again, "repeat", { value: true });
    act(() => { first.dispatchEvent(again); });
    // The browser clicks a button on Enter's way down unless the keydown is cancelled.
    expect(again.defaultPrevented).toBe(true);
    const fresh = new Event("keydown", { bubbles: true, cancelable: true });
    Object.defineProperty(fresh, "key", { value: "Enter" });
    act(() => { first.dispatchEvent(fresh); });
    expect(fresh.defaultPrevented).toBe(false);
  });

  it("Escape, the window losing focus or focus leaving lets go of a press: no control centre, and no card on release", () => {
    lab(true);
    let b = must(island(), "island");
    down(b);
    fire(b, "keydown", { key: "Escape" });
    wait(CC_HOLD_MS * 2);
    expect(cc()).toBeNull();
    expect(pressEnd()).toBe("cancelled");

    b = must(island(), "island");
    down(b);
    fire(window, "blur");
    wait(CC_HOLD_MS * 2);
    expect(cc()).toBeNull();
    pressEnd();

    b = must(island(), "island");
    b.focus();
    fire(b, "keydown", { key: "Enter" });
    fire(b, "blur");
    wait(CC_HOLD_MS * 2);
    expect(cc()).toBeNull();
    expect(card()).toBeNull();
  });

  it("a pause that reached nothing says so where it can be seen, once", async () => {
    pauseAnswer = () => ({ status: "error", error: { code: "internal", message: "no" }, invocation: "inv" }) as never;
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("pause")); await flush();
    expect(ccPaused.value.size).toBe(0);
    expect(toasts.value.map((t) => t.text)).toEqual(["Could not pause the run."]);
    expect(ctl("pause").textContent).toContain("Pause all");
  });

  it("says that a paused run with no view cannot wait for long", async () => {
    pauseAnswer = (runId, resume) => ({ status: "ok", output: resume ? { requested: true, paused: false, runId } : { requested: true, paused: false, pausing: true, runId, headless: true }, invocation: "inv" }) as InvokeResponse;
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("pause")); await flush();
    expect([...ccPaused.value]).toEqual(["r1"]);
    expect(ccNote.value).toContain(CC_HEADLESS_NOTE);
    expect(toasts.value.map((t) => t.text).join(" ")).toContain(CC_HEADLESS_NOTE);
  });

  it("does not say it resumed a run that had ended on its own", async () => {
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    click(ctl("pause")); await flush();
    pauseAnswer = (runId) => ({ status: "ok", output: { paused: false, cancelled: false, runId, reason: "already_finished", status: "done", requested: false }, invocation: "inv" }) as InvokeResponse;
    click(ctl("pause")); await flush();
    expect(ccNote.value).toBe("Nothing paused here is still running.");
    expect(ccPaused.value.size).toBe(0);
  });

  it("right to left, the left arrow moves to the next switch", () => {
    lab(true);
    hold(must(island(), "island")); fire(window, "pointerup");
    must(cc(), "controls").style.direction = "rtl";
    ctl("mic").focus();
    fire(ctl("mic"), "keydown", { key: "ArrowLeft" });
    expect(document.activeElement).toBe(ctl("dnd"));
    fire(ctl("dnd"), "keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(ctl("mic"));
  });

  it("still sees a working Agent run while Presenting hides its row, and reads no title from it", () => {
    const agent = { id: AGENT_APP, enabled: true, scope: { kind: "local" }, manifest: { name: "Agent", capabilities: [{ id: "shell.sidebar", privacy: "private" }], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } };
    const before = { apps: apps.value, rows: sidebarEntries.value, presenting: presenting.value };
    try {
      apps.value = [agent as never];
      sidebarEntries.value = [{ appId: AGENT_APP, id: "run:r9", kind: "run", title: "Working…", subtitle: "Salaries 2026", state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run" }] }] as never;
      presenting.value = true;
      // The premise: the sidebar's own list has taken the row's actions away, so it no longer reads as a run there.
      expect(runsFrom(entries.value)).toEqual([]);
      const seen = ccDeps.runs();
      expect(seen.map((r) => r.runId)).toEqual(["r9"]);
      expect(seen[0]?.title).toBe("");
    } finally {
      apps.value = before.apps; sidebarEntries.value = before.rows; presenting.value = before.presenting;
    }
  });
});
