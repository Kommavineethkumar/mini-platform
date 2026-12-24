// @vitest-environment happy-dom
// Kin, round two hundred and seventy-three: a keyboard and screen-reader pass over every Kin offer a person can see, with rows
// the real apps build (the Agent's `chatEntries` and `foundEntries`, the Browser's `tabToEntry`, Notes' `sidebarEntries`,
// imported as they ship) and the shell's real menu, thread, palette rows and handlers. Each offer is reached from its row by
// the keyboard (the row's menu on Shift+F10, K, or the palette), is named in plain words (no ids, paths or "kin"), says what
// happened in the polite status line when pressed (and the refusal words when the app says no), and is found in the palette
// by its words. The apps' answers are those their real handlers give (`sidebarCommand` stands in for the frame round trip).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries, foundEntries, type FoundRun } from "../../../../../apps/agent/src/ui/sidebar";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { scoreItem, type PaletteItem } from "../../state/rank";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_CLOSED_NOTE_PREFIX, KIN_REOPEN_PREFIX, kinClosedName } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { kinKept, kinNotKept } from "./kinReopen";
import { RoomsList } from "./Rooms";
import { EntryMenu, KIN_HIDE_WORDS, KIN_SHOW_WORDS, type MenuAt } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const SEP = "\u001f";

/** The Agent's own manifest, as it ships (it declares its rows private; Kin offers them while only the person is looking). */
const here = dirname(fileURLToPath(import.meta.url));
const AGENT_MANIFEST = JSON.parse(readFileSync(resolve(here, "../../../../../apps/agent/manifest.json"), "utf8")) as { name: string; capabilities: unknown[] };
const view = (title: string) => [{ id: "main", title, slots: ["pane", "dock", "sidebar-panel"] }];
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: view(name) } }) as never;
const realAgent = () => ({ id: A, enabled: true, scope: { kind: "local" }, manifest: { name: AGENT_MANIFEST.name, capabilities: AGENT_MANIFEST.capabilities, views: view("Agent") } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
/** What the host does with a published row: it stamps the app that published it. */
const stamp = (appId: string) => (e: object): SbEntry => ({ ...e, appId }) as SbEntry;

// ---- the rows, as the real apps build them
const CONV = { id: "c1", title: "Queues chat", updatedAt: T - 100, lastRunId: "r1", lastStatus: "done" as const };
const RUN = {
  id: "r1", conversationId: "c1", startedAt: T - 900, endedAt: T - 800, steps: [],
  sources: [{ url: "https://example.com/queues?session=abc", title: "Durable queues" }],
  files: [
    { action: "editor.write.v1", app: E, path: "/w/src/queue.ts", existed: false, at: T - 850 },
    { action: "notes.create.v1", app: N, id: "n_plan", title: "Queue plan", existed: false, at: T - 840 },
  ],
} as unknown as FoundRun;
const CHAT = must(chatEntries([CONV as never], "c1").map(stamp(A))[0], "chat row");
const [FILE, NOTE, PAGE] = foundEntries(CONV, RUN).map(stamp(A));
/** A tab the Agent's run opened, in front of the Browser's pane "b" (the Browser keeps the chat that found it). */
const browserTab = (t: Partial<Tab>): SbEntry => {
  const tab = { url: "https://example.com/queues", title: "Durable queues", lastActive: T - 50, openedAt: T - 60, ...t } as Tab;
  const state = { tabs: [tab], groups: [], activeId: tab.id } as unknown as TabsState;
  return stamp(B)(tabToEntry(tab, state, 0, { now: T, activeId: tab.id, owners: { [tab.id]: { instance: "b" } } }));
};
const TAB = browserTab({ id: "t1", agent: true, run: { id: "r1", foundBy: { appId: A, id: "c1" } } });
/** A pinned note the run made, as Notes publishes it. */
const note = (n: Partial<Note>): SbEntry => must(notesEntries([{ text: "Queue plan\nring and back pressure", pinned: true, createdAt: T - 840, updatedAt: T - 300, ...n } as Note]).map(stamp(N))[0], "note row");
const MADE = note({ id: "n_plan", madeBy: { appId: A, id: "c1" } });
/**
 * A tab opened from a tab that is now closed, and from a note that is no longer pinned. The Browser publishes `opened` only
 * while the opener tab is open (a room keeps its copy afterwards), so this row is built by hand with the link a room keeps.
 */
const BACK: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Back pressure", url: "https://example.com/bp", ownerInstance: "b", state: { active: true }, openedAt: T - 40, lastActiveAt: T - 40, from: [{ rel: "opened", id: "t0" }, { rel: "opened", id: "n_old", appId: N }] };
const LUNCH: SbEntry = { appId: B, id: "t0", kind: "tab", title: "Lunch menu", url: "https://example.com/lunch", openedAt: T - 90, lastActiveAt: T - 90 };
const OLD = note({ id: "n_old", text: "Old plan\nfirst try", updatedAt: T - 500 });

let host: HTMLElement;
let onMenu: ReturnType<typeof vi.fn>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [realAgent(), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
  sidebarEntries.value = [CHAT, must(FILE), must(NOTE), must(PAGE), TAB, MADE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  paletteOpen.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
  kinNotKept.value = new Set();
  kinKept.value = null;
  onMenu = vi.fn();
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const said = async () => { await Promise.resolve(); await Promise.resolve(); return politeText.value; };
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
/** A menu item's whole text, as a screen reader reads its name (the kit puts the muted words in the same button). */
const nameOf = (b: HTMLElement) => (b.textContent ?? "").replace(/\s+/g, " ").trim();
const itemNamed = (start: string) => items().find((b) => nameOf(b).startsWith(start));
/** What a screen reader reads for an item: its text without what is hidden from it (aria-hidden); the kit's `.sr-only` comma counts. */
const spokenName = (el: Node): string => {
  const walk = (n: Node): string => (n.nodeType === 3 ? n.textContent ?? "" : n instanceof Element && n.getAttribute("aria-hidden") === "true" ? "" : [...n.childNodes].map(walk).join(""));
  return walk(el).replace(/\s+/g, " ").trim();
};
const drawMenu = (m: MenuAt) => act(() => render(h(EntryMenu, { m, onClose: () => {}, onSnooze: () => {} }), host));
const drawRooms = () => act(() => render(h(RoomsList, { onMenu }), host));
const rowBtn = (e: SbEntry) => host.querySelector<HTMLButtonElement>(`[data-entry="${CSS.escape(`${e.appId}${SEP}${e.id}`)}"] .sb-r`);
/** Shift+F10 on a row's own button: the keyboard's way to its menu. */
const menuByKeyboard = (e: SbEntry): MenuAt => {
  onMenu.mockClear();
  const btn = must(rowBtn(e), `row ${e.id}`);
  act(() => { btn.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true })); });
  return must(onMenu.mock.calls.at(-1)?.[0] as MenuAt | undefined, "menu");
};
/** Words a person should never meet in Kin's offers: our name for the lab, ids the apps use, a path. */
const NOT_PLAIN = /\bkin\b|found:|\bc1\b|\bn_[a-z]|\bt[0-9]\b|\/w\/|\/src\//i;
/** The palette's rows now, as the palette builds them, and whether typing `q` finds a row. */
const rows = () => paletteCommands().filter((c) => c.available());
const asItem = (c: ReturnType<typeof rows>[number]): PaletteItem => ({ id: `command:${c.name}`, kind: "view", title: c.title, sub: c.sub, keywords: c.keywords, icon: c.icon, data: { command: c.name } });
const finds = (q: string, title: string) => rows().some((c) => c.title === title && scoreItem(asItem(c), q) > 0);
const KIN_NAMES = /^rooms\.kin/;

describe("Kin's offers, lab on, with the real apps' rows", () => {
  beforeEach(() => { labKin.value = true; });

  it("names every Kin item of a found file, note and page in plain words, without the Agent's own item again", () => {
    for (const [e, words] of [[FILE, "Open queue.ts in the Editor"], [NOTE, "Open Queue plan in Notes"], [PAGE, "Open Durable queues in the Browser, example.com"]] as const) {
      drawMenu({ e: must(e), x: 0, y: 0 });
      const names = items().map(nameOf);
      expect(names[1]).toBe(words);
      for (const n of names) expect(n).not.toMatch(NOT_PLAIN);
      // The Agent's own "Open in the Editor" / "Open in Notes" is the same press: listed once.
      expect(names.filter((n) => n.startsWith("Open in "))).toEqual([]);
    }
  });

  it("opens a real tab's menu from the keyboard, with the chat it came from and Show related named apart from their muted words", () => {
    drawRooms();
    const btn = must(rowBtn(TAB), "tab row");
    // The row tells assistive technology that K pulls its thread.
    expect(btn.getAttribute("aria-keyshortcuts")).toContain("K");
    const m = menuByKeyboard(TAB);
    expect(m.kin).toMatchObject({ shown: false });
    drawMenu(m);
    const names = items().map(nameOf);
    // The muted words are read after a comma, not run into the item's words ("…found itQueues chat").
    expect(names).toContain("Open the chat that found it, Queues chat");
    expect(names.some((n) => n.startsWith(KIN_SHOW_WORDS))).toBe(true);
    for (const n of names.slice(0, 3)) expect(n).not.toMatch(NOT_PLAIN);
    // Round two hundred and seventy-nine: the K drawn beside Show related is told as its shortcut, not read into its name
    // ("Show relatedK"), and the chat's name is read after the kit's comma.
    const show = must(itemNamed(KIN_SHOW_WORDS), "Show related");
    expect(spokenName(show)).toBe(KIN_SHOW_WORDS);
    expect(show.getAttribute("aria-keyshortcuts")).toBe("K");
    expect(show.querySelector(".mi-k")?.textContent).toBe("K");
    expect(spokenName(must(itemNamed("Open the chat that found it"), "chat item"))).toBe("Open the chat that found it, Queues chat");
    // A pinned note the run made offers its chat too, as Notes publishes it.
    drawMenu({ e: MADE, x: 0, y: 0 });
    expect(items().map(nameOf)).toContain("Open the chat that made it, Queues chat");
  });

  it("says what each press did in the status line, and the apps' refusals in plain words", async () => {
    const press = async (e: SbEntry, start: string, answer: unknown) => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce(answer as never);
      drawMenu({ e, x: 0, y: 0 });
      resetAnnouncements();
      act(() => { must(itemNamed(start), start).click(); });
      return said();
    };
    expect(await press(must(FILE), "Open queue.ts", { done: true })).toBe("Opened queue.ts in the Editor.");
    expect(await press(must(FILE), "Open queue.ts", { done: false, gone: true })).toBe("queue.ts is no longer in the workspace, so nothing opened.");
    expect(await press(must(NOTE), "Open Queue plan", { done: true })).toBe("Opened Queue plan in Notes.");
    expect(await press(must(NOTE), "Open Queue plan", { done: false })).toBe("Queue plan is no longer listed by its chat, so nothing opened.");
    // The page is open in the Browser's tab already: that tab is shown, and the line says so.
    expect(await press(must(PAGE), "Open Durable queues", undefined)).toBe("Durable queues is already open, so Mini showed its tab.");
    expect(await press(TAB, "Open the chat", { opened: true })).toBe("Opened Queues chat in the Agent.");
    expect(await press(TAB, "Open the chat", { opened: false })).toBe("Queues chat is no longer in the Agent, so nothing opened.");
    expect(await press(MADE, "Open the chat", { opened: true })).toBe("Opened Queues chat in the Agent.");
    // Every press sent ids or action names only: never a path, a note's id or an address.
    for (const call of vi.mocked(sidebarCommand).mock.calls) expect(JSON.stringify(call.slice(1))).not.toMatch(/\/w\/|n_plan|https?:/);
  });

  it("pulls and puts away the thread from the menu and from K, saying so, and takes the keyboard to its first relative", async () => {
    drawRooms();
    drawMenu(menuByKeyboard(TAB));
    act(() => { must(itemNamed(KIN_SHOW_WORDS), "Show related").click(); });
    expect(kinShown.value).toBe(`${B}${SEP}t1`);
    expect(await said()).toMatch(/^Showing 1 related: 1 found it/);
    drawRooms();
    // The thread takes the keyboard to its first relative (the chat), whose name is plain.
    const first = must(host.querySelector<HTMLElement>(".rm-kin-item"), "first relative");
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute("aria-label")).toBe("Queues chat, found it");
    expect(must(host.querySelector("section.rm-kin")).getAttribute("aria-label")).toBe("Related to Durable queues");
    // Hide from the menu, by its own words.
    act(() => { render(null, host); });
    drawMenu({ ...menuByKeyboardAfterDraw(TAB), x: 0, y: 0 });
    expect(items().map(nameOf).some((n) => n.startsWith(KIN_HIDE_WORDS))).toBe(true);
    act(() => { must(itemNamed(KIN_HIDE_WORDS), "Hide related").click(); });
    expect(kinShown.value).toBeNull();
    expect(await said()).toBe("Showing all tabs");
    // K on the focused row does the same, as the row tells assistive technology.
    drawRooms();
    act(() => { must(rowBtn(TAB)).dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
    expect(kinShown.value).toBe(`${B}${SEP}t1`);
    expect(await said()).toMatch(/^Showing 1 related/);
  });

  it("lists every Kin offer for what is in front in the palette, found by its words, with no codename or id in any row", () => {
    // The tab the run found, in front.
    expect(finds("related", "Show what is related to this")).toBe(true);
    expect(finds("kin", "Show what is related to this")).toBe(true);
    expect(finds("chat", "Open the chat that found this tab")).toBe(true);
    for (const c of rows().filter((x) => KIN_NAMES.test(x.name))) {
      expect(c.title).not.toMatch(NOT_PLAIN);
      expect(c.sub).not.toMatch(NOT_PLAIN);
    }
    // The chat in front: what its run made and cited.
    focusedId.value = "a";
    expect(finds("queue.ts", "Open queue.ts in the Editor")).toBe(true);
    expect(finds("editor", "Open queue.ts in the Editor")).toBe(true);
    expect(finds("notes", "Open Queue plan in Notes")).toBe(true);
    expect(finds("durable", "Open Durable queues in the Browser")).toBe(true);
    for (const c of rows().filter((x) => KIN_NAMES.test(x.name))) {
      expect(c.title).not.toMatch(NOT_PLAIN);
      expect(c.sub).not.toMatch(NOT_PLAIN);
    }
  });
});

/** Shift+F10 on a row after drawing the Rooms list again (a thread may be listed under it now). */
function menuByKeyboardAfterDraw(e: SbEntry): MenuAt {
  drawRooms();
  return menuByKeyboard(e);
}

describe("closed relatives from the palette (round two hundred and seventy-three)", () => {
  beforeEach(() => {
    labKin.value = true;
    // Seen while open (so the thread and the palette can name them), then closed and unpinned.
    sidebarEntries.value = [LUNCH, OLD, { ...BACK, state: {} }];
    sidebarEntries.value = [BACK];
  });

  it("offers Reopen and Open in Notes for the row in front by name, found by their words", () => {
    const tab = must(rows().find((c) => c.name.startsWith(KIN_REOPEN_PREFIX)), "reopen row");
    expect(tab.title).toBe("Reopen Lunch menu");
    expect(finds("reopen", "Reopen Lunch menu")).toBe(true);
    expect(finds("lunch", "Reopen Lunch menu")).toBe(true);
    const noteRow = must(rows().find((c) => c.name.startsWith(KIN_CLOSED_NOTE_PREFIX)), "note row");
    expect(noteRow.title).toBe("Open Old plan in Notes");
    expect(finds("old plan", "Open Old plan in Notes")).toBe(true);
    for (const c of [tab, noteRow]) { expect(c.title).not.toMatch(NOT_PLAIN); expect(c.sub).not.toMatch(NOT_PLAIN); }
    // The thread offers the same two, named the same way.
    drawRooms();
    act(() => { must(rowBtn(BACK)).dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
    drawRooms();
    expect(must(host.querySelector(".rm-kin-reopen")).getAttribute("aria-label")).toBe("Reopen Lunch menu");
    expect(must(host.querySelector(".rm-kin-open")).getAttribute("aria-label")).toBe("Open Old plan in Notes");
  });

  it("does what the thread's buttons do, ids only, and says so; a refusal says so too", async () => {
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ids: ["t0"], undo: "kin:reclose:t0" });
    const tab = must(rows().find((c) => c.name.startsWith(KIN_REOPEN_PREFIX)));
    expect(runCommand(tab.name)).toBe(true);
    expect(await said()).toBe("Reopened Lunch menu in the background.");
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["action", { action: "kin:reopen" }]);
    expect(vi.mocked(sidebarCommand).mock.calls[0]?.[0]).toMatchObject({ appId: B, id: "t0" });
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo" });

    vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
    const noteRow = must(rows().find((c) => c.name.startsWith(KIN_CLOSED_NOTE_PREFIX)));
    expect(runCommand(noteRow.name)).toBe(true);
    expect(await said()).toBe("Opened Old plan in Notes.");
    expect(vi.mocked(sidebarCommand).mock.calls[1]).toEqual([expect.objectContaining({ appId: N, id: "n_old" }), "activate", { kin: true }]);

    // Notes would not open it: its own words were said by the frame; the line says it was not opened, and it is not offered again.
    kinNotKept.value = new Set();
    vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
    expect(runCommand(noteRow.name)).toBe(true);
    expect(await said()).toBe("Old plan was not opened.");
    expect(rows().some((c) => c.name === noteRow.name)).toBe(false);
    // A press after that says why nothing happened, rather than nothing.
    resetAnnouncements();
    expect(runCommand(noteRow.name)).toBe(false);
    expect(await said()).toBe("That note is no longer related to what is in front, so nothing opened.");
  });

  it("is not listed and says nothing with the lab off, or in another sidebar layout", async () => {
    const name = kinClosedName({ key: `${B}${SEP}t0` }, "tab");
    expect(rows().some((c) => c.name === name)).toBe(true);
    setSidebarLayout("day", "window");
    expect(rows().some((c) => c.name.startsWith(KIN_REOPEN_PREFIX))).toBe(false);
    setSidebarLayout("rooms", "window");
    labKin.value = false;
    expect(rows().some((c) => KIN_NAMES.test(c.name))).toBe(false);
    expect(runCommand(name)).toBe(false);
    expect(await said()).toBe("");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

describe("a Kin palette row run when it is no longer offered", () => {
  it("says so, rather than nothing, with the lab on", async () => {
    labKin.value = true;
    // Nothing related is in front of the Agent's pane after the chat closes.
    sidebarEntries.value = [TAB];
    focusedId.value = "a";
    const cases: [string, string][] = [
      ["rooms.kin", "Nothing related to what is in front to show here."],
      ["rooms.kinStack", "No tabs related to what is in front can be grouped here."],
      ["rooms.kinLoose", "No ungrouped tabs from one thread to group here."],
      ["rooms.kinChat", "What is in front no longer comes from a chat listed here, so nothing opened."],
      [`rooms.kinPage:${encodeURIComponent(must(PAGE).id)}`, "That page is no longer listed by its chat, so nothing opened."],
      [`rooms.kinNote:${encodeURIComponent(must(NOTE).id)}`, "That note is no longer listed by its chat, so nothing opened."],
      [`rooms.kinFile:${encodeURIComponent(must(FILE).id)}`, "That file is no longer listed by its chat, so nothing opened."],
    ];
    for (const [name, words] of cases) {
      resetAnnouncements();
      runCommand(name);
      expect(await said(), name).toBe(words);
    }
    // A row still listed under another chat is named.
    sidebarEntries.value = [TAB, must(PAGE)];
    resetAnnouncements();
    runCommand(`rooms.kinPage:${encodeURIComponent(must(PAGE).id)}`);
    expect(await said()).toBe("Durable queues is no longer listed by its chat, so nothing opened.");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("says nothing with the lab off", async () => {
    for (const name of ["rooms.kin", "rooms.kinStack", "rooms.kinLoose", "rooms.kinChat", "rooms.kinPage:x", "rooms.kinNote:x", "rooms.kinFile:x"]) {
      resetAnnouncements();
      runCommand(name);
      expect(await said(), name).toBe("");
    }
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

describe("Kin's offers, lab off", () => {
  it("offers none of them in a menu, tells no K, and lists none in the palette", () => {
    for (const e of [must(FILE), must(NOTE), must(PAGE), TAB, MADE]) {
      drawMenu({ e, x: 0, y: 0 });
      const names = items().map(nameOf);
      expect(names.some((n) => /^Open (queue\.ts|Queue plan|Durable queues|the chat)/.test(n) || n.startsWith(KIN_SHOW_WORDS))).toBe(false);
    }
    act(() => { render(null, host); });
    drawRooms();
    expect(must(rowBtn(TAB)).getAttribute("aria-keyshortcuts")).not.toContain("K");
    expect(rows().filter((c) => KIN_NAMES.test(c.name)).map((c) => c.name)).toEqual([]);
  });
});
