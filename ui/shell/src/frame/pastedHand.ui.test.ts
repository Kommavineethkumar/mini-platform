// @vitest-environment happy-dom
// Copy as call, a pasted line shown on the real control (labs.copycall, PastedHand.tsx, frontier.html#copy-as-call): the confirm
// step of a pasted line names the control on screen that runs the same action, and once the line has run from that step's own
// press, Mini rings that control (a top-bar button, More, or a sidebar widget's button) with a note under it. Nothing is pressed
// for the person: the ring only shows, and goes on Escape, Got it, a press elsewhere or after a few seconds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, winW } from "../state/store";
import { labBar, labCopyCall } from "../state/labs";
import { storedSettings } from "../state/topbarActions";
import { api } from "../api/client";
import { TopbarActions } from "./TopbarActions";
import { WidgetView } from "./WidgetView";
import { Palette } from "./Palette";
import { GONE_CHECK_MS, HAND_MS, PastedHandMount, findControl, pastedHand, pastedHandFromFrame, pastedHandUp, showPastedHand } from "./PastedHand";
import * as bridge from "./bridge";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const APP = "dev.mini.notes";
const TAG = { type: "object", properties: { tag: { type: "string" } }, required: ["tag"] };
const ACTIONS = [
  { id: "notes.new.v1", title: "New note", sideEffect: "local", handler: "worker" },
  { id: "notes.tag.v1", title: "Tag", sideEffect: "local", handler: "worker", input: TAG },
  { id: "notes.archive.v1", title: "Archive", sideEffect: "local", handler: "worker" },
  { id: "notes.pin.v1", title: "Pin", sideEffect: "local", handler: "worker" },
];
const HOST_ACTIONS = ACTIONS.map((a) => ({ ...a, appId: APP, appName: "Notes" }));
const TOPBAR = [
  { id: "new", title: "New note", icon: "plus", action: "notes.new.v1" },
  { id: "red", title: "Tag it red", icon: "tag", action: "notes.tag.v1", input: { tag: "red" } },
  ...[1, 2, 3].map((i) => ({ id: `f${i}`, title: `Filler ${i}`, icon: "plus", action: "notes.new.v1", input: { n: i } })),
  // The strip shows five; the sixth sits under More.
  { id: "pin", title: "Pin", icon: "pin", action: "notes.pin.v1" },
];
const WIDGET = { kind: "list", items: [{ title: "Old plan", action: { id: "notes.archive.v1", label: "Archive", input: { id: "n-4471" } } }] };

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

let root: HTMLElement;
const invoke = () => api.invoke as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const tb = (id: string) => must(root.querySelector<HTMLButtonElement>(`button[data-tbact="${id}"]`), id);
const note = () => document.querySelector<HTMLElement>("[data-testid='pasted-hand']");
const ringed = () => [...document.querySelectorAll<HTMLElement>("[data-pasted-hand]")];
const mount = (...extra: ComponentChildren[]) => act(() => { render(h("div", {}, h(TopbarActions, {}), ...extra, h(PastedHandMount, {})), root); });
const run = (actionId: string, input: Record<string, unknown> = {}, title = "Tag") => ({ appId: APP, actionId, title, input });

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
  pastedHand.value = null;
  labCopyCall.value = false;
  paletteOpen.value = false;
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null; storedSettings.value = {};
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("finding the control", () => {
  it("names the top-bar button, More, or a widget's button of the same app, and nothing for an action no control runs", async () => {
    mount(h(WidgetView, { data: WIDGET as never, interactive: true, app: APP, onAction: vi.fn() as never }));
    await flush();
    expect(findControl(run("notes.tag.v1", { tag: "red" }))?.el).toBe(tb("red"));
    expect(findControl(run("notes.tag.v1", { tag: "red" }))?.match.exact).toBe(true);
    expect(findControl(run("notes.tag.v1", { tag: "blue" }))?.match.exact).toBe(false);
    expect(findControl(run("notes.pin.v1", {}, "Pin"))).toMatchObject({ match: { where: "more" }, el: tb("more") });
    expect(findControl(run("notes.archive.v1", {}, "Archive"))?.match).toMatchObject({ where: "widget", title: "Archive", exact: false });
    expect(findControl({ ...run("notes.archive.v1"), appId: "someone.else" })).toBeNull();
    expect(findControl(run("notes.missing.v1"))).toBeNull();
  });
});

describe("pointing at it after a pasted line ran", () => {
  it("rings the button that sends the same call, says so, and presses nothing", async () => {
    mount(); await flush();
    act(() => showPastedHand(run("notes.tag.v1", { tag: "red" }))); await flush();
    expect(ringed()).toEqual([tb("red")]);
    expect(tb("red").getAttribute("data-pasted-hand")).toBe("same");
    expect(must(note(), "note").textContent).toContain("Ran Tag. The Tag it red button in the top bar sends this same call.");
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("says when the button runs the same action with its own values, and points at More for one under it", async () => {
    mount(); await flush();
    act(() => showPastedHand(run("notes.tag.v1", { tag: "green" }))); await flush();
    expect(tb("red").getAttribute("data-pasted-hand")).toBe("action");
    expect(note()?.textContent).toContain("runs the same action with its own values");
    act(() => showPastedHand(run("notes.pin.v1", {}, "Pin"))); await flush();
    expect(ringed()).toEqual([tb("more")]);
    expect(note()?.textContent).toContain("Pin, under More actions in the top bar, sends this same call.");
  });

  it("points at a sidebar widget's button", async () => {
    mount(h(WidgetView, { data: WIDGET as never, interactive: true, app: APP, onAction: vi.fn() as never })); await flush();
    act(() => showPastedHand(run("notes.archive.v1", {}, "Archive"))); await flush();
    const el = must(root.querySelector<HTMLElement>("button[data-wact='notes.archive.v1']"), "widget button");
    expect(el.getAttribute("data-pasted-hand")).toBe("action");
    expect(note()?.dataset.where).toBe("widget");
  });

  it("goes on Escape, on Got it, on a press elsewhere and after a few seconds", async () => {
    mount(); await flush();
    act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
    expect(note()).toBeNull(); expect(ringed()).toEqual([]);

    act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
    act(() => { must(note()?.querySelector("button"), "Got it").click(); }); await flush();
    expect(note()).toBeNull(); expect(ringed()).toEqual([]);

    act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
    act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); }); await flush();
    expect(note()).toBeNull();

    vi.useFakeTimers();
    act(() => showPastedHand(run("notes.new.v1", {}, "New note")));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(note()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(HAND_MS + 10); });
    expect(note()).toBeNull(); expect(ringed()).toEqual([]);
    expect(pastedHand.value).toBeNull();
  });

  it("shows nothing when no control on screen runs the action, or with the switch off", async () => {
    mount(); await flush();
    act(() => showPastedHand(run("notes.archive.v1", {}, "Archive"))); await flush();
    expect(note()).toBeNull();
    expect(pastedHand.value).toBeNull();
    labCopyCall.value = false;
    act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
    expect(pastedHand.value).toBeNull();
    expect(note()).toBeNull(); expect(ringed()).toEqual([]);
  });
});

describe("from the palette", () => {
  const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

  it("the confirm step names the control, and only its own press runs the line and then points at it", async () => {
    paletteOpen.value = true;
    mount(h(Palette, {})); await flush();
    await type(`mini call notes.tag.v1 '{"tag":"red"}'`);
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    expect(invoke()).not.toHaveBeenCalled();
    expect(note()).toBeNull();
    expect(must(root.querySelector("[data-testid='pal-pasted-control']"), "confirm sentence").textContent)
      .toBe("The Tag it red button in the top bar sends this same call. Mini points to it once the line has run.");
    act(() => { must(root.querySelector<HTMLButtonElement>(".pal-confirm button"), "Run").click(); }); await flush();
    expect(invoke()).toHaveBeenCalledTimes(1);
    expect(invoke()).toHaveBeenCalledWith({ action: "notes.tag.v1", input: { tag: "red" } });
    expect(ringed()).toEqual([tb("red")]);
    expect(note()?.textContent).toContain("Ran Tag.");
  });

  it("points at nothing when the run did not go through", async () => {
    invoke().mockResolvedValueOnce({ status: "denied", error: { message: "No." } });
    paletteOpen.value = true;
    mount(h(Palette, {})); await flush();
    await type("mini call notes.new.v1");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    act(() => { must(root.querySelector<HTMLButtonElement>(".pal-confirm button"), "Run").click(); }); await flush();
    expect(invoke()).toHaveBeenCalledTimes(1);
    expect(note()).toBeNull(); expect(ringed()).toEqual([]);
  });
});

// With the keyboard or the pointer in an app's frame neither Escape nor a press reaches this window, so the frames are
// asked to say so while a ring is up, and only then.
describe("the ring goes on Escape or a press inside an app's frame", () => {
  const chords = (sent: { mock: { calls: unknown[][] } }) => sent.mock.calls.map((c) => c[0]).filter((m) => (m as { type: string }).type === "shell.chords");

  it("asks every frame to say so only while a ring is up, and tells them to stop when it goes", async () => {
    const sent = vi.spyOn(bridge, "broadcast").mockImplementation(() => {});
    mount(); await flush();
    expect(chords(sent)).toEqual([]); // no ring: no frame is asked, so none listens
    expect(pastedHandUp()).toBe(false);
    act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
    expect(chords(sent)).toEqual([{ type: "shell.chords", glide: false, dismiss: true }]);
    expect(pastedHandUp()).toBe(true);
    act(() => { must(note()?.querySelector("button"), "Got it").click(); }); await flush();
    expect(chords(sent)).toEqual([{ type: "shell.chords", glide: false, dismiss: true }, { type: "shell.chords", glide: false, dismiss: false }]);
    expect(pastedHandUp()).toBe(false);
    sent.mockRestore();
  });

  it("a frame's word, twice over, takes the ring and its note away", async () => {
    vi.spyOn(bridge, "broadcast").mockImplementation(() => {});
    mount(); await flush();
    for (let i = 0; i < 2; i++) {
      act(() => showPastedHand(run("notes.new.v1", {}, "New note"))); await flush();
      expect(ringed()).toEqual([tb("new")]);
      act(() => pastedHandFromFrame()); await flush();
      expect(note()).toBeNull(); expect(ringed()).toEqual([]);
      expect(pastedHandUp()).toBe(false);
    }
  });

  it("a frame's word with no ring up does nothing, and no frame is asked when nothing can be ringed", async () => {
    const sent = vi.spyOn(bridge, "broadcast").mockImplementation(() => {});
    mount(); await flush();
    act(() => pastedHandFromFrame()); await flush();
    act(() => showPastedHand(run("notes.archive.v1", {}, "Archive"))); await flush();
    act(() => showPastedHand({ appId: "someone.else", actionId: "x.v1", title: "X", input: {} })); await flush();
    expect(ringed()).toEqual([]);
    expect(chords(sent)).toEqual([]);
    expect(pastedHandUp()).toBe(false);
    sent.mockRestore();
  });
});

describe("which control counts as the one on screen", () => {
  const widget = (app: string) => h(WidgetView, { data: WIDGET as never, interactive: true, app, onAction: vi.fn() as never });

  it("goes by the action and its values, never by the words on the button", async () => {
    mount(); await flush();
    // "Tag it red" sends notes.tag.v1 {tag: "red"}: a line titled the same that runs another action is not it.
    expect(findControl({ ...run("notes.archive.v1"), title: "Tag it red" })).toBeNull();
    expect(findControl({ ...run("notes.tag.v1", { tag: "blue" }), title: "Tag it red" })?.match.exact).toBe(false);
    expect(findControl({ ...run("notes.tag.v1", { tag: "red" }), title: "Something else" })?.match).toMatchObject({ where: "topbar", exact: true });
  });

  it("takes the first of two buttons that send the same call, and rings only that one", async () => {
    mount(widget(APP), widget(APP)); await flush();
    const both = [...root.querySelectorAll<HTMLElement>("button[data-wact='notes.archive.v1']")];
    expect(both).toHaveLength(2);
    act(() => showPastedHand(run("notes.archive.v1", {}, "Archive"))); await flush();
    expect(ringed()).toEqual([both[0]]);
  });

  it("passes over a button that is disabled, busy (aria-disabled), hidden, inert or not drawn", async () => {
    mount(); await flush();
    const red = tb("red");
    red.disabled = true;
    expect(findControl(run("notes.tag.v1", { tag: "red" }))).toBeNull();
    red.disabled = false;
    red.setAttribute("aria-disabled", "true");
    expect(findControl(run("notes.tag.v1", { tag: "red" }))).toBeNull();
    red.setAttribute("aria-disabled", "false");
    expect(findControl(run("notes.tag.v1", { tag: "red" }))).not.toBeNull();
    red.removeAttribute("aria-disabled");
    for (const attr of ["hidden", "inert"]) {
      must(red.parentElement).setAttribute(attr, "");
      expect(findControl(run("notes.tag.v1", { tag: "red" }))).toBeNull();
      must(red.parentElement).removeAttribute(attr);
    }
    must(red.parentElement).setAttribute("aria-hidden", "true");
    expect(findControl(run("notes.tag.v1", { tag: "red" }))).toBeNull();
    must(red.parentElement).removeAttribute("aria-hidden");
    (red as HTMLElement & { checkVisibility: () => boolean }).checkVisibility = () => false;
    expect(findControl(run("notes.tag.v1", { tag: "red" }))).toBeNull();
    act(() => showPastedHand(run("notes.tag.v1", { tag: "red" }))); await flush();
    expect(note()).toBeNull(); expect(ringed()).toEqual([]); expect(pastedHand.value).toBeNull();
  });

  it("leaves another app's widget alone, even when it sends an action of the same id", async () => {
    mount(widget("someone.else")); await flush();
    expect(findControl(run("notes.archive.v1", {}, "Archive"))).toBeNull();
    expect(findControl({ appId: "someone.else", actionId: "notes.archive.v1", title: "Archive", input: {} })?.match.where).toBe("widget");
  });

  it("leaves the top bar alone when another app has the focus", async () => {
    mount(); await flush();
    focusedId.value = "other";
    layout.value = { mode: 1, items: [...layout.value.items, { id: "other", appId: "someone.else", viewId: "main", slot: "pane" }] } as never;
    await flush();
    expect(findControl(run("notes.new.v1", {}, "New note"))).toBeNull();
  });

  it("takes the ring and note away when the control leaves or is switched off while ringed", async () => {
    mount(widget(APP)); await flush();
    vi.useFakeTimers();
    act(() => showPastedHand(run("notes.archive.v1", {}, "Archive")));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const el = must(ringed()[0], "ringed");
    act(() => { el.remove(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(GONE_CHECK_MS + 10); });
    expect(note()).toBeNull(); expect(pastedHand.value).toBeNull();

    act(() => showPastedHand(run("notes.new.v1", {}, "New note")));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(ringed()).toEqual([tb("new")]);
    act(() => { tb("new").disabled = true; });
    await act(async () => { await vi.advanceTimersByTimeAsync(GONE_CHECK_MS + 10); });
    expect(note()).toBeNull(); expect(ringed()).toEqual([]); expect(pastedHand.value).toBeNull();
  });
});
