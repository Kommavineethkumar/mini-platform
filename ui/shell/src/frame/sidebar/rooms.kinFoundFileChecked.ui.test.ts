// @vitest-environment happy-dom
// Kin, round two hundred and forty-three (frame/sidebar/kinFoundFile.ts `checkFoundFiles`, Rooms.tsx `KinThread`, rows.tsx
// `EntryMenu`, roomsCommands.ts `checkKinFileTargets`, `runKinFileCommand`): a found file deleted before any press. As Kin is
// about to offer a chat's found files (the thread is pulled, a found row's menu opens, the palette opens), the shell asks the
// Agent quietly, by the rows' ids only, whether they are still there; once the Agent says a file is gone (and publishes its row
// again without the action) the offer goes before anyone presses it. Nothing with the lab off.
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
import { checkKinFileTargets, kinFileName, runKinFileCommand } from "../roomsCommands";
import { sidebarCommand, sidebarQuery } from "./commands";
import { KIN_FILES_CHECK_AGAIN_MS, KIN_FILES_CHECK_MAX, KIN_FILES_THERE, KIN_OPEN_FILE, checkFoundFiles, foundFileGone, resetFoundFilesChecked } from "./kinFoundFile";
import { RoomsList } from "./Rooms";
import { EntryMenu, type MenuAt } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
const OTHER_FILE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "ring.ts", parentId: "c1", lastActiveAt: T - 310, from: [{ rel: "found", id: "c1" }], actions: OPEN };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
/** The row as the Agent publishes it again once it found its file gone: still listed, no action. */
const { actions: _gone, ...FILE_GONE } = FILE;

let root: HTMLElement;
let host: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  host = document.createElement("div");
  document.body.append(root, host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
  sidebarEntries.value = [CHAT, FILE, OTHER_FILE, PAGE];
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
  resetFoundFilesChecked();
  politeText.value = "";
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
  vi.mocked(sidebarQuery).mockReset();
  vi.mocked(sidebarQuery).mockResolvedValue({ done: true, gone: [FILE.id] });
});
afterEach(() => {
  act(() => { render(null, root); render(null, host); });
  root.remove();
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
  resetFoundFilesChecked();
});

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const frame = () => new Promise<void>((r) => { requestAnimationFrame(() => { r(); }); });
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
const drawRooms = (onMenu = vi.fn()) => act(() => render(h(RoomsList, { onMenu }), root));
const roomWithChat = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); drawRooms(); };
const pullChat = () => act(() => { kinShown.value = keyOf(CHAT); });
const asks = () => vi.mocked(sidebarQuery).mock.calls.filter((c) => (c[2] as { action?: unknown }).action === KIN_FILES_THERE);

describe("a found file deleted before any press", () => {
  it("is asked about, by ids only, as the thread is pulled, and its button goes once the Agent says it is gone", async () => {
    roomWithChat();
    pullChat();
    await settle();
    expect(asks()).toEqual([[A, "action", { id: FILE.id, action: KIN_FILES_THERE, ids: [FILE.id, OTHER_FILE.id] }, 3000]]);
    expect(foundFileGone(FILE.id)).toBe(true);
    expect(foundFileGone(OTHER_FILE.id)).toBe(false);
    // The Agent publishes the row again without its action: the button goes, the row stays, the other file keeps its own.
    act(() => { sidebarEntries.value = [CHAT, FILE_GONE, OTHER_FILE, PAGE]; });
    expect(itemOf("queue.ts")).toBeTruthy();
    expect(fileBtnOf("queue.ts")).toBeNull();
    expect(fileBtnOf("ring.ts")).not.toBeNull();
    // Nothing was opened or pressed for the person.
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(politeText.value).not.toContain("queue.ts");
  });

  it("moves the keyboard from a file's button to its line when the Agent says that file is gone", async () => {
    let answer: (v: unknown) => void = () => {};
    vi.mocked(sidebarQuery).mockReturnValue(new Promise((r) => { answer = r; }));
    roomWithChat();
    pullChat();
    const btn = must(fileBtnOf("queue.ts"), "file button");
    btn.focus();
    answer({ done: true, gone: [FILE.id] });
    await settle();
    await frame();
    expect(document.activeElement).toBe(itemOf("queue.ts"));
  });

  it("leaves the keyboard on a button whose file is there", async () => {
    let answer: (v: unknown) => void = () => {};
    vi.mocked(sidebarQuery).mockReturnValue(new Promise((r) => { answer = r; }));
    roomWithChat();
    pullChat();
    const btn = must(fileBtnOf("ring.ts"), "file button");
    btn.focus();
    answer({ done: true, gone: [FILE.id] });
    await settle();
    await frame();
    expect(document.activeElement).toBe(btn);
  });

  it("does not ask again about the same rows for a while, and asks about a gone row again later in case it is back", async () => {
    act(() => { labKin.value = true; });
    expect(await checkFoundFiles([FILE, OTHER_FILE], T)).toEqual([FILE.id]);
    expect(await checkFoundFiles([FILE, OTHER_FILE], T + 1000)).toEqual([]);
    expect(asks().length).toBe(1);
    // Later, the row offers nothing (the Agent marked it), but it is asked about again; the Agent says it is back.
    vi.mocked(sidebarQuery).mockResolvedValue({ done: true, gone: [] });
    expect(await checkFoundFiles([FILE_GONE], T + KIN_FILES_CHECK_AGAIN_MS)).toEqual([]);
    expect(asks().at(-1)?.[2]).toEqual({ id: FILE.id, action: KIN_FILES_THERE, ids: [FILE.id] });
    expect(foundFileGone(FILE.id)).toBe(false);
    // A row with no action that nobody said was gone is not asked about.
    expect(await checkFoundFiles([FILE_GONE], T + 3 * KIN_FILES_CHECK_AGAIN_MS)).toEqual([]);
    expect(asks().length).toBe(2);
  });

  it("asks only about found files: never a page, another app's row, a private row, a stand-in, or with no Editor; at most 12", async () => {
    act(() => { labKin.value = true; });
    const other = { ...FILE, appId: N, id: "found:x:f0" };
    expect(await checkFoundFiles([PAGE, other, { ...FILE, private: true }, { ...FILE, redacted: true }, CHAT, null, undefined], T)).toEqual([]);
    expect(asks()).toEqual([]);
    apps.value = [app(A, "Agent"), app(E, "Editor", false)];
    expect(await checkFoundFiles([FILE], T)).toEqual([]);
    expect(asks()).toEqual([]);
    apps.value = [app(A, "Agent"), app(E, "Editor")];
    const many = Array.from({ length: 20 }, (_, i) => ({ ...FILE, id: `found:r1:f${i}` }));
    await checkFoundFiles([...many, ...many], T);
    expect((must(asks()[0], "ask")[2] as { ids: string[] }).ids).toEqual(many.slice(0, KIN_FILES_CHECK_MAX).map((e) => e.id));
  });

  it("reads an odd answer, or none, as nothing gone", async () => {
    act(() => { labKin.value = true; });
    for (const odd of [null, undefined, "gone", { gone: "found:r1:f0" }, { gone: [FILE.id.toUpperCase()] }]) {
      resetFoundFilesChecked();
      vi.mocked(sidebarQuery).mockResolvedValue(odd);
      expect(await checkFoundFiles([FILE], T)).toEqual([]);
      expect(foundFileGone(FILE.id)).toBe(false);
    }
    resetFoundFilesChecked();
    vi.mocked(sidebarQuery).mockRejectedValue(new Error("no frame"));
    expect(await checkFoundFiles([FILE], T)).toEqual([]);
  });

  it("asks as the row's menu opens, and the menu stops offering the file once the Agent says it is gone", async () => {
    roomWithChat();
    const m: MenuAt = { e: FILE, x: 10, y: 10 } as MenuAt;
    act(() => render(h(EntryMenu, { m, onClose: () => {}, onSnooze: () => {} }), host));
    const words = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((b) => b.querySelector(".t")?.firstChild?.textContent);
    expect(words()).toContain("Open queue.ts in the Editor");
    await settle();
    expect(asks().at(-1)?.[2]).toEqual({ id: FILE.id, action: KIN_FILES_THERE, ids: [FILE.id] });
    expect(words()).not.toContain("Open queue.ts in the Editor");
    // The Agent's own action of the same id is not listed in its place.
    expect(words()).not.toContain("Open in the Editor");
    expect(words()).toContain("Open");
  });

  it("keeps the menu's offer when the Agent says the file is there", async () => {
    vi.mocked(sidebarQuery).mockResolvedValue({ done: true, gone: [] });
    roomWithChat();
    act(() => render(h(EntryMenu, { m: { e: FILE, x: 10, y: 10 } as MenuAt, onClose: () => {}, onSnooze: () => {} }), host));
    await settle();
    const words = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((b) => b.querySelector(".t")?.firstChild?.textContent);
    expect(words).toContain("Open queue.ts in the Editor");
  });

  it("asks as the palette opens, and a press of a file found gone meanwhile says so rather than nothing", async () => {
    roomWithChat();
    checkKinFileTargets();
    await settle();
    politeText.value = "";
    expect(asks().at(-1)?.[2]).toEqual({ id: FILE.id, action: KIN_FILES_THERE, ids: [FILE.id, OTHER_FILE.id] });
    act(() => { sidebarEntries.value = [CHAT, FILE_GONE, OTHER_FILE, PAGE]; });
    expect(runKinFileCommand(kinFileName(FILE))).toBe(false);
    await settle();
    expect(politeText.value).toBe("queue.ts is no longer in the workspace, so nothing opened.");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // A row nobody said was gone, and no longer offered, opens nothing. Round two hundred and seventy-three: it says so too,
    // rather than nothing (it named no row listed now, so it is "That file").
    politeText.value = "";
    expect(runKinFileCommand(`${kinFileName(FILE)}x`)).toBe(false);
    await settle();
    expect(politeText.value).toBe("That file is no longer listed by its chat, so nothing opened.");
  });

  it("asks nothing, reads nothing and keeps nothing with the lab off", async () => {
    saveAsRoom({ name: "Research" });
    drawRooms();
    act(() => render(h(EntryMenu, { m: { e: FILE, x: 10, y: 10 } as MenuAt, onClose: () => {}, onSnooze: () => {} }), host));
    checkKinFileTargets();
    expect(await checkFoundFiles([FILE, OTHER_FILE], T)).toEqual([]);
    await settle();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
    expect(foundFileGone(FILE.id)).toBe(false);
  });
});
