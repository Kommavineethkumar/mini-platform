// @vitest-environment happy-dom
// Kin, round two hundred and thirty-four (kinBeside.ts `showTabWindow`; state/runtimeBus.ts `RuntimeBus.showTab`,
// `parseShowTab`, `setShowTabHandler`; frame/sidebar/kinShowTab.ts `heldTabOf`, `showHeldTab`, `startShowTab`): a tab, or a
// page an Agent run cited, whose Browser view is in another Mini window. The press brought that window forward, but with
// whichever tab it had in front. Now the pressing window also asks that window, by ids only, to bring the tab to the front,
// and the asked window does it as a press on the tab's row would, only with Kin on there, only for a live, non-private tab of
// one of its own Browser views.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { showMainWindow } from "../../state/popWindows";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { createBrowserBus, setShowTabHandler, type ChannelLike, type RuntimeBus, type RuntimePeer, type ShowTab, type Timers } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { kinPageName, runKinPageCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { showTabWindow } from "./kinBeside";
import { foundPageMenu } from "./kinFoundPage";
import { heldTabOf, showHeldTab, startShowTab } from "./kinShowTab";
import { RoomsList } from "./Rooms";

const { bus } = vi.hoisted(() => ({ bus: { current: null as null | Partial<RuntimeBus> } }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
vi.mock("../../state/runtimeBus", async (orig) => ({
  ...(await orig<typeof import("../../state/runtimeBus")>()),
  runtimeBus: () => bus.current,
  setShowTabHandler: vi.fn(),
}));
vi.mock("../../state/popWindows", async (orig) => ({ ...(await orig<typeof import("../../state/popWindows")>()), showMainWindow: vi.fn() }));
function must<T>(x: T | null | undefined, what = "value"): T { if (x == null) throw new Error(`missing ${what}`); return x; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const URL_DQ = "https://www.example.com/queues/durable";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, caps: unknown[] = []) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: caps, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const tab = (id: string, view: string, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: "https://example.com/queues/durable/", openedAt: T - 60_000, ownerInstance: view, lastActiveAt: T - 5000, ...extra });
const peer = (windowId: string, title: string, views: string[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title, views: views.map((id) => ({ appId: B, viewId: "main", id })), focusedAt: 0, ...o });
const TWO = () => [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b9"])];
const AWAY = tab("t9", "b9");
const focus = vi.fn();
const showTab = vi.fn();

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser")];
  sidebarEntries.value = [CHAT, PAGE, AWAY];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  paletteOpen.value = false;
  peerWindows.value = TWO();
  selfWindowTitle.value = "";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  focus.mockClear();
  showTab.mockClear();
  bus.current = { focus, showTab };
  vi.mocked(showMainWindow).mockClear();
  vi.mocked(sidebarCommand).mockClear();
});
afterEach(() => { presenting.value = false; act(() => render(null, root)); root.remove(); peerWindows.value = []; selfWindowTitle.value = ""; resetLabsForTest(); __resetRoomsForTests(""); });

const said = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); return politeText.value; };
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const pageBtn = () => must(itemOf("Durable queues").closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-page"), "page button");
const pulled = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); act(() => render(h(RoomsList, { onMenu: () => {} }), root)); act(() => { kinShown.value = keyOf(CHAT); }); };
const ASK: ShowTab = { view: "b9", id: "t9" };

describe("the pressing window asks the other window to bring the tab to the front", () => {
  it("from a found page's button on the thread: the window comes forward, then its tab, by ids only", async () => {
    pulled();
    act(() => { pageBtn().click(); });
    expect(focus).toHaveBeenCalledWith("w3");
    expect(showTab).toHaveBeenCalledTimes(1);
    expect(showTab).toHaveBeenCalledWith("w3", ASK);
    expect(focus.mock.invocationCallOrder[0]).toBeLessThan(must(showTab.mock.invocationCallOrder[0]));
    // Ids only: no title, no address.
    expect(JSON.stringify(showTab.mock.calls[0])).not.toMatch(/Durable|example\.com|Page t9/);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(await said()).toBe("Showing Queues, the window Durable queues is in.");
  });

  it("from the row's menu, the palette and the thread's window button alike", () => {
    labKin.value = true;
    expect(must(foundPageMenu(PAGE)).open()).toBe(true);
    expect(runKinPageCommand(kinPageName(PAGE))).toBe(true);
    expect(showTabWindow(AWAY)).toBe(true);
    expect(showTab).toHaveBeenCalledTimes(3);
    for (const c of showTab.mock.calls) expect(c).toEqual(["w3", ASK]);
  });

  it("asks a hidden main window too, after showing it", () => {
    peerWindows.value = [peer("main", "Main", ["b9"], { main: true, hidden: true }), peer("w2", "Reading", ["b4"])];
    labKin.value = true;
    expect(showTabWindow(AWAY)).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
    expect(showTab).toHaveBeenCalledWith("main", ASK);
  });

  it("still brings the window forward on a bus that cannot carry the ask (the desktop's)", () => {
    bus.current = { focus };
    labKin.value = true;
    expect(showTabWindow(AWAY)).toBe(true);
    expect(focus).toHaveBeenCalledWith("w3");
  });

  it("never asks for a tab its app declares private while the sidebar shows it as a stand-in, and asks nothing with the lab off", () => {
    expect(showTabWindow(AWAY)).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    expect(showTab).not.toHaveBeenCalled();
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(B, "Browser", [{ id: "shell.sidebar", privacy: "private" }])];
    // Round two hundred and fifty-five: the app's declaration alone no longer stops it while the sidebar draws the tab in full
    // (state/kinMayShow.ts); while Presenting, when the sidebar shows it as a stand-in, the window comes forward but no tab is asked for.
    presenting.value = true;
    expect(showTabWindow(AWAY)).toBe(true);
    expect(focus).toHaveBeenCalledWith("w3");
    expect(showTab).not.toHaveBeenCalled();
    // A tab of that app that says it is not private is asked for (the row's own mark wins).
    expect(showTabWindow({ ...AWAY, private: false })).toBe(true);
    expect(showTab).toHaveBeenCalledWith("w3", ASK);
    showTab.mockClear();
    presenting.value = false;
    expect(showTabWindow(AWAY)).toBe(true);
    expect(showTab).toHaveBeenCalledWith("w3", ASK);
  });
});

describe("the asked window brings its own tab to the front", () => {
  const HERE = tab("t1", "b");

  it("as a press on its row would, only with Kin on", () => {
    sidebarEntries.value = [CHAT, HERE];
    expect(showHeldTab({ view: "b", id: "t1" })).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    labKin.value = true;
    expect(showHeldTab({ view: "b", id: "t1" })).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(HERE, "activate");
  });

  it("never for a view that is not this window's Browser view, another view's tab, or a private or stand-in tab", () => {
    labKin.value = true;
    sidebarEntries.value = [CHAT, HERE, tab("t2", "b", { private: true }), tab("t3", "b", { redacted: true }), tab("t4", "b9"), { ...CHAT, id: "t5", ownerInstance: "b" }];
    expect(heldTabOf({ view: "b9", id: "t4" })).toBeNull(); // the view is not here
    expect(heldTabOf({ view: "a", id: "t1" })).toBeNull(); // not a Browser view
    expect(heldTabOf({ view: "b", id: "t4" })).toBeNull(); // another view's tab
    expect(heldTabOf({ view: "b", id: "t2" })).toBeNull();
    expect(heldTabOf({ view: "b", id: "t3" })).toBeNull();
    expect(heldTabOf({ view: "b", id: "t5" })).toBeNull(); // not a tab
    expect(heldTabOf({ view: "b", id: "gone" })).toBeNull();
    expect(heldTabOf({ view: "b", id: "t1" })).toBe(HERE);
    apps.value = [app(A, "Agent"), app(B, "Browser", [{ id: "shell.sidebar", privacy: "private" }])];
    // Round two hundred and fifty-five: a tab of a Browser that declares its rows private is shown while this window's sidebar
    // draws it in full, and never while it is a stand-in here (Presenting).
    expect(heldTabOf({ view: "b", id: "t1" })).toBe(HERE);
    presenting.value = true;
    expect(heldTabOf({ view: "b", id: "t1" })).toBeNull();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    presenting.value = false;
  });

  it("takes other windows' asks once started, and reads nothing to start", () => {
    startShowTab();
    expect(setShowTabHandler).toHaveBeenCalledWith(showHeldTab);
  });

  it("end to end over two browser windows: only the window asked acts, and a bad ask is dropped", () => {
    const all: ChannelLike[] = [];
    const channel = (): ChannelLike => {
      const ch: ChannelLike = { onmessage: null, postMessage(data) { const copy = JSON.stringify(data); for (const o of all) if (o !== ch) o.onmessage?.({ data: JSON.parse(copy) }); }, close() { all.splice(all.indexOf(ch), 1); } };
      all.push(ch);
      return ch;
    };
    const timers: Timers = { set: () => 0, clear: () => {}, every: () => 0, stop: () => {} };
    const asked: ShowTab[] = [];
    const there = createBrowserBus({ self: "browser:b", channel: channel(), timers, showTab: (t) => { asked.push(t); showHeldTab(t); } });
    const third = createBrowserBus({ self: "browser:c", channel: channel(), timers, showTab: (t) => { asked.push({ ...t, id: `third:${t.id}` }); } });
    const here = createBrowserBus({ self: "browser:a", channel: channel(), timers });
    labKin.value = true;
    sidebarEntries.value = [CHAT, HERE];
    must(here.showTab)("browser:b", { view: "b", id: "t1" });
    expect(asked).toEqual([{ view: "b", id: "t1" }]);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(HERE, "activate");
    must(here.showTab)("browser:b", { view: "b", id: "" });
    must(here.showTab)("browser:b", { view: "b", id: "x".repeat(201) });
    expect(asked).toHaveLength(1);
    for (const b of [there, third, here]) b.close();
  });
});
