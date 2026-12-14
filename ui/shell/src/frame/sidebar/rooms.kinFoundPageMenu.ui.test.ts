// @vitest-environment happy-dom
// Kin, round one hundred and ninety-five (frame/sidebar/kinFoundPage.ts `foundPageMenu`, rows.tsx `EntryMenu`): a page an
// Agent run cited is a row of its own under its chat ("Found in Queues chat"), and its menu's Open opens the chat, as a press
// on the row does. Before this the page itself was reached only from the chat's pulled thread (round one hundred and
// ninety-two). Now the row's own menu offers "Open … in the Browser" too, with the same rules: the tab that shows the page
// brought forward, or the page opened; never for a file the run made, another app's row, the chat, a private or stand-in row,
// and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { sidebarCommand } from "./commands";
import { foundPageMenu } from "./kinFoundPage";
import { RoomsList } from "./Rooms";
import { EntryMenu, type MenuAt } from "./rows";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = 1_800_000_000_000;
const URL_DQ = "https://www.example.com/queues/durable";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }] };
const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue plan", url: "https://example.com/plan", lastActiveAt: T - 400, from: [{ rel: "made", id: "c1", appId: A }] };
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });

let root: HTMLElement;
let host: HTMLElement;
let onMenu: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.createElement("div");
  host = document.createElement("div");
  document.body.append(root, host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
  sidebarEntries.value = [CHAT, PAGE, FILE, NOTE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  onMenu = vi.fn();
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false;
  act(() => { render(null, root); render(null, host); });
  root.remove();
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const rowOf = (e: SbEntry) => must(root.querySelector<HTMLElement>(`[data-entry="${e.appId}\u001f${e.id}"]`), `row ${e.title}`);
/** Right-click the row, as the person would, and return what the sidebar was asked to show. */
const menuOf = (e: SbEntry): MenuAt => {
  onMenu.mockClear();
  act(() => { rowOf(e).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
  return must(onMenu.mock.calls.at(-1), "menu call")[0] as MenuAt;
};
const onClose = vi.fn();
const drawMenu = (m: MenuAt) => act(() => render(h(EntryMenu, { m, onClose, onSnooze: () => {} }), host));
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const itemNamed = (words: string) => items().find((b) => b.querySelector(".t")?.firstChild?.textContent === words) ?? null;
const said = async () => { await Promise.resolve(); return politeText.value; };
const roomWithChat = () => {
  act(() => { labKin.value = true; });
  saveAsRoom({ name: "Research" });
  act(() => render(h(RoomsList, { onMenu }), root));
};

describe("a found page's own row menu", () => {
  it("offers to open the page right after Open, with its site beside the words", () => {
    roomWithChat();
    drawMenu(menuOf(PAGE));
    const words = items().map((b) => b.querySelector(".t")?.firstChild?.textContent);
    expect(words.slice(0, 2)).toEqual(["Open", "Open Durable queues in the Browser"]);
    expect(must(itemNamed("Open Durable queues in the Browser"), "page item").querySelector(".mi-sub")?.textContent).toBe(", example.com");
    // The comma before it is for screen readers only, so the two are not read as one word: rows.tsx drew it in round two hundred and seventy-three, the kit's `MenuItem` draws it for every menu since round two hundred and seventy-nine.
    // Open still does what a press on the row does (the Agent opens the chat).
    act(() => { must(itemNamed("Open"), "Open").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(PAGE, "activate");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
  });

  it("opens the page in the Browser on the person's press, closes the menu and says so", async () => {
    roomWithChat();
    drawMenu(menuOf(PAGE));
    onClose.mockClear();
    act(() => { must(itemNamed("Open Durable queues in the Browser"), "page item").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened Durable queues in the Browser.");
  });

  it("brings forward the newest open tab that shows the page, never a private one or a stand-in", async () => {
    const shown = tab("t2", { url: "https://example.com/queues/durable/", lastActiveAt: T - 5000 });
    sidebarEntries.value = [CHAT, PAGE, FILE, NOTE, tab("t1", { url: URL_DQ, lastActiveAt: T - 9000 }), shown,
      tab("t3", { url: URL_DQ, private: true, lastActiveAt: T }), tab("t4", { url: URL_DQ, redacted: true, lastActiveAt: T })];
    roomWithChat();
    drawMenu(menuOf(PAGE));
    act(() => { must(itemNamed("Open Durable queues in the Browser"), "page item").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(shown, "activate");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Durable queues is already open, so Mini showed its tab.");
  });

  it("offers nothing on a made file, the chat, another app's row or a tab", () => {
    sidebarEntries.value = [CHAT, PAGE, FILE, NOTE, tab("t1", { url: URL_DQ })];
    roomWithChat();
    for (const e of [FILE, CHAT, NOTE, sidebarEntries.value[4]]) {
      drawMenu(menuOf(e));
      expect(items().some((b) => b.textContent?.includes("in the Browser"))).toBe(false);
    }
  });

  it("offers nothing for a private row, a stand-in, a private Agent, an address that is not a web page, or with the lab off", () => {
    expect(foundPageMenu(PAGE)).toBeNull(); // the lab is off
    labKin.value = true;
    expect(foundPageMenu(PAGE)?.words).toBe("Open Durable queues in the Browser");
    expect(foundPageMenu({ ...PAGE, private: true })).toBeNull();
    expect(foundPageMenu({ ...PAGE, redacted: true })).toBeNull();
    expect(foundPageMenu({ ...PAGE, url: "javascript:alert(1)" })).toBeNull();
    expect(foundPageMenu({ ...PAGE, url: undefined })).toBeNull();
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(foundPageMenu(PAGE)).not.toBeNull();
    presenting.value = true;
    expect(foundPageMenu(PAGE)).toBeNull();
    presenting.value = false;
  });

  it("goes from an open menu when the lab is turned off", () => {
    roomWithChat();
    drawMenu(menuOf(PAGE));
    expect(itemNamed("Open Durable queues in the Browser")).not.toBeNull();
    act(() => { labKin.value = false; });
    expect(items().some((b) => b.textContent?.includes("in the Browser"))).toBe(false);
    expect(itemNamed("Open")).not.toBeNull();
  });

  it("names a page with no title by its site, and says the person's web browser when Mini has no Browser", async () => {
    labKin.value = true;
    expect(foundPageMenu({ ...PAGE, title: "  " })?.words).toBe("Open example.com in the Browser");
    apps.value = [app(A, "Agent"), app(N, "Notes")];
    drawMenu({ e: PAGE, x: 10, y: 10 });
    act(() => { must(itemNamed("Open Durable queues in your web browser"), "page item").click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B);
    expect(await said()).toBe("Opened Durable queues in your web browser.");
  });

  it("is the same under the chat in Thread + Lens", () => {
    act(() => { labKin.value = true; });
    setSidebarLayout("thread", "window");
    lensByApp.value = { [A]: "tabs" };
    act(() => render(h(ThreadList, { onMenu }), root));
    drawMenu(menuOf(PAGE));
    act(() => { must(itemNamed("Open Durable queues in the Browser"), "page item in Thread + Lens").click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
  });
});
