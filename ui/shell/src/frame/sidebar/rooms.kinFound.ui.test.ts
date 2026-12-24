// @vitest-environment happy-dom
// Consolidated Rooms sidebar UI suite (found chat, found file checked, found file git moved, found file gone, found note, found page joins) using roomsSidebarHarness.
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, hiddenFrames, layout, paletteOpen, toasts } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { paletteCommands, runCommand } from "../commands";
import { KIN_FILE_PREFIX, KIN_NOTE_PREFIX, checkKinFileTargets, kinChatTarget, kinFileName, kinNoteName, kinNotePaletteCommands, runKinFileCommand, runKinNoteCommand } from "../roomsCommands";
import { RoomsList } from "./Rooms";
import { ThreadList } from "./Thread";
import { sidebarCommand, sidebarQuery } from "./commands";
import { foundChatOf, foundChatWords, openFoundChat } from "./kinFoundChat";
import { KIN_FILES_CHECK_AGAIN_MS, KIN_FILES_CHECK_MAX, KIN_FILES_THERE, KIN_OPEN_FILE, checkFoundFiles, foundFileGone, foundFileMenu, openFoundFile, openFoundFileFor, renamedTitle, resetFoundFilesChecked } from "./kinFoundFile";
import { KIN_NOTES_PALETTE_MAX, KIN_OPEN_NOTE, foundNoteMenu, foundNoteOf, foundNotesOf } from "./kinFoundNote";
import { foundChatOf as pageFoundChatOf, foundPageMenu, openFoundPage } from "./kinFoundPage";
import { EntryMenu, type MenuAt } from "./rows";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomsSidebarEnv, paneItem as v, mockSidebarApp as app, must, settle } from "./roomsSidebar.fixture";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));

const env = useRoomsSidebarEnv();
const realCommands = await vi.importActual<typeof import("./commands")>("./commands");
const { rowOf } = env;
beforeEach(() => { vi.mocked(sidebarCommand).mockClear(); vi.mocked(sidebarQuery).mockReset(); });
describe("Rooms · found chat", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const TM = "dev.mini.terminal";
  const T = 1_800_000_000_000;
  const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 100 };
  const OTHER: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Lunch chat", lastActiveAt: T - 150 };
  // The tab the Agent's run opened, in front of the Browser's pane ("b").
  const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Durable queues", url: "https://example.com/q", ownerInstance: "b", state: { active: true }, openedAt: T - 60_000, lastActiveAt: T - 50, from: [{ rel: "found", id: "c1", appId: A }] };
  const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue plan", ownerInstance: "n", state: { active: true }, lastActiveAt: T - 400, from: [{ rel: "made", id: "c1", appId: A }] };
  const FILE: SbEntry = { appId: E, id: "f_1", kind: "item", title: "queue.ts", lastActiveAt: T - 450, from: [{ rel: "made", id: "c1", appId: A }] };
  const SHELL: SbEntry = { appId: TM, id: "s_1", kind: "session", title: "zsh · mini", lastActiveAt: T - 500, from: [{ rel: "opened", id: "c1", appId: A }] };
  const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/q", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
  const PLAIN: SbEntry = { appId: B, id: "t2", kind: "tab", title: "Opened by hand", lastActiveAt: T - 70, from: [{ rel: "opened", id: "t1" }] };

  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor"), app(TM, "Terminal")];
    sidebarEntries.value = [CHAT, OTHER, TAB, NOTE, FILE, SHELL, PAGE, PLAIN];
    now.value = T;
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    focusedId.value = "b";
    setSidebarLayout("thread", "window");
    vi.mocked(sidebarCommand).mockReset();
  });
  afterEach(() => { presenting.value = false;
    act(() => { render(null, host); });
    host.remove();
    resetLabsForTest();
    __resetRoomsForTests("");
  });

  const onClose = vi.fn();
  const drawMenu = (e: SbEntry) => act(() => render(h(EntryMenu, { m: { e, x: 10, y: 10 }, onClose, onSnooze: () => {} }), host));
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const wordsOf = (b: HTMLElement) => b.querySelector(".t")?.firstChild?.textContent ?? "";
  const itemNamed = (words: string) => items().find((b) => wordsOf(b) === words) ?? null;
  const said = async () => { await Promise.resolve(); await Promise.resolve(); return politeText.value; };
  const chatRow = () => paletteCommands().find((c) => c.name === "rooms.kinChat");

  describe("the chat a row came from, in the row's own menu", () => {
    it("offers to open the chat right after Open, with the chat's name beside the words", () => {
      labKin.value = true;
      drawMenu(TAB);
      expect(items().map(wordsOf).slice(0, 2)).toEqual(["Open", "Open the chat that found it"]);
      expect(must(itemNamed("Open the chat that found it"), "chat item").querySelector(".mi-sub")?.textContent).toBe(", Queues chat");
      // The comma before it is for screen readers only, so the two are not read as one word: rows.tsx drew it in round two hundred and seventy-three, the kit's `MenuItem` draws it for every menu since round two hundred and seventy-nine.
      // Open still opens the tab itself.
      act(() => { must(itemNamed("Open"), "Open").click(); });
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(TAB, "activate");
    });

    it("opens the chat on the person's press, as a press on its row does, closes the menu and says so", async () => {
      labKin.value = true;
      vi.mocked(sidebarCommand).mockResolvedValue({ opened: true });
      drawMenu(TAB);
      onClose.mockClear();
      act(() => { must(itemNamed("Open the chat that found it"), "chat item").click(); });
      expect(onClose).toHaveBeenCalled();
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(CHAT, "activate");
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
      expect(await said()).toBe("Opened Queues chat in the Agent.");
    });

    it("says how a note, a file and a shell came from their chat", () => {
      labKin.value = true;
      expect(foundChatOf(NOTE)?.words).toBe("Open the chat that made it");
      expect(foundChatOf(FILE)?.words).toBe("Open the chat that made it");
      expect(foundChatOf(SHELL)?.words).toBe("Open the chat it came from");
      expect(foundChatWords("found")).toBe("Open the chat that found it");
      drawMenu(NOTE);
      expect(items().map(wordsOf).slice(0, 2)).toEqual(["Open", "Open the chat that made it"]);
    });

    it("offers nothing on the Agent's own rows, a tab with no chat, or a link to something that is not a chat", () => {
      labKin.value = true;
      for (const e of [CHAT, PAGE, PLAIN, { ...TAB, from: [{ rel: "found" as const, id: "found:r1:p0", appId: A }] }, { ...TAB, from: [{ rel: "cites" as const, id: "c1", appId: A }] }]) {
        expect(foundChatOf(e)).toBeNull();
      }
      drawMenu(PAGE);
      expect(items().some((b) => wordsOf(b).startsWith("Open the chat"))).toBe(false);
    });

    it("offers nothing for a private or stand-in row on either side, a private Agent, or a chat no longer listed", () => {
      labKin.value = true;
      expect(foundChatOf({ ...TAB, private: true })).toBeNull();
      expect(foundChatOf({ ...TAB, redacted: true })).toBeNull();
      sidebarEntries.value = [{ ...CHAT, private: true }, TAB];
      expect(foundChatOf(TAB)).toBeNull();
      sidebarEntries.value = [{ ...CHAT, redacted: true }, TAB];
      expect(foundChatOf(TAB)).toBeNull();
      sidebarEntries.value = [OTHER, TAB];
      expect(foundChatOf(TAB)).toBeNull();
      sidebarEntries.value = [CHAT, TAB];
      expect(foundChatOf(TAB)?.chat).toEqual(CHAT);
      apps.value = [app(A, "Agent", true), app(B, "Browser")];
      // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
      // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
      expect(foundChatOf(TAB)?.chat).toEqual(CHAT);
      presenting.value = true;
      expect(foundChatOf(TAB)).toBeNull();
      presenting.value = false;
      apps.value = [app(A, "Agent", false, false), app(B, "Browser")];
      expect(foundChatOf(TAB)).toBeNull();
      apps.value = [app(B, "Browser")];
      expect(foundChatOf(TAB)).toBeNull();
    });

    it("names the chat 'the chat' when its row has no title, and passes over a first link that names no listed chat", () => {
      labKin.value = true;
      sidebarEntries.value = [{ ...CHAT, title: "  " }, TAB];
      expect(foundChatOf(TAB)?.name).toBe("the chat");
      sidebarEntries.value = [CHAT, TAB];
      const two: SbEntry = { ...TAB, from: [{ rel: "opened", id: "t9" }, { rel: "found", id: "gone", appId: A }, { rel: "found", id: "c1", appId: A }] };
      expect(foundChatOf(two)?.chat.id).toBe("c1");
    });

    it("offers nothing with the lab off, and the item goes when the lab is turned off with the menu open", () => {
      expect(foundChatOf(TAB)).toBeNull();
      drawMenu(TAB);
      expect(itemNamed("Open the chat that found it")).toBeNull();
      act(() => { labKin.value = true; });
      expect(itemNamed("Open the chat that found it")).not.toBeNull();
      act(() => { labKin.value = false; });
      expect(itemNamed("Open the chat that found it")).toBeNull();
    });

    it("says nothing when the Agent is not reached, and that nothing opened when it no longer has the chat", async () => {
      labKin.value = true;
      vi.mocked(sidebarCommand).mockResolvedValue(null);
      expect(await openFoundChat(TAB)).toBe(false);
      expect(politeText.value).toBe("");
      vi.mocked(sidebarCommand).mockResolvedValue({ opened: false });
      expect(await openFoundChat(TAB)).toBe(false);
      expect(await said()).toBe("Queues chat is no longer in the Agent, so nothing opened.");
      // A press after the chat left the sidebar asks nothing.
      vi.mocked(sidebarCommand).mockClear();
      sidebarEntries.value = [TAB];
      expect(await openFoundChat(TAB)).toBe(false);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });
  });

  describe("the chat a row came from, in the palette", () => {
    it("lists one row while that row is in front, named for what is in front and the chat", () => {
      labKin.value = true;
      const row = must(chatRow(), "palette row");
      expect(row.available()).toBe(true);
      expect(row.title).toBe("Open the chat that found this tab");
      expect(row.sub).toBe("Queues chat, in the Agent");
      expect(row.keywords).toEqual(expect.arrayContaining(["chat", "agent", "queues"]));
      focusedId.value = "n";
      expect(row.title).toBe("Open the chat that made this note");
      expect(row.available()).toBe(true);
    });

    it("opens the chat on the person's press, closes the palette and says so", async () => {
      labKin.value = true;
      vi.mocked(sidebarCommand).mockResolvedValue({ opened: true });
      paletteOpen.value = true;
      expect(runCommand("rooms.kinChat")).toBe(true);
      expect(paletteOpen.value).toBe(false);
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(CHAT, "activate");
      expect(await said()).toBe("Opened Queues chat in the Agent.");
    });

    it("works in any sidebar layout", () => {
      labKin.value = true;
      for (const l of ["rooms", "browser", "stacks"] as const) {
        setSidebarLayout(l, "window");
        expect(kinChatTarget()?.chat.chat).toEqual(CHAT);
      }
    });

    it("is not offered with the lab off, for a row with no chat, or a private tab in front, and a press then asks nothing", () => {
      expect(must(chatRow(), "palette row").available()).toBe(false);
      expect(runCommand("rooms.kinChat")).toBe(true);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      labKin.value = true;
      sidebarEntries.value = [CHAT, { ...TAB, from: [{ rel: "opened", id: "t9" }] }];
      expect(must(chatRow(), "palette row").available()).toBe(false);
      sidebarEntries.value = [CHAT, { ...TAB, private: true }];
      expect(must(chatRow(), "palette row").available()).toBe(false);
      runCommand("rooms.kinChat");
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    });
  });

  describe("a chat the Agent no longer has, with the Agent's real answer (round two hundred and sixty-one)", () => {
    // Round two hundred and fifty-eight: the Agent answered `sidebar.activate` with `opened: true` for any chat id, so the words
    // below never came. It now answers `{ opened: false }` for a chat that is not there, asked before opening
    // (apps/agent/test/sidebar-activate-gone.test.ts runs its real handler). Here the shell's real `sidebarCommand` meets an
    // Agent frame that answers as that handler does, as the SDK carries a handler's return (`commandResult` with `output`).
    const regs: { unregister(): void }[] = [];
    afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); });
    const agentFrame = (output: unknown) => {
      const asked: Record<string, unknown>[] = [];
      const win = {
        postMessage: (m: Record<string, unknown>) => {
          if (m.type !== "command") return;
          asked.push(m);
          queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output }, source: win as unknown as MessageEventSource, origin: "null" })));
        },
      } as unknown as Window;
      const r = registerFrame({ itemId: "a", appId: A, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
      regs.push(r);
      markReady(r.ctx);
      return asked;
    };
    const withAgentPane = () => {
      layout.value = { mode: 2, items: [v("b", B), v("a", A)] };
      focusedId.value = "b";
      hiddenFrames.value = [];
      vi.mocked(sidebarCommand).mockImplementation(realCommands.sidebarCommand);
    };

    it("says the chat is no longer in the Agent when the Agent answers that it has no such chat", async () => {
      labKin.value = true;
      withAgentPane();
      const asked = agentFrame({ opened: false });
      expect(await openFoundChat(TAB)).toBe(false);
      expect(asked.map((m) => [m.name, m.args])).toEqual([["sidebar.activate", { id: "c1" }]]);
      expect(politeText.value).toBe("Queues chat is no longer in the Agent, so nothing opened.");
      expect(toasts.value).toEqual([]);
      expect(hiddenFrames.value).toEqual([]);
    });

    it("says it opened when the Agent has the chat, from the menu's press too", async () => {
      labKin.value = true;
      withAgentPane();
      const asked = agentFrame({ opened: true });
      drawMenu(TAB);
      act(() => must(itemNamed("Open the chat that found it"), "item").click());
      for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
      expect(asked.map((m) => [m.name, m.args])).toEqual([["sidebar.activate", { id: "c1" }]]);
      expect(politeText.value).toBe("Opened Queues chat in the Agent.");
    });
  });
});

describe("Rooms · found file checked", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const T = 1_800_000_000_000;
  const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
  const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
  const OTHER_FILE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "ring.ts", parentId: "c1", lastActiveAt: T - 310, from: [{ rel: "found", id: "c1" }], actions: OPEN };
  const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
  /** The row as the Agent publishes it again once it found its file gone: still listed, no action. */
  const { actions: _gone, ...FILE_GONE } = FILE;

  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(env.root, host);
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    sidebarEntries.value = [CHAT, FILE, OTHER_FILE, PAGE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
    focusedId.value = "a";
    politeText.value = "";
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
    vi.mocked(sidebarQuery).mockReset();
    vi.mocked(sidebarQuery).mockResolvedValue({ done: true, gone: [FILE.id] });
  });
  afterEach(() => {
    act(() => { render(null, host); });
    host.remove();
    resetLabsForTest();
    __resetRoomsForTests("");
    resetFoundFilesChecked();
  });

  const frame = () => new Promise<void>((r) => { requestAnimationFrame(() => { r(); }); });
  const itemOf = (title: string) => must([...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
  const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
  const drawRooms = (onMenu = vi.fn()) => act(() => render(h(RoomsList, { onMenu }), env.root));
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
});

describe("Rooms · found file git moved", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const T = 1_800_000_000_000;
  const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
  const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
  /** The same row as the Agent publishes it once it followed git's rename: the same id and action, its new name. */
  const FILE_MOVED: SbEntry = { ...FILE, title: "ring.ts" };

  beforeEach(() => {
    apps.value = [app(A, "Agent"), app(N, "Notes"), app(E, "Editor")];
    sidebarEntries.value = [CHAT, FILE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
    focusedId.value = "a";
    politeText.value = "";
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true, title: "ring.ts" });
  });

  const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
  const itemOf = (title: string) => must([...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
  const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
  const roomWithChat = () => {
    act(() => { labKin.value = true; });
    saveAsRoom({ name: "Research" });
    act(() => render(h(RoomsList, { onMenu: vi.fn() }), env.root));
    act(() => { kinShown.value = keyOf(CHAT); });
  };
  const fileRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_FILE_PREFIX));

  describe("a found file git records as renamed", () => {
    it("says it opened under its new name when the Agent followed the rename on the press", async () => {
      roomWithChat();
      act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
      expect(await said()).toBe("Opened ring.ts in the Editor (renamed from queue.ts).");
    });

    it("is offered by its new name on the thread, in the row's menu and in the palette once the Agent publishes it again", async () => {
      roomWithChat();
      act(() => { sidebarEntries.value = [CHAT, FILE_MOVED]; });
      expect(fileBtnOf("ring.ts")).not.toBeNull();
      expect(foundFileMenu(FILE_MOVED)?.words).toBe("Open ring.ts in the Editor");
      expect(fileRows().map((c) => c.title)).toEqual(["Open ring.ts in the Editor"]);
      vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
      act(() => { must(fileBtnOf("ring.ts"), "file button").click(); });
      expect(await said()).toBe("Opened ring.ts in the Editor.");
    });

    it("keeps the usual words for an answer with no new name, the same name, or an odd one", async () => {
      act(() => { labKin.value = true; });
      for (const title of [undefined, "queue.ts", " queue.ts ", "", 7, "src/ring.ts", "a\u0007b", "x".repeat(121)]) {
        vi.mocked(sidebarCommand).mockResolvedValue({ done: true, title });
        politeText.value = "";
        expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBe("opened");
        expect(politeText.value, String(title)).toBe("Opened queue.ts in the Editor.");
      }
      // A gone answer never names a new name.
      vi.mocked(sidebarCommand).mockResolvedValue({ done: false, gone: true, title: "ring.ts" });
      expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBe("gone");
      expect(politeText.value).toBe("queue.ts is no longer in the workspace, so nothing opened.");
    });

    it("reads a new name only as a short plain name other than the one pressed", () => {
      expect(renamedTitle("ring.ts", "queue.ts")).toBe("ring.ts");
      expect(renamedTitle(" ring.ts ", "queue.ts")).toBe("ring.ts");
      expect(renamedTitle("queue.ts", "queue.ts")).toBeUndefined();
      expect(renamedTitle("lib/ring.ts", "queue.ts")).toBeUndefined();
      expect(renamedTitle("lib\\ring.ts", "queue.ts")).toBeUndefined();
      expect(renamedTitle("ring​.ts", "queue.ts")).toBeUndefined();
      expect(renamedTitle(null, "queue.ts")).toBeUndefined();
    });

    it("asks nothing and offers nothing with the lab off", async () => {
      expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBeNull();
      expect(foundFileMenu(FILE_MOVED)).toBeNull();
      expect(fileRows()).toEqual([]);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      expect(politeText.value).toBe("");
    });
  });
});

describe("Rooms · found file gone", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const T = 1_800_000_000_000;
  const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
  // The chat is in front of the Agent's pane ("a"), so the palette lists its files.
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
  const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
  const OTHER_FILE: SbEntry = { appId: A, id: "found:r1:f1", kind: "item", title: "ring.ts", parentId: "c1", lastActiveAt: T - 310, from: [{ rel: "found", id: "c1" }], actions: OPEN };
  /** The row as the Agent publishes it again once the press found its file gone: still listed, no action. */
  const { actions: _gone, ...FILE_GONE } = FILE;

  beforeEach(() => {
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    sidebarEntries.value = [CHAT, FILE, OTHER_FILE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
    focusedId.value = "a";
    politeText.value = "";
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false, gone: true });
  });

  const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
  const itemOf = (title: string) => must([...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
  const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
  const roomWithChat = () => {
    act(() => { labKin.value = true; });
    saveAsRoom({ name: "Research" });
    act(() => render(h(RoomsList, { onMenu: vi.fn() }), env.root));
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
});

describe("Rooms · found note", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const N = "dev.mini.notes";
  const E = "dev.mini.editor";
  const T = 1_800_000_000_000;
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

  let host: HTMLElement;
  let onMenu: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(env.root, host);
    apps.value = allApps();
    sidebarEntries.value = [CHAT, OTHER, PAGE, FILE, MADE_NOTE, LUNCH, NOTE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
    focusedId.value = "a";
    onMenu = vi.fn();
    vi.mocked(sidebarCommand).mockReset();
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
  });
  afterEach(() => { presenting.value = false;
    act(() => { render(null, host); });
    host.remove();
    resetLabsForTest();
    __resetRoomsForTests("");
  });

  const drawRooms = () => act(() => render(h(RoomsList, { onMenu }), env.root));
  const pullChat = () => act(() => { kinShown.value = keyOf(CHAT); });
  const itemOf = (title: string) => must([...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
  const noteBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-made-note") ?? null;
  /** The polite status line, once the press's answer and its microtask have run. */
  const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
  const roomWithChat = () => { act(() => { labKin.value = true; }); saveAsRoom({ name: "Research" }); drawRooms(); pullChat(); };

  const rowOf = (e: SbEntry) => must(env.root.querySelector<HTMLElement>(`[data-entry="${e.appId}\u001f${e.id}"]`), `row ${e.title}`);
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
      expect(env.root.querySelectorAll(".rm-kin-made-note")).toHaveLength(1);
      // The file keeps its own Editor button beside it.
      expect(env.root.querySelectorAll(".rm-kin-file")).toHaveLength(1);
      act(() => { kinShown.value = keyOf(MADE_NOTE); });
      expect(env.root.querySelector(".rm-kin-made-note")).toBeNull();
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
      const drawThread = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), env.root));
      drawThread();
      pullChat();
      expect(env.root.querySelector(".rm-kin-made-note")).toBeNull();
      act(() => { labKin.value = true; });
      drawThread();
      pullChat();
      const btn = must(env.root.querySelector<HTMLButtonElement>(".rm-kin-made-note"), "note button in Thread + Lens");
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
});

describe("Rooms · found page joins", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const A = "dev.mini.agent";
  const B = "dev.mini.browser";
  const T = 1_800_000_000_000;
  const URL_DQ = "https://example.com/queues/durable";
  const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 100 };
  const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
  const FROM_CHAT = { appId: A, id: "c1" };

  beforeEach(() => {
    vi.stubGlobal("open", vi.fn());
    apps.value = [app(A, "Agent"), app(B, "Browser")];
    sidebarEntries.value = [CHAT, PAGE];
    now.value = T;
    layout.value = { mode: 2, items: [v("a", A)] };
    focusedId.value = "a";
    vi.mocked(sidebarCommand).mockReset();
  });

  /** The params the Browser was opened with, newest last. */
  const browserParams = () => layout.value.items.filter((i) => i.appId === B).map((i) => i.params);
  const page = (e: SbEntry = PAGE) => ({ entry: e, private: false });

  describe("the chat a found page was found by", () => {
    it("is the live chat its found link names, ids only", () => {
      expect(pageFoundChatOf(PAGE)).toEqual(FROM_CHAT);
      expect(pageFoundChatOf({ ...PAGE, from: [{ rel: "found", id: "c1", appId: A }] })).toEqual(FROM_CHAT);
    });

    it("is none for a private, stand-in or missing chat, another app's row, another kind of link, or a private Agent", () => {
      expect(pageFoundChatOf(PAGE, [{ ...CHAT, private: true }, PAGE])).toBeNull();
      expect(pageFoundChatOf(PAGE, [{ ...CHAT, redacted: true }, PAGE])).toBeNull();
      expect(pageFoundChatOf(PAGE, [PAGE])).toBeNull();
      expect(pageFoundChatOf(PAGE, [{ ...CHAT, kind: "item" }, PAGE])).toBeNull();
      expect(pageFoundChatOf({ ...PAGE, from: [{ rel: "found", id: "c1", appId: B }] }, [CHAT, { ...CHAT, appId: B }])).toBeNull();
      expect(pageFoundChatOf({ ...PAGE, from: [{ rel: "made", id: "c1" }] })).toBeNull();
      expect(pageFoundChatOf({ ...PAGE, from: undefined })).toBeNull();
      apps.value = [app(A, "Agent", true), app(B, "Browser")];
      // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
      // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
      expect(pageFoundChatOf(PAGE)).toEqual({ appId: A, id: "c1" });
      presenting.value = true;
      expect(pageFoundChatOf(PAGE)).toBeNull();
      presenting.value = false;
    });
  });

  describe("a found page opened in Mini's Browser", () => {
    it("opens with its chat named as the row it came from, from the thread, the menu and the palette's press alike", () => {
      labKin.value = true;
      expect(openFoundPage(page(), "Durable queues")).toBe(true);
      expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
      layout.value = { mode: 2, items: [v("a", A)] };
      expect(must(foundPageMenu(PAGE), "menu").open()).toBe(true);
      expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
    });

    it("opens with the address alone for a chat that has gone, and not at all under a chat nobody may see", () => {
      labKin.value = true;
      sidebarEntries.value = [PAGE];
      expect(openFoundPage(page(), "Durable queues")).toBe(true);
      expect(browserParams()).toEqual([{ url: URL_DQ }]);
      // Round two hundred and fifty-five (state/kinMayShow.ts): a found row is offered only while the chat it sits under is drawn in
      // full too, so under a chat marked private, or a stand-in, the page is not offered and nothing opens (before, it opened with
      // the address alone).
      for (const rows of [[{ ...CHAT, private: true }, PAGE], [{ ...CHAT, redacted: true }, PAGE]]) {
        layout.value = { mode: 2, items: [v("a", A)] };
        sidebarEntries.value = rows;
        expect(openFoundPage(page(), "Durable queues")).toBe(false);
        expect(browserParams()).toEqual([]);
      }
    });

    it("names no chat to the system's browser or another browser app", () => {
      labKin.value = true;
      apps.value = [app(A, "Agent"), app(B, "Browser", false, false)];
      expect(openFoundPage(page(), "Durable queues")).toBe(true);
      expect(browserParams()).toEqual([]);
      expect(window.open).toHaveBeenCalledWith(URL_DQ, "_blank", "noopener,noreferrer");
    });

    it("keeps a tab that already shows the page as it was: it is brought forward, and nothing is opened", () => {
      labKin.value = true;
      const open: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Durable queues", url: URL_DQ, ownerInstance: "b", lastActiveAt: T };
      sidebarEntries.value = [CHAT, PAGE, open];
      expect(openFoundPage(page(), "Durable queues")).toBe(true);
      expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(open, "activate");
      expect(browserParams()).toEqual([]);
    });

    it("opens nothing and names nothing with the lab off", () => {
      expect(openFoundPage(page(), "Durable queues")).toBe(false);
      expect(foundPageMenu(PAGE)).toBeNull();
      expect(browserParams()).toEqual([]);
    });

    it("goes only to the Browser asked for: openUrl drops the row for anything else", () => {
      // No app asked for: whatever opens it gets the address alone (here the system's browser).
      expect(openUrl(URL_DQ, undefined, FROM_CHAT)).toBe(true);
      expect(browserParams()).toEqual([]);
      expect(window.open).toHaveBeenCalledWith(URL_DQ, "_blank", "noopener,noreferrer");
      // Asked for Mini's Browser: the row goes with it.
      expect(openUrl(URL_DQ, B, FROM_CHAT)).toBe(true);
      expect(browserParams().at(-1)).toEqual({ url: URL_DQ, kinFrom: FROM_CHAT });
    });
  });

  describe("the tab it opened, on the chat's pulled thread", () => {
    it("is listed under the chat as opened from it, beside the page the chat found", () => {
      const opened: SbEntry = { appId: B, id: "t9", kind: "tab", title: "Durable queues", url: URL_DQ, ownerInstance: "b", openedAt: T - 50, lastActiveAt: T - 50, from: [{ rel: "opened", id: "c1", appId: A }] };
      sidebarEntries.value = [CHAT, PAGE, opened];
      act(() => { labKin.value = true; });
      saveAsRoom({ name: "Research" });
      act(() => render(h(RoomsList, { onMenu: () => {} }), env.root));
      act(() => { kinShown.value = keyOf(CHAT); });
      const items = [...env.root.querySelectorAll<HTMLElement>(".rm-kin-item")];
      const tabItem = must(items.find((b) => (b.getAttribute("aria-label") ?? "").includes("opened from")), "the tab on the thread");
      expect(tabItem.querySelector(".t")?.textContent).toBe("Durable queues");
      expect(items.some((b) => (b.getAttribute("aria-label") ?? "").includes("found by"))).toBe(true);
    });
  });
});
