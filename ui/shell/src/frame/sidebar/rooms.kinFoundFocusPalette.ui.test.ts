// @vitest-environment happy-dom
// Kin, round two hundred and twenty-two (frame/sidebar/kinFoundFocus.ts `holdFoundFocus`, `heldFoundRow`, `releaseFoundFocus`;
// frame/roomsCommands.ts `kinFocusName` and the targets' `withHeld`; frame/Palette.tsx "From the sidebar"): the palette listed a
// found row's open action only for the chat in front of the focused pane, so ⌘K pressed with the keyboard on "queue.ts" in the
// sidebar knew nothing of it. Now the palette notes the found row the sidebar's focus is on as it opens, lists its open action
// whatever chat is in front, and with nothing typed leads with it. Never another row, a private or stand-in row, a private
// Agent, a file without the Editor, and nothing read or kept with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { openUrl } from "../../state/openUrl";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { Palette } from "../Palette";
import { KIN_FILE_PREFIX, KIN_NOTE_PREFIX, KIN_PAGE_PREFIX, kinFileName, kinFocusName, kinNoteName, kinPageName } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_OPEN_FILE } from "./kinFoundFile";
import { KIN_OPEN_NOTE } from "./kinFoundNote";
import { KIN_FOCUS_GROUP_KEY, foundKindOf, heldFoundRow, holdFoundFocus, releaseFoundFocus } from "./kinFoundFocus";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const allApps = () => [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
const FILE_OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
const NOTE_OPEN = [{ id: KIN_OPEN_NOTE, label: "Open in Notes" }];
// Two chats; the Lunch chat is in front of the Agent's pane ("a"), and the found rows below belong to the Queues chat.
const QUEUES: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", lastActiveAt: T - 150 };
const LUNCH: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Lunch chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: FILE_OPEN };
const NOTE: SbEntry = { appId: A, id: "found:r1:u0", kind: "item", title: "Weekly review", parentId: "c1", lastActiveAt: T - 320, from: [{ rel: "found", id: "c1" }], actions: NOTE_OPEN };
const MENU: SbEntry = { appId: A, id: "found:r2:f0", kind: "item", title: "menu.csv", parentId: "c2", lastActiveAt: T - 250, from: [{ rel: "made", id: "c2" }], actions: FILE_OPEN };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Queues", url: "https://example.org/", lastActiveAt: T - 400 };
const SECRET: SbEntry = { ...FILE, id: "found:r1:f1", title: "secret.ts", private: true };
const STAND_IN: SbEntry = { ...PAGE, id: "found:r1:p1", title: "Hidden", redacted: true };

const rowEls: HTMLElement[] = [];
/** A sidebar row for `e`, as rows.tsx draws it, with the keyboard on its main button. */
function focusRow(e: SbEntry): HTMLElement {
  const row = document.createElement("div");
  row.className = "sb-item";
  row.dataset.entry = keyOf(e);
  const btn = document.createElement("button");
  btn.className = "sb-r";
  btn.textContent = String(e.title);
  row.appendChild(btn);
  document.body.appendChild(row);
  rowEls.push(row);
  btn.focus();
  return btn;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = allApps();
  sidebarEntries.value = [QUEUES, LUNCH, PAGE, FILE, NOTE, MENU, TAB, SECRET, STAND_IN];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  paletteOpen.value = false;
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  releaseFoundFocus();
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false;
  releaseFoundFocus();
  for (const el of rowEls.splice(0)) el.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const rowsOf = (prefix: string) => paletteCommands().filter((c) => c.name.startsWith(prefix));
/** The polite status line, once the press's answer and its microtask have run. */
const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };

describe("the found row the sidebar's focus is on as the palette opens", () => {
  it("keeps a cited page of a chat not in front, lists its open action first and opens it on the person's press", async () => {
    labKin.value = true;
    // Before: the chat in front (Lunch) cited nothing, so the palette offered no page.
    expect(rowsOf(KIN_PAGE_PREFIX)).toEqual([]);
    holdFoundFocus(focusRow(PAGE));
    expect(heldFoundRow()).toEqual(PAGE);
    const rows = rowsOf(KIN_PAGE_PREFIX);
    expect(rows.map((c) => [c.title, c.sub])).toEqual([["Open Durable queues in the Browser", "A page its chat cited, on example.com"]]);
    expect(rows[0]?.available()).toBe(true);
    expect(kinFocusName()).toBe(kinPageName(PAGE));
    paletteOpen.value = true;
    expect(runCommand(kinPageName(PAGE))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith("https://example.com/queues", B, { appId: A, id: "c1" }); // its own chat, not the one in front (round 225)
    expect(await said()).toBe("Opened Durable queues in the Browser.");
  });

  it("keeps a file the run made, first among the files of the chat in front, and asks the Agent to open it", async () => {
    labKin.value = true;
    holdFoundFocus(focusRow(FILE));
    expect(rowsOf(KIN_FILE_PREFIX).map((c) => [c.title, c.sub])).toEqual([
      ["Open queue.ts in the Editor", "A file its chat made"],
      ["Open menu.csv in the Editor", "A file this chat made"],
    ]);
    expect(kinFocusName()).toBe(kinFileName(FILE));
    expect(runCommand(kinFileName(FILE))).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(await said()).toBe("Opened queue.ts in the Editor.");
  });

  it("keeps a note the run changed, and asks the Agent to open it in Notes", async () => {
    labKin.value = true;
    holdFoundFocus(focusRow(NOTE));
    expect(rowsOf(KIN_NOTE_PREFIX).map((c) => [c.title, c.sub])).toEqual([["Open Weekly review in Notes", "A note its chat changed"]]);
    expect(kinFocusName()).toBe(kinNoteName(NOTE));
    expect(runCommand(kinNoteName(NOTE))).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(NOTE, "action", { action: KIN_OPEN_NOTE });
    expect(await said()).toBe("Opened Weekly review in Notes.");
  });

  it("lists a row of the chat in front once, first, still as this chat's", () => {
    labKin.value = true;
    focusedId.value = "a";
    sidebarEntries.value = [QUEUES, LUNCH, PAGE, FILE, NOTE, MENU, { ...MENU, id: "found:r2:f1", title: "drinks.csv" }];
    holdFoundFocus(focusRow({ ...MENU, id: "found:r2:f1" }));
    expect(rowsOf(KIN_FILE_PREFIX).map((c) => [c.title, c.sub])).toEqual([
      ["Open drinks.csv in the Editor", "A file this chat made"],
      ["Open menu.csv in the Editor", "A file this chat made"],
    ]);
  });

  it("keeps nothing for another row: the chat, a tab, a thread's line or a field", () => {
    labKin.value = true;
    for (const e of [QUEUES, LUNCH, TAB]) {
      holdFoundFocus(focusRow(e));
      expect(heldFoundRow()).toBeNull();
      expect(kinFocusName()).toBeNull();
    }
    const line = document.createElement("button");
    line.className = "rm-kin-item";
    document.body.appendChild(line); rowEls.push(line);
    holdFoundFocus(line);
    expect(heldFoundRow()).toBeNull();
    holdFoundFocus(null);
    expect(heldFoundRow()).toBeNull();
    expect(rowsOf(KIN_PAGE_PREFIX)).toEqual([]);
    expect(rowsOf(KIN_FILE_PREFIX).map((c) => c.title)).toEqual(["Open menu.csv in the Editor"]);
  });

  it("keeps nothing for a private row, a stand-in or a private Agent, and never lists them", () => {
    labKin.value = true;
    for (const e of [SECRET, STAND_IN]) {
      expect(foundKindOf(e)).toBeNull();
      holdFoundFocus(focusRow(e));
      expect(heldFoundRow()).toBeNull();
    }
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes"), app(E, "Editor")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    presenting.value = true;
    holdFoundFocus(focusRow(FILE));
    expect(heldFoundRow()).toBeNull();
    expect(paletteCommands().some((c) => /secret|Hidden|queue\.ts/.test(c.title))).toBe(false);
    presenting.value = false;
    expect(paletteCommands().some((c) => /secret|Hidden/.test(c.title))).toBe(false);
  });

  it("keeps no file without the Editor, and a held row leaves once its menu would no longer offer it", () => {
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
    holdFoundFocus(focusRow(FILE));
    expect(heldFoundRow()).toBeNull();
    apps.value = allApps();
    holdFoundFocus(focusRow(FILE));
    expect(kinFocusName()).toBe(kinFileName(FILE));
    apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes"), app(E, "Editor", false, false)];
    expect(heldFoundRow()).toBeNull();
    expect(kinFocusName()).toBeNull();
  });

  it("finds nothing once the row has gone, and a press then opens nothing", () => {
    labKin.value = true;
    holdFoundFocus(focusRow(PAGE));
    sidebarEntries.value = [QUEUES, LUNCH, FILE];
    expect(heldFoundRow()).toBeNull();
    expect(rowsOf(KIN_PAGE_PREFIX)).toEqual([]);
    expect(runCommand(kinPageName(PAGE))).toBe(false);
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
  });

  it("keeps nothing once released", () => {
    labKin.value = true;
    holdFoundFocus(focusRow(PAGE));
    releaseFoundFocus();
    expect(heldFoundRow()).toBeNull();
    expect(kinFocusName()).toBeNull();
  });

  it("reads nothing with the lab off, and turning the lab on later finds nothing held", () => {
    const btn = focusRow(PAGE);
    const closest = vi.spyOn(btn, "closest");
    holdFoundFocus(btn);
    expect(closest).not.toHaveBeenCalled();
    expect(heldFoundRow()).toBeNull();
    expect(kinFocusName()).toBeNull();
    expect(rowsOf(KIN_PAGE_PREFIX)).toEqual([]);
    expect(runCommand(kinPageName(PAGE))).toBe(false);
    labKin.value = true;
    expect(heldFoundRow()).toBeNull();
  });
});

describe("the palette opened from a found row", () => {
  let root: HTMLElement;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const items = () => [...root.querySelectorAll<HTMLElement>(".pal-item")];
  const type = async (text: string) => {
    const input = root.querySelector<HTMLInputElement>(".pal-head input");
    if (!input) throw new Error("missing the palette field");
    act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    root = document.createElement("div"); document.body.appendChild(root);
  });
  afterEach(() => {
    act(() => render(null, root)); root.remove();
    paletteOpen.value = false;
    vi.unstubAllGlobals();
  });

  it("leads with the row's open action under \"From the sidebar\", listed once, and forgets the row as it closes", async () => {
    labKin.value = true;
    focusRow(FILE);
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), root)); await flush();
    const group = root.querySelector<HTMLElement>(`[data-group="${KIN_FOCUS_GROUP_KEY}"]`);
    expect(group?.getAttribute("aria-label")).toBe("From the sidebar");
    const first = items()[0];
    expect(first?.textContent).toContain("Open queue.ts in the Editor");
    expect(first?.getAttribute("aria-selected")).toBe("true");
    expect(items().filter((r) => r.textContent?.includes("Open queue.ts in the Editor"))).toHaveLength(1);
    // Typing ranks it with the rest, under no group of its own.
    await type("queue");
    expect(root.querySelector(`[data-group="${KIN_FOCUS_GROUP_KEY}"]`)).toBeNull();
    expect(items().some((r) => r.textContent?.includes("Open queue.ts in the Editor"))).toBe(true);
    act(() => render(null, root)); await flush();
    expect(heldFoundRow()).toBeNull();
  });

  it("leads with nothing new with the lab off, or from a row that is not a found one", async () => {
    focusRow(FILE);
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(`[data-group="${KIN_FOCUS_GROUP_KEY}"]`)).toBeNull();
    expect(items().some((r) => r.textContent?.includes("queue.ts"))).toBe(false);
    act(() => render(null, root)); await flush();
    labKin.value = true;
    focusRow(QUEUES);
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(`[data-group="${KIN_FOCUS_GROUP_KEY}"]`)).toBeNull();
  });
});
