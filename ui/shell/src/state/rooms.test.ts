// @vitest-environment happy-dom
// Rooms (state/rooms.ts): the pure model. A room is a saved arrangement plus what each pane held; see ROOMS-SPEC.md.
import { describe, expect, it } from "vitest";
import { columns, dockOf, type ShellLayout, type ViewItem } from "./layout";
import {
  MAX_MEMBERS, MAX_RECENT, MAX_ROOMS, SUGGEST_GAP, SUGGEST_MS, addKin, addMember, addRoom, arrangementSig, cellsOf, cleanUrl, deleteRoom, dismissSuggestion, emptyRooms, hallway,
  isRoomOnScreen, isSplit, moveRoom, newRoomId, noteArrangement, orderedRooms, paneKeyOf, parseRooms, putRoom, refOf, removeMember, renameRoom, resizeRoom, restoreRoom, roomFromArrangement,
  roomLayout, roomOfEntry, roomRows, serializeRooms, shouldSuggest, sigOfSaved, snapWeight, suggestionText, restoreStep, syncRoom, tabsOf, tabsToRestore, unpinRoom, visitRoom, zoomRoom, type Room, type RoomsState,
} from "./rooms";
import type { BundleEnv } from "./savedLayouts";
import type { SbEntry } from "./sidebarModel";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: `${appId} ${id}`, ...extra });
const T0 = new Date(2026, 11, 8, 9, 0).getTime();
const DAY = 24 * 3_600_000;
let n = 0;
const benv = (maxCols: 1 | 2 | 3 = 3): BundleEnv => ({ maxCols, canDock: () => true, available: () => true, reuse: () => undefined, makeId: () => `new${++n}` });

const split: ShellLayout = { mode: 2, items: [v("b", "browser"), v("ed", "editor")] };
const tabs = [
  e("browser", "t1", { ownerInstance: "b", state: { active: true }, lastActiveAt: T0 }),
  e("browser", "t2", { ownerInstance: "b", lastActiveAt: T0 - 10 }),
  e("browser", "t3", { ownerInstance: "b", lastActiveAt: T0 - 5, private: true }),
  e("editor", "f1", { state: { active: true } }),
  e("editor", "f2", { lastActiveAt: T0 - 1 }),
];
const room = (o: Partial<Room> = {}, l: ShellLayout = split, es: SbEntry[] = tabs): Room => ({
  ...roomFromArrangement(l, es, { maxCols: 3, now: T0 }, { id: o.id ?? "rm_aaaa1111", name: o.name ?? "Research", origin: "save", focusedId: "ed" }),
  ...o,
});

describe("arrangements", () => {
  it("signs an arrangement by its columns and dock, not by what the panes show", () => {
    expect(arrangementSig(split)).toBe("2|browser:main,editor:main|");
    const other: ShellLayout = { mode: 2, items: [v("x", "browser", "pane", { params: { url: "https://a.example" }, size: 2 }), v("y", "editor")] };
    expect(arrangementSig(other)).toBe(arrangementSig(split));
    expect(arrangementSig({ mode: 1, items: [v("a"), v("d", "term", "dock")] })).toBe("1|a:main|term:main");
  });

  it("counts two panes, or a pane and a dock, as a split", () => {
    expect(isSplit(split)).toBe(true);
    expect(isSplit({ mode: 1, items: [v("a")] })).toBe(false);
    expect(isSplit({ mode: 1, items: [v("a"), v("d", "t", "dock")] })).toBe(true);
  });

  it("finds a view's pane key", () => {
    const l: ShellLayout = { mode: 2, items: [v("a"), v("b"), v("d", "t", "dock"), v("s", "n", "sidebar-panel")] };
    expect(["a", "b", "d", "s", "nope"].map((id) => paneKeyOf(l, id))).toEqual(["c0", "c1", "dock", "side", null]);
  });
});

describe("entries", () => {
  it("keeps only the origin and path of a web address", () => {
    expect(cleanUrl("https://ex.com/a/b?token=1#x")).toBe("https://ex.com/a/b");
    expect(cleanUrl("file:///etc/passwd")).toBeUndefined();
    expect(cleanUrl("not a url")).toBeUndefined();
  });

  it("never makes a reference to a private or redacted entry", () => {
    expect(refOf(e("a", "1", { private: true }))).toBeNull();
    expect(refOf(e("a", "1", { redacted: true }))).toBeNull();
    expect(refOf(e("a", "1", { title: "x".repeat(300), url: "https://ex.com/p?q=1" }))).toEqual({ appId: "a", id: "1", title: "x".repeat(120), url: "https://ex.com/p" });
  });

  it("remembers what each pane held, the active tab apart, private tabs left out", () => {
    const t = tabsOf(split, tabs);
    expect(t.c0?.active?.id).toBe("t1");
    expect(t.c0?.recent.map((r) => r.id)).toEqual(["t2"]);
    // The editor shows in one pane only, so its rows with no owner belong to it.
    expect(t.c1?.active?.id).toBe("f1");
    expect(t.c1?.recent.map((r) => r.id)).toEqual(["f2"]);
  });

  it("keeps at most six recent tabs a pane", () => {
    const many = Array.from({ length: 10 }, (_, i) => e("browser", `t${i}`, { ownerInstance: "b", lastActiveAt: T0 - i }));
    expect(tabsOf(split, many).c0?.recent).toHaveLength(MAX_RECENT);
  });
});

describe("making and entering a room", () => {
  it("makes a bundle from the screen with the focused pane", () => {
    const r = room();
    expect(r.layout.kind).toBe("bundle");
    expect(r.layout.panes?.map((p) => p.appId)).toEqual(["browser", "editor"]);
    expect(r.focus).toBe("c1");
    expect(r.visits).toEqual([T0]);
    expect(newRoomId(() => 0.5)).toMatch(/^rm_[a-z0-9]{8}$/);
  });

  it("puts the room's views back in its columns and focuses its pane", () => {
    const r = room();
    const now: ShellLayout = { mode: 1, items: [v("x", "notes")] };
    const out = roomLayout(r, now, benv());
    expect(columns(out.layout).map((c) => c.appId)).toEqual(["browser", "editor"]);
    expect(out.focusKey).toBe("c1");
    expect(out.focus).toBe(columns(out.layout)[1]!.id);
    expect(out.closed.map((c) => c.id)).toEqual(["x"]);
    expect(isRoomOnScreen(r, out.layout, 3)).toBe(true);
    expect(isRoomOnScreen(r, now, 3)).toBe(false);
  });

  it("shows a zoomed room's pane alone", () => {
    const r = { ...room(), zoom: "c1" as const };
    const out = roomLayout(r, split, benv());
    expect(columns(out.layout).map((c) => c.appId)).toEqual(["editor"]);
    expect(out.focusKey).toBe("c0");
    expect(cellsOf(r).cols.map((c) => c.appId)).toEqual(["editor"]);
  });
});

describe("autosave", () => {
  it("takes the arrangement, tabs and focus back into the room", () => {
    const r = room();
    const three: ShellLayout = { mode: 3, items: [v("b", "browser"), v("ed", "editor"), v("tm", "term")] };
    const next = syncRoom(r, three, tabs, { maxCols: 3, now: T0 + 1 }, "tm");
    expect(next.layout.mode).toBe(3);
    expect(next.focus).toBe("c2");
    expect(next.updatedAt).toBe(T0 + 1);
  });

  it("keeps the room's columns when the window is too narrow to show them", () => {
    const r = room();
    const one: ShellLayout = { mode: 1, items: [v("b", "browser")] };
    const next = syncRoom(r, one, [e("browser", "t9", { ownerInstance: "b", state: { active: true } })], { maxCols: 1, now: T0 + 1 }, "b");
    expect(next.layout).toBe(r.layout);
    expect(next.tabs.c0?.active?.id).toBe("t9");
    // The editor's pane is not on screen: it keeps what it had.
    expect(next.tabs.c1?.active?.id).toBe("f1");
  });

  it("keeps a pane's tabs while its app has published nothing", () => {
    const r = room();
    const next = syncRoom(r, split, [], { maxCols: 3, now: T0 + 1 });
    expect(next.tabs.c0?.active?.id).toBe("t1");
  });
});

describe("the tab each pane was on", () => {
  it("lists a tab for every pane that still shows the room's app", () => {
    expect(tabsToRestore(room(), split).map((t) => [t.key, t.viewId, t.ref.id])).toEqual([["c0", "b", "t1"], ["c1", "ed", "f1"]]);
    // Another app sits in the second column now, and the first pane had no tab open.
    const r = room({ tabs: { c0: { active: null, recent: [] }, c1: must(room().tabs.c1) } });
    expect(tabsToRestore(r, { mode: 2, items: [v("b", "browser"), v("n", "notes")] })).toEqual([]);
  });

  it("follows the pane that is shown alone, not the first column", () => {
    const r = room({ zoom: "c1" });
    const alone: ShellLayout = { mode: 1, items: [v("ed", "editor")] };
    expect(tabsToRestore(r, alone).map((t) => [t.key, t.viewId, t.ref.id])).toEqual([["c1", "ed", "f1"]]);
    const next = syncRoom(r, alone, [e("editor", "f2", { state: { active: true } })], { maxCols: 3, now: T0 + 1 }, "ed");
    expect(next.tabs.c1?.active?.id).toBe("f2");
    expect(next.tabs.c0?.active?.id).toBe("t1");
  });

  it("keeps what the room remembers for a pane still being restored", () => {
    const now = [e("browser", "t2", { ownerInstance: "b", state: { active: true } }), e("editor", "f2", { state: { active: true } })];
    const next = syncRoom(room(), split, now, { maxCols: 3, now: T0 + 1, restoring: new Set(["c0"]) });
    expect(next.tabs.c0?.active?.id).toBe("t1");
    expect(next.tabs.c1?.active?.id).toBe("f2");
  });

  it("believes the pane over the row when both say which tab is open", () => {
    // Two Browser panes: the last one to publish cleared the other's active mark.
    const two: ShellLayout = { mode: 2, items: [v("b", "browser"), v("b2", "browser")] };
    const rows = [e("browser", "t1", { ownerInstance: "b" }), e("browser", "t2", { ownerInstance: "b2", state: { active: true } }), e("browser", "t3", { ownerInstance: "b2" })];
    const said: Record<string, string | null> = { b: "t1", b2: null };
    const t = tabsOf(two, rows, 2, (id) => said[id]);
    expect(t.c0?.active?.id).toBe("t1");
    // The second pane shows a private tab: nothing is remembered as open there.
    expect(t.c1?.active).toBeNull();
    const want = { key: "c0" as const, viewId: "b", ref: { appId: "browser", id: "t1" } };
    expect(restoreStep(want, rows, new Set(["b", "b2"]))).toBe("show");
    expect(restoreStep(want, rows, new Set(["b", "b2"]), (id) => said[id])).toBe("done");
  });
});

describe("the miniature", () => {
  it("draws columns at their ratios, the dock as a band and the side panel as a notch", () => {
    const l: ShellLayout = { mode: 2, items: [v("a", "a", "pane", { size: 2 }), v("b", "b", "pane", { size: 1 }), v("d", "t", "dock"), v("s", "n", "sidebar-panel")], dockSpan: "all" };
    const c = cellsOf(room({}, l, []));
    expect(c.cols.map((x) => Math.round(x.w * 100))).toEqual([67, 33]);
    expect(Math.round(c.cols[1]!.x * 100)).toBe(67);
    expect(c.dock).toMatchObject({ appId: "t", span: "all", w: 1 });
    expect(c.side?.appId).toBe("n");
  });

  it("snaps to the detents and keeps each side wide enough", () => {
    expect(snapWeight(0.49)).toBe(0.5);
    expect(snapWeight(0.4)).toBe(0.4);
    const r = room();
    const wider = resizeRoom(r, 0, 0.16, { stageW: 1200, now: T0 + 1 });
    expect(cellsOf(wider).cols.map((x) => Math.round(x.w * 100))).toEqual([67, 33]);
    const free = resizeRoom(r, 0, 0.6, { stageW: 1200, free: true, now: T0 + 1 });
    expect(Math.round(cellsOf(free).cols[1]!.w * 1200)).toBeGreaterThanOrEqual(280);
    expect(resizeRoom(r, 5, 0.1, { stageW: 1200, now: T0 })).toBe(r);
  });
});

describe("the list", () => {
  const three = (): RoomsState => {
    let s = emptyRooms();
    s = addRoom(s, room({ id: "rm_aaaa0001", name: "A", visitedAt: T0 - 3 }));
    s = addRoom(s, room({ id: "rm_aaaa0002", name: "B", visitedAt: T0 - 1 }));
    s = addRoom(s, room({ id: "rm_aaaa0003", name: "C", visitedAt: T0 - 2 }));
    return s;
  };

  it("orders by last visit, with placed rooms first", () => {
    expect(orderedRooms(three().rooms).map((r) => r.name)).toEqual(["B", "C", "A"]);
    const moved = moveRoom(three(), "rm_aaaa0001", 0, T0);
    expect(orderedRooms(moved.rooms).map((r) => r.name)).toEqual(["A", "B", "C"]);
    expect(orderedRooms(unpinRoom(moved, "rm_aaaa0001", T0).rooms).map((r) => r.name)).toEqual(["B", "C", "A"]);
    const visited = visitRoom(three(), "rm_aaaa0001", T0 + 5);
    expect(orderedRooms(visited.rooms)[0]!.name).toBe("A");
  });

  it("refuses a 25th room and a taken id", () => {
    let s = emptyRooms();
    for (let i = 0; i < MAX_ROOMS + 2; i++) s = addRoom(s, room({ id: `rm_${String(i).padStart(8, "0")}` }));
    expect(s.rooms).toHaveLength(MAX_ROOMS);
    expect(addRoom(three(), room({ id: "rm_aaaa0001" })).rooms).toHaveLength(3);
  });

  it("renames, keeping the old name for an empty one", () => {
    expect(renameRoom(three(), "rm_aaaa0001", "  Deep   work ", T0).rooms.find((r) => r.id === "rm_aaaa0001")?.name).toBe("Deep work");
    expect(renameRoom(three(), "rm_aaaa0001", "   ", T0).rooms.find((r) => r.id === "rm_aaaa0001")?.name).toBe("A");
  });

  it("deletes with an undo that puts the room back at its place", () => {
    const s = three();
    const { state, removed, index } = deleteRoom(s, "rm_aaaa0002");
    expect(state.rooms.map((r) => r.name)).toEqual(["C", "A"]);
    expect(restoreRoom(state, removed!, index).rooms.map((r) => r.name)).toEqual(s.rooms.map((r) => r.name));
    expect(deleteRoom(s, "nope").removed).toBeNull();
  });

  it("drops an autosave older than what is stored", () => {
    const s = three();
    const r = s.rooms[0]!;
    expect(putRoom(s, { ...r, name: "old", updatedAt: r.updatedAt - 1 }).rooms[0]!.name).toBe(r.name);
    expect(putRoom(s, { ...r, name: "new", updatedAt: r.updatedAt + 1 }).rooms[0]!.name).toBe("new");
    expect(zoomRoom(s, r.id, "c1", T0).rooms[0]!.zoom).toBe("c1");
  });
});

describe("membership", () => {
  it("keeps an entry in one room at a time and leaves private ones out", () => {
    let s = addRoom(addRoom(emptyRooms(), room({ id: "rm_aaaa0001" }, split, [])), room({ id: "rm_aaaa0002" }, split, []));
    const note = e("notes", "n1");
    s = addMember(s, "rm_aaaa0001", note, T0);
    expect(roomOfEntry(s.rooms, note)?.id).toBe("rm_aaaa0001");
    s = addMember(s, "rm_aaaa0002", note, T0);
    expect(roomOfEntry(s.rooms, note)?.id).toBe("rm_aaaa0002");
    expect(s.rooms.find((r) => r.id === "rm_aaaa0001")!.members).toHaveLength(0);
    expect(addMember(s, "rm_aaaa0001", e("notes", "p", { private: true }), T0)).toBe(s);
    s = removeMember(s, note, T0);
    expect(roomOfEntry(s.rooms, note)).toBeNull();
  });

  it("keeps at most forty members", () => {
    let s = addRoom(emptyRooms(), room({}, split, []));
    for (let i = 0; i < MAX_MEMBERS + 5; i++) s = addMember(s, "rm_aaaa1111", e("notes", `n${i}`), T0);
    expect(s.rooms[0]!.members).toHaveLength(MAX_MEMBERS);
  });

  it("lists a room's live rows, focused pane first, and leaves the rest in the hallway", () => {
    const r = room();
    const rows = roomRows(r, tabs);
    expect(rows.map((x) => x.entry.id)).toEqual(["f1", "f2", "t1", "t2"]);
    expect(rows[0]!.pane).toBe("c1");
    const loose = e("notes", "n1");
    const { loose: hall } = hallway([r], [...tabs, loose]);
    expect(hall.map((x) => x.id)).toEqual(expect.arrayContaining(["n1", "t3"]));
    expect(hall.map((x) => x.id)).not.toContain("t1");
  });

  it("counts a stack's tabs as members of the room made from it", () => {
    const g = { id: "g1", title: "Trip" };
    const a = e("browser", "s1", { group: g });
    const r = { ...room({}, split, []), stack: "g:browser:g1" };
    expect(roomOfEntry([r], a)?.id).toBe(r.id);
    expect(hallway([r], [a, e("browser", "s2", { group: g })]).piles).toHaveLength(0);
  });
});

describe("suggesting a room", () => {
  const l = split;
  it("offers a split seen on two days, or for ten minutes", () => {
    let s = noteArrangement(emptyRooms(), l, 3, T0);
    expect(shouldSuggest(s, l, 3, T0)).toBe(false);
    s = noteArrangement(s, l, 3, T0 + DAY);
    expect(shouldSuggest(s, l, 3, T0 + DAY)).toBe(true);
    const long = noteArrangement(noteArrangement(emptyRooms(), l, 3, T0), l, 3, T0 + SUGGEST_MS, SUGGEST_MS);
    expect(shouldSuggest(long, l, 3, T0 + SUGGEST_MS)).toBe(true);
  });

  it("never for one pane, a dismissed split, one a room makes, or twice in a day", () => {
    const one: ShellLayout = { mode: 1, items: [v("a")] };
    expect(noteArrangement(emptyRooms(), one, 3, T0).seen).toEqual({});
    let s = noteArrangement(noteArrangement(emptyRooms(), l, 3, T0), l, 3, T0 + DAY);
    const d = dismissSuggestion(s, l, 3, T0 + DAY);
    expect(shouldSuggest(d, l, 3, T0 + 3 * DAY)).toBe(false);
    expect(shouldSuggest({ ...s, suggestedAt: T0 + DAY - 1 }, l, 3, T0 + DAY)).toBe(false);
    expect(shouldSuggest({ ...s, suggestedAt: T0 + DAY - SUGGEST_GAP - 1 }, l, 3, T0 + DAY)).toBe(true);
    s = addRoom(s, room());
    expect(s.seen[sigOfSaved(s.rooms[0]!.layout)]).toBeUndefined();
    expect(shouldSuggest(s, l, 3, T0 + DAY)).toBe(false);
  });

  it("says which apps keep being opened together", () => {
    const name = (a: string) => ({ browser: "Browser", editor: "Editor", term: "Terminal" })[a] ?? a;
    expect(suggestionText(split, name)).toBe("You keep opening Browser beside Editor.");
    expect(suggestionText({ mode: 1, items: [v("b", "browser"), v("t", "term", "dock")] }, name)).toBe("You keep opening Browser with Terminal in the dock.");
    expect(dockOf({ mode: 1, items: [v("t", "term", "dock")] })?.appId).toBe("term");
  });
});

describe("Kin", () => {
  it("keeps three inbound links, newest first, and refuses unknown relations", () => {
    let r = { appId: "a", id: "1" };
    for (let i = 0; i < 5; i++) r = addKin(r, { rel: "opened", from: { appId: "b", id: `${i}` }, at: i });
    expect(r).toMatchObject({ from: [{ from: { id: "4" } }, { from: { id: "3" } }, { from: { id: "2" } }] });
    expect(addKin(r, { rel: "stole" as never, from: { appId: "x", id: "y" }, at: 0 })).toBe(r);
  });
});

describe("storage", () => {
  it("round-trips and drops what it cannot use", () => {
    const s = addRoom(emptyRooms(), room());
    const back = parseRooms(serializeRooms(s));
    expect(back.rooms).toHaveLength(1);
    expect(back.rooms[0]!.tabs.c0?.active?.id).toBe("t1");
    expect(parseRooms("{bad json")).toEqual(emptyRooms());
    expect(parseRooms({ v: 2, rooms: [] })).toEqual(emptyRooms());
    const junk = parseRooms({ v: 1, rooms: [{ id: "nope" }, { ...s.rooms[0], id: "rm_x!" }, s.rooms[0], s.rooms[0]], seen: { k: { n: "x" } }, dismissed: [1, "a"] });
    expect(junk.rooms).toHaveLength(1);
    expect(junk.seen).toEqual({});
    expect(junk.dismissed).toEqual(["a"]);
  });

  it("strips addresses down to origin and path when reading back", () => {
    const s = addRoom(emptyRooms(), room());
    const raw = JSON.parse(serializeRooms(s));
    raw.rooms[0].tabs.c0.active.url = "https://ex.com/a?secret=1";
    expect(parseRooms(raw).rooms[0]!.tabs.c0?.active?.url).toBe("https://ex.com/a");
  });

  it("trims recents first to stay under the cap", () => {
    const s = addRoom(emptyRooms(), room());
    const full = serializeRooms(s);
    const small = serializeRooms(s, full.length - 1);
    expect(JSON.parse(small).rooms[0].tabs.c0.recent).toEqual([]);
  });
});
