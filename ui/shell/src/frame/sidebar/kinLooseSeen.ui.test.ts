// @vitest-environment happy-dom
// Kin, round one hundred and eighty-nine: a set of loose tabs whose thread starts at a row that has gone (a tab closed a
// minute ago, a shell that ended) is named by the title that row had when the sidebar last showed it (round one hundred and
// eighty-six's `kinSeenNames`): on the loose tray's line, its Stack and Not now words, the palette's row and the Rooms
// hallway. Before, it read "2 tabs from one thread". A row never seen still reads so; a private row is never named; nothing
// named while someone else may be looking; Tidy's prompt and the stack's action still carry tab ids only. With Kin off: nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { presenting } from "../../state/audience";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinSeen } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { kinLoosePaletteCommands } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { kinTidyHint, looseNotNow } from "./kinLoose";
import { RoomsList } from "./Rooms";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const TERM = "dev.mini.terminal";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
let at = 0;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => {
  at += 1;
  return { appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 90_000 + at, lastActiveAt: T - 10_000 + at, ownerInstance: "b", ...extra };
};
const from = (id: string, appId?: string) => ({ from: [{ rel: "opened" as const, id, ...(appId ? { appId } : {}) }] });
const RING = tab("r1", { title: "Ring buffers" });
const KIDS = [tab("r2", { title: "Durable queues", ...from("r1") }), tab("r3", { title: "Back pressure", ...from("r1") })];
const LUNCH = tab("l1", { title: "Lunch menu" });
const SHELL: SbEntry = { appId: TERM, id: "s1", kind: "item", title: "zsh · mini", ownerInstance: "t" };
const FROM_SHELL = [tab("x1", { title: "Docs", ...from("s1", TERM) }), tab("x2", { title: "Issue 42", ...from("s1", TERM) })];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app(TERM, "Terminal"), app("editor", "Editor")];
  sidebarEntries.value = [];
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  // The editor in front: no "Stack N tabs from this thread" for the tab in front.
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "e";
  toasts.value = [];
  presenting.value = false;
  looseNotNow.value = new Set();
  resetLabsForTest();
  __resetRoomsForTests("");
  setSidebarLayout("thread", "window");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); presenting.value = false; resetLabsForTest(); __resetRoomsForTests(""); });

const drawTray = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
const drawHall = () => act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));
/** The sidebar shows `rows` (the apps publishing them), as one change. */
const show = (rows: SbEntry[]) => act(() => { sidebarEntries.value = rows; });
const lines = () => [...root.querySelectorAll<HTMLElement>(".kin-loose > li")];
const words = () => lines().map((li) => li.querySelector(".t")?.textContent);
const titles = () => kinLoosePaletteCommands().map((r) => r.title);

describe("a loose set whose thread starts at a row that has gone, Kin on", () => {
  beforeEach(() => { labKin.value = true; });

  it("is named by the closed tab's last title on the tray's line, its buttons and the palette", () => {
    show([RING, ...KIDS, LUNCH]);
    drawTray();
    expect(words()).toEqual(["3 tabs from the Ring buffers thread"]);
    show([...KIDS, LUNCH]); // Ring buffers is closed; its two tabs still name it as their opener.
    expect(words()).toEqual(["2 tabs from the Ring buffers thread"]);
    const li = must(lines()[0], "line");
    expect(li.querySelector(".t")?.getAttribute("aria-label")).toBe("2 tabs from the Ring buffers thread: Durable queues, Back pressure. Show the thread");
    expect(li.querySelector(".kin-loose-stack")?.getAttribute("aria-label")).toBe("Group 2 tabs from the Ring buffers thread");
    expect(li.querySelector(".kin-loose-not")?.getAttribute("aria-label")).toBe("Not now, keep 2 tabs from the Ring buffers thread ungrouped");
    expect(titles()).toEqual(["Group 2 tabs from the Ring buffers thread"]);
  });

  it("is named by an ended shell's title, and in the Rooms hallway too", () => {
    show([SHELL, ...FROM_SHELL, LUNCH]);
    setSidebarLayout("rooms", "window");
    drawHall();
    expect(words()).toEqual(["2 tabs from the zsh · mini thread"]);
    show([...FROM_SHELL, LUNCH]); // The session ended: no row, and no room kept a copy.
    expect(words()).toEqual(["2 tabs from the zsh · mini thread"]);
    expect(titles()).toEqual(["Group 2 tabs from the zsh · mini thread"]);
  });

  it("reads \"from one thread\" for a row the sidebar never showed, as before", () => {
    show([...KIDS, LUNCH]);
    drawTray();
    expect(words()).toEqual(["2 tabs from one thread"]);
    expect(titles()).toEqual(["Group 2 tabs from one thread"]);
  });

  it("never names a row of an app whose rows are private", () => {
    apps.value = [app(B, "Browser"), app(TERM, "Terminal", true), app("editor", "Editor")];
    show([SHELL, ...FROM_SHELL, LUNCH]);
    drawTray();
    show([...FROM_SHELL, LUNCH]);
    expect(words()).toEqual(["2 tabs from one thread"]);
    expect(titles()).toEqual(["Group 2 tabs from one thread"]);
    expect([...kinSeen.value.values()]).not.toContain("zsh · mini");
  });

  it("uses no noted name while Presenting, and names it again after", () => {
    show([RING, ...KIDS, LUNCH]);
    drawTray();
    show([...KIDS, LUNCH]);
    act(() => { presenting.value = true; });
    expect(words()).toEqual(["2 tabs from one thread"]);
    expect(titles()).toEqual(["Group 2 tabs from one thread"]);
    act(() => { presenting.value = false; });
    expect(words()).toEqual(["2 tabs from the Ring buffers thread"]);
  });

  it("keeps the name off Tidy's prompt and off the stack's action, which carry tab ids only", async () => {
    show([RING, ...KIDS, LUNCH]);
    drawTray();
    show([...KIDS, LUNCH]);
    expect(kinTidyHint([...KIDS, LUNCH]).join("\n")).not.toContain("Ring buffers");
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g1", ids: ["r2", "r3"] });
    act(() => must(lines()[0], "line").querySelector<HTMLButtonElement>(".kin-loose-stack")?.click());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const call = must(vi.mocked(sidebarCommand).mock.calls[0], "group call");
    expect(JSON.stringify(call)).not.toContain("Ring buffers");
    expect(toasts.value.map((t) => t.text).join(" ")).not.toContain("Ring buffers");
  });
});

describe("Kin off", () => {
  it("offers no line and no palette row, and notes nothing", () => {
    show([RING, ...KIDS, LUNCH]);
    drawTray();
    show([...KIDS, LUNCH]);
    expect(lines()).toEqual([]);
    expect(titles()).toEqual([]);
    expect(kinSeen.value.size).toBe(0);
  });
});
