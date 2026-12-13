// @vitest-environment happy-dom
// Kin, round two hundred and one (frame/sidebar/kinFoundFile.ts, Rooms.tsx `KinThread`, rows.tsx `EntryMenu`): a file an Agent
// run made or changed is listed under its chat ("made by it" on a pulled thread), but pressing it opens the chat and the row
// carries only the file's name. Now the Agent offers `openFile` on a file it wrote at a path, and the shell shows "Open … in the
// Editor" on the thread and right after Open in the row's menu; the press asks the Agent, which opens it. Never for a page, a
// note, another app's row, a private or stand-in row, without the Editor, and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { sidebarCommand } from "./commands";
import { foundFileMenu, foundFileOf, KIN_OPEN_FILE } from "./kinFoundFile";
import { RoomsList } from "./Rooms";
import { EntryMenu, type MenuAt } from "./rows";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
const MADE_NOTE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "Queue plan", parentId: "c1", lastActiveAt: T - 350, from: [{ rel: "made", id: "c1" }] };
const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue notes", lastActiveAt: T - 400, from: [{ rel: "made", id: "c1", appId: A }], actions: OPEN };
const allApps = () => [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];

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
  apps.value = allApps();
  sidebarEntries.value = [CHAT, PAGE, FILE, MADE_NOTE, NOTE];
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
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false;
  act(() => { render(null, root); render(null, host); });
  root.remove();
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const drawRooms = () => act(() => render(h(RoomsList, { onMenu }), root));
const pullChat = () => act(() => { kinShown.value = keyOf(CHAT); });
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
/** The polite status line, once the press's answer and its microtask have run. */
const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
const roomWithChat = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); drawRooms(); pullChat(); };

const rowOf = (e: SbEntry) => must(root.querySelector<HTMLElement>(`[data-entry="${e.appId}\u001f${e.id}"]`), `row ${e.title}`);
const menuOf = (e: SbEntry): MenuAt => {
  onMenu.mockClear();
  act(() => { rowOf(e).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
  return must(onMenu.mock.calls.at(-1), "menu call")[0] as MenuAt;
};
const onClose = vi.fn();
const drawMenu = (m: MenuAt) => act(() => render(h(EntryMenu, { m, onClose, onSnooze: () => {} }), host));
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const words = () => items().map((b) => b.querySelector(".t")?.firstChild?.textContent);
const itemNamed = (w: string) => items().find((b) => b.querySelector(".t")?.firstChild?.textContent === w) ?? null;

describe("a file an Agent run made, on a pulled thread", () => {
  it("offers to open the file in the Editor, while the line itself still opens the chat", () => {
    roomWithChat();
    const btn = must(fileBtnOf("queue.ts"), "file button");
    expect(btn.getAttribute("aria-label")).toBe("Open queue.ts in the Editor");
    expect(btn.getAttribute("title")).toBe("Open queue.ts in the Editor");
    act(() => { itemOf("queue.ts").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "activate");
  });

  it("asks the Agent to open it on the person's press and says so", async () => {
    roomWithChat();
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened queue.ts in the Editor.");
  });

  it("says plainly when the chat no longer lists the file, and says nothing when the Agent could not be reached", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false });
    roomWithChat();
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    expect(await said()).toBe("queue.ts is no longer listed by its chat, so nothing opened.");
    politeText.value = "";
    vi.mocked(sidebarCommand).mockResolvedValue(null);
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    expect(await said()).toBe("");
  });

  it("offers nothing for a cited page, a note the run made, another app's row, or from the file's own thread", () => {
    roomWithChat();
    expect(fileBtnOf("Durable queues")).toBeNull();
    expect(fileBtnOf("Queue plan")).toBeNull();
    expect(fileBtnOf("Queue notes")).toBeNull();
    expect(root.querySelectorAll(".rm-kin-file")).toHaveLength(1);
    act(() => { kinShown.value = keyOf(FILE); });
    expect(root.querySelector(".rm-kin-file")).toBeNull();
  });

  it("offers nothing for a private or stand-in row, a private Agent, a closed one, without the Editor, or with the lab off", () => {
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull(); // the lab is off
    labKin.value = true;
    expect(foundFileOf({ entry: FILE, private: false })).toBe(FILE);
    expect(foundFileOf({ entry: FILE, private: true })).toBeNull();
    expect(foundFileOf({ entry: { ...FILE, private: true }, private: false })).toBeNull();
    expect(foundFileOf({ entry: { ...FILE, redacted: true }, private: false })).toBeNull();
    expect(foundFileOf({ entry: null, private: false })).toBeNull();
    expect(foundFileOf({ entry: { ...FILE, actions: [] }, private: false })).toBeNull();
    expect(foundFileOf({ entry: { ...FILE, url: "https://example.com/" }, private: false })).toBeNull();
    expect(foundFileOf({ entry: { ...FILE, appId: N }, private: false })).toBeNull();
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(foundFileOf({ entry: FILE, private: false })).toBe(FILE);
    presenting.value = true;
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
    presenting.value = false;
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor", false, false)];
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
    expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
  });

  it("is the same in Thread + Lens, and shows nothing with the lab off", () => {
    setSidebarLayout("thread", "window");
    lensByApp.value = { [A]: "tabs" };
    const drawThread = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
    drawThread();
    pullChat();
    expect(root.querySelector(".rm-kin-file")).toBeNull();
    act(() => { labKin.value = true; });
    drawThread();
    pullChat();
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-file"), "file button in Thread + Lens");
    expect(btn.getAttribute("aria-label")).toBe("Open queue.ts in the Editor");
    act(() => { btn.click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
  });
});

describe("a found file's own row menu", () => {
  it("offers the file right after Open, once, and Open still opens the chat", () => {
    roomWithChat();
    drawMenu(menuOf(FILE));
    expect(words().slice(0, 2)).toEqual(["Open", "Open queue.ts in the Editor"]);
    // The Agent's own action of the same id is not listed a second time.
    expect(words().filter((w) => w === "Open in the Editor")).toEqual([]);
    act(() => { must(itemNamed("Open"), "Open").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "activate");
  });

  it("asks the Agent to open the file on the person's press, closes the menu and says so", async () => {
    roomWithChat();
    drawMenu(menuOf(FILE));
    onClose.mockClear();
    act(() => { must(itemNamed("Open queue.ts in the Editor"), "file item").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(await said()).toBe("Opened queue.ts in the Editor.");
  });

  it("offers nothing on a page, a note the run made, or the chat; a row with no title is called this file", () => {
    roomWithChat();
    for (const e of [PAGE, MADE_NOTE, CHAT]) {
      drawMenu(menuOf(e));
      expect(items().some((b) => b.textContent?.includes("in the Editor"))).toBe(false);
    }
    expect(foundFileMenu({ ...FILE, title: "" })?.words).toBe("Open this file in the Editor");
  });

  it("offers nothing with the lab off or for a stand-in", () => {
    expect(foundFileMenu(FILE)).toBeNull();
    labKin.value = true;
    expect(foundFileMenu({ ...FILE, redacted: true })).toBeNull();
    expect(foundFileMenu(FILE)?.words).toBe("Open queue.ts in the Editor");
  });
});
