// @vitest-environment happy-dom
// Kin, round two hundred and thirty-one (frame/sidebar/kinFoundFile.ts `openFoundFileFor`, Rooms.tsx `KinThread`): a found file
// whose file is no longer in the workspace. The Agent checks on the press and answers `gone` (never the path); the status line
// says so plainly, and once the Agent publishes the row again without its action the thread's button, the row's menu item and
// the palette row stop offering it. The keyboard moves from the button that goes to its line. Nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands } from "../commands";
import { KIN_FILE_PREFIX } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { foundFileMenu, KIN_OPEN_FILE, openFoundFile, openFoundFileFor } from "./kinFoundFile";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
// The chat is in front of the Agent's pane ("a"), so the palette lists its files.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
const OTHER_FILE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "ring.ts", parentId: "c1", lastActiveAt: T - 310, from: [{ rel: "found", id: "c1" }], actions: OPEN };
/** The row as the Agent publishes it again once the press found its file gone: still listed, no action. */
const { actions: _gone, ...FILE_GONE } = FILE;

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
  sidebarEntries.value = [CHAT, FILE, OTHER_FILE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  politeText.value = "";
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: false, gone: true });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
const roomWithChat = () => {
  act(() => { labKin.value = true; });
  saveAsRoom({ name: "Research" });
  act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));
  act(() => { kinShown.value = keyOf(CHAT); });
};
const fileRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_FILE_PREFIX));
const frame = () => new Promise<void>((r) => { requestAnimationFrame(() => { r(); }); });

describe("a found file that is no longer in the workspace", () => {
  it("says plainly that nothing opened because the file is gone, from the thread's button", async () => {
    roomWithChat();
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(await said()).toBe("queue.ts is no longer in the workspace, so nothing opened.");
  });

  it("stops offering it on the thread, in the row's menu and in the palette once the Agent publishes the row again", async () => {
    roomWithChat();
    expect(fileRows().map((c) => c.title)).toEqual(["Open queue.ts in the Editor", "Open ring.ts in the Editor"]);
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    await said();
    act(() => { sidebarEntries.value = [CHAT, FILE_GONE, OTHER_FILE]; });
    // The row is still on the thread, with no button; the other file keeps its own.
    expect(itemOf("queue.ts")).toBeTruthy();
    expect(fileBtnOf("queue.ts")).toBeNull();
    expect(fileBtnOf("ring.ts")).not.toBeNull();
    expect(foundFileMenu(FILE_GONE)).toBeNull();
    expect(fileRows().map((c) => c.title)).toEqual(["Open ring.ts in the Editor"]);
  });

  it("moves the keyboard from the button that goes to its line", async () => {
    roomWithChat();
    const btn = must(fileBtnOf("queue.ts"), "file button");
    btn.focus();
    act(() => { btn.click(); });
    await said();
    await frame();
    expect(document.activeElement).toBe(itemOf("queue.ts"));
  });

  it("leaves the focus where it was when the file opened or the Agent was not reached", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
    roomWithChat();
    const btn = must(fileBtnOf("queue.ts"), "file button");
    btn.focus();
    act(() => { btn.click(); });
    expect(await said()).toBe("Opened queue.ts in the Editor.");
    await frame();
    expect(document.activeElement).toBe(btn);
    vi.mocked(sidebarCommand).mockResolvedValue(null);
    politeText.value = "";
    act(() => { btn.click(); });
    expect(await said()).toBe("");
    await frame();
    expect(document.activeElement).toBe(btn);
  });

  it("tells the outcome apart: opened, gone, no longer listed, or no answer", async () => {
    labKin.value = true;
    const r = { entry: FILE, private: false };
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
    expect(await openFoundFileFor(r, "queue.ts")).toBe("opened");
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false, gone: true });
    expect(await openFoundFileFor(r, "queue.ts")).toBe("gone");
    expect(await openFoundFile(r, "queue.ts")).toBe(false);
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false });
    expect(await openFoundFileFor(r, "queue.ts")).toBe("unlisted");
    expect(politeText.value).toBe("queue.ts is no longer listed by its chat, so nothing opened.");
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true, gone: true }); // an open wins over a stray word
    expect(await openFoundFileFor(r, "queue.ts")).toBe("opened");
    vi.mocked(sidebarCommand).mockResolvedValue(undefined);
    expect(await openFoundFileFor(r, "queue.ts")).toBeNull();
  });

  it("asks nothing and says nothing with the lab off", async () => {
    const r = { entry: FILE, private: false };
    expect(await openFoundFileFor(r, "queue.ts")).toBeNull();
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(politeText.value).toBe("");
    expect(fileRows()).toEqual([]);
  });
});
