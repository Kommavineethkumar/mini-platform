// @vitest-environment happy-dom
// Kin, round two hundred and seven (frame/sidebar/kinFoundNote.ts, Rooms.tsx `KinThread`, rows.tsx `EntryMenu`,
// frame/roomsCommands.ts `kinNotePaletteCommands`, `runKinNoteCommand`): a note an Agent run made is listed under its chat
// ("made by it" on a pulled thread), but pressing it, or its menu's Open, opens the chat. Now the Agent offers `openNote` on a
// note it created in Notes, and the shell shows "Open … in Notes" on the thread, right after Open in the row's menu and in the
// palette for the chat in front; the press asks the Agent, which opens it. Never for a page, a file, another app's row, a
// private or stand-in row, without Notes, and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_FILE_PREFIX, KIN_NOTE_PREFIX, kinNoteName, kinNotePaletteCommands, runKinNoteCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_OPEN_FILE } from "./kinFoundFile";
import { foundNoteMenu, foundNoteOf, foundNotesOf, KIN_NOTES_PALETTE_MAX, KIN_OPEN_NOTE } from "./kinFoundNote";
import { RoomsList } from "./Rooms";
import { EntryMenu, type MenuAt } from "./rows";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const allApps = () => [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
const OPEN_NOTE = [{ id: KIN_OPEN_NOTE, label: "Open in Notes" }];
const OPEN_FILE = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
// The chat is in front of the Agent's pane ("a").
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const OTHER: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Lunch chat", lastActiveAt: T - 150 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN_FILE };
const MADE_NOTE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "Queue plan", parentId: "c1", lastActiveAt: T - 350, from: [{ rel: "made", id: "c1" }], actions: OPEN_NOTE };
const LUNCH: SbEntry = { appId: A, id: "found:r2:f0", kind: "item", title: "Lunch list", parentId: "c2", lastActiveAt: T - 250, from: [{ rel: "made", id: "c2" }], actions: OPEN_NOTE };
// Notes' own row of a pinned note the chat made: a row of Notes, not of the Agent, so it gets none of this.
const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue notes", lastActiveAt: T - 400, from: [{ rel: "made", id: "c1", appId: A }], actions: OPEN_NOTE };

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
  sidebarEntries.value = [CHAT, OTHER, PAGE, FILE, MADE_NOTE, LUNCH, NOTE];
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
  onMenu = vi.fn();
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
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
const noteBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-made-note") ?? null;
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
const noteRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_NOTE_PREFIX));

describe("a note an Agent run made, on a pulled thread", () => {
  it("offers to open the note in Notes, while the line itself still opens the chat", () => {
    roomWithChat();
    const btn = must(noteBtnOf("Queue plan"), "note button");
    expect(btn.getAttribute("aria-label")).toBe("Open Queue plan in Notes");
    expect(btn.getAttribute("title")).toBe("Open Queue plan in Notes");
    act(() => { itemOf("Queue plan").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "activate");
  });

  it("asks the Agent to open it on the person's press and says so", async () => {
    roomWithChat();
    act(() => { must(noteBtnOf("Queue plan"), "note button").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Queue plan in Notes.");
  });

  it("says plainly when the chat no longer lists the note, and says nothing when the Agent could not be reached", async () => {
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false });
    roomWithChat();
    act(() => { must(noteBtnOf("Queue plan"), "note button").click(); });
    expect(await said()).toBe("Queue plan is no longer listed by its chat, so nothing opened.");
    politeText.value = "";
    vi.mocked(sidebarCommand).mockResolvedValue(null);
    act(() => { must(noteBtnOf("Queue plan"), "note button").click(); });
    expect(await said()).toBe("");
  });

  it("offers nothing for a cited page, a file, Notes' own row, or from the note's own thread", () => {
    roomWithChat();
    expect(noteBtnOf("Durable queues")).toBeNull();
    expect(noteBtnOf("queue.ts")).toBeNull();
    expect(noteBtnOf("Queue notes")).toBeNull();
    expect(root.querySelectorAll(".rm-kin-made-note")).toHaveLength(1);
    // The file keeps its own Editor button beside it.
    expect(root.querySelectorAll(".rm-kin-file")).toHaveLength(1);
    act(() => { kinShown.value = keyOf(MADE_NOTE); });
    expect(root.querySelector(".rm-kin-made-note")).toBeNull();
  });

  it("offers nothing for a private or stand-in row, a private Agent, a closed one, without Notes, or with the lab off", () => {
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBeNull(); // the lab is off
    labKin.value = true;
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBe(MADE_NOTE);
    expect(foundNoteOf({ entry: MADE_NOTE, private: true })).toBeNull();
    expect(foundNoteOf({ entry: { ...MADE_NOTE, private: true }, private: false })).toBeNull();
    expect(foundNoteOf({ entry: { ...MADE_NOTE, redacted: true }, private: false })).toBeNull();
    expect(foundNoteOf({ entry: null, private: false })).toBeNull();
    expect(foundNoteOf({ entry: { ...MADE_NOTE, actions: [] }, private: false })).toBeNull();
    expect(foundNoteOf({ entry: { ...MADE_NOTE, url: "https://example.com/" }, private: false })).toBeNull();
    expect(foundNoteOf({ entry: NOTE, private: false })).toBeNull();
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBe(MADE_NOTE);
    presenting.value = true;
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBeNull();
    presenting.value = false;
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes", false, false), app(E, "Editor")];
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBeNull();
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(E, "Editor")];
    expect(foundNoteOf({ entry: MADE_NOTE, private: false })).toBeNull();
  });

  it("is the same in Thread + Lens, and shows nothing with the lab off", () => {
    setSidebarLayout("thread", "window");
    lensByApp.value = { [A]: "tabs" };
    const drawThread = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
    drawThread();
    pullChat();
    expect(root.querySelector(".rm-kin-made-note")).toBeNull();
    act(() => { labKin.value = true; });
    drawThread();
    pullChat();
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-made-note"), "note button in Thread + Lens");
    expect(btn.getAttribute("aria-label")).toBe("Open Queue plan in Notes");
    act(() => { btn.click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "action", { action: KIN_OPEN_NOTE });
  });
});

describe("a found note's own row menu", () => {
  it("offers the note right after Open, once, and Open still opens the chat", () => {
    roomWithChat();
    drawMenu(menuOf(MADE_NOTE));
    expect(words().slice(0, 2)).toEqual(["Open", "Open Queue plan in Notes"]);
    // The Agent's own action of the same id is not listed a second time.
    expect(words().filter((w) => w === "Open in Notes")).toEqual([]);
    act(() => { must(itemNamed("Open"), "Open").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "activate");
  });

  it("asks the Agent to open the note on the person's press, closes the menu and says so", async () => {
    roomWithChat();
    drawMenu(menuOf(MADE_NOTE));
    onClose.mockClear();
    act(() => { must(itemNamed("Open Queue plan in Notes"), "note item").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Queue plan in Notes.");
  });

  it("offers nothing on a page, a file or the chat, and the file keeps its own item; a row with no title is called this note", () => {
    roomWithChat();
    for (const e of [PAGE, FILE, CHAT]) {
      drawMenu(menuOf(e));
      expect(items().some((b) => b.textContent?.includes("in Notes"))).toBe(false);
    }
    drawMenu(menuOf(FILE));
    expect(words().slice(0, 2)).toEqual(["Open", "Open queue.ts in the Editor"]);
    expect(foundNoteMenu({ ...MADE_NOTE, title: "" })?.words).toBe("Open this note in Notes");
  });

  it("offers nothing with the lab off or for a stand-in", () => {
    expect(foundNoteMenu(MADE_NOTE)).toBeNull();
    labKin.value = true;
    expect(foundNoteMenu({ ...MADE_NOTE, redacted: true })).toBeNull();
    expect(foundNoteMenu(MADE_NOTE)?.words).toBe("Open Queue plan in Notes");
  });
});

describe("a note the chat in front made, from the palette", () => {
  it("lists one row per note the chat made, and none for a page, a file, another chat's note or Notes' own row", () => {
    labKin.value = true;
    const rows = noteRows();
    expect(rows.map((c) => c.title)).toEqual(["Open Queue plan in Notes"]);
    expect(rows.map((c) => c.sub)).toEqual(["A note this chat made"]);
    expect(rows.map((c) => c.name)).toEqual([kinNoteName(MADE_NOTE)]);
    expect(rows.every((c) => c.available() && c.icon === "note")).toBe(true);
    expect(rows[0]?.keywords).toEqual(expect.arrayContaining(["queue", "plan", "note", "notes", "made"]));
    // The file keeps its own row beside it, as before.
    expect(paletteCommands().filter((c) => c.name.startsWith(KIN_FILE_PREFIX)).map((c) => c.title)).toEqual(["Open queue.ts in the Editor"]);
  });

  it("asks the Agent to open the note on the person's press, closes the palette and says so", async () => {
    labKin.value = true;
    paletteOpen.value = true;
    expect(runCommand(kinNoteName(MADE_NOTE))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(MADE_NOTE, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Queue plan in Notes.");
  });

  it("works in any sidebar layout", () => {
    labKin.value = true;
    for (const l of ["rooms", "thread", "browser", "stacks"] as const) {
      setSidebarLayout(l, "window");
      expect(noteRows().length).toBe(1);
    }
  });

  it("offers nothing with the lab off, without Notes, or with it turned off, and a press then asks nothing", () => {
    expect(noteRows()).toEqual([]);
    expect(kinNotePaletteCommands()).toEqual([]);
    expect(runKinNoteCommand(kinNoteName(MADE_NOTE))).toBe(false);
    expect(runCommand(kinNoteName(MADE_NOTE))).toBe(false);
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(E, "Editor")];
    expect(noteRows()).toEqual([]);
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes", false, false), app(E, "Editor")];
    expect(noteRows()).toEqual([]);
    expect(runCommand(kinNoteName(MADE_NOTE))).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("offers nothing when something else is in front, a private chat, a stand-in, a private Agent, or a private note", () => {
    labKin.value = true;
    focusedId.value = "n";
    expect(noteRows()).toEqual([]);
    expect(foundNotesOf(NOTE, sidebarEntries.value)).toEqual([]);
    focusedId.value = "a";
    expect(foundNotesOf({ ...CHAT, private: true }, sidebarEntries.value)).toEqual([]);
    expect(foundNotesOf({ ...CHAT, redacted: true }, sidebarEntries.value)).toEqual([]);
    sidebarEntries.value = [CHAT, { ...MADE_NOTE, private: true }, { ...MADE_NOTE, id: "found:r1:f2", redacted: true }];
    expect(noteRows()).toEqual([]);
    sidebarEntries.value = [CHAT, MADE_NOTE];
    expect(noteRows().length).toBe(1);
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(noteRows().length).toBe(1);
    presenting.value = true;
    expect(noteRows()).toEqual([]);
    presenting.value = false;
  });

  it("lists at most three", () => {
    labKin.value = true;
    const more = [0, 1, 2, 3, 4].map((i): SbEntry => ({ ...MADE_NOTE, id: `found:r1:f${i}`, title: `Plan ${i}` }));
    sidebarEntries.value = [CHAT, ...more];
    expect(noteRows().map((c) => c.title)).toEqual(["Open Plan 0 in Notes", "Open Plan 1 in Notes", "Open Plan 2 in Notes"]);
    expect(KIN_NOTES_PALETTE_MAX).toBe(3);
  });

  it("a press after the note has gone, or with another chat in front, asks nothing", () => {
    labKin.value = true;
    const name = kinNoteName(MADE_NOTE);
    const row = must(noteRows().find((c) => c.name === name), "the note's row");
    sidebarEntries.value = [CHAT, FILE];
    expect(row.available()).toBe(false);
    expect(runCommand(name)).toBe(false);
    sidebarEntries.value = [{ ...CHAT, state: {} }, { ...OTHER, ownerInstance: "a", state: { active: true } }, MADE_NOTE, LUNCH];
    expect(runCommand(name)).toBe(false);
    expect(noteRows().map((c) => c.title)).toEqual(["Open Lunch list in Notes"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

// Round two hundred and ten: a note the run changed rather than created (`notes.update.v1`) is a found row of its own, with
// a `found` link and the same `openNote` action, so it gets the same button, menu item and palette row, named as changed.
describe("a note an Agent run changed", () => {
  const CHANGED: SbEntry = { appId: A, id: "found:r1:u3", kind: "item", title: "Weekly review", parentId: "c1", lastActiveAt: T - 360, from: [{ rel: "found", id: "c1" }], actions: OPEN_NOTE };
  const LUNCH_CHANGED: SbEntry = { ...CHANGED, id: "found:r2:u1", title: "Lunch plan", parentId: "c2", from: [{ rel: "found", id: "c2" }] };
  beforeEach(() => { sidebarEntries.value = [CHAT, OTHER, PAGE, FILE, MADE_NOTE, CHANGED, LUNCH, LUNCH_CHANGED, NOTE]; });

  it("offers to open it in Notes on the pulled thread and asks the Agent on the press", async () => {
    roomWithChat();
    const btn = must(noteBtnOf("Weekly review"), "changed note button");
    expect(btn.getAttribute("aria-label")).toBe("Open Weekly review in Notes");
    act(() => { btn.click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(CHANGED, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Weekly review in Notes.");
  });

  it("offers it right after Open in its own menu, and not listed twice", () => {
    roomWithChat();
    drawMenu(menuOf(CHANGED));
    expect(words().slice(0, 2)).toEqual(["Open", "Open Weekly review in Notes"]);
    expect(words().filter((w) => w === "Open in Notes")).toEqual([]);
    expect(foundNoteMenu(CHANGED)?.made).toBe(false);
    expect(foundNoteMenu(MADE_NOTE)?.made).toBe(true);
  });

  it("is listed in the palette after the note the chat made, as changed, and never another chat's", async () => {
    labKin.value = true;
    const rows = noteRows();
    expect(rows.map((c) => [c.title, c.sub])).toEqual([
      ["Open Queue plan in Notes", "A note this chat made"],
      ["Open Weekly review in Notes", "A note this chat changed"],
    ]);
    expect(rows[1]?.keywords).toEqual(expect.arrayContaining(["weekly", "review", "note", "changed"]));
    paletteOpen.value = true;
    expect(runCommand(kinNoteName(CHANGED))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(CHANGED, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Weekly review in Notes.");
    // A cited page has a found link too, but no Open in Notes: never listed here.
    expect(rows.some((c) => c.title.includes("Durable queues"))).toBe(false);
  });

  it("offers nothing with the lab off, without Notes, or for a private or stand-in row", () => {
    expect(foundNoteMenu(CHANGED)).toBeNull();
    expect(noteRows()).toEqual([]);
    expect(runCommand(kinNoteName(CHANGED))).toBe(false);
    labKin.value = true;
    expect(foundNoteMenu({ ...CHANGED, private: true })).toBeNull();
    expect(foundNoteMenu({ ...CHANGED, redacted: true })).toBeNull();
    expect(foundNoteOf({ entry: CHANGED, private: true })).toBeNull();
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(E, "Editor")];
    expect(noteRows()).toEqual([]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});
