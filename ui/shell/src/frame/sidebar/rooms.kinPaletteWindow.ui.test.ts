// @vitest-environment happy-dom
// Kin, round two hundred and eighty-five: round two hundred and seventy-three's gap, kept by rounds two hundred and
// seventy-six and two hundred and eighty-two, "a palette row for showing the window that holds a tab". A tab related to what is
// in front whose Browser view is in another of Mini's windows could be reached only by the pulled thread's own window button.
// Now the palette lists "Show Durable queues in the window Queues" (round two hundred and eighty-eight: it read "Show the window
// with Durable queues" until then, and now says it in the words of a cited page's row for the same act) for each such tab the shell can place in a window (kinBeside.ts
// `tabAwayOf`), and the press is the thread's own (`showTabWindow`): that window brought forward, asked by ids only to bring the
// tab to the front, and said in the status line. Rows are the real apps' (the Agent's `chatEntries`, the Browser's
// `tabToEntry`), and the palette rows and handlers are the shell's real ones. With the lab off: nothing listed or said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries } from "../../../../../apps/agent/src/ui/sidebar";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { showMainWindow } from "../../state/popWindows";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import type { RuntimeBus, RuntimePeer } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_WINDOW_PALETTE_MAX, KIN_WINDOW_PREFIX, kinWindowName } from "../roomsCommands";
import { Palette } from "../Palette";
import { frameById } from "../bridge";
import { sidebarCommand, sidebarQuery } from "./commands";
import { RoomsList } from "./Rooms";

const { bus } = vi.hoisted(() => ({ bus: { current: null as null | Partial<RuntimeBus> } }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarQuery: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<typeof import("../../state/runtimeBus")>()), runtimeBus: () => bus.current }));
vi.mock("../../state/popWindows", async (orig) => ({ ...(await orig<typeof import("../../state/popWindows")>()), showMainWindow: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
function must<T>(x: T | null | undefined, what = "value"): T { if (x == null) throw new Error(`missing ${what}`); return x; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const SEP = "\u001f";
const view = (title: string) => [{ id: "main", title, slots: ["pane", "dock", "sidebar-panel"] }];
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: view(name) } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
/** What the host does with a published row: it stamps the app that published it. */
const stamp = (appId: string) => (e: object): SbEntry => ({ ...e, appId }) as SbEntry;

// ---- the rows, as the real apps build them
const CONV = { id: "c1", title: "Queues chat", updatedAt: T - 100, lastRunId: "r1", lastStatus: "done" as const };
const CHAT = must(chatEntries([CONV as never], "c1").map(stamp(A))[0], "chat row");
/**
 * Tabs the chat's run opened, each held by a Browser view (`owners`): "b" is this window's own Browser pane, "b9" is in the
 * window "Queues" and "b4" in the window "Reading".
 */
function browserRows(list: { id: string; title: string; view: string }[]): SbEntry[] {
  const tabs = list.map((t, i) => ({
    id: t.id, url: `https://example.com/${t.id}`, title: t.title, lastActive: T - 50 - i, openedAt: T - 60 - i, agent: true,
    run: { id: "r1", foundBy: { appId: A, id: "c1" } },
  }) as Tab);
  const state = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1 } as TabsState;
  const owners = Object.fromEntries(list.map((t) => [t.id, { instance: t.view }]));
  return tabs.map((t, i) => stamp(B)(tabToEntry(t, state, i, { now: T, activeId: state.activeId, owners } as never)));
}
const [DURABLE, RING, HERE] = browserRows([
  { id: "t9", title: "Durable queues", view: "b9" },
  { id: "t4", title: "Ring buffers", view: "b4" },
  { id: "t1", title: "Back pressure", view: "b" },
]);
/** A window and the Browser views it says it shows (by item id), or views whose ids it does not tell. */
const peer = (windowId: string, title: string, views: (string | null)[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title, views: views.map((id) => (id ? { appId: B, viewId: "main", id } : { appId: B, viewId: "main" })), focusedAt: 0, ...o });
const TWO = () => [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b9"])];
const focus = vi.fn();
const showTab = vi.fn();

let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  host = document.createElement("div");
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser")];
  sidebarEntries.value = [CHAT, must(DURABLE), must(RING), must(HERE)];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
  focusedId.value = "a";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  peerWindows.value = TWO();
  selfWindowTitle.value = "";
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
  focus.mockClear();
  showTab.mockClear();
  bus.current = { focus, showTab };
  vi.mocked(showMainWindow).mockClear();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(sidebarQuery).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  peerWindows.value = [];
  selfWindowTitle.value = "";
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.unstubAllGlobals();
});

/** Wait, within a bound, until `ok` holds (an announcement is set in a microtask; the palette draws after effects). */
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 50 && !ok(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
}
/** Wait, within a bound, until `snap` reads the same for several turns in a row. */
async function quiet(snap: () => string): Promise<void> {
  let last = snap(), same = 0;
  for (let i = 0; i < 100 && same < 10; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const now = snap();
    same = now === last ? same + 1 : 0;
    last = now;
  }
}
const said = async (text: string) => { await until(() => politeText.value === text, `"${text}" (heard "${politeText.value}")`); return politeText.value; };
const windowRows = () => paletteCommands().filter((c) => c.available() && c.name.startsWith(KIN_WINDOW_PREFIX));
const titles = () => windowRows().map((c) => c.title);
const nameOf = (e: SbEntry) => kinWindowName({ key: keyOf(e) });

describe("the palette's Show … in the window … rows", () => {
  beforeEach(() => { labKin.value = true; });

  it("lists each related tab in another window the shell can place, by its title, and never this window's own tab", () => {
    // Round two hundred and eighty-eight: the tab's name right after the verb and the window in the title, the words a cited
    // page's row uses for the same act (was "Show Durable queues in the window Queues", with the window named on the second line).
    expect(titles()).toEqual(["Show Durable queues in the window Queues", "Show Ring buffers in the window Reading"]);
    const [durable, ring] = windowRows();
    // Two other windows show a Browser view, so each row names the window by its title, as the thread's line does.
    expect(must(durable).sub).toBe("A related tab in another window, brought to the front");
    expect(must(ring).sub).toBe("A related tab in another window, brought to the front");
    expect(must(durable).icon).toBe("window");
    expect(must(durable).keywords).toEqual(expect.arrayContaining(["window", "related", "show", "switch", "durable", "queues", "kin"]));
    expect(must(ring).keywords).toEqual(expect.arrayContaining(["ring", "buffers", "reading"]));
    // Plain words: no window, view, tab or chat id, and no codename in what a person reads.
    for (const r of windowRows()) expect(`${r.title} ${r.sub}`).not.toMatch(/\bw[23]\b|\bb[49]\b|\bt[149]\b|\bc1\b|\bkin\b/i);
    // The tab in this window's own Browser pane is reached as before (the row itself), with no window row.
    expect(titles().join()).not.toContain("Back pressure");
  });

  it("lists them in the order the pulled thread lists their window buttons", () => {
    saveAsRoom({ name: "Research" });
    act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
    act(() => { kinShown.value = keyOf(CHAT); });
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".rm-kin-window")].map((b) => b.closest("li")?.querySelector(".rm-kin-item .t")?.textContent);
    expect(buttons.length).toBe(2);
    expect(titles().map((t) => t.replace(/ in the window \w+$/, ""))).toEqual(buttons.map((t) => `Show ${t}`));
  });

  it("brings that window forward and asks it for the tab, by ids only, as the thread's window button does", async () => {
    paletteOpen.value = true;
    expect(runCommand(nameOf(must(DURABLE)))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(focus.mock.calls).toEqual([["w3"]]);
    expect(showTab.mock.calls).toEqual([["w3", { view: "b9", id: "t9" }]]);
    expect(JSON.stringify(showTab.mock.calls)).not.toMatch(/Durable|example\.com/);
    expect(await said("Showing Durable queues in the window Queues.")).toBeTruthy();
    // Nothing opened here and no app asked.
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
    // The thread's own button does the very same.
    const fromPalette = [focus.mock.calls.slice(), showTab.mock.calls.slice()];
    focus.mockClear();
    showTab.mockClear();
    resetAnnouncements();
    saveAsRoom({ name: "Research" });
    act(() => { render(h(RoomsList, { onMenu: () => {} }), host); });
    act(() => { kinShown.value = keyOf(CHAT); });
    const btn = must([...host.querySelectorAll<HTMLButtonElement>(".rm-kin-window")].find((b) => b.closest("li")?.querySelector(".rm-kin-item .t")?.textContent === "Durable queues"), "window button");
    act(() => { btn.click(); });
    expect([focus.mock.calls, showTab.mock.calls]).toEqual(fromPalette);
    expect(await said("Showing Durable queues in the window Queues.")).toBeTruthy();
  });

  it("with one other window, says another window, and shows a hidden main window", async () => {
    peerWindows.value = [peer("main", "Main", ["b9", "b4"], { main: true, hidden: true })];
    expect(titles()).toEqual(["Show Durable queues in another window", "Show Ring buffers in another window"]);
    expect(windowRows().map((r) => r.sub)).toEqual(["A related tab in another window, brought to the front", "A related tab in another window, brought to the front"]);
    expect(runCommand(nameOf(must(RING)))).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();
    expect(showTab.mock.calls).toEqual([["main", { view: "b4", id: "t4" }]]);
    expect(await said("Showing Ring buffers in another window.")).toBeTruthy();
  });

  it("is not listed when the shell can't tell which window holds the tab, as the thread offers no button then", () => {
    // Two windows show a Browser view and neither says which views (the desktop's windows push app ids only).
    peerWindows.value = [peer("w2", "Reading", [null]), peer("w3", "Queues", [null])];
    expect(titles()).toEqual([]);
    peerWindows.value = [];
    expect(titles()).toEqual([]);
  });

  it("never lists a private tab, and names nothing of it", () => {
    // A row marked private (the Browser never links a private tab, so this one carries the link a room keeps, by hand).
    const PRIV: SbEntry = { ...must(browserRows([{ id: "t7", title: "Secret page", view: "b9" }])[0]), private: true, from: [{ rel: "found", id: "c1", appId: A }] };
    sidebarEntries.value = [CHAT, must(DURABLE), PRIV];
    expect(titles()).toEqual(["Show Durable queues in the window Queues"]);
    expect(JSON.stringify(paletteCommands().filter((c) => c.available()))).not.toMatch(/Secret page|t7/);
    expect(runCommand(nameOf(PRIV))).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    expect(showTab).not.toHaveBeenCalled();
  });

  it("lists at most three, in the thread's order", () => {
    const many = browserRows([1, 2, 3, 4, 5].map((n) => ({ id: `m${n}`, title: `Page ${n}`, view: "b9" })));
    sidebarEntries.value = [CHAT, ...many];
    expect(windowRows()).toHaveLength(KIN_WINDOW_PALETTE_MAX);
  });

  it("says so when the tab is no longer in another window, and brings nothing forward", async () => {
    const name = nameOf(must(DURABLE));
    // The tab's Browser view closed in the window "Queues" after the palette listed the row, so no window says it holds it.
    peerWindows.value = [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b5"])];
    expect(runCommand(name)).toBe(false);
    expect(await said("That tab is no longer related to what is in front, or no longer in another window, so no window was shown.")).toBeTruthy();
    expect(focus).not.toHaveBeenCalled();
    expect(showTab).not.toHaveBeenCalled();
    // A name that is no relative at all says the same.
    resetAnnouncements();
    expect(runCommand(`${KIN_WINDOW_PREFIX}${encodeURIComponent(`${B}${SEP}t_zz`)}`)).toBe(false);
    expect(await said("That tab is no longer related to what is in front, or no longer in another window, so no window was shown.")).toBeTruthy();
  });

  it("is not listed in another sidebar layout, nor when what is in front has no relatives", () => {
    setSidebarLayout("day", "window");
    expect(titles()).toEqual([]);
    setSidebarLayout("thread", "window");
    expect(titles()).toEqual(["Show Durable queues in the window Queues", "Show Ring buffers in the window Reading"]);
    sidebarEntries.value = [CHAT];
    expect(titles()).toEqual([]);
  });

  it("is found in the real palette by its words, and goes while the palette is open once no window holds that tab", async () => {
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), host));
    const field = must(host.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
    act(() => { field.value = "show the window"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const listed = () => [...host.querySelectorAll('[role="option"] .tl .a')].map((x) => x.textContent ?? "");
    await until(() => listed().includes("Show Durable queues in the window Queues"), "the Durable queues row");
    expect(listed()).toContain("Show Ring buffers in the window Reading");
    // Let the palette finish its own loading first (its actions list), so the row below goes because of the windows alone:
    // nothing else is waited on, and the bound only stops a palette that never settles.
    await quiet(() => listed().join("|"));
    act(() => { peerWindows.value = [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b5"])]; });
    await until(() => !listed().includes("Show Durable queues in the window Queues"), "the Durable queues row to go");
    expect(listed()).toContain("Show Ring buffers in the window Reading");
  });
});

describe("with the lab off", () => {
  it("lists nothing, says nothing and brings no window forward", async () => {
    expect(labKin.value).toBe(false);
    expect(paletteCommands().filter((c) => c.name.startsWith(KIN_WINDOW_PREFIX))).toEqual([]);
    expect(runCommand(nameOf(must(DURABLE)))).toBe(false);
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(politeText.value).toBe("");
    expect(focus).not.toHaveBeenCalled();
    expect(showTab).not.toHaveBeenCalled();
    expect(showMainWindow).not.toHaveBeenCalled();
  });
});
