// @vitest-environment happy-dom
// Kin, round two hundred and ninety-seven: what round two hundred and ninety-four's keyboard and screen-reader pass left.
//   - The pulled thread's head buttons "Stack 3 tabs" and "Open 3 side by side" are named starting with the words they show
//     (WCAG 2.5.3 Label in Name), so a person who speaks those words presses them; the rest of the name says what they gather
//     or which three they open, and the tooltip says the same phrase. The palette's rows for the same acts start the same way.
//   - A cited page's button is named as its tooltip reads, its site included.
//   - A second Reopen pressed while one is under way leaves the keyboard on its button, which stays; a press whose button goes
//     still moves the keyboard to its line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { sideBySideLabel, sideBySideTitle, sideBySideWords } from "../../state/kinThree";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { ROOMS_PALETTE_COMMANDS, kinBesideTitle, kinStackTarget } from "../roomsCommands";
import { sidebarCommand, sidebarQuery } from "./commands";
import { kinKept, kinNotKept } from "./kinReopen";
import { kinStackTitle, kinStackWords, stackLabel } from "./kinStack";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = "dev.mini.terminal";
const NOW = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ownerInstance: "b", ...extra });

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  folded.value = new Set();
  toasts.value = [];
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  kinNotKept.value = new Set();
  kinKept.value = null;
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));
const pull = (e: SbEntry) => act(() => { kinShown.value = keyOf(e); });
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
/** One animation frame, inside act: the thread moves the keyboard a frame after a press. */
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
/** Every button on the pulled thread whose words are drawn: its name must start with them (WCAG 2.5.3). */
const wordedButtons = () => [...must(root.querySelector(".rm-kin"), "thread").querySelectorAll<HTMLButtonElement>("button")].filter((b) => (b.textContent ?? "").trim() && !b.classList.contains("rm-kin-item"));

describe("Stack N tabs: named by the words it shows", () => {
  const ROWS: SbEntry[] = [
    tab("t1", { title: "Ring buffers", lastActiveAt: 5 }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], state: { active: true }, lastActiveAt: 4 }),
    tab("t3", { title: "Backpressure", from: [{ rel: "opened", id: "t2" }], lastActiveAt: 3 }),
  ];
  beforeEach(() => {
    apps.value = [app(B, "Browser")];
    sidebarEntries.value = ROWS;
    layout.value = { mode: 1, items: [v("b", B)] };
    focusedId.value = "b";
  });

  it("starts its name with its visible words, reads the same as its tooltip, and the palette row starts the same way", () => {
    draw();
    pull(must(ROWS[1]));
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-stack"), "stack button");
    const shown = (btn.textContent ?? "").trim();
    const name = must(btn.getAttribute("aria-label"));
    expect(shown).toBe("Stack 3 tabs");
    expect(name).toBe("Stack 3 tabs from this thread");
    expect(name.startsWith(shown)).toBe(true);
    expect(btn.title).toBe(name);
    // The palette's row for the same act, for the same row in front, is the same phrase.
    const target = must(kinStackTarget(), "stack target");
    const row = must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinStack"), "palette row");
    expect(row.title).toBe(kinStackTitle(target));
    expect(row.title).toBe(name);
    for (const b of wordedButtons()) expect(must(b.getAttribute("aria-label")).startsWith((b.textContent ?? "").trim())).toBe(true);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("says where notes and chats go after the words it shows, never the old wording", () => {
    const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes" };
    const chat: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat" };
    const tabs = [must(ROWS[0]), must(ROWS[1]), must(ROWS[2])];
    const plan = { anchor: must(ROWS[0]), tabs, left: 0, beside: [note, chat] };
    const words = kinStackWords(plan);
    expect(words.startsWith(stackLabel(plan))).toBe(true);
    expect(words).toBe("Stack 3 tabs, a note and a chat from this thread: the tabs in one stack, with a note and a chat beside them");
    expect(words).not.toContain("Make a stack");
    expect(kinStackWords({ anchor: must(ROWS[0]), tabs, left: 0 })).toBe("Stack 3 tabs from this thread");
  });

  it("offers nothing with the lab off", () => {
    labKin.value = false;
    draw();
    pull(must(ROWS[1]));
    expect(root.querySelector(".rm-kin")).toBeNull();
    expect(kinStackTarget()).toBeNull();
  });
});

describe("Open 3 side by side: named by the words it shows", () => {
  // An Agent run in "Ring buffers chat" made "Queue notes", and "zsh" was started from the chat's folder.
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
  const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
  const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
  beforeEach(() => {
    apps.value = [app(B, "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
    sidebarEntries.value = [CHAT, NOTE, PTY];
    layout.value = { mode: 2, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };
    focusedId.value = "a";
  });

  it("starts its name with its visible words, then names the three; its tooltip starts with that name", () => {
    saveAsRoom({ name: "Research" });
    draw();
    pull(CHAT);
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-three"), "three button");
    const shown = (btn.textContent ?? "").trim();
    const name = must(btn.getAttribute("aria-label"));
    expect(shown).toBe(sideBySideLabel(3));
    expect(name).toBe("Open 3 side by side from this thread: Ring buffers chat, zsh and Queue notes");
    expect(name.startsWith(shown)).toBe(true);
    expect(btn.title.startsWith(name)).toBe(true);
    // The palette's row for that act starts with the same words, from the same place.
    const rows = [CHAT, PTY, NOTE];
    expect(kinBesideTitle({ kind: "three", rows })).toBe(sideBySideTitle(3));
    expect(name).toBe(sideBySideWords(rows));
    expect(name.startsWith(kinBesideTitle({ kind: "three", rows }))).toBe(true);
    for (const b of wordedButtons()) expect(must(b.getAttribute("aria-label")).startsWith((b.textContent ?? "").trim())).toBe(true);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

describe("a cited page's button: named as its tooltip reads", () => {
  const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: NOW - 100 };
  const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://www.example.com/queues/durable", parentId: "c1", lastActiveAt: NOW - 200, from: [{ rel: "found", id: "c1" }] };
  beforeEach(() => {
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [CHAT, PAGE];
    now.value = NOW;
    layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
    focusedId.value = "a";
  });

  it("says its site in its name as its tooltip does, and every icon button on the line is named exactly by its tooltip", () => {
    saveAsRoom({ name: "Research" });
    draw();
    pull(CHAT);
    const btn = must(root.querySelector<HTMLButtonElement>(".rm-kin-page"), "page button");
    expect(btn.title).toBe("Open Durable queues in the Browser (example.com)");
    expect(btn.getAttribute("aria-label")).toBe(btn.title);
    for (const b of root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")) expect(b.getAttribute("aria-label")).toBe(b.title);
  });
});

describe("a second Reopen while one is under way keeps the keyboard where it is", () => {
  // A note citing two tabs that are both closed now: its thread has two closed Browser tabs, each with Reopen.
  const ROWS: SbEntry[] = [tab("t2", { title: "Durable queues", state: { active: true }, lastActiveAt: 4 })];
  const note: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 9, from: [{ rel: "cites", id: "t0", appId: B }, { rel: "cites", id: "t1", appId: B }] };
  const reopenBtns = () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-reopen")];
  const itemOf = (btn: Element) => must(btn.closest("li")?.querySelector<HTMLElement>(".rm-kin-item"), "item");
  const pressBtn = (btn: HTMLButtonElement) => act(() => { btn.focus(); btn.click(); });
  beforeEach(() => {
    apps.value = [app(B, "Browser"), app(N, "Notes")];
    sidebarEntries.value = [...ROWS, note];
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    focusedId.value = "b";
    saveAsRoom({ name: "Research" });
    vi.mocked(sidebarQuery).mockResolvedValue({ ok: true, kept: ["t0", "t1"] });
  });

  it("leaves the keyboard on the second Reopen, which stays, and the first one's answer does not take it away", async () => {
    let done: (v: unknown) => void = () => {};
    vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    draw();
    pull(note);
    await flush();
    const [first, second] = reopenBtns();
    pressBtn(must(first, "first reopen"));
    pressBtn(must(second, "second reopen"));
    await flush();
    await frame();
    expect(politeText.value.startsWith("Still reopening")).toBe(true);
    expect(reopenBtns()).toContain(second);
    expect(document.activeElement).toBe(second);
    // Only the first press asked the Browser.
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);

    // The first one is reopened: its own move waits for its button, and the keyboard was moved away from it, so it stays.
    done({ ok: true, ids: ["t0"], undo: "kin:reclose:1" });
    await flush();
    await frame();
    expect(document.activeElement).toBe(second);
  });

  it("the same press pressed again while it is under way keeps the keyboard on it; a refusal that takes it away moves it to its line", async () => {
    let done: (v: unknown) => void = () => {};
    vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    draw();
    pull(note);
    await flush();
    const btn = must(reopenBtns()[0], "reopen");
    const item = itemOf(btn);
    pressBtn(btn);
    pressBtn(btn);
    await flush();
    await frame();
    expect(btn.isConnected).toBe(true);
    expect(document.activeElement).toBe(btn);

    // The Browser no longer keeps it: the button goes, and the keyboard goes to its line, not the page.
    done(null);
    await flush();
    await frame();
    expect(btn.isConnected).toBe(false);
    expect(document.activeElement).toBe(item);
  });
});
