// @vitest-environment happy-dom
// Kin, round two hundred and seventy-six: round two hundred and seventy-three's small gaps, with rows the real apps build (the
// Browser's `tabToEntry`, Notes' `sidebarEntries`, the Agent's `chatEntries`) and the Browser's real `kin:kept` answer
// (core/closed.ts `keptClosedIds`, which apps/browser/src/sidebar.ts answers with), through the shell's real palette rows and
// handlers:
//   - the palette asks the Browser, as it opens, which closed tabs related to what is in front it still keeps (ids only, one
//     question), and its "Reopen …" rows leave out a tab it no longer keeps; a press on such a name says so in the Browser's
//     words; the answer holds only until the Browser publishes another set of tabs;
//   - a second Reopen or Open pressed while one is under way says so;
//   - a private relative is named by its app's kind ("A private chat", "A private note"), never by anything in it;
//   - "Show all N related" and "Show fewer related" for a pulled thread, and the loose tray's Not now for each loose set.
// With the lab off: nothing asked, listed or said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { chatEntries } from "../../../../../apps/agent/src/ui/sidebar";
import { keptClosedIds, type ClosedTab } from "../../../../../apps/browser/src/core/closed";
import { tabToEntry } from "../../../../../apps/browser/src/core/sidebar";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { sidebarEntries as notesEntries, type Note } from "../../../../../apps/notes/src/core";
import type { ViewItem } from "../../state/layout";
import { politeText, resetAnnouncements } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { kinGraph, kinMarkLabel, kinName, kinThreadListed, privateName } from "../../state/rooms";
import { __resetRoomsForTests, kinAllFor, kinShown, toggleKin } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_NOT_NOW_PREFIX, KIN_REOPEN_PREFIX, checkKinClosedTargets, kinClosedName } from "../roomsCommands";
import { sidebarCommand, sidebarQuery } from "./commands";
import { looseNotNow } from "./kinLoose";
import { KIN_KEPT_ACTION, canReopen, kinKept, kinKeptAtOpen, kinNotKept, openKinNote, reopenKin } from "./kinReopen";
import { Palette } from "../Palette";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const B = "dev.mini.browser";
const N = "dev.mini.notes";
const T = 1_800_000_000_000;
const SEP = "\u001f";
const view = (title: string) => [{ id: "main", title, slots: ["pane", "dock", "sidebar-panel"] }];
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: view(name) } }) as never;
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
/** What the host does with a published row: it stamps the app that published it. */
const stamp = (appId: string) => (e: object): SbEntry => ({ ...e, appId }) as SbEntry;

/** Browser rows as the Browser publishes them, for these open tabs (the first is in front of the Browser's pane "b"). */
function browserRows(list: Partial<Tab>[]): SbEntry[] {
  const tabs = list.map((t, i) => ({ url: `https://example.com/${t.id ?? i}`, title: `Page ${t.id ?? i}`, lastActive: T - 50 - i, openedAt: T - 60 - i, ...t }) as Tab);
  const state = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1 } as TabsState;
  const owners = Object.fromEntries(tabs.map((t) => [t.id, { instance: "b" }]));
  return tabs.map((t, i) => stamp(B)(tabToEntry(t, state, i, { now: T, activeId: state.activeId, owners } as never)));
}

/**
 * The tab in front ("Back pressure") was opened from "Lunch menu" (t0) and copied from "Tax form" (t3), both closed since. The
 * Browser publishes `opened` and `forked` only while the other tab is open (a room keeps its copy afterwards), so the row in
 * front is the Browser's own, with the links a room keeps.
 */
const BACK: SbEntry = { ...must(browserRows([{ id: "t2", title: "Back pressure", url: "https://example.com/bp" }])[0]), from: [{ rel: "opened", id: "t0" }, { rel: "forked", id: "t3" }] };
const [LUNCH, TAX] = browserRows([{ id: "t0", title: "Lunch menu" }, { id: "t3", title: "Tax form" }]);
/** The Browser's recently closed tabs: Lunch menu is kept; Tax form fell off the twenty it keeps. */
const RING: ClosedTab[] = [{ url: "https://example.com/t0", title: "Lunch menu", closedAt: T - 30, tabId: "t0" }];

let host: HTMLElement;
/** The Browser's real answer to `kin:kept` (apps/browser/src/sidebar.ts: `{ok: true, kept: keptKinTabs(ids)}`). */
const browserAnswers = (ring: readonly ClosedTab[] = RING) => {
  vi.mocked(sidebarQuery).mockImplementation(async (appId, cmd, args) => {
    if (appId !== B || cmd !== "action" || args.action !== KIN_KEPT_ACTION) return null;
    const open = new Set(sidebarEntries.peek().filter((e) => e.appId === B).map((e) => e.id));
    return { ok: true, kept: keptClosedIds(ring, args.ids, open) };
  });
};
beforeEach(() => {
  // No host here: a request (a setting saved, the palette's reads) waits rather than failing.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  host = document.createElement("div");
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(B, "Browser"), app(N, "Notes")];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("b", B)] };
  focusedId.value = "b";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  resetAnnouncements();
  kinNotKept.value = new Set();
  kinKept.value = null;
  kinKeptAtOpen.value = null;
  looseNotNow.value = new Set();
  sidebarEntries.value = [BACK];
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarQuery).mockReset();
  browserAnswers();
});
afterEach(() => {
  act(() => { render(null, host); });
  host.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const said = async () => { await settle(); return politeText.value; };
const rows = () => paletteCommands().filter((c) => c.available());
const reopenTitles = () => rows().filter((c) => c.name.startsWith(KIN_REOPEN_PREFIX)).map((c) => c.title);
const TAX_NAME = kinClosedName({ key: `${B}${SEP}t3` }, "tab");

/** Lunch menu and Tax form seen while open (so the palette can name them, as the thread does), then closed. */
function seenThenClosed() {
  sidebarEntries.value = [must(LUNCH), must(TAX), { ...BACK, state: {} }];
  sidebarEntries.value = [BACK];
}

describe("the palette's Reopen rows ask the Browser first", () => {
  beforeEach(() => { labKin.value = true; seenThenClosed(); });

  it("asks once as it opens, ids only, and leaves out a tab the Browser no longer keeps", async () => {
    // Before the answer, nothing is known: both are offered, as before.
    expect(reopenTitles()).toEqual(["Reopen Lunch menu", "Reopen Tax form"]);
    checkKinClosedTargets();
    await settle();
    expect(vi.mocked(sidebarQuery).mock.calls).toEqual([[B, "action", { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0", "t3"] }]]);
    expect(reopenTitles()).toEqual(["Reopen Lunch menu"]);
    // The pulled thread's own answer is left as it was, and its Reopen follows the palette's fresher answer.
    expect(kinKept.value).toBeNull();
    expect(canReopen({ key: `${B}${SEP}t3`, entry: null, private: false })).toBe(false);
    // A press on that name (a key recorded for it, or a palette left open) says so, in the Browser's own words, and sends nothing.
    expect(runCommand(TAX_NAME)).toBe(false);
    expect(await said()).toBe("Tax form is no longer in recently closed tabs, so it can't be reopened.");
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // The one still kept is reopened as before.
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ids: ["t0"], undo: "kin:reclose:1" });
    expect(runCommand(kinClosedName({ key: `${B}${SEP}t0` }, "tab"))).toBe(true);
    expect(await said()).toBe("Reopened Lunch menu in the background.");
  });

  it("the palette itself asks as it opens, and drops the row once the Browser answers", async () => {
    // The Browser answers only once the palette has drawn its list.
    let answer: () => void = () => {};
    vi.mocked(sidebarQuery).mockImplementationOnce((_appId, _cmd, args) => new Promise((r) => { answer = () => { r({ ok: true, kept: keptClosedIds(RING, args.ids, new Set(["t2"])) }); }; }));
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), host));
    const field = must(host.querySelector<HTMLInputElement>('[role="combobox"]'), "field");
    act(() => { field.value = "reopen"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    const listed = () => [...host.querySelectorAll('[role="option"] .tl .a')].map((x) => x.textContent);
    await flush();
    expect(vi.mocked(sidebarQuery).mock.calls).toEqual([[B, "action", { id: "t0", action: KIN_KEPT_ACTION, ids: ["t0", "t3"] }]]);
    expect(listed()).toEqual(expect.arrayContaining(["Reopen Lunch menu", "Reopen Tax form"]));
    answer();
    await flush();
    expect(listed()).toContain("Reopen Lunch menu");
    expect(listed()).not.toContain("Reopen Tax form");
  });

  it("lets that answer go once the Browser publishes another set of tabs", async () => {
    checkKinClosedTargets();
    await settle();
    expect(reopenTitles()).toEqual(["Reopen Lunch menu"]);
    // A tab opened since: what was kept may have changed, so nothing is known until it is asked again.
    act(() => { sidebarEntries.value = [BACK, ...browserRows([{ id: "t9", title: "New page" }])]; });
    expect(reopenTitles()).toEqual(["Reopen Lunch menu", "Reopen Tax form"]);
    checkKinClosedTargets();
    await settle();
    expect(reopenTitles()).toEqual(["Reopen Lunch menu"]);
  });

  it("changes nothing when no Browser answers, or answers oddly, and only the newest question counts", async () => {
    vi.mocked(sidebarQuery).mockResolvedValueOnce(null);
    checkKinClosedTargets();
    await settle();
    expect(reopenTitles()).toEqual(["Reopen Lunch menu", "Reopen Tax form"]);
    vi.mocked(sidebarQuery).mockResolvedValueOnce({ kept: "t0" });
    checkKinClosedTargets();
    await settle();
    expect(kinKeptAtOpen.value).toBeNull();
    // Two questions: the first answered last says nothing is kept, but the second's answer stands.
    let first: (v: unknown) => void = () => {};
    vi.mocked(sidebarQuery).mockImplementationOnce(() => new Promise((r) => { first = r; }));
    checkKinClosedTargets();
    browserAnswers();
    checkKinClosedTargets();
    await settle();
    first({ ok: true, kept: [] });
    await settle();
    expect(reopenTitles()).toEqual(["Reopen Lunch menu"]);
  });

  it("asks nothing with no closed tab in front's thread, in another layout, or with the lab off", async () => {
    setSidebarLayout("day", "window");
    checkKinClosedTargets();
    setSidebarLayout("rooms", "window");
    focusedId.value = "a";
    checkKinClosedTargets();
    focusedId.value = "b";
    labKin.value = false;
    checkKinClosedTargets();
    await settle();
    expect(vi.mocked(sidebarQuery)).not.toHaveBeenCalled();
    expect(rows().some((c) => /^rooms\.kin/.test(c.name))).toBe(false);
    expect(runCommand(TAX_NAME)).toBe(false);
    expect(await said()).toBe("");
  });
});

describe("a second Reopen or Open while one is under way", () => {
  beforeEach(() => { labKin.value = true; });
  const lunch = { key: `${B}${SEP}t0`, entry: null, private: false };
  const old = { key: `${N}${SEP}n_old`, entry: null, private: false };

  it("says what is still under way, rather than nothing, and sends nothing more", async () => {
    let done: (v: unknown) => void = () => {};
    vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    const first = reopenKin(lunch, "Lunch menu");
    expect(await reopenKin(lunch, "Lunch menu")).toBe(false);
    expect(await said()).toBe("Still reopening Lunch menu.");
    expect(await openKinNote(old, "Old plan")).toBe(false);
    expect(await said()).toBe("Still reopening Lunch menu. Try Old plan again in a moment.");
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(1);
    done({ ids: ["t0"], undo: "kin:reclose:1" });
    expect(await first).toBe(true);
    expect(politeText.value).toBe("Reopened Lunch menu in the background.");

    // An Open in Notes under way, then a Reopen pressed.
    vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    const opening = openKinNote(old, "Old plan");
    expect(await openKinNote(old, "Old plan")).toBe(false);
    expect(await said()).toBe("Still opening Old plan in Notes.");
    expect(await reopenKin(lunch, "Lunch menu")).toBe(false);
    expect(await said()).toBe("Still opening Old plan in Notes. Try Lunch menu again in a moment.");
    done({ opened: true });
    expect(await opening).toBe(true);
    expect(politeText.value).toBe("Opened Old plan in Notes.");
  });

  it("says nothing with the lab off", async () => {
    let done: (v: unknown) => void = () => {};
    vi.mocked(sidebarCommand).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    const first = reopenKin(lunch, "Lunch menu");
    labKin.value = false;
    resetAnnouncements();
    expect(await reopenKin(lunch, "Lunch menu")).toBe(false);
    expect(await openKinNote(old, "Old plan")).toBe(false);
    expect(await said()).toBe("");
    labKin.value = true;
    done(null);
    await first;
  });
});

describe("a private relative is named by its app's kind", () => {
  /** A chat, a note and a tab, each private (a private row or a redacted stand-in), made by the real apps' row builders. */
  const CHAT = { ...must(chatEntries([{ id: "c9", title: "Salary talk", updatedAt: T - 100, lastRunId: "r9", lastStatus: "done" } as never], "c9").map(stamp(A))[0]), private: true };
  const NOTE = { ...must(notesEntries([{ id: "n_diary", text: "Diary\nnothing to see", pinned: true, createdAt: T - 900, updatedAt: T - 800 } as Note]).map(stamp(N))[0]), private: true };
  const PRIV_TAB = { ...must(browserRows([{ id: "t7", title: "Bank" }])[0]), private: true };

  it("says chat, note or tab, never the title, on the thread, in its mark and in what the thread says", () => {
    const opened = (by: SbEntry, id: string): SbEntry => ({ ...must(browserRows([{ id, title: `From ${by.id}` }])[0]), from: [{ rel: "opened", id: by.id, ...(by.appId !== B ? { appId: by.appId } : {}) }] });
    const tabs = [opened(CHAT, "u1"), opened(NOTE, "u2"), opened(PRIV_TAB, "u3")];
    const graph = kinGraph([CHAT, NOTE, PRIV_TAB, ...tabs], []);
    const names = tabs.map((t) => graph.of(keyOf(t)).map(kinName));
    expect(names).toEqual([["A private chat"], ["A private note"], ["A private tab"]]);
    expect(tabs.map((t) => kinMarkLabel(graph.of(keyOf(t))))).toEqual(["Opened from a private chat", "Opened from a private note", "Opened from a private tab"]);
    for (const n of names.flat()) expect(n).not.toMatch(/Salary|Diary|Bank/);
    // A Terminal session, an Editor file and another app's row are named by their kind too; nothing read but the app id.
    expect([`dev.mini.terminal${SEP}s1`, `dev.mini.editor${SEP}f1`, `dev.mini.reader${SEP}p1`, `dev.mini.other${SEP}x`, `dev.mini.browser-chromium${SEP}t1`].map((key) => privateName({ key })))
      .toEqual(["a private Terminal session", "a private file", "a private PDF", "a private item", "a private tab"]);
    expect(kinName({ key: `${A}${SEP}c9`, private: true, title: "Salary talk" })).toBe("A private chat");
  });
});

describe("Show all, Show fewer and Not now from the palette", () => {
  beforeEach(() => { labKin.value = true; });
  /** A tab with fourteen tabs opened from it: the thread lists twelve of them until Show all. */
  const ROOT = "r0";
  const many = (): SbEntry[] => browserRows([{ id: ROOT, title: "Ring buffers" }, ...Array.from({ length: 14 }, (_, i) => ({ id: `k${i}`, title: `Child ${i}`, parentId: ROOT }))]);
  const title = (name: string) => rows().find((c) => c.name === name)?.title;

  it("lists the whole thread and the nearest again, as the thread's own button does, and says so", async () => {
    act(() => { sidebarEntries.value = many(); });
    const key = `${B}${SEP}${ROOT}`;
    expect(title("rooms.kinAll")).toBeUndefined();
    act(() => { toggleKin(key); });
    const whole = kinThreadListed(kinGraph(sidebarEntries.value, []), key).whole;
    expect(title("rooms.kinAll")).toBe(`Show all ${whole} related on this thread`);
    expect(title("rooms.kinFewer")).toBeUndefined();
    resetAnnouncements();
    expect(runCommand("rooms.kinAll")).toBe(true);
    expect(kinAllFor.value).toBe(key);
    expect(await said()).toMatch(/^Showing 14 related/);
    expect(title("rooms.kinAll")).toBeUndefined();
    expect(title("rooms.kinFewer")).toBe("Show fewer related on this thread");
    expect(runCommand("rooms.kinFewer")).toBe(true);
    expect(kinAllFor.value).toBeNull();
    expect(await said()).toMatch(/^Showing 12 of 14 related/);
    // The thread drawn in the sidebar agrees: its button reads "Show all 14".
    act(() => render(h(RoomsList, { onMenu: vi.fn() }), host));
    expect(host.querySelector(".rm-kin-all")?.textContent).toBe(`Show all ${whole}`);
    // Run when it is not offered: it says why.
    runCommand("rooms.kinFewer");
    expect(await said()).toBe("Only the nearest related are already listed in the sidebar.");
    act(() => { kinShown.value = null; });
    runCommand("rooms.kinAll");
    expect(await said()).toBe("No related thread with more to list is shown in the sidebar.");
  });

  it("puts a loose set away with the tray's Not now, with Undo, and names it by the set's words", async () => {
    setSidebarLayout("thread", "window");
    lensByApp.value = { [B]: "stacks" };
    // Two loose sets, the Notes pane in front (so no "Stack N tabs from this thread" takes one).
    act(() => {
      sidebarEntries.value = browserRows([
        { id: "a1", title: "Ring buffers" }, { id: "a2", parentId: "a1" }, { id: "a3", parentId: "a1" },
        { id: "b1", title: "Durable queues" }, { id: "b2", parentId: "b1" },
      ]).map((e) => ({ ...e, state: {} }));
    });
    layout.value = { mode: 2, items: [v("b", B), v("n", N)] };
    focusedId.value = "n";
    const notNow = rows().filter((c) => c.name.startsWith(KIN_NOT_NOW_PREFIX));
    expect(notNow.map((c) => c.title)).toEqual(["Not now: Group 3 tabs from the Ring buffers thread", "Not now: Group 2 tabs from the Durable queues thread"]);
    for (const c of notNow) { expect(c.title).not.toMatch(/\bkin\b|a1|b1/i); expect(c.sub).not.toMatch(/\bkin\b/i); }
    const first = must(notNow[0]);
    resetAnnouncements();
    expect(runCommand(first.name)).toBe(true);
    expect(await said()).toBe("Not now. 3 tabs from the Ring buffers thread stay ungrouped.");
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo" });
    expect(rows().some((c) => c.name === first.name)).toBe(false);
    expect(rows().some((c) => c.name.startsWith("rooms.kinLoose:") && c.title.includes("Ring buffers"))).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    // Undo on its toast brings the offer back, in the palette too.
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(rows().some((c) => c.name === first.name)).toBe(true);
    // A set no longer offered says so.
    runCommand(`${KIN_NOT_NOW_PREFIX}gone`);
    expect(await said()).toBe("Those tabs are no longer offered as a group, so nothing changed.");
  });

  it("offers none of them, and says nothing, with the lab off", async () => {
    act(() => { sidebarEntries.value = many(); });
    act(() => { toggleKin(`${B}${SEP}${ROOT}`); });
    labKin.value = false;
    await settle();
    resetAnnouncements();
    expect(rows().some((c) => /^rooms\.kin(All|Fewer|NotNow)/.test(c.name))).toBe(false);
    for (const name of ["rooms.kinAll", "rooms.kinFewer", `${KIN_NOT_NOW_PREFIX}x`]) runCommand(name);
    expect(await said()).toBe("");
  });
});
