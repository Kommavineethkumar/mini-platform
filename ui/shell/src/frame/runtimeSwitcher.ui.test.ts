// @vitest-environment happy-dom
// The runtime switcher (magnetic-layout-and-runtimes.md § 3.5): window cards, Focus, Attach here, Detach, Merge all, the Lab.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RuntimeSwitcher, closeRuntimeSwitcher, openRuntimeSwitcher, runtimeSwitcherOpen, toggleRuntimeSwitcher } from "./RuntimeSwitcher";
import { runCommand } from "./commands";
import { resetRuntimeBus, type RuntimeBus, type RuntimePeer } from "../state/runtimeBus";
import type { ViewItem } from "../state/layout";
import { getPages } from "../state/pages";
import { apps, focusedId, layout, peerWindows, winW } from "../state/store";

const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const item = (appId: string): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot: "pane" }) as ViewItem;
const root = document.createElement("div");
document.body.appendChild(root);
let focus: ReturnType<typeof vi.fn>, pull: ReturnType<typeof vi.fn>, opened: unknown[][];
const agent: RuntimePeer = { windowId: "win_2", runtimeId: "rt_abcdefghij", title: "Agent", views: [{ appId: "g", viewId: "main" }, { appId: "b", viewId: "main" }], focusedAt: 0 };
const empty: RuntimePeer = { windowId: "win_3", title: "Empty", views: [], focusedAt: 0 };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  focus = vi.fn(); pull = vi.fn(); opened = [];
  vi.spyOn(window, "open").mockImplementation((...a: unknown[]) => { opened.push(a); return {} as Window; });
  resetRuntimeBus({ self: "main", peers: signal([]), send: async () => ({ accepted: [] }), onAbsorb() {}, onSendAll() {}, focus, pull, publish() {}, close() {} } as unknown as RuntimeBus);
  winW.value = 1400;
  apps.value = [app("a", "Alpha"), app("b", "Beta")];
  layout.value = { mode: 2, items: [item("a"), item("b")] };
  focusedId.value = "a1";
  peerWindows.value = [agent, empty];
  act(() => render(h(RuntimeSwitcher, {}), root));
});
afterEach(() => {
  act(() => { closeRuntimeSwitcher(); });
  act(() => render(null, root));
  resetRuntimeBus(); peerWindows.value = []; apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const open = async () => { await act(async () => { openRuntimeSwitcher(); }); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Windows"]');
const rows = () => [...document.querySelectorAll<HTMLElement>(".rsw-row")];
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const key = (k: string) => act(() => { document.querySelector(".rsw-list")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

it("is closed until asked for, and toggles", async () => {
  expect(dialog()).toBeNull();
  await open();
  expect(dialog()).not.toBeNull();
  act(() => { toggleRuntimeSwitcher(); });
  expect(dialog()).toBeNull();
  expect(runtimeSwitcherOpen.value).toBe(false);
});

it("draws every window as a card with a thumbnail of its panes", async () => {
  await open();
  const r = rows();
  expect(r.map((x) => x.dataset.window)).toEqual(["main", "win_2", "win_3"]);
  expect(r[0].textContent).toContain("Main");
  expect(r[0].textContent).toContain("2 panes · Alpha, Beta");
  expect(r[0].textContent).toContain("This window");
  expect(r[0].querySelectorAll(".rsw-thumb > span")).toHaveLength(2);
  expect(r[1].textContent).toContain("Agent");
  // By what it holds, never by its id.
  expect(r[1].querySelector(".who small")!.textContent).toBe("2 panes · Beta");
  expect(r[1].textContent).not.toContain("rt_");
  expect([...r[1].querySelectorAll<HTMLElement>(".rsw-thumb > span")].map((s) => s.dataset.app)).toEqual(["g", "b"]);
  expect(r[2].querySelector(".rsw-thumb")!.classList.contains("empty")).toBe(true);
  expect(r[2].textContent).toContain("0 panes");
  expect(document.querySelector(".rsw-list")!.getAttribute("role")).toBe("listbox");
  expect(r[0].getAttribute("aria-selected")).toBe("true");
});

it("Go to it brings a window forward and says what to do when the system refuses", async () => {
  await open();
  // There before its words, or a screen reader does not read them.
  const said = document.querySelector('[role="status"]')!;
  expect(said.textContent).toBe("");
  act(() => button("Go to it", rows()[1])!.click());
  expect(focus).toHaveBeenCalledWith("win_2");
  expect(said.querySelector(".rsw-note")!.textContent).toContain("Agent");
  expect(dialog()).not.toBeNull();
});

it("shows a hidden main window instead of focusing it", async () => {
  peerWindows.value = [{ windowId: "main", title: "Main", views: [], focusedAt: 0, main: true, hidden: true }];
  await open();
  expect(rows()[1].textContent).toContain("Main (hidden)");
  act(() => button("Show", rows()[1])!.click());
  expect(focus).not.toHaveBeenCalled();
  expect(opened[0][1]).toBe("mini-main");
});

it("Bring it here pulls a window's views into this one and closes", async () => {
  await open();
  expect(button("Bring it here", rows()[2])!.disabled).toBe(true);
  act(() => button("Bring it here", rows()[1])!.click());
  expect(pull).toHaveBeenCalledWith("win_2", "auto");
  expect(dialog()).toBeNull();
});

it("Bring all windows here pulls every window that shows something", async () => {
  await open();
  act(() => button("Bring all windows here")!.click());
  expect(pull.mock.calls.map((c) => c[0])).toEqual(["win_2"]);
  expect(dialog()).toBeNull();
});

it("Open this pane in a new window tears it off into its own window", async () => {
  await open();
  act(() => button("Open this pane in a new window")!.click());
  expect(String(opened[0][0])).toContain("pop=a%2Fmain");
  expect(layout.value.items.map((i) => i.id)).toEqual(["b1"]);
  expect(dialog()).toBeNull();
});

it("keeps the layout practice page out of the dialog; its command still opens it", async () => {
  await open();
  expect(dialog()!.textContent).not.toContain("Lab");
  act(() => { runCommand("layoutLab"); });
  expect(layout.value.items.some((i) => i.appId === "core" && i.viewId === "layout-lab")).toBe(true);
  // The launcher has the command alone, not the page beside it under another name.
  expect(getPages().find((p) => p.id === "layout-lab")?.palette).toBe(false);
});

it("works from the keyboard: arrows move, Enter focuses, A attaches", async () => {
  await open();
  key("ArrowDown");
  expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
  expect(document.querySelector(".rsw-list")!.getAttribute("aria-activedescendant")).toBe("rsw-row-1");
  key("Enter");
  expect(focus).toHaveBeenCalledWith("win_2");
  key("ArrowDown"); key("ArrowDown");
  expect(rows()[2].getAttribute("aria-selected")).toBe("true");
  key("a");
  expect(pull).not.toHaveBeenCalled();
  key("ArrowUp");
  key("a");
  expect(pull).toHaveBeenCalledWith("win_2", "auto");
  expect(dialog()).toBeNull();
});

it("keeps the same selected window when a peer update moves its row", async () => {
  const design = { ...empty, title: "Design", views: agent.views };
  await open();
  key("ArrowDown");
  act(() => { peerWindows.value = [design, { ...agent, title: "Agent updated" }]; });
  const list = document.querySelector<HTMLElement>(".rsw-list");
  expect(document.activeElement).toBe(list);
  expect(rows().find((row) => row.getAttribute("aria-selected") === "true")?.dataset.window).toBe(agent.windowId);
  expect(list?.getAttribute("aria-activedescendant")).toBe(rows()[2]?.id);
  key("Enter");
  expect(focus).toHaveBeenCalledExactlyOnceWith(agent.windowId);
  key("a");
  expect(pull).toHaveBeenCalledExactlyOnceWith(agent.windowId, "auto");
});

it("retires a departed selection instead of acting on its neighbor or reselecting on return", async () => {
  const design = { ...empty, title: "Design", views: agent.views };
  act(() => { peerWindows.value = [agent, design]; });
  await open();
  key("ArrowDown");
  act(() => { peerWindows.value = [design]; });
  expect(rows().find((row) => row.getAttribute("aria-selected") === "true")?.dataset.window).toBe("main");
  key("Enter");
  key("a");
  expect(focus).not.toHaveBeenCalled();
  expect(pull).not.toHaveBeenCalled();
  act(() => { peerWindows.value = [design, agent]; });
  expect(rows().find((row) => row.getAttribute("aria-selected") === "true")?.dataset.window).toBe("main");
  key("ArrowDown");
  key("ArrowDown");
  key("Enter");
  expect(focus).toHaveBeenCalledExactlyOnceWith(agent.windowId);
});

it("says how to start when there is no other window", async () => {
  peerWindows.value = [];
  await open();
  expect(rows()).toHaveLength(1);
  expect(document.querySelector(".rsw-note")!.textContent).toContain("No other windows yet");
  expect(button("Bring all windows here")!.disabled).toBe(true);
});

it("returns from a row action to list navigation before Enter", async () => {
  await open();
  const list = document.querySelector<HTMLElement>(".rsw-list");
  const action = button("Close window", rows()[0]);
  if (!list || !action) throw new Error("Expected window list and current window control");
  action.focus();
  expect(document.activeElement).toBe(action);
  await act(() => { action.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(list);
  expect(rows()[1]?.getAttribute("aria-selected")).toBe("true");
  key("Enter");
  expect(focus).toHaveBeenCalledExactlyOnceWith("win_2");
  expect(pull).not.toHaveBeenCalled();
});

it("moves from the exact button's window, not the previously selected row", async () => {
  await open();
  const list = document.querySelector<HTMLElement>(".rsw-list");
  const action = button("Go to it", rows()[2]);
  if (!list || !action) throw new Error("Expected window list and peer control");
  action.focus();
  expect(rows()[0]?.getAttribute("aria-selected")).toBe("true");
  await act(() => { action.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(list);
  expect(rows()[1]?.getAttribute("aria-selected")).toBe("true");
  expect(focus).not.toHaveBeenCalled();
});

it("leaves modified, composing and consumed arrows on the exact button", async () => {
  await open();
  const action = button("Close window", rows()[0]);
  if (!action) throw new Error("Expected the current window control");
  action.focus();
  for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }, {}]) {
    const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, ...init });
    if (Object.keys(init).length === 0) event.preventDefault();
    await act(() => { action.dispatchEvent(event); });
    expect(document.activeElement).toBe(action);
    expect(rows()[0]?.getAttribute("aria-selected")).toBe("true");
  }
  expect(focus).not.toHaveBeenCalled();
  expect(pull).not.toHaveBeenCalled();
});

it("ignores a delayed arrow from a button that no longer owns focus", async () => {
  await open();
  const list = document.querySelector<HTMLElement>(".rsw-list");
  const action = button("Close window", rows()[0]);
  if (!list || !action) throw new Error("Expected window list and current window control");
  list.focus();
  await act(() => { action.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(list);
  expect(rows()[0]?.getAttribute("aria-selected")).toBe("true");
  expect(focus).not.toHaveBeenCalled();
});
