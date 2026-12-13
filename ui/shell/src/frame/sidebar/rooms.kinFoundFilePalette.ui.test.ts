// @vitest-environment happy-dom
// Kin, round two hundred and four (frame/roomsCommands.ts `kinFilePaletteCommands`, `runKinFileCommand`;
// frame/sidebar/kinFoundFile.ts `foundFilesOf`): a file an Agent run made or changed opened in the Editor from its chat's
// pulled thread or its own row's menu (round two hundred and one), but never from the palette, which listed only the pages the
// chat cited (round one hundred and ninety-eight). Now, with the chat in front, the palette lists "Open … in the Editor" for
// each file its run made or changed, with the same press: the Agent asked to open it. Never for a page, a note the run made,
// another chat's file, a private or stand-in row or chat, without the Editor, and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_FILE_PREFIX, KIN_PAGE_PREFIX, kinFileName, kinFilePaletteCommands, runKinFileCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_FILES_PALETTE_MAX, KIN_OPEN_FILE, foundFilesOf } from "./kinFoundFile";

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
const allApps = () => [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
// The chat is in front of the Agent's pane ("a").
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const OTHER: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Lunch chat", lastActiveAt: T - 150 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
const CHANGED: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "README.md", parentId: "c1", lastActiveAt: T - 310, from: [{ rel: "found", id: "c1" }], actions: OPEN };
const MADE_NOTE: SbEntry = { appId: A, id: "found:r1:f2", kind: "item", title: "Queue plan", parentId: "c1", lastActiveAt: T - 350, from: [{ rel: "made", id: "c1" }] };
const LUNCH: SbEntry = { appId: A, id: "found:r2:f0", kind: "item", title: "menu.csv", parentId: "c2", lastActiveAt: T - 250, from: [{ rel: "made", id: "c2" }], actions: OPEN };
const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue notes", ownerInstance: "n", state: { active: true }, lastActiveAt: T - 400, from: [{ rel: "made", id: "c1", appId: A }], actions: OPEN };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = allApps();
  sidebarEntries.value = [CHAT, OTHER, PAGE, FILE, CHANGED, MADE_NOTE, LUNCH, NOTE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  paletteOpen.value = false;
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false; resetLabsForTest(); __resetRoomsForTests(""); });

const fileRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_FILE_PREFIX));
/** The polite status line, once the press's answer and its microtask have run. */
const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };

describe("a file the chat in front made or changed, from the palette", () => {
  it("lists one row per file in the sidebar's order, says made or changed, and none for a page, a note or another chat's file", () => {
    labKin.value = true;
    const rows = fileRows();
    expect(rows.map((c) => c.title)).toEqual(["Open queue.ts in the Editor", "Open README.md in the Editor"]);
    expect(rows.map((c) => c.sub)).toEqual(["A file this chat made", "A file this chat changed"]);
    expect(rows.map((c) => c.name)).toEqual([kinFileName(FILE), kinFileName(CHANGED)]);
    expect(rows.every((c) => c.available() && c.icon === "file")).toBe(true);
    // Found by search: by the file's name, its parts, and plain words.
    expect(rows[0]?.keywords).toEqual(expect.arrayContaining(["queue.ts", "queue", "ts", "file", "editor", "made"]));
    expect(rows.some((c) => /Queue plan|Queue notes|menu\.csv|Durable/.test(c.title))).toBe(false);
    // The cited page keeps its own row beside them, as before.
    expect(paletteCommands().filter((c) => c.name.startsWith(KIN_PAGE_PREFIX)).map((c) => c.title)).toEqual(["Open Durable queues in the Browser"]);
  });

  it("asks the Agent to open the file on the person's press, closes the palette and says so", async () => {
    labKin.value = true;
    paletteOpen.value = true;
    expect(runCommand(kinFileName(FILE))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened queue.ts in the Editor.");
  });

  it("says plainly when the chat no longer lists the file", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false });
    labKin.value = true;
    expect(runCommand(kinFileName(CHANGED))).toBe(true);
    expect(await said()).toBe("README.md is no longer listed by its chat, so nothing opened.");
  });

  it("works in any sidebar layout, as the row's own menu does", () => {
    labKin.value = true;
    for (const l of ["rooms", "browser", "stacks"] as const) {
      setSidebarLayout(l, "window");
      expect(fileRows().length).toBe(2);
    }
  });

  it("offers nothing with the lab off, and a press then asks nothing", () => {
    expect(fileRows()).toEqual([]);
    expect(kinFilePaletteCommands()).toEqual([]);
    expect(runKinFileCommand(kinFileName(FILE))).toBe(false);
    expect(runCommand(kinFileName(FILE))).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("offers nothing without the Editor, or with it turned off", () => {
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
    expect(fileRows()).toEqual([]);
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor", false, false)];
    expect(fileRows()).toEqual([]);
    expect(runCommand(kinFileName(FILE))).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("offers nothing when something else is in front, even a row with a made link to the chat", () => {
    labKin.value = true;
    focusedId.value = "n";
    expect(fileRows()).toEqual([]);
    expect(foundFilesOf(NOTE, sidebarEntries.value)).toEqual([]);
    expect(foundFilesOf(FILE, sidebarEntries.value)).toEqual([]);
  });

  it("offers nothing for a private chat, a stand-in, a private Agent, and leaves out a private or stand-in file", () => {
    labKin.value = true;
    expect(foundFilesOf({ ...CHAT, private: true }, sidebarEntries.value)).toEqual([]);
    expect(foundFilesOf({ ...CHAT, redacted: true }, sidebarEntries.value)).toEqual([]);
    sidebarEntries.value = [CHAT, { ...FILE, private: true }, { ...CHANGED, redacted: true }];
    expect(fileRows()).toEqual([]);
    sidebarEntries.value = [CHAT, FILE, CHANGED];
    expect(fileRows().length).toBe(2);
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(fileRows().length).toBe(2);
    presenting.value = true;
    expect(fileRows()).toEqual([]);
    presenting.value = false;
  });

  it("leaves out a row with a web address even if it offers the action", () => {
    labKin.value = true;
    sidebarEntries.value = [CHAT, { ...FILE, url: "https://example.com/queue.ts" }];
    expect(fileRows()).toEqual([]);
  });

  it("lists at most three", () => {
    labKin.value = true;
    const more = [0, 1, 2, 3, 4].map((i): SbEntry => ({ ...FILE, id: `found:r1:f${i}`, title: `part${i}.ts` }));
    sidebarEntries.value = [CHAT, ...more];
    expect(fileRows().map((c) => c.title)).toEqual(["Open part0.ts in the Editor", "Open part1.ts in the Editor", "Open part2.ts in the Editor"]);
    expect(KIN_FILES_PALETTE_MAX).toBe(3);
  });

  it("a press after the file has gone, or with another chat in front, asks nothing", () => {
    labKin.value = true;
    const name = kinFileName(FILE);
    const row = must(fileRows().find((c) => c.name === name), "the file's row");
    sidebarEntries.value = [CHAT, CHANGED];
    expect(row.available()).toBe(false);
    expect(runCommand(name)).toBe(false);
    sidebarEntries.value = [{ ...CHAT, state: {} }, { ...OTHER, ownerInstance: "a", state: { active: true } }, FILE, LUNCH];
    expect(runCommand(name)).toBe(false);
    expect(fileRows().map((c) => c.title)).toEqual(["Open menu.csv in the Editor"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});
