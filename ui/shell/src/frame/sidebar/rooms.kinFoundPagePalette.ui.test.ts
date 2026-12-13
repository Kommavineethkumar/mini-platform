// @vitest-environment happy-dom
// Kin, round one hundred and ninety-eight (frame/roomsCommands.ts `kinPagePaletteCommands`, `runKinPageCommand`;
// frame/sidebar/kinFoundPage.ts `foundPagesOf`): a page an Agent run cited opened from its chat's pulled thread (round one
// hundred and ninety-two) or its own row's menu (round one hundred and ninety-five), but never from the palette. Now, with the
// chat in front, the palette lists "Open … in the Browser" for each page it cited, with the same press: the tab that shows the
// page brought forward, or the page opened. Never for a file the run made, another chat's page, a private or stand-in row or
// chat, and nothing with the lab off.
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
import { KIN_PAGE_PREFIX, kinPageName, kinPagePaletteCommands, runKinPageCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { KIN_PAGES_PALETTE_MAX, foundPagesOf } from "./kinFoundPage";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../../state/openUrl", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../state/openUrl")>()), openUrl: vi.fn(() => true) }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = 1_800_000_000_000;
const URL_DQ = "https://www.example.com/queues/durable";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string, privateRows = false) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: privateRows ? [{ id: "shell.sidebar", privacy: "private" }] : [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// The chat is in front of the Agent's pane ("a").
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const OTHER: SbEntry = { appId: A, id: "c2", kind: "chat", title: "Lunch chat", lastActiveAt: T - 150 };
const PAGE: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: URL_DQ, parentId: "c1", lastActiveAt: T - 200, from: [{ rel: "found", id: "c1" }] };
const PAGE2: SbEntry = { appId: A, id: "found:r1:p1", kind: "item", title: "Back pressure", url: "https://docs.example.org/back-pressure", parentId: "c1", lastActiveAt: T - 210, from: [{ rel: "found", id: "c1" }] };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }] };
const LUNCH: SbEntry = { appId: A, id: "found:r2:p0", kind: "item", title: "Noodle bar", url: "https://noodles.example/menu", parentId: "c2", lastActiveAt: T - 250, from: [{ rel: "found", id: "c2" }] };
const NOTE: SbEntry = { appId: N, id: "n_1", kind: "item", title: "Queue plan", url: "https://example.com/plan", ownerInstance: "n", state: { active: true }, lastActiveAt: T - 400, from: [{ rel: "found", id: "c1", appId: A }] };
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 60_000, ownerInstance: "b", ...extra });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
  sidebarEntries.value = [CHAT, OTHER, PAGE, PAGE2, FILE, LUNCH, NOTE];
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
  vi.mocked(openUrl).mockClear();
});
afterEach(() => { presenting.value = false; resetLabsForTest(); __resetRoomsForTests(""); });

const pageRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_PAGE_PREFIX));
const said = async () => { await Promise.resolve(); return politeText.value; };

describe("a page the chat in front cited, from the palette", () => {
  it("lists one row per page the chat cited, in the sidebar's order, with its site, and none for a made file or another chat's page", () => {
    labKin.value = true;
    const rows = pageRows();
    expect(rows.map((c) => c.title)).toEqual(["Open Durable queues in the Browser", "Open Back pressure in the Browser"]);
    expect(rows.map((c) => c.sub)).toEqual(["A page this chat cited, on example.com", "A page this chat cited, on docs.example.org"]);
    expect(rows.map((c) => c.name)).toEqual([kinPageName(PAGE), kinPageName(PAGE2)]);
    expect(rows.every((c) => c.available())).toBe(true);
    // Found by search: by the page's own words and its site.
    expect(rows[0]?.keywords).toEqual(expect.arrayContaining(["durable", "queues", "example.com", "cited"]));
    expect(rows.some((c) => c.title.includes("queue.ts") || c.title.includes("Noodle"))).toBe(false);
  });

  it("opens the page in the Browser on the person's press, closes the palette and says so", async () => {
    labKin.value = true;
    paletteOpen.value = true;
    expect(runCommand(kinPageName(PAGE))).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(URL_DQ, B, { appId: A, id: "c1" }); // the chat it was found by (round 225)
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(await said()).toBe("Opened Durable queues in the Browser.");
  });

  it("brings forward the newest open tab that shows the page, never a private one or a stand-in", async () => {
    const shown = tab("t2", { url: "https://example.com/queues/durable/", lastActiveAt: T - 5000 });
    sidebarEntries.value = [...sidebarEntries.value, tab("t1", { url: URL_DQ, lastActiveAt: T - 9000 }), shown,
      tab("t3", { url: URL_DQ, private: true, lastActiveAt: T }), tab("t4", { url: URL_DQ, redacted: true, lastActiveAt: T })];
    labKin.value = true;
    expect(runCommand(kinPageName(PAGE))).toBe(true);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(shown, "activate");
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
    expect(await said()).toBe("Durable queues is already open, so Mini showed its tab.");
  });

  it("works in any sidebar layout, as the row's own menu does", () => {
    labKin.value = true;
    for (const l of ["rooms", "browser", "stacks"] as const) {
      setSidebarLayout(l, "window");
      expect(pageRows().length).toBe(2);
    }
  });

  it("offers nothing with the lab off, and a press then opens nothing", () => {
    expect(pageRows()).toEqual([]);
    expect(kinPagePaletteCommands()).toEqual([]);
    expect(runKinPageCommand(kinPageName(PAGE))).toBe(false);
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
  });

  it("offers nothing when something else is in front, even a row with a found link to the chat", () => {
    labKin.value = true;
    focusedId.value = "n";
    expect(pageRows()).toEqual([]);
    expect(foundPagesOf(NOTE, sidebarEntries.value)).toEqual([]);
    expect(foundPagesOf(PAGE, sidebarEntries.value)).toEqual([]);
  });

  it("offers nothing for a private chat, a stand-in, a private Agent, and leaves out a private or stand-in page", () => {
    labKin.value = true;
    expect(foundPagesOf({ ...CHAT, private: true }, sidebarEntries.value)).toEqual([]);
    expect(foundPagesOf({ ...CHAT, redacted: true }, sidebarEntries.value)).toEqual([]);
    sidebarEntries.value = [CHAT, { ...PAGE, private: true }, { ...PAGE2, redacted: true }, FILE];
    expect(pageRows()).toEqual([]);
    sidebarEntries.value = [CHAT, PAGE, PAGE2];
    expect(pageRows().length).toBe(2);
    apps.value = [app(A, "Agent", true), app(B, "Browser"), app(N, "Notes")];
    // Round two hundred and fifty-five: the app's declaration alone no longer hides a row the sidebar draws in full (state/kinMayShow.ts);
    // while Presenting, when the sidebar shows it as a stand-in, nothing is offered.
    expect(pageRows().length).toBe(2);
    presenting.value = true;
    expect(pageRows()).toEqual([]);
    presenting.value = false;
  });

  it("leaves out a tab the run found and an address that is not a web page", () => {
    labKin.value = true;
    sidebarEntries.value = [CHAT, tab("t9", { url: URL_DQ, from: [{ rel: "found", id: "c1", appId: A }] }),
      { ...PAGE, url: "javascript:alert(1)" }, { ...PAGE2, url: undefined }];
    expect(pageRows()).toEqual([]);
  });

  it("lists at most three", () => {
    labKin.value = true;
    const more = [0, 1, 2, 3, 4].map((i): SbEntry => ({ ...PAGE, id: `found:r1:p${i}`, title: `Page ${i}`, url: `https://example.com/p${i}` }));
    sidebarEntries.value = [CHAT, ...more];
    expect(pageRows().map((c) => c.title)).toEqual(["Open Page 0 in the Browser", "Open Page 1 in the Browser", "Open Page 2 in the Browser"]);
    expect(KIN_PAGES_PALETTE_MAX).toBe(3);
  });

  it("a press after the page has gone, or with another chat in front, opens nothing", () => {
    labKin.value = true;
    const name = kinPageName(PAGE);
    const row = must(pageRows().find((c) => c.name === name), "the page's row");
    sidebarEntries.value = [CHAT, PAGE2];
    expect(row.available()).toBe(false);
    expect(runCommand(name)).toBe(false);
    sidebarEntries.value = [{ ...CHAT, state: {} }, { ...OTHER, ownerInstance: "a", state: { active: true } }, PAGE, LUNCH];
    expect(runCommand(name)).toBe(false);
    expect(pageRows().map((c) => c.title)).toEqual(["Open Noodle bar in the Browser"]);
    expect(vi.mocked(openUrl)).not.toHaveBeenCalled();
  });

  it("says \"in your web browser\" when Mini has no Browser", async () => {
    labKin.value = true;
    apps.value = [app(A, "Agent"), app(N, "Notes")];
    expect(pageRows()[0]?.title).toBe("Open Durable queues in your web browser");
  });
});
