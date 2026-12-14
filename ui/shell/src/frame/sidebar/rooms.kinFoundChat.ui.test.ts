// @vitest-environment happy-dom
// Kin, round two hundred and fifty-two (frame/sidebar/kinFoundChat.ts `foundChatOf`, `openFoundChat`; rows.tsx `EntryMenu`;
// frame/roomsCommands.ts `kinChatTarget`, `rooms.kinChat`): a tab the Agent's run found, a note or file it made and a shell it
// started carry a link to their chat, but the link only showed ("Found by Queues chat"): reaching the chat meant pulling the
// row's thread and pressing the chat's line. Now the row's own menu offers "Open the chat that found it" right after Open, and
// the palette, with that row in front, "Open the chat that found this tab"; the press opens the chat as a press on its row
// does. Never for the Agent's own rows, the chat itself, a private or stand-in row on either side, a chat no longer listed,
// without the Agent, and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, hiddenFrames, layout, paletteOpen, toasts, winW } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { paletteCommands, runCommand } from "../commands";
import { kinChatTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { foundChatOf, foundChatWords, openFoundChat } from "./kinFoundChat";
import { EntryMenu } from "./rows";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
const realCommands = await vi.importActual<typeof import("./commands")>("./commands");
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const TM = "dev.mini.terminal";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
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
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor"), app(TM, "Terminal")];
  sidebarEntries.value = [CHAT, OTHER, TAB, NOTE, FILE, SHELL, PAGE, PLAIN];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
  focusedId.value = "b";
  toasts.value = [];
  paletteOpen.value = false;
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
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
