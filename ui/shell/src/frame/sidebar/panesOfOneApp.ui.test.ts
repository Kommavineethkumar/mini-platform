// @vitest-environment happy-dom
// Two panes of one app side by side (state/viewRows.ts, commands.ts): each pane's row is marked as the pane says, a press on a row
// opens it in the pane the person is using, a row a pane shows already goes to that pane, and a tab whose page another view holds
// without showing it is moved to the pane in use.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, boot, contexts, focusedId, focusView, layout, peerWindows, toasts } from "../../state/store";
import { setFrameReuseCheck } from "../../state/frameLru";
import { parked, startFrameLifecycle } from "../../state/frames";
import { entries, sidebarEntries } from "../../state/sidebar";
import { toolbarStates } from "../../state/toolbar";
import { viewForgot, viewSaid, watchUsedViews } from "../../state/viewRows";
import { windowOfTab } from "../../state/tabWindow";
import { paneMap } from "../../state/threadModel";
import type { SbEntry } from "../../state/sidebarModel";
import type { ViewItem } from "../../state/layout";
import { sidebarCommand } from "./commands";
import { EntryRow } from "./rows";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type * as Bridge from "../bridge";

const focusedWindows: string[] = [];
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<object>()), runtimeBus: () => ({ focus: (id: string) => { focusedWindows.push(id); }, pressTab: (_: string, id: string) => { focusedWindows.push(id); } }) }));
const asked: { to: string; name: string }[] = [];
const sent: { to: string; params: unknown }[] = [];
const items = () => [...layout.peek().items, ...parked.peek().map((p) => p.item)];
const frame = (itemId: string) => { const i = items().find((x) => x.id === itemId); return i ? { itemId, appId: i.appId, ready: true } : undefined; };
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof Bridge>()),
  frameById: (id: string) => frame(id),
  framesOf: (appId: string) => items().filter((i) => i.appId === appId).map((i) => frame(i.id)),
  waitReady: async () => true,
  callFrame: async (ctx: { itemId: string }, name: string) => { asked.push({ to: ctx.itemId, name }); return { output: { ok: true } }; },
  post: (ctx: { itemId: string }, msg: { type: string; name?: string; args?: unknown }) => { if (msg.name === "view.params") sent.push({ to: ctx.itemId, params: (msg.args as { params: unknown }).params }); },
}));

const BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const pane = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const chat = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: id, ...extra });
const tab = (id: string, ownerInstance?: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...(ownerInstance ? { ownerInstance } : {}), ...extra });
const press = (id: string) => sidebarCommand(entries.value.find((e) => e.id === id) as SbEntry, "activate");
const marks = () => entries.value.filter((e) => e.state?.active).map((e) => `${e.id}${e.selected ? "*" : ""}@${e.ownerInstance ?? "-"}`);
const showsTab = (tabs: Record<string, string>) => { toolbarStates.value = Object.fromEntries(Object.entries(tabs).map(([k, tabId]) => [k, { tabId, items: [] } as never])); };

beforeEach(() => {
  localStorage.clear(); asked.length = 0; sent.length = 0;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent"), app("notes", "Notes")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null; parked.value = []; sidebarEntries.value = []; toolbarStates.value = {};
  startFrameLifecycle(); setFrameReuseCheck(() => true); watchUsedViews();
});
afterEach(() => { for (const id of ["l", "r"]) viewForgot(id); contexts.value = null; layout.value = { mode: 1, items: [] }; parked.value = []; toolbarStates.value = {}; toasts.value = []; vi.unstubAllGlobals(); });

describe("two chats side by side", () => {
  beforeEach(() => {
    layout.value = { mode: 2, items: [pane("l", AGENT), pane("r", AGENT)] };
    // The left pane published last, so only its chat is marked in the shared list.
    sidebarEntries.value = [chat("c1", { state: { active: true } }), chat("c2"), chat("c3")];
    viewSaid("l", "c1"); viewSaid("r", "c2");
    focusView("r");
  });

  it("marks the chat of each pane, and the one the person is in as the current one", () => {
    expect(marks()).toEqual(["c1@l", "c2*@r"]);
    focusView("l");
    expect(marks()).toEqual(["c1*@l", "c2@r"]);
    expect(paneMap(layout.value, "l", entries.value, () => "Agent").cells.map((c) => c.title)).toEqual(["c1", "c2"]);
  });
  it("opens another chat in the pane the person is in", async () => {
    await press("c3");
    expect(asked).toEqual([{ to: "r", name: "sidebar.activate" }]);
    expect(focusedId.value).toBe("r");
  });
  it("goes to the pane that shows the chat already", async () => {
    await press("c1");
    expect(asked).toEqual([{ to: "l", name: "sidebar.activate" }]);
    expect(focusedId.value).toBe("l");
  });
  it("uses the pane of the app used last when another app is in front", async () => {
    layout.value = { mode: 3, items: [pane("l", AGENT), pane("r", AGENT), pane("n", "notes")] };
    focusView("n");
    await press("c3");
    expect(asked).toEqual([{ to: "r", name: "sidebar.activate" }]);
  });
  it("a view that starts over is not taken at its old word", () => {
    viewForgot("r");
    expect(marks()).toEqual(["c1@l"]);
  });
});

describe("two Browser panes side by side", () => {
  beforeEach(() => {
    layout.value = { mode: 2, items: [pane("l", BROWSER), pane("r", BROWSER)] };
    sidebarEntries.value = [tab("t1", "l"), tab("t2", "l"), tab("t3", "r", { state: { active: true } }), tab("t4")];
    showsTab({ l: "t1", r: "t3" });
    focusView("r");
  });

  it("marks both tabs on screen", () => { expect(marks()).toEqual(["t1@l", "t3*@r"]); });
  it("moves a tab the other pane holds, but does not show, to the pane the person is in", async () => {
    await press("t2");
    expect(sent).toEqual([{ to: "r", params: { tabId: "t2", adoptFrom: "l", moveTab: true } }]);
    expect(asked).toEqual([]);
    expect(focusedId.value).toBe("r");
  });
  it("goes to the pane that shows the tab, and opens a tab no view holds in the pane in use", async () => {
    await press("t1");
    await press("t4");
    expect(asked.map((a) => a.to)).toEqual(["l", "l"]);
    expect(sent).toEqual([]);
  });
  it("takes back the page of a tab whose pane was closed", async () => {
    layout.value = { mode: 1, items: [pane("l", BROWSER)] };
    expect(parked.value.map((p) => p.item.id)).toEqual(["r"]);
    focusView("l");
    await press("t3");
    expect(sent).toEqual([{ to: "l", params: { tabId: "t3", adoptFrom: "r", moveTab: true } }]);
    expect(layout.value.items.map((i) => i.id)).toEqual(["l"]);
  });
  it("leaves an agent's tab with the view its run began in", async () => {
    sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "t2" ? { ...e, state: { agent: true } } : e));
    await press("t2");
    expect(asked).toEqual([{ to: "l", name: "sidebar.activate" }]);
    expect(sent).toEqual([]);
  });
});

it("a view that waits hidden comes back in its app's pane, not over the app in front", async () => {
  layout.value = { mode: 2, items: [pane("n1", "notes"), pane("n2", "notes")] };
  layout.value = { mode: 2, items: [pane("n1", "notes"), pane("b", BROWSER)] };
  expect(parked.value.map((p) => p.item.id)).toEqual(["n2"]);
  sidebarEntries.value = [{ appId: "notes", id: "a", kind: "item", title: "a", ownerInstance: "n2" }];
  focusView("b");
  await press("a");
  expect(layout.value.items.map((i) => i.id)).toEqual(["n2", "b"]);
  expect(asked).toEqual([{ to: "n2", name: "sidebar.activate" }]);
});

describe("a tab in a window of its own", () => {
  const peer = (windowId: string, extra = {}) => ({ windowId, title: windowId, views: [{ appId: BROWSER, viewId: "main" }], focusedAt: 0, ...extra });
  beforeEach(() => {
    focusedWindows.length = 0;
    layout.value = { mode: 1, items: [pane("l", BROWSER)] };
    sidebarEntries.value = [tab("t1", "l"), tab("t2", "pop_win_2"), tab("t3", "pop_win_2.v_abc1"), tab("t4", "pop_win_9")];
    showsTab({ l: "t1" });
    focusView("l");
    peerWindows.value = [peer("main", { main: true }), peer("win_2")];
  });
  afterEach(() => { peerWindows.value = []; });

  it("knows the window by the view that holds the page, only while it is open", () => {
    expect(entries.value.map(windowOfTab)).toEqual([null, "win_2", "win_2", null]);
    peerWindows.value = [];
    expect(entries.value.map(windowOfTab)).toEqual([null, null, null, null]);
  });
  it("a press brings that window forward and leaves this one as it is", async () => {
    expect(await press("t3")).toEqual({ ok: true });
    expect(focusedWindows).toEqual(["win_2", "t3"]);
    expect([asked, sent]).toEqual([[], []]);
    expect(layout.value.items.map((i) => i.id)).toEqual(["l"]);
  });
  it("opens here again once that window is closed", async () => {
    await press("t4");
    expect(focusedWindows).toEqual([]);
    expect(asked).toEqual([{ to: "l", name: "sidebar.activate" }]);
  });
  it("says so on the row", async () => {
    const at = document.createElement("div");
    const draw = (id: string) => act(() => { render(h(EntryRow, { node: { entry: entries.value.find((e) => e.id === id) as SbEntry, children: [] }, onMenu: () => {} }), at); });
    await draw("t2");
    expect(at.querySelector(".th-pane")?.getAttribute("aria-label")).toBe("In another window");
    expect(at.querySelector(".sb-r")?.getAttribute("aria-label")).toContain("in another window");
    await act(() => { peerWindows.value = []; });
    expect(at.querySelector(".th-pane")).toBeNull();
    render(null, at);
  });
});
