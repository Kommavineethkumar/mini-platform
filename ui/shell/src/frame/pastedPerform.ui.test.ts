// @vitest-environment happy-dom
// Copy as call, a pasted line performed on the real control (labs.copycall, PastedPerform.tsx, frontier.html#copy-as-call: "paste
// a line into Mini and it performs it with its Visible hands on the real controls"). When a control on screen sends exactly the
// pasted call, the confirm step offers "Run it on the button": on that press, Mini's hand moves to the control, waits so the
// person can stop it, then presses, running the same call through the palette's path, and rings it after. Stopping runs nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../state/store";
import { labBar, labCopyCall } from "../state/labs";
import { storedSettings } from "../state/topbarActions";
import { api } from "../api/client";
import { TopbarActions } from "./TopbarActions";
import { Palette } from "./Palette";
import { PastedHandMount, pastedHand, pastedHandFromFrame, pastedHandUp } from "./PastedHand";
import { PERFORM_MS, PastedPerformMount, canPerform, pastedPerform, performPasted } from "./PastedPerform";
import * as bridge from "./bridge";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const APP = "dev.mini.notes";
const TAG = { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] };
const ACTIONS = [
  { id: "notes.new.v1", title: "New note", sideEffect: "local", handler: "worker" },
  { id: "notes.tag.v1", title: "Tag", sideEffect: "local", handler: "worker", input: TAG },
];
const HOST_ACTIONS = ACTIONS.map((a) => ({ ...a, appId: APP, appName: "Notes" }));
const TOPBAR = [
  { id: "new", title: "New note", icon: "plus", action: "notes.new.v1" },
  { id: "red", title: "Tag it red", icon: "tag", action: "notes.tag.v1", input: { tag: "red" } },
];

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

let root: HTMLElement;
const invoke = () => api.invoke as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const tb = (id: string) => must(root.querySelector<HTMLButtonElement>(`button[data-tbact="${id}"]`), id);
const hand = () => document.querySelector<HTMLElement>("[data-testid='pasted-perform-hand']");
const note = () => document.querySelector<HTMLElement>("[data-testid='pasted-perform']");
const ring = () => document.querySelector<HTMLElement>("[data-testid='pasted-hand']");
const lastToast = () => toasts.value[toasts.value.length - 1]?.text;
const mount = (...extra: unknown[]) => act(() => { render(h("div", {}, h(TopbarActions, {}), ...(extra as never[]), h(PastedHandMount, {}), h(PastedPerformMount, {})), root); });
const red = { appId: APP, actionId: "notes.tag.v1", title: "Tag", input: { tag: "red" } };
const go = vi.fn(async () => (await api.invoke({ action: "notes.tag.v1", input: { tag: "red" } }) as { status: string }).status);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400;
  apps.value = [{ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: ACTIONS, topbar: { actions: TOPBAR } } } as never];
  layout.value = { mode: 1, items: [{ id: "view", appId: APP, viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "view";
  labBar.value = false;
  labCopyCall.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  pastedHand.value = null; pastedPerform.value = null;
  labCopyCall.value = false;
  paletteOpen.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the hand performs a pasted line on its button", () => {
  it("moves to the button that sends this exact call, waits, then presses it once and rings it", async () => {
    mount(); await flush();
    vi.useFakeTimers();
    act(() => { expect(performPasted(red, go, new DOMRect(10, 10, 80, 24))).toBe(true); });
    await wait(0);
    expect(must(hand(), "hand")).not.toBeNull();
    expect(must(note(), "note").textContent).toContain("Mini's hand will press Tag it red to run the line.");
    expect(tb("red").hasAttribute("data-pasted-perform")).toBe(true);
    expect(invoke()).not.toHaveBeenCalled();
    await wait(PERFORM_MS - 50);
    expect(invoke()).not.toHaveBeenCalled();
    await wait(100);
    expect(go).toHaveBeenCalledTimes(1);
    expect(invoke()).toHaveBeenCalledWith({ action: "notes.tag.v1", input: { tag: "red" } });
    expect(hand()).toBeNull(); expect(note()).toBeNull();
    expect(tb("red").hasAttribute("data-pasted-perform")).toBe(false);
    expect(must(ring(), "ring").textContent).toContain("Ran Tag.");
    await wait(PERFORM_MS * 2);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("never sends the hand to a button that sends other values, to no button, or with the switch off", async () => {
    mount(); await flush();
    expect(canPerform(red)).toBe(true);
    expect(canPerform({ ...red, input: { tag: "blue" } })).toBe(false);
    expect(performPasted({ ...red, input: { tag: "blue" } }, go)).toBe(false);
    expect(performPasted({ appId: "someone.else", actionId: "x.v1", title: "X", input: {} }, go)).toBe(false);
    labCopyCall.value = false;
    expect(performPasted(red, go)).toBe(false);
    expect(pastedPerform.value).toBeNull();
    expect(go).not.toHaveBeenCalled();
  });

  for (const [how, act_] of [
    ["Stop", () => must(note()?.querySelector("button"), "Stop").click()],
    ["Escape", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
    ["a press elsewhere", () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))],
    ["a press on the button itself", () => tb("red").dispatchEvent(new Event("pointerdown", { bubbles: true }))],
    ["Escape in an app's frame", () => pastedHandFromFrame()],
  ] as const) {
    it(`stops on ${how} before the press, and nothing runs`, async () => {
      mount(); await flush();
      vi.useFakeTimers();
      act(() => { performPasted(red, go); });
      await wait(100);
      act(() => { act_(); });
      await wait(PERFORM_MS * 2);
      expect(go).not.toHaveBeenCalled(); expect(invoke()).not.toHaveBeenCalled();
      expect(hand()).toBeNull(); expect(note()).toBeNull();
      expect(tb("red").hasAttribute("data-pasted-perform")).toBe(false);
      expect(lastToast()).toBe("Stopped. The pasted line did not run.");
    });
  }

  it("does not press when the button goes away or is switched off meanwhile", async () => {
    mount(); await flush();
    vi.useFakeTimers();
    act(() => { performPasted(red, go); });
    await wait(100);
    tb("red").disabled = true;
    await wait(PERFORM_MS * 2);
    expect(go).not.toHaveBeenCalled();
    expect(lastToast()).toBe("The button went away, so the pasted line did not run.");
  });

  it("does not press when the switch goes off on the way, nor when it comes back on", async () => {
    mount(); await flush();
    vi.useFakeTimers();
    act(() => { performPasted(red, go); });
    await wait(100);
    act(() => { labCopyCall.value = false; });
    await wait(10);
    act(() => { labCopyCall.value = true; });
    await wait(PERFORM_MS * 2);
    expect(go).not.toHaveBeenCalled();
    expect(pastedPerform.value).toBeNull();
    expect(hand()).toBeNull();
  });

  it("asks frames to say Escape while the hand is on its way, and to stop once it pressed", async () => {
    const sent = vi.spyOn(bridge, "broadcast").mockImplementation(() => {});
    const chords = () => sent.mock.calls.map((c) => c[0]).filter((m) => (m as { type: string }).type === "shell.chords");
    invoke().mockResolvedValueOnce({ status: "denied", error: { message: "No." } });
    mount(); await flush();
    vi.useFakeTimers();
    act(() => { performPasted(red, go); });
    await wait(0);
    expect(pastedHandUp()).toBe(true);
    expect(chords()).toEqual([{ type: "shell.chords", glide: false, dismiss: true }]);
    await wait(PERFORM_MS + 10);
    expect(go).toHaveBeenCalledTimes(1);
    expect(pastedHandUp()).toBe(false); // a denied run rings nothing
    expect(ring()).toBeNull();
    expect(chords()).toEqual([{ type: "shell.chords", glide: false, dismiss: true }, { type: "shell.chords", glide: false, dismiss: false }]);
    sent.mockRestore();
  });
});

describe("from the palette's confirm step", () => {
  const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  const confirmStep = async (line: string) => {
    paletteOpen.value = true;
    mount(h(Palette, {})); await flush();
    await type(line);
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
  };
  const performButton = () => root.querySelector<HTMLButtonElement>(".pal-confirm button.pal-perform");

  it("offers Run it on the button only when a button sends this exact call, and its press runs only through the hand", async () => {
    await confirmStep(`mini call notes.tag.v1 '{"tag":"red"}'`);
    expect(must(performButton(), "Run it on the button").textContent).toBe("Run it on the button");
    expect(root.querySelector("[data-testid='pal-perform-why']")?.textContent).toBe("Or let Mini's hand press it there so you see where it runs. Esc stops it before the press.");
    expect(invoke()).not.toHaveBeenCalled();
    vi.useFakeTimers();
    act(() => { must(performButton(), "button").click(); });
    await wait(0);
    expect(paletteOpen.value).toBe(false);
    expect(invoke()).not.toHaveBeenCalled();
    expect(note()).not.toBeNull();
    await wait(PERFORM_MS + 10);
    expect(invoke()).toHaveBeenCalledTimes(1);
    expect(invoke()).toHaveBeenCalledWith({ action: "notes.tag.v1", input: { tag: "red" } });
    await wait(0);
    expect(must(ring(), "ring").textContent).toContain("Ran Tag.");
  });

  it("offers no hand when the button sends other values, and Run still runs at once", async () => {
    await confirmStep(`mini call notes.tag.v1 '{"tag":"blue"}'`);
    expect(performButton()).toBeNull();
    expect(root.querySelector("[data-testid='pal-perform-why']")).toBeNull();
    act(() => { must(root.querySelector<HTMLButtonElement>(".pal-confirm button"), "Run").click(); }); await flush();
    expect(invoke()).toHaveBeenCalledWith({ action: "notes.tag.v1", input: { tag: "blue" } });
    expect(hand()).toBeNull();
  });
});
