// @vitest-environment happy-dom
// Kin, round one hundred and ninety-two (frame/sidebar/kinFoundPage.ts): a page an Agent run cited, listed on a pulled thread as
// "found by it", offers "Open … in the Browser". Pressing the row itself opens its chat, so before this the page could not be
// reached from the thread. The press brings forward an open tab that shows the page, or opens it in the Browser; never for a
// file the run made or changed, another app's row, a closed or private row, and never a private tab brought forward.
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
import { foundPageOf, tabShowing } from "./kinFoundPage";
import { RoomsList } from "./Rooms";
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
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
  sidebarEntries.value = [CHAT, PAGE, FILE, NOTE];
  folded.value = new Set();
  now.value = T;
  // Chats and notes are rows in a room that has their app's pane (in the hallway they stay in their app's pile).
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false; act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });

const drawRooms = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const pullChat = () => act(() => { kinShown.value = keyOf(CHAT); });
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const pageBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-page") ?? null;
/** The polite status line, once its microtask has run. */
const said = async () => { await Promise.resolve(); return politeText.value; };
const roomWithChat = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); drawRooms(); pullChat(); };

describe("a page an Agent run cited, on a pulled thread", () => {
  it("offers to open the page, named for the person, with its site in the tooltip", () => {
    roomWithChat();
    const btn = must(pageBtnOf("Durable queues"), "page button");
    expect(btn.getAttribute("aria-label")).toBe("Open Durable queues in the Browser (example.com)");
    expect(btn.getAttribute("title")).toBe("Open Durable queues in the Browser (example.com)");
    // The row itself still opens its chat, as before.
    act(() => { itemOf("Durable queues").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(PAGE, "activate");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
  });

  it("opens the page in the Browser on the person's press and says so", async () => {
    roomWithChat();
    act(() => { must(pageBtnOf("Durable queues"), "page button").click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened Durable queues in the Browser.");
  });

  it("brings forward an open tab that already shows the page instead of opening another", async () => {
    const older = tab("t1", { url: "https://example.com/queues/durable/", lastActiveAt: T - 9000 });
    const newer = tab("t2", { url: "https://www.example.com/queues/durable", lastActiveAt: T - 5000 });
    sidebarEntries.value = [CHAT, PAGE, FILE, NOTE, older, newer, tab("t3", { url: "https://example.com/other", lastActiveAt: T })];
    roomWithChat();
    act(() => { must(pageBtnOf("Durable queues"), "page button").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(newer, "activate");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Durable queues is already open, so Mini showed its tab.");
  });

  it("never brings forward a private tab or a stand-in: the page opens instead", () => {
    sidebarEntries.value = [CHAT, PAGE, FILE, NOTE,
      tab("t1", { url: URL_DQ, private: true, lastActiveAt: T }), tab("t2", { url: URL_DQ, redacted: true, lastActiveAt: T })];
    roomWithChat();
    act(() => { must(pageBtnOf("Durable queues"), "page button").click(); });
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
    // Nor a tab of a Browser whose rows are private, while the sidebar shows it as a stand-in (round two hundred and fifty-five:
    // while only the person is looking, the sidebar draws it in full, so it is brought forward).
    apps.value = [app(A, "Agent"), app(B, "Browser", true), app(N, "Notes")];
    expect(tabShowing(URL_DQ, [tab("t4", { url: URL_DQ })])?.id).toBe("t4");
    presenting.value = true;
    expect(tabShowing(URL_DQ, [tab("t4", { url: URL_DQ })])).toBeNull();
    presenting.value = false;
  });

  it("offers nothing for a file the run made, another app's row, or the chat itself", () => {
    roomWithChat();
    expect(pageBtnOf("queue.ts")).toBeNull();
    expect(pageBtnOf("Queue plan")).toBeNull();
    expect(root.querySelectorAll(".rm-kin-page")).toHaveLength(1);
    // From the page's own thread, its chat offers no page.
    act(() => { kinShown.value = keyOf(PAGE); });
    expect(root.querySelector(".rm-kin-page")).toBeNull();
  });

  it("offers nothing for a private found row, a closed one, or an address that is not a web page", () => {
    expect(foundPageOf({ entry: PAGE, private: false })).toBeNull(); // the lab is off
    labKin.value = true;
    expect(foundPageOf({ entry: PAGE, private: false })).toBe(URL_DQ);
    expect(foundPageOf({ entry: PAGE, private: true })).toBeNull();
    expect(foundPageOf({ entry: { ...PAGE, private: true }, private: false })).toBeNull();
    expect(foundPageOf({ entry: { ...PAGE, redacted: true }, private: false })).toBeNull();
    expect(foundPageOf({ entry: null, private: false })).toBeNull();
    expect(foundPageOf({ entry: { ...PAGE, url: "javascript:alert(1)" }, private: false })).toBeNull();
    expect(foundPageOf({ entry: { ...PAGE, url: "file:///etc/passwd" }, private: false })).toBeNull();
    expect(foundPageOf({ entry: { ...PAGE, appId: B }, private: false })).toBeNull();
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(foundPageOf({ entry: PAGE, private: false })).toBe(PAGE.url);
    presenting.value = true;
    expect(foundPageOf({ entry: PAGE, private: false })).toBeNull();
    presenting.value = false;
  });

  it("says the person's web browser when Mini has no Browser", async () => {
    apps.value = [app(A, "Agent"), app(N, "Notes")];
    roomWithChat();
    const btn = must(pageBtnOf("Durable queues"), "page button");
    expect(btn.getAttribute("aria-label")).toBe("Open Durable queues in your web browser (example.com)");
    act(() => { btn.click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B);
    expect(await said()).toBe("Opened Durable queues in your web browser.");
  });

  it("keeps the arrow keys moving over the thread from the button", () => {
    roomWithChat();
    const btn = must(pageBtnOf("Durable queues"), "page button");
    btn.focus();
    act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    const items = [...root.querySelectorAll<HTMLElement>(".rm-kin-item")];
    const at = items.indexOf(itemOf("Durable queues"));
    expect(items.length).toBeGreaterThan(at + 1);
    expect(document.activeElement).toBe(items[at + 1]);
  });

  it("is the same in Thread + Lens, and shows nothing with the lab off", () => {
    setSidebarLayout("thread", "window");
    lensByApp.value = { [A]: "tabs" };
    const drawThread = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
    drawThread();
    pullChat();
    expect(root.querySelector(".rm-kin-page")).toBeNull();
    act(() => { labKin.value = true; });
    drawThread();
    pullChat();
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-page"), "page button in Thread + Lens");
    expect(btn.getAttribute("aria-label")).toBe("Open Durable queues in the Browser (example.com)");
    act(() => { btn.click(); });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
  });
});
