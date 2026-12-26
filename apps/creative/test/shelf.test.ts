// Groups, the archive and pins on the list of sessions (shelf.ts): where each session shows, and what may be kept.
import { afterEach, describe, expect, it } from "vitest";
import { listSessions, type Entry, type SessionInfo } from "../src/model";
import { archivedEntry, groupEntry, memberEntry, nextColor, NO_SHELF, oldOnes, organise, readPins, readShelf, searchSessions, shelfProblemOf, withoutArchived, writePin } from "../src/shelf";

const NOW = 1_800_000_000_000, H = 3_600_000, by = { id: "amy", name: "Amy" };
const s = (id: string, o: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title: id, kind: "meeting", by, at: NOW - H, ...o } });
const G = "gspring01", group = { id: groupEntry(G), value: { t: "group", name: "Spring launch", color: "blue", by, at: 1 } };
const inG = (id: string) => ({ id: memberEntry(id), value: { t: "member", group: G, by, at: 1 } });
const put = (id: string, at = 1) => ({ id: archivedEntry(id), value: { t: "archived", by, at } });
const ids = (rows: { session: string }[]) => rows.map((r) => r.session);

describe("where a session shows", () => {
  const list = listSessions([s("live", { starts: NOW - H, ends: NOW + H }), s("soon", { starts: NOW + H, ends: NOW + 2 * H }), s("a"), s("b"), s("c"), s("d")], NOW);
  it("is one place alone, and what is on now or still to come is never put away", () => {
    const o = organise(list, readShelf([group, inG("live"), inG("a"), inG("b"), put("live"), put("soon"), put("c")]), new Map([["b", 5], ["c", 6]]));
    expect([ids(o.now), ids(o.pinned), ids(o.next), ids(o.earlier), ids(o.archived)]).toEqual([["live"], ["b"], ["soon"], ["d"], ["c"]]);
    expect(o.groups.map((g) => [g.group.name, ids(g.rows), g.away])).toEqual([["Spring launch", ["a"], 2]]);
    expect(ids(withoutArchived(list, readShelf([put("c"), put("soon")])).earlier)).toEqual(["a", "b", "d"]);
  });
  it("is the plain list without groups, pins or an archive, and a session of a group that is gone is on it", () => {
    expect(organise(list, NO_SHELF, new Map())).toMatchObject({ now: list.now, next: list.next, earlier: list.earlier, pinned: [], groups: [], archived: [] });
    expect(ids(organise(list, readShelf([inG("a"), put("d")]), new Map()).earlier)).toEqual(["a", "b", "c"]);
  });
  it("puts the pinned last pinned first, and the archived last archived first", () => {
    const o = organise(list, readShelf([put("c", 1), put("d", 2)]), new Map([["a", 1], ["b", 2]]));
    expect([ids(o.pinned), ids(o.archived)]).toEqual([["b", "a"], ["d", "c"]]);
  });
  it("is found by its own words and its group's", () => {
    const shelf = readShelf([group, inG("a"), inG("soon")]);
    expect(ids(searchSessions(list, "SPRING", shelf.groupOf).earlier)).toEqual(["a"]);
    expect(ids(searchSessions(list, "launch soon", shelf.groupOf).next)).toEqual(["soon"]);
  });
  it("counts as old by when it ended", () => {
    const DAY = 24 * H, rows = listSessions([s("x", { at: NOW - 40 * DAY }), s("y", { at: NOW - 40 * DAY, starts: NOW - 2 * DAY, ends: NOW - 2 * DAY + H })], NOW).earlier;
    expect(ids(oldOnes(rows, NOW))).toEqual(["x"]);
  });
});

describe("what may be kept", () => {
  it("is a named group, a session's group or an archived session, each in its own place", () => {
    for (const e of [group, inG("a"), put("a")]) expect(shelfProblemOf(e.id, e.value)).toBeNull();
    const bad: [string, unknown][] = [[group.id, { ...group.value, name: "  " }], [group.id, { ...group.value, name: "x".repeat(61) }], [group.id, { ...group.value, color: "#f00" }], [memberEntry("a"), put("a").value],
      [archivedEntry("../x"), put("a").value], [memberEntry("a"), { ...inG("a").value, group: "spring" }], [archivedEntry("a"), { t: "archived", at: 1 }], ["other:a", { t: "other", by, at: 1 }]];
    for (const [id, v] of bad) expect(shelfProblemOf(id, v), id).not.toBeNull();
  });
  it("starts a new group in a colour no other has", () => {
    expect(nextColor([])).toBe("blue");
    expect(nextColor([{ id: G, name: "a", color: "blue" }])).toBe("green");
  });
});

describe("pins", () => {
  afterEach(() => localStorage.clear());
  const store = new Map<string, string>();
  globalThis.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(), key: () => null, length: 0 } as Storage;
  it("are kept for each workspace on this device, the latest sixty of them", () => {
    writePin("w1", "a", 5); writePin("w1", "b", 6); writePin("w1", "a", null);
    expect([[...readPins("w1").keys()], [...readPins("w2").keys()]]).toEqual([["b"], []]);
    for (let i = 0; i < 70; i++) writePin("w1", `s${i}`, 10 + i);
    expect([readPins("w1").size, readPins("w1").has("s69"), readPins("w1").has("b")]).toEqual([60, true, false]);
  });
});
