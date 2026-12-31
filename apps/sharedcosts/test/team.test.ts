import { describe, expect, it } from "vitest";
import { type Entry, type Group, NO_SUMS, sumsOf, type Team } from "../src/group";
import { changesFrom, fromRoom, groupProblem, listProblem, readListed, reads, type Row, rowsFor, same, toOwn, toShare, unreadCopy, type Whole } from "../src/team";

const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" };
const G = "g_abc", meta: Team = { scope: "w:1", project: "", place: "Mini HQ", by: ASHA, self: "u1" };
const entries: Entry[] = [
  { id: `${G}.b`, date: "2026-12-19", at: 20, amount: 4000, from: "p_ben", to: "me" },
  { id: `${G}.a`, date: "2026-12-18", at: 10, what: "Dinner", amount: 9000, paid: [["me", 9000]], split: "equally", of: [["me", 1], ["p_ben", 1], ["p_cara", 1]], note: "With tip" },
];
const group: Group = { id: G, name: "Flat", currency: "INR", people: [{ id: "me", name: "Me", me: true }, { id: "p_ben", name: "Ben" }, { id: "p_cara", name: "Cara" }], months: ["2026-12"], changed: 5, last: "me", sums: NO_SUMS };
const mine: Whole = { group: { ...group, sums: sumsOf(group, entries) }, entries };
/** What a Portal gives back: the same content, fields in another order, and null for what one side left out. */
const rowsOf = (w: Whole): Row[] => rowsFor(w, ASHA).map((r) => ({ id: r.id, at: 7, by: "u1", value: { extra: null, ...Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(r.value))).reverse()) } }));
const shared = toShare(mine, ASHA, "p_asha"), rows = rowsOf(shared);
const read = (r: Row[] = rows, team = meta): Whole => fromRoom(G, r, team) as Whole;

describe("sharing a group", () => {
  it("turns me into a person with a name, everywhere, and keeps every sum", () => {
    expect(shared.group.people).toEqual([{ id: "p_asha", name: "Asha", user: "u1" }, { id: "p_ben", name: "Ben" }, { id: "p_cara", name: "Cara" }]);
    expect(JSON.stringify(rows)).not.toContain('"me"');
    const got = read();
    expect(got.group.people[0]).toEqual({ id: "p_asha", name: "Asha", user: "u1", me: true });
    expect(got.group.sums).toEqual(mine.group.sums);
    expect(got.group.last).toBe("p_asha");
    expect(got.entries.map((e) => e.id)).toEqual([`${G}.b`, `${G}.a`]);
    expect(got.entries[1]).toMatchObject({ what: "Dinner", note: "With tip", by: ASHA });
  });
  it("keeps names apart when someone in the group is called like the person", () => {
    const twin = { ...group, people: [{ id: "me", name: "Me", me: true as const }, { id: "p_x", name: "asha" }] };
    expect(toShare({ group: twin, entries: [] }, ASHA, "p_asha").group.people[0]?.name).toBe("Asha 2");
  });
  it("comes back as it was, for whoever is linked", () => {
    const back = toOwn(read());
    expect(back.group.people).toEqual(group.people);
    expect(same(back.entries, entries)).toBe(true);
    expect(back.group.sums).toEqual(mine.group.sums);
    expect(back.group.last).toBe("me");
    expect("team" in back.group).toBe(false);
    // Someone who is not in it gets it with themselves added.
    const other = toOwn(read(rows, { ...meta, self: "u9" }));
    expect(other.group.people.map((p) => p.name)).toEqual(["Me", "Asha", "Ben", "Cara"]);
    expect(other.group.sums.mine).toBe(0);
  });
});

describe("reading a room", () => {
  it("knows nobody as the person until they are linked", () => {
    const got = read(rows, { ...meta, self: "u2" });
    expect(got.group.people.some((p) => p.me)).toBe(false);
    expect(got.group.sums.mine).toBe(0);
  });
  it("is nothing without its first entry, and leaves out what is damaged", () => {
    expect(fromRoom(G, rows.filter((r) => r.id !== "g"), meta)).toBeNull();
    const bad: Row[] = [
      { id: `e.${G}.c`, at: 1, value: { v: 1, date: "2026-13-40", at: 1, by: BEN, what: "X", cost: [{ amount: 5 }] } }, { id: "e.g_other.a", at: 1, value: rows.find((r) => r.id.startsWith("e."))?.value },
      { id: `e.${G}.d`, at: 1, value: null }, { id: "p.!", at: 1, value: { name: "X" } }, { id: "whatever", at: 1, value: 3 },
    ];
    expect(read([...rows, ...bad]).entries).toHaveLength(2);
    expect(read([...rows, ...bad]).group.people).toHaveLength(3);
  });
  it("brings back a person who was taken out while someone wrote them into a cost", () => {
    const gone = rows.map((r) => (r.id === "p.p_cara" ? { ...r, value: { ...(r.value as object), gone: true } } : r));
    expect(read(gone).group.people.map((p) => p.name)).toEqual(["Asha", "Ben", "Cara"]);
    expect(read(gone.filter((r) => r.id !== `e.${G}.a`)).group.people.map((p) => p.name)).toEqual(["Asha", "Ben"]);
    // Not even their name is there: the sums still add up.
    expect(read(rows.filter((r) => r.id !== "p.p_cara")).group.people.map((p) => p.name)).toEqual(["Asha", "Ben", "Someone"]);
  });
  it("takes only what it can read", () => {
    for (const r of rows) expect(groupProblem(r.id, r.value), r.id).toBeNull();
    for (const [id, v] of [["g", {}], ["p.x", { name: "" }], ["e.x", { what: "X" }], ["z", { name: "X" }]] as const) expect(groupProblem(id, v), id).not.toBeNull();
    const l = { v: 1, name: "Flat", currency: "INR", by: ASHA, at: 5, archived: null };
    expect(readListed(G, l)).toEqual({ v: 1, name: "Flat", currency: "INR", by: ASHA, at: 5 });
    for (const [id, v] of [["../x", l], [G, { ...l, currency: "XXX" }], [G, { ...l, by: null }], [G, "x"]] as const) expect(listProblem(id, v)).not.toBeNull();
  });
  it("says of a group that was not read yet only what it is called", () => {
    const g = unreadCopy(G, readListed(G, { name: "Flat", currency: "INR", by: ASHA, at: 5 }) as never, meta);
    expect(g).toMatchObject({ name: "Flat", people: [], team: { unread: true, by: ASHA } });
  });
});

describe("a change", () => {
  const now = read();
  const change = (next: Partial<Whole>) => changesFrom(now, { ...now, ...next }, BEN);
  it("is nothing when nothing changed", () => expect(change({})).toEqual([]));
  it("to the budget goes as one piece, takes the old kind out, and stays when an older Mini changes the name", () => {
    const head = (budget: Partial<Group>, there: Record<string, unknown> = {}) => change({ group: { ...now.group, ...budget } })[0]?.value?.(there) as Record<string, unknown>;
    const plan = { amount: 500, each: true as const, month: "2026-12" }, whole = { from: "2026-12-18", to: "2026-12-23" };
    expect(head({ plan })).toEqual({ v: 1, name: "Flat", currency: "INR", archived: false, plan: [plan] });
    const reading = (value: Record<string, unknown>): Group => read(rows.map((r) => (r.id === "g" ? { ...r, value } : r))).group;
    const written = head({ plan }), group = reading(written);
    expect(group).toMatchObject({ plan });
    // An older Mini writes what it knows over what is there, and leaves the rest.
    expect(reading({ ...written, name: "Our flat" })).toMatchObject({ name: "Our flat", plan });
    expect(reading({ ...written, budget: 900 })).toMatchObject({ budget: 900 });
    expect(reading({ ...written, budget: 900 }).plan).toBeUndefined();
    const next = changesFrom({ ...now, group }, { ...now, group: { ...now.group, budget: 700, plan: whole } }, BEN)[0]?.value?.(written);
    expect(next).toMatchObject({ budget: 700, plan: [whole] });
    expect(changesFrom({ ...now, group }, now, BEN)[0]?.value?.(written)).toMatchObject({ plan: null });
  });
  it("names only the entries it touches", () => {
    const [pay, dinner] = now.entries as [Entry, Entry];
    const edited = { ...dinner, amount: 6000, paid: [["p_asha", 6000]] } as Entry, added = { id: `${G}.n`, date: "2026-12-20", at: 30, amount: 100, from: "p_ben", to: "p_asha" };
    const out = change({ entries: [edited, added] });
    expect(out.map((c) => [c.id, !!c.value])).toEqual([[`e.${G}.a`, true], [`e.${G}.n`, true], [`e.${G}.b`, false]]);
    expect(out[0]?.was).toBe(reads(`e.${G}.a`, rows.find((r) => r.id === `e.${G}.a`)?.value));
    // Whoever wrote it down first stays named; a new one is by whoever adds it.
    expect(out[0]?.value?.({})).toMatchObject({ by: ASHA });
    expect(out[1]?.value?.({})).toMatchObject({ by: BEN });
    expect(pay.id).toBe(out[2]?.id.slice(2));
  });
  it("keeps the money of a cost in one piece", () => {
    const value = rows.find((r) => r.id === `e.${G}.a`)?.value as { cost: unknown[] };
    expect(value.cost).toEqual([{ amount: 9000, paid: [["p_asha", 9000]], split: "equally", of: [["p_asha", 1], ["p_ben", 1], ["p_cara", 1]] }]);
  });
  it("tells the team who has left and who is back, and takes that along when it is shared and taken back", () => {
    const [asha, ben, cara] = now.group.people as [Group["people"][number], Group["people"][number], Group["people"][number]], away = { ...ben, hasLeft: true as const };
    expect(change({ group: { ...now.group, people: [asha, away, cara] } }).map((c) => [c.id, c.value?.({ name: "Benny" })])).toEqual([["p.p_ben", { name: "Benny", hasLeft: true }]]);
    const left = { ...mine, group: { ...group, people: group.people.map((p) => (p.id === "p_ben" ? { ...p, hasLeft: true as const } : p)) } }, room = read(rowsOf(toShare(left, ASHA, "p_asha")));
    expect(room.group.people[1]).toEqual({ id: "p_ben", name: "Ben", hasLeft: true });
    expect(changesFrom(room, now, BEN).map((c) => [c.id, c.value?.({ hasLeft: true })])).toEqual([["p.p_ben", { hasLeft: false }]]);
    expect(toOwn(room).group.people).toEqual(left.group.people);
  });
  it("marks a person who is taken out, and names, adds and archives", () => {
    const [asha, ben] = now.group.people as [Group["people"][number], Group["people"][number]];
    const out = change({ group: { ...now.group, archived: true, people: [asha, { ...ben, name: "Benny" }, { id: "p_dan", name: "Dan" }] } });
    expect(out.map((c) => [c.id, c.value?.({ user: "u2" })])).toEqual([
      ["g", { user: "u2", v: 1, name: "Flat", currency: "INR", archived: true }], ["p.p_ben", { user: "u2", name: "Benny" }], ["p.p_dan", { v: 1, name: "Dan", pos: 0 }], ["p.p_cara", { user: "u2", gone: true }],
    ]);
  });
});
