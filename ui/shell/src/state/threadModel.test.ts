import { describe, expect, it } from "vitest";
import {
  NO_CONTEXT, NO_PILE, appContext, appRank, buildLensStacks, buildLensTabs, buildThread, defaultLens, isBack, isLens, onScreenApps, onScreenKeys, paneColumns, paneMap,
} from "./threadModel";
import { LAYOUTS, isLayout, keyOf, type SbEntry } from "./sidebarModel";
import type { ShellLayout, ViewItem } from "./layout";

// Saturday, October 24 2026, 3:42 PM local time (the design's clock). This part of the day began at 12 PM.
const NOW = new Date(2026, 9, 24, 15, 42).getTime();
const t = (h: number, m = 0, day = 24) => new Date(2026, 9, day, h, m).getTime();
const BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes", AGENT = "dev.mini.agent";
let n = 0;
const tab = (title: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: BROWSER, id: `t${++n}`, kind: "tab", title, ...o });
const name = (a: string) => ({ [BROWSER]: "Browser", [NOTES]: "Notes", [AGENT]: "Agent" })[a] ?? a;
const titles = (list: readonly SbEntry[]) => list.map((e) => e.title);

const essay = { id: "essay", title: "Quiet interface essay", color: "purple" };
const release = { id: "rel", title: "Mini 0.9 release" };
const trip = { id: "trip", title: "Trip to San Francisco" };
const entries: SbEntry[] = [
  tab("The quiet interface", { group: essay, state: { active: true }, lastActiveAt: t(15, 10) }),
  tab("Materials — HIG", { group: essay, lastActiveAt: t(13) }),
  tab("Sidebar v3 · PR #482", { group: release, lastActiveAt: t(14) }),
  tab("MINI-221", { group: release, lastActiveAt: t(13) }),
  tab("Flights to SFO", { group: trip, lastActiveAt: t(9) }),
  tab("Hacker News", { lastActiveAt: t(11) }),
  tab("Lo-fi beats", { lastActiveAt: t(15, 30) }),
  tab("Gmail", { pinned: true, lastActiveAt: t(8) }),
  tab("Back at 8 PM", { snoozedUntil: t(20), lastActiveAt: t(10) }),
  { appId: AGENT, id: "c1", kind: "chat", title: "Plan the launch", lastActiveAt: t(14, 5) },
  { appId: NOTES, id: "n1", kind: "item", title: "Launch checklist" },
];

describe("layouts and lenses", () => {
  it("offers Thread first, Rooms next, and keeps the old layouts", () => {
    expect(LAYOUTS.map((l) => l.id)).toEqual(["thread", "rooms", "browser", "day", "stacks", "zero"]);
    expect(LAYOUTS[0]!.label).toBe("Classic");
    // The old names stay as search words.
    expect(LAYOUTS[0]!.aka).toEqual(["Thread + Lens", "Lens"]);
    expect(LAYOUTS.find((l) => l.id === "zero")).toMatchObject({ label: "To do", aka: ["Tab Zero"] });
    expect(isLayout("rooms")).toBe(true);
    expect(isLayout("thread")).toBe(true);
    expect(isLens("tabs") && !isLens("thread")).toBe(true);
  });
});

describe("defaultLens", () => {
  it("keeps Browser on Tabs while its last tab is replaced", () => {
    expect(defaultLens(BROWSER, entries.filter(e => e.appId !== BROWSER))).toBe("tabs");
  });
  it("is Day for mostly tabs, Stacks for mostly tasks or items, Tabs for mostly chats, runs or sessions", () => {
    expect(defaultLens(BROWSER, entries)).toBe("day");
    expect(defaultLens(NOTES, entries)).toBe("stacks");
    expect(defaultLens(AGENT, entries)).toBe("tabs");
    const board = (kind: SbEntry["kind"], k: number): SbEntry => ({ appId: "board", id: `${kind}${k}`, kind, title: `${kind}${k}` });
    expect(defaultLens("board", [board("task", 1), board("task", 2), board("chat", 3)])).toBe("stacks");
    expect(defaultLens("board", [board("session", 1), board("run", 2), board("item", 3)])).toBe("tabs");
  });
  it("is Day with no entries, no app, or a tie", () => {
    expect(defaultLens("nobody", entries)).toBe("day");
    expect(defaultLens(null, entries)).toBe("day");
    expect(defaultLens(undefined, [])).toBe("day");
    const tie: SbEntry[] = [{ appId: "x", id: "a", kind: "tab", title: "a" }, { appId: "x", id: "b", kind: "chat", title: "b" }];
    expect(defaultLens("x", tie)).toBe("day");
  });
});

describe("appContext", () => {
  it("brings the focused app and every app on screen forward and steps the rest back", () => {
    const ctx = appContext(NOTES, [BROWSER], entries);
    expect([...ctx.forward].sort()).toEqual([BROWSER, NOTES]);
    const back = entries.filter((e) => isBack(ctx, e));
    expect(titles(back)).toEqual(["Plan the launch"]);
    expect(appRank(ctx, NOTES)).toBe(0);
    expect(appRank(ctx, BROWSER)).toBe(1);
    expect(appRank(ctx, AGENT)).toBe(2);
  });
  it("counts the focused app even when it is not in the on-screen list", () => {
    const ctx = appContext(AGENT, [], entries);
    expect(titles(entries.filter((e) => !isBack(ctx, e)))).toEqual(["Plan the launch"]);
  });
  it("dims nothing when no row is in front (a core page is focused, or nothing is)", () => {
    expect(appContext("core", [], entries).back.size).toBe(0);
    expect(appContext(null, [], entries).back.size).toBe(0);
    expect(NO_CONTEXT.back.size).toBe(0);
    expect(appRank(NO_CONTEXT, BROWSER)).toBe(2);
  });
  it("lists the apps on screen from the layout: columns, dock and sidebar panel, not hidden columns", () => {
    const l: ShellLayout = { mode: 2, items: [item("a", BROWSER), item("b", NOTES), item("c", AGENT), item("d", "dev.mini.term", { slot: "dock" }), item("p", "dev.mini.clock", { slot: "sidebar-panel" })] };
    expect(onScreenApps(l).sort()).toEqual([BROWSER, "dev.mini.clock", NOTES, "dev.mini.term"]);
  });
});

describe("onScreenKeys", () => {
  const row = (appId: string, id: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, state: { active: true }, ...o });
  it("counts the active row of the one pane, also with a single pane", () => {
    const l: ShellLayout = { mode: 1, items: [item("a", BROWSER)] };
    const front = row(BROWSER, "front");
    const owned = row(BROWSER, "owned", { ownerInstance: "a" });
    expect(onScreenKeys(l, [front, owned])).toEqual(new Set([keyOf(front), keyOf(owned)]));
  });
  it("leaves out a row whose view is hidden: a column past the split, or a view that is gone", () => {
    const l: ShellLayout = { mode: 1, items: [item("a", BROWSER), item("b", NOTES)] };
    const hidden = row(NOTES, "n", { ownerInstance: "b" });
    const gone = row(BROWSER, "x", { ownerInstance: "closed" });
    const unowned = row(NOTES, "m");
    expect(onScreenKeys(l, [hidden, gone, unowned]).size).toBe(0);
  });
  it("counts neither row when two visible views show one app and the rows name no view", () => {
    const l: ShellLayout = { mode: 2, items: [item("a", BROWSER), item("b", BROWSER)] };
    expect(onScreenKeys(l, [row(BROWSER, "one"), row(BROWSER, "two")]).size).toBe(0);
    const named = row(BROWSER, "named", { ownerInstance: "b" });
    expect(onScreenKeys(l, [row(BROWSER, "one"), named])).toEqual(new Set([keyOf(named)]));
  });
  it("counts the dock's and the sidebar panel's rows", () => {
    const l: ShellLayout = { mode: 1, items: [item("a", BROWSER), item("d", "dev.mini.term", { slot: "dock" }), item("p", "dev.mini.clock", { slot: "sidebar-panel" })] };
    const docked = row("dev.mini.term", "s1", { kind: "session" });
    const panel = row("dev.mini.clock", "timer", { ownerInstance: "p" });
    expect(onScreenKeys(l, [docked, panel])).toEqual(new Set([keyOf(docked), keyOf(panel)]));
  });
  it("never counts a row that is not active", () => {
    const l: ShellLayout = { mode: 1, items: [item("a", BROWSER)] };
    expect(onScreenKeys(l, [row(BROWSER, "bg", { state: {} }), row(BROWSER, "bg2", { ownerInstance: "a", state: { active: false } }), { appId: BROWSER, id: "bare", kind: "tab", title: "bare" }]).size).toBe(0);
  });
});

describe("Thread (Day lens)", () => {
  const m = buildThread(entries, NOW, name);
  it("puts stacks on the spine newest first, by their latest touch, with the open one's activity counting as now", () => {
    // The essay holds the active tab and Notes has an item without a time: both are "now"; the rest by their latest tab.
    expect(m.beads.map((b) => b.pile.title)).toEqual(["Quiet interface essay", "Notes", "Chats and runs", "Mini 0.9 release"]);
    expect(m.beads.map((b) => b.label)).toEqual(["3 PM", "3 PM", "2 PM", "2 PM"]);
    expect(m.now.label).toBe("3:42");
  });
  it("opens the stack holding the active tab, and gives each bead its stack colour", () => {
    expect(m.beads.filter((b) => b.open).map((b) => b.id)).toEqual([`g:${BROWSER}:essay`]);
    expect(m.beads[0]?.color).toBe("#af52de");
    expect(m.beads[3]?.color).toMatch(/^#/);
  });
  it("folds stacks untouched since this part of the day began into one Earlier today row", () => {
    expect(m.earlier?.label).toBe("Earlier today");
    expect(m.earlier?.beads.map((b) => b.pile.title)).toEqual(["Trip to San Francisco"]);
    const yesterday = buildThread([tab("old", { group: { id: "old", title: "Old" }, lastActiveAt: t(18, 0, 23) }), ...entries], NOW, name);
    expect(yesterday.earlier?.label).toBe("Earlier");
  });
  it("never folds a stack holding a row that needs the person, though an old run alone does not hold one", () => {
    const earlierTitles = (extra: SbEntry[]) => buildThread([...entries.filter((e) => e.kind !== "chat"), ...extra], NOW, name).earlier?.beads.map((b) => b.pile.title);
    const run = (state: SbEntry["state"]): SbEntry => ({ appId: AGENT, id: "r1", kind: "run", title: "Book the venue", lastActiveAt: t(9, 30), state });
    // A run waiting on the person (the agent's row, not working) keeps its stack on the spine.
    expect(earlierTitles([run({ agent: true })])).toEqual(["Trip to San Francisco"]);
    expect(earlierTitles([run(undefined)])).toEqual(["Chats and runs", "Trip to San Francisco"]);
    expect(earlierTitles([tab("Seat map", { group: trip, state: { unread: true }, lastActiveAt: t(9, 5) })])).toBeUndefined();
  });
  it("keeps pinned tabs in the favourites, loose tabs in the tray and snoozed ones under Later", () => {
    expect(titles(m.loose)).toEqual(["Hacker News", "Lo-fi beats"]);
    expect(m.looseActive).toBe(false);
    expect(m.later.map((l) => [l.entry.title, l.label])).toEqual([["Back at 8 PM", "Tonight"]]);
    const all = [...m.beads, ...(m.earlier?.beads ?? [])].flatMap((b) => b.pile.entries);
    expect(titles(all)).not.toContain("Gmail");
    expect(titles(all)).not.toContain("Back at 8 PM");
  });
  it("lets the person's pick open a stack (even an old one), or fold the open one", () => {
    const picked = buildThread(entries, NOW, name, NO_CONTEXT, `g:${BROWSER}:trip`);
    expect(picked.beads.filter((b) => b.open).map((b) => b.pile.title)).toEqual(["Trip to San Francisco"]);
    expect(picked.earlier).toBeNull();
    expect(buildThread(entries, NOW, name, NO_CONTEXT, NO_PILE).beads.some((b) => b.open)).toBe(false);
    // A pick that no longer names a stack is ignored.
    expect(buildThread(entries, NOW, name, NO_CONTEXT, "g:gone").beads[0]?.open).toBe(true);
  });
  it("opens the newest stack when nothing is active, and none when a loose tab is on screen", () => {
    const quiet = entries.filter((e) => e.appId !== NOTES).map((e) => (e.state?.active ? { ...e, state: {} } : e));
    expect(buildThread(quiet, NOW, name).beads.filter((b) => b.open).map((b) => b.pile.title)).toEqual(["Quiet interface essay"]);
    const looseOn = [...quiet, tab("On screen", { state: { active: true } })];
    const l = buildThread(looseOn, NOW, name);
    expect(l.beads.some((b) => b.open)).toBe(false);
    expect(l.looseActive).toBe(true);
  });
  it("prefers the stack of the selected row among stacks touched at the same time", () => {
    const sel = entries.map((e) => (e.id === "n1" ? { ...e, selected: true, state: { active: true } } : e.state?.active ? { ...e, state: {} } : e));
    const s = buildThread(sel, NOW, name);
    expect(s.beads[0]?.pile.title).toBe("Notes");
    expect(s.beads[0]?.open).toBe(true);
  });
  it("keeps stacks of the apps in front at full strength and flags the rest", () => {
    const ctx = appContext(BROWSER, [], entries);
    const b = buildThread(entries, NOW, name, ctx);
    expect(b.beads.map((x) => [x.pile.title, x.forward])).toEqual([["Quiet interface essay", true], ["Notes", false], ["Chats and runs", false], ["Mini 0.9 release", true]]);
  });
  it("marks a stack an agent is working in as live", () => {
    const agent = [...entries, tab("Flights", { group: release, state: { agent: true, loading: true }, lastActiveAt: t(15, 40) })];
    const live = buildThread(agent, NOW, name).beads.filter((x) => x.live).map((x) => x.pile.title);
    expect(live).toEqual(["Mini 0.9 release"]);
  });
  it("draws the ribbon from this morning's first touch to the current hour, coloured by stack", () => {
    expect(m.ribbon.map((r) => r.label)).toEqual(["9 AM", "10 AM", "11 AM", "12 PM", "1 PM", "2 PM", "3 PM"]);
    expect(m.ribbon[1]?.segs).toEqual([]);
    const one = m.ribbon.find((r) => r.label === "1 PM");
    expect(one?.segs.map((s) => [s.id, s.n]).sort()).toEqual([[`g:${BROWSER}:essay`, 1], [`g:${BROWSER}:rel`, 1]]);
    expect(m.ribbon.find((r) => r.label === "11 AM")?.segs.map((s) => s.id)).toEqual(["loose"]);
    expect(buildThread([], NOW).ribbon).toEqual([]);
    expect(buildThread([tab("yesterday", { lastActiveAt: t(9, 0, 23) })], NOW).ribbon).toEqual([]);
  });
  it("shows at most the last 12 hours on the ribbon", () => {
    const late = new Date(2026, 9, 24, 23, 10).getTime();
    expect(buildThread([tab("dawn", { group: trip, lastActiveAt: t(1) })], late).ribbon).toHaveLength(12);
  });
  it("works on an empty day", () => {
    const e = buildThread([], NOW);
    expect(e.beads).toEqual([]);
    expect(e.earlier).toBeNull();
    expect(e.loose).toEqual([]);
    expect(e.later).toEqual([]);
  });
});

describe("Stacks lens", () => {
  it("lists groups in the published order with the active ones flagged and loose tabs last", () => {
    const s = buildLensStacks(entries, NOW, name);
    expect(s.groups.map((g) => [g.pile.title, g.active])).toEqual([
      ["Quiet interface essay", true], ["Mini 0.9 release", false], ["Trip to San Francisco", false], ["Chats and runs", false], ["Notes", false],
    ]);
    expect(titles(s.loose)).toEqual(["Hacker News", "Lo-fi beats"]);
    expect(s.later).toHaveLength(1);
  });
  it("puts the focused app's groups first, then apps on screen, each in published order", () => {
    const ctx = appContext(NOTES, [BROWSER], entries);
    expect(buildLensStacks(entries, NOW, name, ctx).groups.map((g) => g.pile.title)).toEqual([
      "Notes", "Quiet interface essay", "Mini 0.9 release", "Trip to San Francisco", "Chats and runs",
    ]);
    expect(buildLensStacks(entries, NOW, name, ctx).groups.map((g) => g.forward)).toEqual([true, true, true, true, false]);
  });
  it("opens the focused app's own list though none of it is on screen, and never a group of tabs for that alone", () => {
    const quiet = entries.map((e) => ({ ...e, selected: false, state: undefined }));
    const open = (appId: string) => buildLensStacks(quiet, NOW, name, appContext(appId, [], quiet)).groups.filter((g) => g.active).map((g) => g.pile.title);
    expect(open(NOTES)).toEqual(["Notes"]);
    expect(open(BROWSER)).toEqual([]);
  });
  it("leaves out favourites, and counts a selected loose tab", () => {
    const s = buildLensStacks([...entries, tab("Pinned", { pinned: true }), tab("Here", { selected: true })], NOW, name);
    expect(titles(s.loose)).not.toContain("Pinned");
    expect(s.looseActive).toBe(true);
  });
});

describe("Tabs lens", () => {
  it("lists every row by recency, an untimed one counting as now, with each tab's group colour", () => {
    const m = buildLensTabs(entries, NOW, name);
    expect(titles(m.rows.map((r) => r.entry))).toEqual(["The quiet interface", "Launch checklist", "Lo-fi beats", "Plan the launch", "Sidebar v3 · PR #482", "Materials — HIG", "MINI-221"]);
    expect(m.rows[0]?.color).toBe("#af52de");
    expect(m.rows[0]?.stack).toBe("Quiet interface essay");
    expect(m.rows[2]?.color).toBeNull();
    expect(m.rows[1]?.color).toBeNull();
  });
  it("folds rows untouched since this part of the day began, never the one on screen", () => {
    const m = buildLensTabs(entries, NOW, name);
    expect(m.earlier?.label).toBe("Earlier today");
    expect(titles(m.earlier?.rows.map((r) => r.entry) ?? [])).toEqual(["Hacker News", "Flights to SFO"]);
    const active = buildLensTabs(entries.map((e) => (e.title === "Flights to SFO" ? { ...e, state: { active: true } } : e)), NOW, name);
    expect(titles(active.earlier?.rows.map((r) => r.entry) ?? [])).toEqual(["Hacker News"]);
  });
  it("puts the focused app's rows first, then apps on screen", () => {
    const m = buildLensTabs(entries, NOW, name, appContext(AGENT, [NOTES], entries));
    expect(titles(m.rows.map((r) => r.entry)).slice(0, 3)).toEqual(["Plan the launch", "Launch checklist", "The quiet interface"]);
  });
  it("labels the fold Earlier when it reaches back past midnight, and has none when nothing is old", () => {
    expect(buildLensTabs([tab("old", { lastActiveAt: t(9, 0, 22) })], NOW).earlier?.label).toBe("Earlier");
    expect(buildLensTabs([tab("new", { lastActiveAt: t(15) })], NOW).earlier).toBeNull();
    expect(buildLensTabs([], NOW).rows).toEqual([]);
  });
  const chat = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: id, ...o });
  const ids = (list: readonly { entry: SbEntry }[] = []) => list.map((r) => r.entry.id);
  it("never folds an old chat that waits on the person, whose run is the mark on its row", () => {
    const m = buildLensTabs([chat("asks", { lastActiveAt: t(9), state: { unread: true } }), { ...chat("run", { parentId: "asks", lastActiveAt: t(9), state: { agent: true } }), kind: "run" }, chat("quiet", { lastActiveAt: t(9) })], NOW);
    expect(ids(m.rows)).toEqual(["asks"]);
    expect(ids(m.earlier?.rows)).toEqual(["quiet"]);
  });
  it("keeps the chat its live run works in on the list, past the five slots, as the Browser layout nests it", () => {
    const recent = [1, 2, 3, 4].map((i) => chat(`c${i}`, { lastActiveAt: t(15, i) }));
    const run: SbEntry = { appId: AGENT, id: "r", kind: "run", title: "r", parentId: "c0", lastActiveAt: t(15, 30), state: { agent: true, loading: true } };
    const m = buildLensTabs([run, ...recent, chat("c0", { lastActiveAt: t(15) })], NOW);
    expect(ids(m.rows)).toEqual(["c4", "c3", "c2", "c1", "c0"]); // the run is the mark on c0's row
    expect(m.earlier).toBeNull();
  });
  it("keeps five recent chats and runs on the list and folds the sixth, by app rank then recency, leaving tabs alone", () => {
    const chats = [15, 14, 13, 12, 12.5].map((h, i) => chat(`c${i}`, { lastActiveAt: t(Math.floor(h), (h % 1) * 60) }));
    const run: SbEntry = { appId: AGENT, id: "r", kind: "run", title: "r", lastActiveAt: t(14, 30) };
    const tabs = Array.from({ length: 7 }, (_, i) => tab(`T${i}`, { id: `T${i}`, lastActiveAt: t(13, i) }));
    const m = buildLensTabs([...chats, run, ...tabs, chat("old", { lastActiveAt: t(9, 0, 23) })], NOW);
    expect(ids(m.rows).filter((id) => !id.startsWith("T"))).toEqual(["c0", "r", "c1", "c2", "c4"]);
    expect(ids(m.rows).filter((id) => id.startsWith("T"))).toHaveLength(7);
    expect(ids(m.earlier?.rows)).toEqual(["c3", "old"]);
    expect(m.earlier?.label).toBe("Earlier");
  });
  it("caps tasks and sessions on their own and labels a fold of only recent rows Earlier today", () => {
    const tasks = Array.from({ length: 6 }, (_, i): SbEntry => ({ appId: NOTES, id: `k${i}`, kind: "task", title: `k${i}`, lastActiveAt: t(15, i) }));
    const m = buildLensTabs([...tasks, { appId: NOTES, id: "s", kind: "session", title: "s", lastActiveAt: t(13) }], NOW);
    expect(ids(m.earlier?.rows)).toEqual(["k0"]);
    expect(m.earlier?.label).toBe("Earlier today");
    expect(ids(m.rows)).toContain("s");
  });
});

// ---------------------------------------------------------------- split panes

function item(id: string, appId: string, extra: Partial<ViewItem> = {}): ViewItem {
  return { id, appId, viewId: "main", slot: "pane", ...extra };
}
const own = (appId: string, id: string, ownerInstance: string | undefined, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, ownerInstance, ...extra });

describe("paneMap", () => {
  it("has no cells with no panes or one pane", () => {
    expect(paneMap({ mode: 1, items: [] }, null, [], name).cells).toEqual([]);
    expect(paneMap({ mode: 1, items: [item("a", BROWSER)] }, "a", [], name).cells).toEqual([]);
    const solo = paneMap({ mode: 1, items: [item("d", NOTES, { slot: "dock" })] }, "d", [], name);
    expect(solo.cells).toEqual([]);
    expect(solo.dock).toBeNull();
    expect(solo.paneOf(own(NOTES, "x", "d", { state: { active: true } }))).toBeNull();
  });
  it("counts the dock alongside a visible column in single and sparse layouts", () => {
    for (const mode of [1, 2] as const) {
      const m = paneMap({ mode, items: [item("a", BROWSER), item("d", NOTES, { slot: "dock" })] }, "a", [], name);
      expect(m.cells.map((c) => c.id)).toEqual(["a"]);
      expect(m.dock?.id).toBe("d");
      expect(m.paneOf(own(BROWSER, "x", "a", { state: { active: true } }))).toBe("left");
      expect(m.paneOf(own(NOTES, "x", "d", { state: { active: true } }))).toBe("dock");
    }
  });
  it("draws one cell per column with its weight, app and focus, in column order", () => {
    const l: ShellLayout = { mode: 3, items: [item("a", BROWSER, { size: 2 }), item("b", NOTES), item("c", AGENT, { size: 0.5 })] };
    const m = paneMap(l, "b", [], name);
    expect(m.cols).toBe(3);
    expect(m.cells.map((c) => [c.id, c.appId, c.col, c.weight, c.pane, c.focused, c.title])).toEqual([
      ["a", BROWSER, 0, 2, "left", false, "Browser"],
      ["b", NOTES, 1, 1, "middle", true, "Notes"],
      ["c", AGENT, 2, 0.5, "right", false, "Agent"],
    ]);
    expect(m.dock).toBeNull();
    expect(paneColumns(m)).toBe("2fr 1fr 0.5fr");
  });
  it("calls the second of two columns the right pane, and falls back to weight 1 for a missing or bad size", () => {
    const m = paneMap({ mode: 2, items: [item("a", BROWSER, { size: 0 }), item("b", NOTES, { size: Number.NaN })] }, "a", [], name);
    expect(m.cells.map((c) => [c.pane, c.weight])).toEqual([["left", 1], ["right", 1]]);
  });
  it("keeps sparse columns in their slot", () => {
    const l: ShellLayout = { mode: 3, items: [item("a", BROWSER, { col: 0, size: 3 }), item("c", AGENT, { col: 2 })] };
    const m = paneMap(l, "c", [], name);
    expect(m.cells.map((c) => [c.id, c.col, c.pane])).toEqual([["a", 0, "left"], ["c", 2, "right"]]);
    expect(paneColumns(m)).toBe("3fr 1fr 1fr");
    // Only one pane left of the sparse pair: no map.
    expect(paneMap({ mode: 3, items: [item("c", AGENT, { col: 2 })] }, "c", [], name).cells).toEqual([]);
  });
  it("adds the dock, which spans the first column unless the layout says all", () => {
    const base = [item("a", BROWSER), item("b", NOTES), item("d", "dev.mini.term", { slot: "dock", size: 220 })];
    const m = paneMap({ mode: 2, items: base }, "d", [], name);
    expect(m.dock).toMatchObject({ id: "d", appId: "dev.mini.term", col: -1, weight: 1, pane: "dock", dock: true, focused: true, title: "dev.mini.term" });
    expect(m.span).toBe("first");
    expect(m.cells.some((c) => c.dock)).toBe(false);
    expect(paneMap({ mode: 2, items: base, dockSpan: "all" }, "a", [], name).span).toBe("all");
  });
  it("titles a cell with the active row it owns, else the app's name", () => {
    const l: ShellLayout = { mode: 2, items: [item("a", BROWSER), item("b", BROWSER)] };
    const rows = [own(BROWSER, "t1", "a", { title: "Docs", state: { active: true } }), own(BROWSER, "t2", "a", { title: "Other tab" }), own(BROWSER, "t3", "b", { title: "Not active" })];
    expect(paneMap(l, "a", rows, name).cells.map((c) => c.title)).toEqual(["Docs", "Browser"]);
  });
  it("passes the view to the namer, so a core page can go by its own title instead of \"core\"", () => {
    const l: ShellLayout = { mode: 2, items: [item("a", "core", { viewId: "settings" }), item("b", NOTES)] };
    const namer = (appId: string, viewId: string) => (appId === "core" ? ({ settings: "Settings" })[viewId] ?? viewId : name(appId));
    expect(paneMap(l, "a", [], namer).cells.map((c) => c.title)).toEqual(["Settings", "Notes"]);
    // A page that shows something of its own is named from the pane, which comes third.
    expect(paneMap(l, "a", [], (_app, _view, it) => `pane ${it.id}`).cells.map((c) => c.title)).toEqual(["pane a", "pane b"]);
  });

  describe("paneOf", () => {
    const l: ShellLayout = { mode: 3, items: [item("a", BROWSER), item("b", NOTES), item("c", BROWSER), item("d", "dev.mini.term", { slot: "dock" }), item("h", AGENT)] };
    const m = paneMap(l, "a", [], name);
    it("follows ownerInstance to the column or the dock", () => {
      const active = { state: { active: true } };
      expect(m.paneOf(own(BROWSER, "x", "a", active))).toBe("left");
      expect(m.paneOf(own(NOTES, "x", "b", active))).toBe("middle");
      expect(m.paneOf(own(BROWSER, "x", "c", active))).toBe("right");
      expect(m.paneOf(own("dev.mini.term", "x", "d", active))).toBe("dock");
      expect(m.paneOf(own(BROWSER, "inactive", "a"))).toBeNull();
      expect(m.paneOf(own(BROWSER, "inactive", "a", { state: { active: false } }))).toBeNull();
    });
    it("is null for a pane that is not on screen, and does not guess for a row that names an owner", () => {
      expect(m.paneOf(own(AGENT, "x", "h"))).toBeNull();
      expect(m.paneOf(own(BROWSER, "x", "gone", { state: { active: true } }))).toBeNull();
    });
    it("puts an active row without an owner in the one pane its app is shown in", () => {
      expect(m.paneOf(own(NOTES, "x", undefined, { state: { active: true } }))).toBe("middle");
      expect(m.paneOf(own("dev.mini.term", "x", undefined, { state: { active: true } }))).toBe("dock");
      expect(m.paneOf(own(NOTES, "x", undefined))).toBeNull();
    });
    it("is null for an active row without an owner when its app is in two panes, or none", () => {
      expect(m.paneOf(own(BROWSER, "x", undefined, { state: { active: true } }))).toBeNull();
      expect(m.paneOf(own(AGENT, "x", undefined, { state: { active: true } }))).toBeNull();
    });
  });
});

describe("many items of one app in the Tabs lens", () => {
  const notes = Array.from({ length: 9 }, (_, i): SbEntry => ({ appId: NOTES, id: `n${i}`, kind: "item", title: `Note ${i}`, lastActiveAt: t(15, 40 - i) }));
  it("shows the newest few and folds the rest, and leaves out the way to all of them", () => {
    const m = buildLensTabs([tab("Lo-fi", { lastActiveAt: t(15, 20) }), ...notes, { appId: NOTES, id: "all", kind: "item", title: "All notes" }], NOW, name);
    expect(titles(m.rows.map((r) => r.entry))).toEqual(["Note 0", "Note 1", "Note 2", "Note 3", "Note 4", "Lo-fi"]);
    expect(titles(m.earlier!.rows.map((r) => r.entry))).toEqual(["Note 5", "Note 6", "Note 7", "Note 8"]);
  });
});
