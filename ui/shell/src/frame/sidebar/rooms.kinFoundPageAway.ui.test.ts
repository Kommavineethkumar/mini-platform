// @vitest-environment happy-dom
// Kin, round two hundred and twenty-eight (frame/sidebar/kinFoundPage.ts `foundPageTab`, `foundPageAway`, `foundPageWords`,
// `openFoundPage`; kinBeside.ts `showTabWindow`'s `name`): a page an Agent run cited whose open tab is in a Browser view of
// another Mini window. The press used to ask a Browser view here for a tab it does not hold and say "already open, so Mini
// showed its tab" while nothing the person could see changed. Now the words name the window by the title the window switcher
// shows ("Show Durable queues in the window Queues", or "in another window" when that title would not say which), on the
// thread's button, the row's menu and the palette, and the press brings that window forward. A tab held here still wins; a
// tab in a window the shell cannot name is passed over and the page opens here, as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { showMainWindow } from "../../state/popWindows";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import type { RuntimePeer } from "../../state/runtimeBus";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, peerWindows, selfWindowTitle, sidebarSheet, toasts, winW } from "../../state/store";
import { kinPageName, kinPagePaletteCommands, runKinPageCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { foundPageAway, foundPageMenu, foundPageTab, foundPageWords } from "./kinFoundPage";
import { RoomsList } from "./Rooms";

const { focusWindow } = vi.hoisted(() => ({ focusWindow: vi.fn() }));
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<typeof import("../../state/runtimeBus")>()), runtimeBus: () => ({ focus: focusWindow }) }));
vi.mock("../../state/popWindows", async (orig) => ({ ...(await orig<typeof import("../../state/popWindows")>()), showMainWindow: vi.fn() }));
function must<T>(x: T | null | undefined, what = "value"): T { if (x == null) throw new Error(`missing ${what}`); return x; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const URL_DQ = "https://www.example.com/queues/durable";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// The chat is in front of the Agent's pane ("a"); this window has a Browser pane "b".
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const tab = (id: string, view: string, extra: Partial<SbEntry> = {}): SbEntry =>
  ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: "https://example.com/queues/durable/", openedAt: T - 60_000, ownerInstance: view, lastActiveAt: T - 5000, ...extra });
/** A window and the Browser views it says it shows, by item id. */
const peer = (windowId: string, title: string, views: string[], o: Partial<RuntimePeer> = {}): RuntimePeer =>
  ({ windowId, title, views: views.map((id) => ({ appId: B, viewId: "main", id })), focusedAt: 0, ...o });
/** Two other windows show a Browser view; "Queues" holds view "b9". */
const TWO = () => [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b9"])];
const AWAY = tab("t9", "b9");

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
  focusWindow.mockClear();
  vi.mocked(showMainWindow).mockClear();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); peerWindows.value = []; selfWindowTitle.value = ""; resetLabsForTest(); __resetRoomsForTests(""); });

const said = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); return politeText.value; };
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const pageBtn = () => must(itemOf("Durable queues").closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-page"), "page button");
const pulled = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); act(() => render(h(RoomsList, { onMenu: () => {} }), root)); act(() => { kinShown.value = keyOf(CHAT); }); };

describe("a found page whose open tab is in another window", () => {
  it("names that window on the thread's button, and the press brings it forward with nothing asked here", async () => {
    pulled();
    const btn = pageBtn();
    expect(btn.getAttribute("aria-label")).toBe("Show Durable queues in the window Queues (example.com)");
    expect(btn.title).toBe("Show Durable queues in the window Queues (example.com)");
    // Never a window's id.
    expect(btn.title + (btn.getAttribute("aria-label") ?? "")).not.toContain("w3");
    const before = layout.value;
    act(() => { btn.click(); });
    expect(focusWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(layout.value).toBe(before);
    expect(toasts.value).toHaveLength(0);
    expect(await said()).toBe("Showing Durable queues in the window Queues.");
  });

  it("says another window when the title would not say which, and still brings the right one forward", async () => {
    peerWindows.value = [peer("w2", "Queues", ["b4"]), peer("w3", "Queues", ["b9"])];
    pulled();
    expect(pageBtn().getAttribute("aria-label")).toBe("Show Durable queues in another window (example.com)");
    act(() => { pageBtn().click(); });
    expect(focusWindow).toHaveBeenCalledWith("w3");
    expect(await said()).toBe("Showing Durable queues in another window.");
    // This window's own title counts too (round one hundred and fifty).
    peerWindows.value = TWO();
    selfWindowTitle.value = "Queues";
    expect(foundPageWords("Durable queues", URL_DQ)).toBe("Show Durable queues in another window");
    // With one other window showing a Browser view, that window is the one, and the words say "another window".
    selfWindowTitle.value = "";
    peerWindows.value = [peer("w3", "Queues", ["b9"])];
    expect(foundPageWords("Durable queues", URL_DQ)).toBe("Show Durable queues in another window");
    expect(foundPageAway(URL_DQ)?.window?.windowId).toBe("w3");
  });

  it("shows a hidden main window again", () => {
    peerWindows.value = [peer("main", "Main", ["b9"], { main: true, hidden: true }), peer("w2", "Reading", ["b4"])];
    labKin.value = true;
    expect(must(foundPageMenu(PAGE)).open()).toBe(true);
    expect(showMainWindow).toHaveBeenCalledTimes(1);
    expect(focusWindow).not.toHaveBeenCalled();
  });

  it("prefers a tab held here, even an older one, and brings it forward as before", async () => {
    const here = tab("t1", "b", { lastActiveAt: T - 9000 });
    sidebarEntries.value = [CHAT, PAGE, AWAY, here];
    pulled();
    expect(pageBtn().getAttribute("aria-label")).toBe("Open Durable queues in the Browser (example.com)");
    expect(foundPageTab(URL_DQ)).toEqual({ tab: here, away: null });
    act(() => { pageBtn().click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(here, "activate");
    expect(focusWindow).not.toHaveBeenCalled();
    expect(await said()).toBe("Durable queues is already open, so Mini showed its tab.");
  });

  it("passes over a tab whose window the shell cannot name, and opens the page here, joined to its chat", async () => {
    // Two other windows show a Browser view and neither names "b9".
    peerWindows.value = [peer("w2", "Reading", ["b4"]), peer("w3", "Queues", ["b5"])];
    pulled();
    expect(foundPageTab(URL_DQ)).toBeNull();
    expect(pageBtn().getAttribute("aria-label")).toBe("Open Durable queues in the Browser (example.com)");
    act(() => { pageBtn().click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" });
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(focusWindow).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened Durable queues in the Browser.");
  });

  it("takes the newest of the tabs in other windows, and never a private one or a stand-in", () => {
    labKin.value = true;
    const older = tab("t4", "b4", { lastActiveAt: T - 9000 });
    sidebarEntries.value = [CHAT, PAGE, older, AWAY];
    expect(foundPageTab(URL_DQ)?.tab).toBe(AWAY);
    sidebarEntries.value = [CHAT, PAGE, { ...AWAY, private: true }, tab("t5", "b4", { redacted: true })];
    expect(foundPageTab(URL_DQ)).toBeNull();
    expect(foundPageMenu(PAGE)?.words).toBe("Open Durable queues in the Browser");
  });

  it("names the window in the row's own menu, with the window icon's flag, and its press brings it forward", async () => {
    labKin.value = true;
    const m = must(foundPageMenu(PAGE), "menu");
    expect(m.words).toBe("Show Durable queues in the window Queues");
    expect(m.away).toBe(true);
    expect(m.site).toBe("example.com");
    expect(m.open()).toBe(true);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    expect(await said()).toBe("Showing Durable queues in the window Queues.");
    // A page with no tab open anywhere is as before.
    sidebarEntries.value = [CHAT, PAGE];
    expect(foundPageMenu(PAGE)).toMatchObject({ words: "Open Durable queues in the Browser", away: false });
  });

  it("names the window on the palette's row for the chat in front, and its press brings it forward", async () => {
    labKin.value = true;
    const rows = kinPagePaletteCommands();
    expect(rows.map((c) => c.title)).toEqual(["Show Durable queues in the window Queues"]);
    expect(rows[0]?.icon).toBe("window");
    expect(rows[0]?.sub).toBe("A page this chat cited, on example.com");
    paletteOpen.value = true;
    expect(runKinPageCommand(kinPageName(PAGE))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(focusWindow).toHaveBeenCalledWith("w3");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Showing Durable queues in the window Queues.");
  });

  it("reads no other window and offers nothing with the lab off", () => {
    expect(foundPageMenu(PAGE)).toBeNull();
    expect(kinPagePaletteCommands()).toEqual([]);
    expect(foundPageWords("Durable queues", URL_DQ)).toBe("Open Durable queues in the Browser");
    expect(foundPageTab(URL_DQ)).toEqual({ tab: AWAY, away: null });
    expect(focusWindow).not.toHaveBeenCalled();
  });
});
