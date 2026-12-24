// The parts of the sidebar's model that the open apps use: whose row an entry is under, and how a long list of documents folds.
import { describe, expect, it } from "vitest";
import { buildArc, buildDay, buildInbox, buildStacks, foldPile, pileSubtitle, pinnedRow, rowsByApp, splitEarlierEntries, splitItems, splitRecentNodes, type Node, type SbEntry } from "./sidebarModel";

const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "item", title: id, ...extra });
const ids = (l: readonly SbEntry[] | undefined) => l?.map((x) => x.id);
const DAY = 86_400_000;

describe("rowsByApp", () => {
  it("gives each open app its rows and leaves the rest", () => {
    const { of, rest } = rowsByApp([e("canvas", "a"), e("notes", "b"), e("canvas", "c")], ["canvas"]);
    expect(ids(of.get("canvas"))).toEqual(["a", "c"]);
    expect(ids(rest)).toEqual(["b"]);
  });
  it("keeps a tab with the chat that opened it, and a tab opened from another tab with its app", () => {
    const list = [e("agent", "chat", { kind: "chat" }), e("browser", "t1", { kind: "tab", parentId: "chat" }), e("browser", "t2", { kind: "tab" }), e("browser", "t3", { kind: "tab", parentId: "t2" })];
    const { of } = rowsByApp(list, ["agent", "browser"]);
    expect(ids(of.get("agent"))).toEqual(["chat", "t1"]);
    expect(ids(of.get("browser"))).toEqual(["t2", "t3"]);
  });
});

describe("an open app's documents", () => {
  const node = (entry: SbEntry): Node => ({ entry, children: [] }) as unknown as Node;
  it("fold past the newest few, never because they are old, and never a single one", () => {
    const old = Array.from({ length: 9 }, (_, i) => node(e("canvas", `b${i}`, { lastActiveAt: i * DAY })));
    const { fresh, earlier } = splitRecentNodes(old, 5);
    expect(fresh.map((n) => n.entry.id)).toEqual(["b4", "b5", "b6", "b7", "b8"]);
    expect(earlier).toHaveLength(4);
    expect(splitRecentNodes(old.slice(0, 6), 5).earlier).toEqual([]);
  });
  it("only fold under an open app", () => {
    const many = Array.from({ length: 12 }, (_, i) => e("canvas", `b${i}`, { lastActiveAt: i + 1 }));
    expect(buildArc(many, 100).sections[0]?.earlier).toHaveLength(0);
    const s = buildArc(many, 100, undefined, true).sections[0]!;
    expect(s.earlier.length).toBeGreaterThan(0);
    expect(s.nodes.length + s.earlier.length).toBe(12);
    expect(s.earlierLabel).toBe("More");
  });
});

/** What Notes sends: its pinned notes, the newest others, and the way to the rest. */
const PIN = [{ id: "unpin", label: "Unpin" }], NOTE = [{ id: "pin", label: "Pin" }];
const pinned = (id: string, at: number) => e("notes", id, { lastActiveAt: at, actions: PIN });
const note = (i: number) => e("notes", `n${i}`, { lastActiveAt: 100 + i, actions: NOTE });
const ALL = e("notes", "all-notes", { title: "All notes" });
const newestFirst = (n: number) => Array.from({ length: n }, (_, i) => note(n - i));

describe("rows the person pinned in an app", () => {
  it("are told by the app's Unpin, and never on a row that is hidden from view", () => {
    expect(pinnedRow(pinned("p", 1))).toBe(true);
    expect(pinnedRow(note(1))).toBe(false);
    expect(pinnedRow({ ...pinned("p", 1), redacted: true })).toBe(false);
    // A pinned tab has its tile and says so there.
    expect(pinnedRow(e("browser", "t", { kind: "tab", actions: PIN }))).toBe(false);
  });
  it("stay in sight before newer ones, which keep two rows", () => {
    const rows = [pinned("a", 3), pinned("b", 2), pinned("c", 1), ...newestFirst(9)];
    const { fresh, earlier } = splitItems(rows);
    expect(ids(fresh)).toEqual(["a", "b", "c", "n9", "n8"]);
    expect(earlier).toHaveLength(7);
    expect(ids(splitItems([pinned("a", 1), ...newestFirst(9)]).fresh)).toEqual(["a", "n9", "n8", "n7", "n6"]);
  });
  it("fold among themselves past the newest five", () => {
    const rows = [...Array.from({ length: 8 }, (_, i) => pinned(`p${8 - i}`, 8 - i)), ...newestFirst(4)];
    expect(ids(splitItems(rows).fresh)).toEqual(["p8", "p7", "p6", "p5", "p4", "n4", "n3"]);
  });
  it("keep a pinned chat out of Earlier however old it is", () => {
    const now = new Date(2026, 10, 10, 15).getTime();
    const chat = (id: string, lastActiveAt: number, extra: Partial<SbEntry> = {}) => e("agent", id, { kind: "chat", lastActiveAt, ...extra });
    const list = [chat("kept", now - 9 * DAY, { actions: PIN }), ...Array.from({ length: 8 }, (_, i) => chat(`c${i}`, now - i * 60_000))];
    const { fresh, earlier } = splitEarlierEntries(list, now);
    expect(ids(fresh)).toEqual(["kept", "c0", "c1", "c2", "c3"]);
    expect(earlier).toHaveLength(4);
  });
});

describe("the way to the rest of an app's list", () => {
  const list = [pinned("a", 1), ...newestFirst(9), ALL];
  it("comes after the fold and is not one of the rows", () => {
    const s = splitItems(list);
    expect(s.all?.id).toBe("all-notes");
    expect(ids([...s.fresh, ...s.earlier])).not.toContain("all-notes");
    expect(ids(s.fresh)).toHaveLength(5);
  });
  it("is only a last row with no time and nothing to do on it, after rows that have a time", () => {
    const board = e("canvas", "shared", { title: "Board", subtitle: "Shared board", actions: [] });
    expect(splitItems([board]).all).toBeNull();
    expect(splitItems([board, e("canvas", "b", { lastActiveAt: 1 })]).all).toBeNull();
    // The Editor's open files have no time either.
    expect(splitItems([pinned("a", 1), e("notes", "x", { actions: [{ id: "closeFile", label: "Close" }] })]).all).toBeNull();
    expect(splitItems([pinned("a", 1), { ...ALL, state: { active: true } }]).all).toBeNull();
  });
  it("is not counted in the app's section or group", () => {
    const s = buildArc(list, 200, undefined, true).sections[0]!;
    expect(s.count).toBe(10);
    expect(s.all?.id).toBe("all-notes");
    const p = buildStacks(list, 200).active!;
    expect(pileSubtitle(p)).toMatch(/^10 items/);
    expect(p.all?.id).toBe("all-notes");
  });
  it("has no place in the lists that go by time", () => {
    const now = new Date(2026, 10, 10, 15, 30).getTime();
    const recent = [note(1), note(2)].map((x) => ({ ...x, lastActiveAt: now - 60_000 }));
    expect(ids(buildDay([...recent, ALL], now).current)).toEqual(["n1", "n2"]);
    expect(ids(buildInbox([...recent, ALL], now).open)).toEqual(["n1", "n2"]);
  });
});

describe("a group that holds an app's items", () => {
  it("folds past the first few, as under an open app", () => {
    const p = buildStacks([...newestFirst(9), ALL], 200).active!;
    const f = foldPile(p, 200);
    expect(ids(f.fresh)).toEqual(["n9", "n8", "n7", "n6", "n5"]);
    expect(f.earlier).toHaveLength(4);
    expect(f.label).toBe("More");
    expect(f.noun).toBe("item");
  });
  it("lists a group of tabs whole", () => {
    const tabs = Array.from({ length: 9 }, (_, i) => e("browser", `t${i}`, { kind: "tab", group: { id: "g", title: "Work" }, lastActiveAt: i }));
    const f = foldPile(buildStacks(tabs, 200).active!, 200);
    expect(f.fresh).toHaveLength(9);
    expect(f.earlier).toEqual([]);
  });
});

describe("lists that go by time", () => {
  const now = new Date(2026, 10, 10, 15, 30).getTime();
  const many = Array.from({ length: 12 }, (_, i) => e("builder", `b${i}`, { lastActiveAt: now - (i + 1) * 1000 }));
  const tab = e("browser", "t", { kind: "tab", lastActiveAt: now });
  it("show the newest few of one app's items, and say how many more there are", () => {
    const d = buildDay([tab, ...many], now);
    expect(ids(d.current)).toEqual(["b4", "b3", "b2", "b1", "b0", "t"]);
    expect(d.more).toHaveLength(7);
    const box = buildInbox([tab, ...many], now);
    expect(ids(box.open)).toEqual(["t", "b0", "b1", "b2", "b3", "b4"]);
    expect(box.more).toHaveLength(7);
  });
  it("say nothing of more when there is none", () => {
    expect(buildDay([tab, ...many.slice(0, 5)], now).more).toEqual([]);
    expect(buildInbox([tab, ...many.slice(0, 5)], now).more).toEqual([]);
  });
});
