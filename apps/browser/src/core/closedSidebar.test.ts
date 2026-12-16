// Flows TAB-33 and TAB-11, the Browser's pure side: the closed ring keeps when a tab was opened, today's part of it becomes
// `closed:` sidebar entries with stable ids, and reopening from the sidebar takes exactly those records out of the ring.
import { describe, expect, it } from "vitest";
import { CLOSED_CAP, CLOSED_ID, closedEntry, closedIds, closedToday, isClosedId, readClosed, takeClosedById, type ClosedTab } from "./closed";
import { CLOSED_SUBTITLE, closedEntries, MAX_ENTRIES, REOPEN_ACTION } from "./sidebar";

const at = (h: number, m = 0, day = 10) => new Date(2026, 11, day, h, m).getTime();
const NOW = at(15);
const rec = (n: number, extra: Partial<ClosedTab> = {}): ClosedTab => ({ url: `https://s${n}.example/p`, title: `Page ${n}`, closedAt: at(9 + n), ...extra });
const tab = (over: Record<string, unknown> = {}) => ({ url: "https://a.example/x", title: "A", private: false, agent: false, pinned: false, group: null as string | null, ...over });

describe("the ring keeps when a tab was opened", () => {
  it("records openedAt from the tab, and only a time at or before the close", () => {
    expect(closedEntry(tab({ openedAt: 100 }), [], undefined, 500)?.openedAt).toBe(100);
    expect(closedEntry(tab({ openedAt: 900 }), [], undefined, 500)).not.toHaveProperty("openedAt");
    expect(closedEntry(tab({}), [], undefined, 500)).not.toHaveProperty("openedAt");
  });
  it("reads it back from storage, dropping a bad value, and keeps older records without it", () => {
    expect(readClosed([
      { url: "https://a.example/", title: "A", closedAt: 50, openedAt: 10 },
      { url: "https://b.example/", title: "B", closedAt: 50, openedAt: "10" },
      { url: "https://c.example/", title: "C", closedAt: 50, openedAt: 99 },
      { url: "https://d.example/", title: "D", closedAt: 50 },
    ]).map((e) => e.openedAt)).toEqual([10, undefined, undefined, undefined]);
  });
});

describe("closed tabs as sidebar entries", () => {
  it("publishes no group for a pinned record, so the shell never lists a group that reopening would not restore", () => {
    const grp = { id: "g1", name: "Trip", color: "#336699" };
    const [pinned, plain] = closedEntries([rec(2, { pinned: true, group: grp }), rec(1, { group: grp })], { now: NOW });
    expect(pinned).not.toHaveProperty("group");
    expect(plain?.group).toEqual({ id: "g1", title: "Trip", color: "#336699" });
  });

  it("gives each record a stable id with the closed: prefix, unique even for the same address closed in the same instant", () => {
    const list = [rec(1), rec(2), { ...rec(2) }];
    const ids = closedIds(list);
    expect(ids.every((id) => id.startsWith(CLOSED_ID) && isClosedId(id))).toBe(true);
    expect(new Set(ids).size).toBe(3);
    expect(closedIds(list)).toEqual(ids);
    expect(closedIds([rec(1)])[0]).toBe(ids[0]);
    expect(isClosedId("t_abc")).toBe(false);
    expect(isClosedId(7)).toBe(false);
  });

  it("lists only what closed today, up to now, newest first as the ring keeps it", () => {
    const list = [rec(5), rec(1), rec(0, { closedAt: at(22, 0, 9) }), rec(9, { closedAt: at(16) })];
    expect(closedToday(list, NOW).map((x) => x.tab.title)).toEqual(["Page 5", "Page 1"]);
  });

  it("builds a tab entry with the closed word, its group, when it opened and closed, and one Reopen action", () => {
    const list = [rec(2, { openedAt: at(8), group: { id: "g1", name: "Research", color: "#336699" } }), rec(1)];
    const [a, b] = closedEntries(list, { now: NOW, icons: { "s2.example": "data:image/png;base64,AAAA" } });
    expect(a).toMatchObject({
      id: closedIds(list)[0], kind: "tab", title: "Page 2", subtitle: CLOSED_SUBTITLE, url: "https://s2.example/p", icon: "data:image/png;base64,AAAA",
      group: { id: "g1", title: "Research", color: "#336699" }, openedAt: at(8), lastActiveAt: at(11), actions: [{ id: REOPEN_ACTION, label: "Reopen tab" }],
    });
    // No opened time kept (an older record): it counts from its close. A missing icon falls back to a drawn one.
    expect(b).toMatchObject({ openedAt: at(10), lastActiveAt: at(10) });
    expect(b?.icon).toMatch(/^data:image\/svg\+xml/);
    for (const e of [a, b]) {
      expect(e).not.toHaveProperty("state");
      expect(e).not.toHaveProperty("ownerInstance");
      expect(e).not.toHaveProperty("private");
    }
  });

  it("drops a group colour the host would refuse, never the entry", () => {
    const [e] = closedEntries([rec(1, { group: { id: "g", name: "G", color: "url(x)" } })], { now: NOW });
    expect(e?.group).toEqual({ id: "g", title: "G" });
    expect(closedEntries([rec(1, { group: { id: "g", name: "G", color: "teal" } })], { now: NOW })[0]?.group?.color).toBe("teal");
  });

  it("fits in the room the live tabs leave under the host's limit", () => {
    const list = Array.from({ length: CLOSED_CAP }, (_, i) => rec(1, { url: `https://x.example/${i}`, closedAt: at(10, i) }));
    expect(closedEntries(list, { now: NOW, room: 3 })).toHaveLength(3);
    expect(closedEntries(list, { now: NOW, room: -4 })).toHaveLength(0);
    expect(closedEntries(list, { now: NOW })).toHaveLength(CLOSED_CAP);
    expect(MAX_ENTRIES).toBe(500);
  });
});

describe("taking records out of the ring from the sidebar", () => {
  it("takes exactly the ids asked for, in the ring's order, and leaves the rest", () => {
    const list = [rec(3), rec(2), rec(1)];
    const ids = closedIds(list);
    const { taken, rest } = takeClosedById(list, [ids[2] ?? "", ids[0] ?? ""]);
    expect(taken.map((e) => e.title)).toEqual(["Page 3", "Page 1"]);
    expect(rest.map((e) => e.title)).toEqual(["Page 2"]);
  });
  it("skips an id that is gone, so a second press reopens nothing twice", () => {
    const list = [rec(3), rec(2)];
    const [first] = closedIds(list);
    const once = takeClosedById(list, [first ?? ""]);
    expect(once.taken).toHaveLength(1);
    expect(takeClosedById(once.rest, [first ?? ""]).taken).toEqual([]);
    expect(takeClosedById(list, ["closed:nope"])).toEqual({ taken: [], rest: list });
  });
});

it("keeps a visible closed-tab row bound to its original profile when another close has the same URL and timestamp", () => {
  const first: ClosedTab = { url: "https://docs.example/start", title: "Project A", closedAt: 100, tabId: "project_a", profile: "project-a" };
  const second: ClosedTab = { ...first, title: "Project B", tabId: "project_b", profile: "project-b" };
  const [shown] = closedIds([first]);
  if (!shown) throw new Error("Missing closed-tab row ID");
  expect(takeClosedById([second, first], [shown])).toEqual({ taken: [first], rest: [second] });
});
