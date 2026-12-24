// @vitest-environment happy-dom
// Consolidated Rooms sidebar UI suite (agent private, keys, reopen, seen) using roomsSidebarHarness.
import { chatEntries, foundEntries, type FoundRun } from "../../../../../apps/agent/src/ui/sidebar";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import { politeText, resetAnnouncements } from "../../state/announce";
import { lockedNow, orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { glanceManual } from "../../state/glanceSafeStore";
import { kinMayShow } from "../../state/kinMayShow";
import { labGlance } from "../../state/labSignals";
import { labKin, resetLabsForTest } from "../../state/labs";
import { protection } from "../../state/lock";
import { scoreItem, type PaletteItem } from "../../state/rank";
import { kinRelLabel } from "../../state/rooms";
import { __resetRoomsForTests, kinSeen, kinSeenNames, kinShown, saveAsRoom } from "../../state/roomsStore";
import { entries, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { activeWorkspaceId, apps, contexts, focusedId, hiddenFrames, layout, toasts } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { paletteCommands, runCommand } from "../commands";
import { KIN_CLOSED_NOTE_PREFIX, KIN_REOPEN_PREFIX, kinChatTarget, kinClosedName, kinFileTargets, kinNoteTargets, kinPageTargets } from "../roomsCommands";
import { RoomsList } from "./Rooms";
import { ThreadList } from "./Thread";
import { sidebarCommand, sidebarQuery } from "./commands";
import { foundChatOf, openFoundChat } from "./kinFoundChat";
import { KIN_OPEN_FILE, foundFileMenu, foundFileOf } from "./kinFoundFile";
import { KIN_OPEN_NOTE, foundNoteMenu } from "./kinFoundNote";
import { foundPageMenu } from "./kinFoundPage";
import { KIN_KEPT_ACTION, KIN_REOPEN_ACTION, NOTES_APP, askKinKept, canOpenNote, canReopen, closedBrowserIds, closedNoteId, closedTabId, kinKept, kinNotKept, openKinNote, reopenKin } from "./kinReopen";
import { EntryMenu, KIN_HIDE_WORDS, KIN_SHOW_WORDS, type MenuAt } from "./rows";
import { sidebarRowsPrivate } from "@mini/types";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomsSidebarEnv, paneItem as v, mockSidebarApp as app, must, pressKey as press, lastToast } from "./roomsSidebar.fixture";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));

const env = useRoomsSidebarEnv();
const realCommands = await vi.importActual<typeof import("./commands")>("./commands");
const { draw, rowOf } = env;
beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); vi.mocked(sidebarQuery).mockReset(); });
describe("Rooms · agent private", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  /** The Agent's own manifest, as it ships. */
  const here = dirname(fileURLToPath(import.meta.url));
  const AGENT_MANIFEST = JSON.parse(readFileSync(resolve(here, "../../../../../apps/agent/manifest.json"), "utf8")) as { id: string; name: string; capabilities: unknown[] };

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const T = 1_800_000_000_000;
  /** The Agent with its real capabilities (and the one view these tests need). */
  const realAgent = () => ({ id: A, enabled: true, scope: { kind: "local" }, manifest: { name: AGENT_MANIFEST.name, capabilities: AGENT_MANIFEST.capabilities, views: [{ id: "main", title: "Agent", slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;

  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
  const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
  const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }] };
  const NOTE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "Queue plan", parentId: "c1", lastActiveAt: T - 350, from: [{ rel: "made", id: "c1" }], actions: [{ id: KIN_OPEN_NOTE, label: "Open in Notes" }] };
  // A tab the run opened, in the Browser's pane: its menu offers the chat that found it.
  const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Durable queues", url: "https://example.com/queues", ownerInstance: "b", state: { active: true }, openedAt: T - 60_000, lastActiveAt: T - 50, from: [{ rel: "found", id: "c1", appId: A }] };

  beforeEach(() => {
    apps.value = [realAgent(), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    sidebarEntries.value = [CHAT, PAGE, FILE, NOTE, TAB];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
    focusedId.value = "a";
    glanceManual.value = "you";
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true, opened: true });
  });

  const live = (e: SbEntry) => must(entries.value.find((x) => x.appId === e.appId && x.id === e.id), `row ${e.title}`);
  /** Everything Kin offers for the Agent's chat and its found rows, as the sidebar holds them now. */
  function offers() {
    return {
      file: !!foundFileMenu(live(FILE)),
      note: !!foundNoteMenu(live(NOTE)),
      page: !!foundPageMenu(live(PAGE)),
      chat: !!foundChatOf(live(TAB)),
      palette: kinFileTargets().length + kinNoteTargets().length + kinPageTargets().length,
    };
  }
  const ALL = { file: true, note: true, page: true, chat: true, palette: 3 };
  const NONE = { file: false, note: false, page: false, chat: false, palette: 0 };

  describe("Kin with Mini's real Agent", () => {
    it("the Agent's manifest declares its sidebar rows private, and marks none of these rows itself", () => {
      expect(AGENT_MANIFEST.id).toBe(A);
      expect(AGENT_MANIFEST.capabilities).toContainEqual(expect.objectContaining({ id: "shell.sidebar", privacy: "private" }));
      expect(sidebarRowsPrivate(AGENT_MANIFEST)).toBe(true);
      for (const e of [CHAT, PAGE, FILE, NOTE]) expect(e.private).toBeUndefined();
    });

    it("while only the person is looking, the sidebar draws the chat in full and Kin offers everything for it", () => {
      labKin.value = true;
      expect(live(CHAT).title).toBe("Queues chat");
      expect(live(CHAT).redacted).toBeUndefined();
      expect(kinMayShow(live(CHAT))).toBe(true);
      expect(offers()).toEqual(ALL);
      expect(must(foundChatOf(live(TAB)), "chat").name).toBe("Queues chat");
      // With the Agent's pane in front, the palette lists the chat's page, file and note.
      expect(kinChatTarget()).toBeNull(); // the chat is itself in front, so there is no chat to go back to
      focusedId.value = "b";
      expect(must(kinChatTarget(), "palette row for the tab").chat.name).toBe("Queues chat");
    });

    it("offers nothing with the lab off", () => {
      // The found rows wait for the switch (they are not listed at all); asked for the published rows, nothing is offered either.
      expect(entries.value.some((e) => e.id.startsWith("found:"))).toBe(false);
      expect([foundFileMenu(FILE), foundNoteMenu(NOTE), foundPageMenu(PAGE), foundChatOf(TAB)]).toEqual([null, null, null, null]);
      expect(kinFileTargets().length + kinNoteTargets().length + kinPageTargets().length).toBe(0);
    });

    it("while Presenting, the chat is a stand-in on the sidebar and Kin offers and names nothing", () => {
      labKin.value = true;
      presenting.value = true;
      expect(live(CHAT).title).toBe("Private chat");
      expect(live(CHAT).redacted).toBe(true);
      expect(kinMayShow(CHAT)).toBe(false);
      expect(offers()).toEqual(NONE);
      focusedId.value = "b";
      expect(kinChatTarget()).toBeNull();
    });

    it("while Mini is locked, under an org ceiling, or behind Glance-safe, Kin offers nothing either", () => {
      labKin.value = true;
      protection.value = { state: "locked" } as never;
      expect(lockedNow.value).toBe(true);
      expect(offers()).toEqual(NONE);
      // Even when the person lets private rows show in full while locked, nothing can be pressed behind the lock.
      widgetsWhenLocked.value = "show";
      expect(live(CHAT).redacted).toBeUndefined();
      expect(offers()).toEqual(NONE);
      widgetsWhenLocked.value = "redact";
      protection.value = null;
      expect(offers()).toEqual(ALL);
      orgAudience.value = { person: "redacted" };
      expect(live(CHAT).redacted).toBe(true);
      expect(offers()).toEqual(NONE);
      orgAudience.value = { person: "hidden" };
      expect(entries.value.some((e) => e.appId === A)).toBe(false);
      expect(kinMayShow(CHAT)).toBe(false);
      expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
      orgAudience.value = {};
      labGlance.value = true;
      glanceManual.value = "beside";
      expect(kinMayShow(CHAT)).toBe(false);
      expect(foundFileOf({ entry: FILE, private: false })).toBeNull();
      expect(foundChatOf(TAB)).toBeNull();
      glanceManual.value = "you";
      expect(offers()).toEqual(ALL);
    });

    it("never offers a row or a chat the Agent marked private itself", () => {
      labKin.value = true;
      sidebarEntries.value = [{ ...CHAT, private: true }, PAGE, FILE, NOTE, TAB];
      expect(foundChatOf(live(TAB))).toBeNull();
      expect(kinFileTargets()).toEqual([]);
      sidebarEntries.value = [CHAT, PAGE, { ...FILE, private: true }, NOTE, TAB];
      expect(foundFileMenu(live(FILE))).toBeNull();
      expect(kinMayShow({ ...CHAT, private: true })).toBe(false);
      expect(kinMayShow({ ...CHAT, redacted: true })).toBe(false);
      // A row of an app that declares nothing is shown in full to every audience, as before.
      presenting.value = true;
      expect(kinMayShow(TAB)).toBe(true);
    });

    it("checks again at the press: a menu drawn before Presenting came on asks the Agent nothing", async () => {
      labKin.value = true;
      const file = must(foundFileMenu(live(FILE)), "file menu");
      const note = must(foundNoteMenu(live(NOTE)), "note menu");
      const page = must(foundPageMenu(live(PAGE)), "page menu");
      const tab = live(TAB);
      presenting.value = true;
      expect(await file.open()).toBe(false);
      expect(await note.open()).toBe(false);
      expect(page.open()).toBe(false);
      expect(await openFoundChat(tab)).toBe(false);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      presenting.value = false;
      expect(await file.open()).toBe(true);
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    });
  });
});

describe("Rooms · keys", () => {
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
    apps.value = [realAgent(), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    sidebarEntries.value = [CHAT, must(FILE), must(NOTE), must(PAGE), TAB, MADE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
    focusedId.value = "b";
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
});

describe("Rooms · reopen", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });
  // t0 was closed: Durable queues still names it as its opener, and the Terminal session z9 that opened t3 has ended.
  const ROWS: SbEntry[] = [
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t0" }], state: { active: true }, lastActiveAt: 4 }),
    tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: "dev.mini.terminal" }], lastActiveAt: 3 }),
  ];

  beforeEach(() => {
    apps.value = [app(B, "Browser")];
    sidebarEntries.value = ROWS;
    layout.value = { mode: 1, items: [v("b", B)] };
    focusedId.value = "b";
    labKin.value = true;
    kinNotKept.value = new Set();
    kinKept.value = null;
    hiddenFrames.value = [];
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarQuery).mockReset();
  });
  const rowOf = (id: string) => must(env.root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`), `row ${id}`);
  const reopenBtns = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-reopen")];
  const lastToast = () => must(toasts.value.at(-1), "toast");
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
  const pull = (id: string) => press(must(rowOf(id).querySelector(".sb-r"), "row button"), "k");

  describe("Reopen a closed tab on a pulled thread", () => {
    it("offers Reopen on the closed Browser tab only, and sends nothing before the press", () => {
      draw();
      expect(reopenBtns()).toHaveLength(0);
      pull("t2");
      expect(reopenBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Reopen A closed tab"]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      // Another app's closed row (a Terminal session that ended) has no Reopen.
      pull("t2");
      pull("t3");
      expect(env.root.querySelector(".rm-kin")?.textContent).toContain("A Terminal session that ended");
      expect(reopenBtns()).toHaveLength(0);
    });

    it("sends the tab id only, says so with Undo, and Undo sends the Browser's own undo action", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
      draw();
      pull("t2");
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "reopen call");
      expect([e.appId, e.id, cmd]).toEqual([B, "t0", "action"]);
      expect(extra).toEqual({ action: KIN_REOPEN_ACTION });
      expect(politeText.value).toBe("Reopened A closed tab in the background.");
      expect(lastToast()).toMatchObject({ action: "Undo", ttl: 10_000 });
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
      act(() => must(lastToast().onAction, "undo")());
      await flush();
      const [ue, ucmd, uextra] = must(vi.mocked(sidebarCommand).mock.calls[1], "undo call");
      expect([ue.id, ucmd, uextra]).toEqual(["t0", "action", { action: "kin:reclose:1234" }]);
      expect(politeText.value).toBe("A closed tab is closed again.");

      // Once the Browser publishes it again, it is an open relative and Reopen goes.
      sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS];
      draw();
      expect(reopenBtns()).toHaveLength(0);
      expect(env.root.querySelector(".rm-kin")?.textContent).toContain("Ring buffers");
    });

    it("drops the button for the session when the Browser no longer keeps the tab, and offers nothing with the lab off", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      draw();
      pull("t2");
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      expect(politeText.value).toBe("A closed tab was not reopened.");
      expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
      expect(reopenBtns()).toHaveLength(0);

      kinNotKept.value = new Set();
      labKin.value = false;
      expect(canReopen({ key: `${B}\u001ft0`, entry: null, private: false })).toBe(false);
      expect(await reopenKin({ key: `${B}\u001ft0`, entry: null, private: false }, "x")).toBe(false);
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
    });

    it("never for a private relative, an open one, another app's row or an odd id", () => {
      expect(canReopen({ key: `${B}\u001ft0`, entry: null, private: true })).toBe(false);
      expect(canReopen({ key: `${B}\u001ft0`, entry: tab("t0"), private: false })).toBe(false);
      expect(closedTabId("notes\u001fn1")).toBeNull();
      expect(closedTabId(`${B}\u001fa b`)).toBeNull();
      expect(closedTabId(`${B}\u001ft_0-x`)).toBe("t_0-x");
    });
  });

  describe("a note that cites a tab now closed (Browser \"Save page to Notes\", apps/notes `sourceLinks`)", () => {
    const N = "dev.mini.notes";
    // The note keeps citing t0 after the tab closed: Notes cannot see tabs, and ROOMS-SPEC 3.8 keeps a link to a gone entry.
    const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }] };
    const noteRow = () => must(env.root.querySelector<HTMLElement>(`[data-entry="${N}\u001fn1"]`), "note row");

    it("lists the tab on the note's thread as closed, with Reopen; the mark only counts it", async () => {
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [...ROWS, note];
      layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
      saveAsRoom({ name: "Research" });
      draw();
      expect(noteRow().querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("1 related");
      press(must(noteRow().querySelector(".sb-r"), "note button"), "k");
      const item = [...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.getAttribute("aria-label")?.startsWith("A closed tab"));
      expect(item?.getAttribute("aria-label")).toBe("A closed tab, cited by it, closed");
      expect(reopenBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Reopen A closed tab"]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();

      // Reopened with the same id, the tab is the note's live relative again and reads "Cited in" it.
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      expect(vi.mocked(sidebarCommand).mock.calls[0]?.slice(1)).toEqual(["action", { action: KIN_REOPEN_ACTION }]);
      sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS, note];
      draw();
      expect(reopenBtns()).toHaveLength(0);
      expect(env.root.querySelector(".rm-kin")?.textContent).toContain("Ring buffers");
      press(must(noteRow().querySelector(".sb-r"), "note button"), "Escape");
      expect(env.root.querySelector(".rm-kin")).toBeNull();
      expect(noteRow().querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cites Ring buffers");
      expect(rowOf("t0").querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Cited in Ring buffer notes, 2 related");
    });
  });

  describe("Open a closed note on a pulled thread (Notes: unpinned, or past the fifty it lists)", () => {
    const N = NOTES_APP;
    // Durable queues was opened from the note "Queue notes" while it was pinned; the note has been unpinned since, so its row
    // went and the room remembers it by id and title.
    const note: SbEntry = { appId: N, id: "n_q1", kind: "item", title: "Queue notes", lastActiveAt: 9 };
    const opened = tab("t5", { title: "Durable queues", from: [{ rel: "opened", id: "n_q1", appId: N }], lastActiveAt: 5 });
    const openBtns = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-open")];
    beforeEach(() => {
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [...ROWS, opened, note];
      layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
      saveAsRoom({ name: "Research" });
      sidebarEntries.value = [...ROWS, opened];
    });

    it("offers Open (not Reopen) on the closed note, and sends nothing before the press", () => {
      draw();
      pull("t5");
      expect(env.root.querySelector(".rm-kin")?.textContent).toContain("Queue notes");
      expect(openBtns().map((b) => b.getAttribute("aria-label"))).toEqual(["Open Queue notes in Notes"]);
      expect(reopenBtns()).toHaveLength(0);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
    });

    it("the press sends Notes the note's id only, as a row's press does, and says it opened", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
      draw();
      pull("t5");
      act(() => must(openBtns()[0], "open").click());
      await flush();
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
      const [e, cmd, extra] = must(vi.mocked(sidebarCommand).mock.calls[0], "open call");
      expect([e.appId, e.id, cmd]).toEqual([N, "n_q1", "activate"]);
      expect(extra).toEqual({ kin: true });
      expect(politeText.value).toBe("Opened Queue notes in Notes.");
      // Nothing is restored, so no Undo; the note is still unpinned, so it stays closed on the thread with Open.
      expect(toasts.value.some((t) => t.action === "Undo")).toBe(false);
      expect(openBtns()).toHaveLength(1);
    });

    it("when Notes will not open it (in Trash, gone, a team space), the button goes for the session", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: false });
      draw();
      pull("t5");
      act(() => must(openBtns()[0], "open").click());
      await flush();
      expect(politeText.value).toBe("Queue notes was not opened.");
      expect(openBtns()).toHaveLength(0);
      expect(await openKinNote({ key: `${N}\u001fn_q1`, entry: null, private: false }, "Queue notes")).toBe(false);
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
      // No answer at all (Notes did not come up) is a refusal too.
      kinNotKept.value = new Set();
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      draw();
      act(() => must(openBtns()[0], "open").click());
      await flush();
      expect(openBtns()).toHaveLength(0);
    });

    it("not with the lab off, and never for a private row, an open note, a Browser tab or an odd id", async () => {
      labKin.value = false;
      draw();
      expect(openBtns()).toHaveLength(0);
      const closed = { key: `${N}\u001fn_q1`, entry: null, private: false };
      expect(canOpenNote(closed)).toBe(false);
      expect(await openKinNote(closed, "Queue notes")).toBe(false);
      labKin.value = true;
      expect(canOpenNote(closed)).toBe(true);
      expect(canOpenNote({ ...closed, private: true })).toBe(false);
      expect(canOpenNote({ ...closed, entry: note })).toBe(false);
      expect(canOpenNote({ key: `${B}\u001ft0`, entry: null, private: false })).toBe(false);
      expect(canOpenNote({ key: "dev.mini.terminal\u001fpty:z9", entry: null, private: false })).toBe(false);
      expect(closedNoteId(`${N}\u001fn_Q1`)).toBeNull();
      expect(closedNoteId(`${N}\u001fn_q1/../x`)).toBeNull();
      expect(closedNoteId(`${N}\u001fn_q1`)).toBe("n_q1");
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });
  });

  describe("a pulled thread keeps your place", () => {
    const N = NOTES_APP;
    const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    const itemOf = (btn: Element) => must(btn.closest("li")?.querySelector<HTMLElement>(".rm-kin-item"), "item");
    const pressBtn = (btn: HTMLButtonElement) => act(() => { btn.focus(); btn.click(); });
    const openBtns = () => [...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-open")];
    const deferred = () => { let done: (v: unknown) => void = () => {}; const p = new Promise<unknown>((r) => { done = r; }); return { p, done: (v: unknown) => { done(v); } }; };
    // As in "Open a closed note": Durable queues was opened from "Queue notes", which has been unpinned since.
    const withNote = () => {
      const opened = tab("t5", { title: "Durable queues", from: [{ rel: "opened", id: "n_q1", appId: N }], lastActiveAt: 5 });
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [...ROWS, opened, { appId: N, id: "n_q1", kind: "item", title: "Queue notes", lastActiveAt: 9 }];
      layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
      saveAsRoom({ name: "Research" });
      sidebarEntries.value = [...ROWS, opened];
    };

    it("after a Reopen that worked, the keyboard is on the tab's item, and stays there when the Browser publishes it", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t0"], undo: "kin:reclose:1234" });
      draw();
      pull("t2");
      const btn = must(reopenBtns()[0], "reopen");
      const item = itemOf(btn);
      pressBtn(btn);
      await flush();
      await frame();
      expect(document.activeElement).toBe(item);
      sidebarEntries.value = [tab("t0", { title: "Ring buffers" }), ...ROWS];
      draw();
      expect(reopenBtns()).toHaveLength(0);
      expect(item.isConnected).toBe(true);
      expect(document.activeElement).toBe(item);
      expect(item.getAttribute("aria-label")).toBe(`Ring buffers, ${kinRelLabel({ rel: "opened", dir: "from" })}`);
    });

    it("after a Reopen the Browser refused, the button goes and the keyboard is on the tab's item, not the page", async () => {
      vi.mocked(sidebarCommand).mockResolvedValueOnce(null);
      draw();
      pull("t2");
      const btn = must(reopenBtns()[0], "reopen");
      const item = itemOf(btn);
      pressBtn(btn);
      await flush();
      await frame();
      expect(reopenBtns()).toHaveLength(0);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(item);
    });

    it("after an Open Notes refused, the keyboard is on the note's item; after one that worked, it stays on Open", async () => {
      withNote();
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: false });
      draw();
      pull("t5");
      const btn = must(openBtns()[0], "open");
      const item = itemOf(btn);
      pressBtn(btn);
      await flush();
      await frame();
      expect(openBtns()).toHaveLength(0);
      expect(document.activeElement).toBe(item);

      kinNotKept.value = new Set();
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ opened: true });
      draw();
      const again = must(openBtns()[0], "open");
      pressBtn(again);
      await flush();
      await frame();
      expect(openBtns()).toHaveLength(1);
      expect(document.activeElement).toBe(again);
    });

    it("never pulls the keyboard back from where the person moved it while the press was answered", async () => {
      const later = deferred();
      vi.mocked(sidebarCommand).mockReturnValueOnce(later.p as ReturnType<typeof sidebarCommand>);
      draw();
      pull("t2");
      pressBtn(must(reopenBtns()[0], "reopen"));
      const done = must([...env.root.querySelectorAll<HTMLButtonElement>(".rm-kin-head .rm-ghost")].find((b) => b.textContent === "Done"), "Done");
      act(() => { done.focus(); });
      later.done(null);
      await flush();
      await frame();
      expect(reopenBtns()).toHaveLength(0);
      expect(document.activeElement).toBe(done);
    });
  });

  describe("knowing before the press whether the Browser still keeps a closed tab (kin:kept)", () => {
    const N = "dev.mini.notes";
    // A note citing two tabs that are both closed now: its thread has two closed Browser tabs.
    const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }, { rel: "cites", id: "t1", appId: B }] };
    const noteRow = () => must(env.root.querySelector<HTMLElement>(`[data-entry="${N}\u001fn1"]`), "note row");
    const pullNote = () => press(must(noteRow().querySelector(".sb-r"), "note button"), "k");
    beforeEach(() => {
      apps.value = [app(B, "Browser"), app(N, "Notes")];
      sidebarEntries.value = [...ROWS, note];
      layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
      saveAsRoom({ name: "Research" });
    });
    const asked = () => vi.mocked(sidebarQuery).mock.calls.map((c) => c.slice(0, 3));
    const deferred = () => { let done: (v: unknown) => void = () => {}; const p = new Promise<unknown>((r) => { done = r; }); return { p, done: (v: unknown) => { done(v); } }; };

    it("pulling a thread asks the Browser with the closed tabs' ids only, and Reopen shows only on the ones it keeps", async () => {
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t1"] });
      draw();
      expect(sidebarQuery).not.toHaveBeenCalled();
      pullNote();
      await flush();
      expect(asked()).toEqual([[B, "action", { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0", "t1"] }]]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      expect(reopenBtns()).toHaveLength(1);
      // The one left is t1's: the press sends t1.
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, ids: ["t1"], undo: "kin:reclose:9" });
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      expect(vi.mocked(sidebarCommand).mock.calls[0]?.[0].id).toBe("t1");
    });

    it("asks again when the Browser publishes another set of tabs, and not on its other publishes", async () => {
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0", "t1"] });
      draw();
      pullNote();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(1);
      sidebarEntries.value = sidebarEntries.value.map((e) => (e.id === "t2" ? { ...e, title: "Durable queues, part 2" } : e));
      draw();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(1);
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0"] });
      sidebarEntries.value = [...sidebarEntries.value, tab("t7", { title: "Something else" })];
      draw();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(2);
      expect(reopenBtns()).toHaveLength(1);
    });

    it("an older Browser (not_found, so no answer) keeps Reopen on every closed tab, and the press still asks", async () => {
      vi.mocked(sidebarQuery).mockResolvedValue(null);
      draw();
      pullNote();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(1);
      expect(kinKept.value).toBeNull();
      expect(reopenBtns()).toHaveLength(2);
    });

    it("with no Browser frame open, nothing is mounted, opened or toasted, and Reopen stays", async () => {
      vi.mocked(sidebarQuery).mockImplementation(realCommands.sidebarQuery);
      layout.value = { mode: 1, items: [v("n", N)] };
      draw();
      pullNote();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(1);
      expect(hiddenFrames.value).toEqual([]);
      expect(toasts.value).toEqual([]);
      expect(layout.value.items.map((i) => i.id)).toEqual(["n"]);
      expect(reopenBtns()).toHaveLength(2);
    });

    it("ignores an id the Browser names that was not asked, and an answer that is not one", async () => {
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t9", 5, "t1"] });
      draw();
      pullNote();
      await flush();
      expect([...(kinKept.value?.kept ?? [])]).toEqual(["t1"]);
      expect(reopenBtns()).toHaveLength(1);
      vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: "t0" });
      await act(async () => { await askKinKept([{ key: `${B}\u001ft0`, entry: null, private: false }]); });
      expect(kinKept.value).toBeNull();
    });

    it("drops an answer that came after a newer question", async () => {
      const first = deferred(), second = deferred();
      vi.mocked(sidebarQuery).mockReturnValueOnce(first.p).mockReturnValueOnce(second.p);
      draw();
      pullNote();
      await flush();
      sidebarEntries.value = [...sidebarEntries.value, tab("t7", { title: "Something else" })];
      draw();
      await flush();
      expect(sidebarQuery).toHaveBeenCalledTimes(2);
      second.done({ ok: true, kept: ["t0", "t1"] });
      await flush();
      first.done({ ok: true, kept: [] });
      await flush();
      expect([...(kinKept.value?.kept ?? [])].sort()).toEqual(["t0", "t1"]);
      expect(reopenBtns()).toHaveLength(2);
    });

    it("asks nothing with the lab off or with no closed Browser tab on the thread, and never names a private one", async () => {
      draw();
      pull("t3"); // a Terminal session that ended: closed, but not a Browser tab
      await flush();
      expect(sidebarQuery).not.toHaveBeenCalled();
      labKin.value = false;
      await askKinKept([{ key: `${B}\u001ft0`, entry: null, private: false }]);
      expect(sidebarQuery).not.toHaveBeenCalled();
      expect(closedBrowserIds([
        { key: `${B}\u001ftp`, entry: null, private: true },
        { key: `${B}\u001ft0`, entry: null, private: false },
        { key: `${B}\u001ft0`, entry: null, private: false },
        { key: `${B}\u001ft2`, entry: tab("t2"), private: false },
        { key: "notes\u001fn9", entry: null, private: false },
      ])).toEqual(["t0"]);
      expect(closedBrowserIds(Array.from({ length: 50 }, (_, i) => ({ key: `${B}\u001ft_${i}`, entry: null, private: false })))).toHaveLength(40);
    });
  });

  describe("sidebarQuery: a question for frames that are already there", () => {
    const regs: { unregister(): void }[] = [];
    afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });
    const frame = (itemId: string, ready: boolean) => {
      const got: Record<string, unknown>[] = [];
      const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
      const r = registerFrame({ itemId, appId: B, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
      regs.push(r);
      if (ready) markReady(r.ctx);
      return () => got.filter((m) => m.type === "command");
    };

    it("never waits for a frame that is not ready, asks a ready one with the args as given, and answers null when it is silent", async () => {
      layout.value = { mode: 2, items: [v("b", B), v("b2", B)] };
      const loading = frame("b", false);
      const ready = frame("b2", true);
      const args = { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0"] };
      expect(await realCommands.sidebarQuery(B, "action", args, 10)).toBeNull();
      expect(loading()).toEqual([]);
      expect(ready().map((m) => [m.name, m.args])).toEqual([["sidebar.action", args]]);
      expect(hiddenFrames.value).toEqual([]);
      expect(toasts.value).toEqual([]);
    });

    it("answers null at once with no frame, or the app not enabled", async () => {
      expect(await realCommands.sidebarQuery(B, "action", { id: "t0" })).toBeNull();
      expect(await realCommands.sidebarQuery("dev.mini.none", "action", { id: "t0" })).toBeNull();
      expect(hiddenFrames.value).toEqual([]);
    });
  });

  describe("the Browser's refusal reaches the person (round 258)", () => {
    // Round forty-one: "When the Browser no longer keeps the tab, its words say so and Reopen goes for the session." The real
    // Browser answered `not_found` (apps/browser/src/sidebar.ts), which the shell's `sidebarCommand` reads as "no handler here",
    // so its words never showed. It now refuses with `conflict`, as its Undo close does; apps/browser/src/sidebar.test.ts holds
    // the real handler to that against the shell's own `isNoHandler`. Here the real `sidebarCommand` meets a Browser frame.
    const regs: { unregister(): void }[] = [];
    afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });
    const browserFrame = (error: { code: string; message: string }) => {
      const asked: Record<string, unknown>[] = [];
      const win = {
        postMessage: (m: Record<string, unknown>) => {
          if (m.type !== "command") return;
          asked.push(m);
          queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, error }, source: win as unknown as MessageEventSource, origin: "null" })));
        },
      } as unknown as Window;
      const r = registerFrame({ itemId: "b", appId: B, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
      regs.push(r);
      markReady(r.ctx);
      return asked;
    };
    const WORDS = "That tab is no longer in recently closed tabs, so it can't be reopened.";

    it("says the Browser's own words, then the button goes for the session, as round forty-one meant", async () => {
      vi.mocked(sidebarCommand).mockImplementation(realCommands.sidebarCommand);
      const asked = browserFrame({ code: "conflict", message: WORDS });
      draw();
      pull("t2");
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      expect(asked.map((m) => [m.name, m.args])).toEqual([["sidebar.action", { id: "t0", action: KIN_REOPEN_ACTION }]]);
      expect(toasts.value.map((t) => t.text)).toEqual([WORDS]);
      // Round two hundred and ninety-four: the toast (not quiet, a polite status of its own) already says why in the Browser's
      // words, so the status line no longer adds "A closed tab was not reopened.", which told one refusal twice.
      expect(toasts.value[0]?.quiet).toBeUndefined();
      expect(politeText.value).not.toMatch(/not reopened/);
      expect(reopenBtns()).toHaveLength(0);
      expect(hiddenFrames.value).toEqual([]);
    });

    it("the answer the Browser gave before says nothing at all: `not_found` is read as no handler", async () => {
      vi.mocked(sidebarCommand).mockImplementation(realCommands.sidebarCommand);
      browserFrame({ code: "not_found", message: WORDS });
      draw();
      pull("t2");
      act(() => must(reopenBtns()[0], "reopen").click());
      await flush();
      expect(toasts.value).toEqual([]);
      expect(politeText.value).toBe("A closed tab was not reopened.");
    });
  });
});

describe("Rooms · seen", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const B = "dev.mini.browser";
  const TERM = "dev.mini.terminal";
  const T = 1_800_000_000_000;
  const app = (id: string, name: string, privateRows = false) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });
  const K = (id: string, appId = B) => keyOf({ appId, id });
  const RING = tab("t1", { title: "Ring buffers", lastActiveAt: T - 1000 });
  const QUEUES = tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: T - 2000 });
  const LUNCH = tab("t9", { title: "Lunch menu", lastActiveAt: T - 4000 });

  beforeEach(() => {
    apps.value = [app(B, "Browser"), app(TERM, "Terminal")];
    sidebarEntries.value = [];
    now.value = T;
    layout.value = { mode: 1, items: [v("b", B)] };
    focusedId.value = "b";
    vi.mocked(sidebarCommand).mockReset();
  });

  const rowOf = (id: string, appId = B) => must(env.root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`), `row ${id}`);
  const pull = (id: string) => act(() => { must(rowOf(id).querySelector(".sb-r"), "row button").dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
  const items = () => [...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")];
  const markOf = (id: string) => rowOf(id).querySelector(".rm-kin-mark")?.getAttribute("title");
  /** The sidebar shows `rows` (the Browser publishing them), as one change. */
  const show = (rows: SbEntry[]) => act(() => { sidebarEntries.value = rows; });

  describe("a relative that has gone keeps the name it had", () => {
    beforeEach(() => { labKin.value = true; });

    it("a tab closed in the hallway is named in the thread, its Reopen and the mark of the tab opened from it", () => {
      show([RING, QUEUES, LUNCH]);
      draw();
      show([QUEUES, LUNCH]); // Ring buffers is closed; Durable queues still names it as its opener.
      expect(markOf("t2")).toBe("Opened from Ring buffers");
      pull("t2");
      const [item] = items();
      expect(item?.querySelector(".t")?.textContent).toBe("Ring buffers");
      expect(item?.getAttribute("aria-label")).toBe("Ring buffers, opened it, closed");
      expect(item?.getAttribute("aria-disabled")).toBe("true");
      expect(env.root.querySelector(".rm-kin-head .t")?.textContent).toBe("Opened from Ring buffers");
      expect(env.root.querySelector(".rm-kin-reopen")?.getAttribute("aria-label")).toBe("Reopen Ring buffers");
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });

    it("a tab never seen here is still a closed tab, and a title a room kept still wins", () => {
      show([tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t0" }], state: { active: true } })]);
      draw();
      expect(markOf("t2")).toBe("Opened from a closed tab");
      pull("t2");
      expect(items()[0]?.getAttribute("aria-label")).toBe("A closed tab, opened it, closed");

      // A room kept "Ring buffers" for t1: what the room remembers comes before a name noted here.
      layout.value = { mode: 1, items: [v("b", B)] };
      show([{ ...RING, ownerInstance: "b" }, QUEUES]);
      saveAsRoom({ name: "Research" });
      show([QUEUES]);
      act(() => { kinSeen.value = new Map([[K("t1"), "Something else"]]); });
      draw();
      expect(markOf("t2")).toBe("Opened from Ring buffers");
    });

    it("a Terminal session that ended is called by its title", () => {
      const shell: SbEntry = { appId: TERM, id: "z9", kind: "session", title: "zsh · mini", lastActiveAt: T - 500 };
      const page = tab("t5", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: TERM }], state: { active: true } });
      show([shell, page]);
      draw();
      show([page]);
      expect(markOf("t5")).toBe("Opened from zsh · mini");
      pull("t5");
      expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["zsh · mini, opened it, closed"]);
      // Its process is gone, so nothing offers to bring it back, as before.
      expect(env.root.querySelector(".rm-kin-reopen, .rm-kin-open, .rm-kin-beside")).toBeNull();
    });

    it("never names a private row: its own mark or its app's, and a row that turns private is forgotten", () => {
      apps.value = [app(B, "Browser"), app(TERM, "Terminal", true)];
      const shell: SbEntry = { appId: TERM, id: "z9", kind: "session", title: "ssh prod-db", lastActiveAt: T - 500 };
      show([RING, QUEUES, shell, tab("t5", { title: "Backpressure", from: [{ rel: "opened", id: "z9", appId: TERM }] })]);
      expect(kinSeen.value.has(K("z9", TERM))).toBe(false);
      expect(kinSeen.value.get(K("t1"))).toBe("Ring buffers");
      show([{ ...RING, private: true }, QUEUES]);
      expect(kinSeen.value.has(K("t1"))).toBe(false);
      show([QUEUES]);
      draw();
      expect(markOf("t2")).toBe("Opened from a closed tab");
      expect(env.root.textContent).not.toContain("Ring buffers");
    });

    it("notes and shows nothing while Presenting, and keeps nothing on disk", () => {
      presenting.value = true;
      show([RING, QUEUES]);
      expect(kinSeen.value.size).toBe(0);
      presenting.value = false;
      show([{ ...RING, title: "Ring buffers" }, QUEUES]);
      expect(kinSeen.value.get(K("t1"))).toBe("Ring buffers");
      show([QUEUES]);
      presenting.value = true;
      expect(kinSeenNames.value).toBeUndefined();
      presenting.value = false;
      expect(kinSeenNames.value?.get(K("t1"))).toBe("Ring buffers");
      const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
      expect(stored).not.toContain("Ring buffers");
    });

    it("is let go when the lab is turned off or the workspace changes", () => {
      show([RING, QUEUES]);
      expect(kinSeen.value.size).toBe(2);
      labKin.value = false;
      expect(kinSeen.value.size).toBe(0);
      expect(kinSeenNames.value).toBeUndefined();
      show([QUEUES]); // Ring buffers closed while the lab was off: never noted.
      labKin.value = true;
      draw();
      expect(markOf("t2")).toBe("Opened from a closed tab");

      show([RING, QUEUES]);
      expect(kinSeen.value.size).toBe(2);
      const was = contexts.peek();
      try {
        act(() => { contexts.value = { active: { workspace: "ws-other" }, local: [], accounts: [] } as never; });
        expect(activeWorkspaceId.value).toBe("ws-other");
        expect(kinSeen.value.size).toBe(0);
      } finally {
        act(() => { contexts.value = was; });
      }
    });
  });

  describe("the same in Thread + Lens", () => {
    beforeEach(() => {
      lensByApp.value = { [B]: "tabs" };
      setSidebarLayout("thread", "window");
      labKin.value = true;
    });

    it("names the closed opener in the mark and the pulled thread", () => {
      act(() => render(h(ThreadList, { onMenu: () => {} }), env.root));
      show([RING, QUEUES, LUNCH]);
      show([QUEUES, LUNCH]);
      const row = rowOf("t2");
      expect(row.querySelector(".rm-kin-mark")?.getAttribute("title")).toBe("Opened from Ring buffers");
      pull("t2");
      expect(items().map((b) => b.getAttribute("aria-label"))).toEqual(["Ring buffers, opened it, closed"]);
    });

    it("with the lab off nothing is noted and nothing is drawn", () => {
      labKin.value = false;
      act(() => render(h(ThreadList, { onMenu: () => {} }), env.root));
      show([RING, QUEUES]);
      show([QUEUES]);
      expect(kinSeen.value.size).toBe(0);
      expect(rowOf("t2").querySelector(".rm-kin-mark")).toBeNull();
      expect(env.root.querySelector(".rm-kin")).toBeNull();
    });
  });
});
