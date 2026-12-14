// @vitest-environment happy-dom
// Kin in the Rooms model (state/rooms.ts, ROOMS-SPEC.md 3.8): published `from` turned into the model's links, the lab
// switch, privacy, the copy rooms keep, and the relatives of an entry.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  addRoom, besideOrder, emptyRooms, frontEntryOf, kinAnnouncement, kinEntries, kinGraph, kinLabel, kinLinksOf, kinMarkLabel, kinOf, kinRelLabel, panesShowing, parseRooms, refOf, roomFromArrangement, serializeRooms, syncRoom,
  kinThreadListed, KIN_THREAD_ALL_MAX, KIN_THREAD_DEPTH, KIN_THREAD_MAX, type Room,
} from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
const split: ShellLayout = { mode: 2, items: [v("b", B), v("ed", "editor")] };
const T0 = new Date(2026, 11, 8, 9, 0).getTime();
const roomOf = (es: SbEntry[], id = "rm_aaaa1111", name = "Research"): Room => roomFromArrangement(split, es, { maxCols: 3, now: T0 }, { id, name, origin: "save", focusedId: "b" });

describe("published from, in the model's shape", () => {
  it("defaults the other side to the entry's own app and dates the link when the entry opened", () => {
    expect(kinLinksOf(tab("t2", { from: [{ rel: "opened", id: "t1" }] }))).toEqual([{ rel: "opened", from: { appId: B, id: "t1" }, at: 1000 }]);
    expect(kinLinksOf(tab("t2", { from: [{ rel: "found", id: "run1", appId: "dev.mini.agent" }] }))[0]!.from).toEqual({ appId: "dev.mini.agent", id: "run1" });
  });
  it("a private or redacted entry has none, whatever it published", () => {
    expect(kinLinksOf(tab("p", { private: true, from: [{ rel: "opened", id: "t1" }] }))).toEqual([]);
    expect(kinLinksOf(tab("p", { redacted: true, from: [{ rel: "opened", id: "t1" }] }))).toEqual([]);
  });
  it("clamps to three and drops unknown relations and bad shapes", () => {
    const many = tab("x", { from: [{ rel: "opened", id: "a" }, { rel: "copied" as never, id: "m" }, { rel: "cites", id: "b" }, { rel: "cites", id: "c" }, { rel: "cites", id: "d" }] });
    expect(kinLinksOf(many).map((k) => k.from.id)).toEqual(["a", "b", "c"]);
    expect(kinLinksOf(tab("y", { from: "t1" as never }))).toEqual([]);
  });
  it("refOf copies the links, newest first, onto the room's reference", () => {
    const r = refOf(tab("t2", { from: [{ rel: "opened", id: "t1" }, { rel: "cites", id: "n1", appId: "notes" }] }))!;
    expect(r.from?.map((k) => `${k.rel}:${k.from.appId}:${k.from.id}`)).toEqual([`opened:${B}:t1`, "cites:notes:n1"]);
    expect(JSON.stringify(r.from)).not.toContain("Page"); // ids only
  });
});

describe("the lab switch", () => {
  const es = [tab("t1"), tab("t2", { from: [{ rel: "opened", id: "t1" }] })];
  it("off: no row carries from, so nothing is drawn and nothing is stored", () => {
    const off = kinEntries(es, false);
    expect(off.some((e) => e.from)).toBe(false);
    const room = roomOf(off as SbEntry[]);
    expect(serializeRooms(addRoom(emptyRooms(), room))).not.toContain("\"from\"");
    expect(kinGraph(off, [room]).of(K("t2"))).toEqual([]);
  });
  it("on: rows keep their from and a room stores the copy", () => {
    const on = kinEntries(es, true);
    expect(on).toBe(es); // nothing to change: the same array
    const ref = (on as SbEntry[]).map(refOf).find((r) => r?.id === "t2");
    expect(ref?.from?.[0]).toMatchObject({ rel: "opened", from: { id: "t1" } });
  });
  it("leaves rows without from alone, by identity", () => {
    const plain = [tab("a"), tab("b")];
    expect(kinEntries(plain, false)).toBe(plain);
    expect(kinEntries(plain, true)).toBe(plain);
  });
  it("on: a link to a private row is taken away (a private entry is never the target of one)", () => {
    const out = kinEntries([tab("p", { private: true }), tab("t2", { from: [{ rel: "opened", id: "p" }] })], true);
    expect(out.find((e) => e.id === "t2")!.from).toBeUndefined();
  });
});

describe("relatives (kinOf)", () => {
  const es = [
    tab("t1", { title: "Ring buffers" }),
    tab("t2", { from: [{ rel: "opened", id: "t1" }], openedAt: 2000 }),
    tab("t3", { from: [{ rel: "opened", id: "t1" }], openedAt: 3000 }),
    tab("t4", { from: [{ rel: "opened", id: "t2" }] }),
    { appId: "notes", id: "n1", kind: "item", title: "Notes on queues", from: [{ rel: "cites", id: "t1", appId: B }] } as SbEntry,
  ];
  it("lists where it came from, then what came from it, newest first, with labels", () => {
    const list = kinOf(es, [], K("t2"));
    expect(list.map((r) => [r.key, r.dir, kinLabel(r.rel, r.dir)])).toEqual([[K("t1"), "from", "opened it"], [K("t4"), "to", "opened from it"]]);
    const of1 = kinOf(es, [], K("t1"));
    expect(of1.map((r) => r.key)).toEqual([K("t3"), K("t2"), K("n1", "notes")]);
    expect(kinLabel(of1[2]!.rel, of1[2]!.dir)).toBe("cites it");
  });
  it("names the room each relative sits in", () => {
    const room = roomOf(es.slice(0, 2).map((e) => ({ ...e, ownerInstance: "b" })));
    const list = kinGraph(es, [room]).of(K("t3"));
    expect(list[0]!.room?.name).toBe("Research");
  });
  it("a closed relative stays, named by the title a room remembered or as closed", () => {
    const room = roomOf([tab("t1", { title: "Ring buffers", ownerInstance: "b", state: { active: true } }), tab("t2", { ownerInstance: "b", from: [{ rel: "opened", id: "t1" }] })]);
    const live = [tab("t2")]; // t1 closed and t2 no longer publishes the link: the room's copy keeps it
    const list = kinGraph(live, [room]).of(K("t2"));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: K("t1"), entry: null, title: "Ring buffers" });
    expect(kinMarkLabel(list)).toBe("Opened from Ring buffers");
    expect(kinMarkLabel([{ ...list[0]!, title: null }])).toBe("Opened from a closed tab");
  });
  it("a private relative shows as a private tab, and a private row shows no kin", () => {
    const list = kinOf([tab("p", { private: true }), tab("t2", { from: [{ rel: "opened", id: "p" }] })], [], K("t2"));
    expect(list[0]).toMatchObject({ private: true, title: null });
    expect(kinMarkLabel(list)).toBe("Opened from a private tab");
    expect(kinOf([tab("t1"), tab("p", { private: true, from: [{ rel: "opened", id: "t1" }] })], [], K("t1"))).toEqual([]);
    expect(kinOf([tab("t1"), tab("p", { private: true })], [], K("p"))).toEqual([]);
  });
  it("caps what came from it at 12", () => {
    const kids = Array.from({ length: 20 }, (_, i) => tab(`k${i}`, { from: [{ rel: "opened", id: "root" }], openedAt: i }));
    const list = kinOf([tab("root"), ...kids], [], K("root"));
    expect(list).toHaveLength(12);
    expect(list[0]!.key).toBe(K("k19"));
  });
  it("says what is shown in one sentence", () => {
    expect(kinAnnouncement(kinOf(es, [], K("t1")))).toBe("Showing 3 related: 2 opened from it, 1 cites it");
    expect(kinAnnouncement([])).toBe("No related tabs");
  });
});

describe("the copy a room keeps", () => {
  it("survives autosave after the row stops publishing it, and a storage round trip", () => {
    const withKin = [tab("t1", { ownerInstance: "b" }), tab("t2", { ownerInstance: "b", state: { active: true }, from: [{ rel: "opened", id: "t1" }] })];
    const room = roomOf(withKin);
    expect(room.tabs.c0?.active?.from?.[0]?.from.id).toBe("t1");
    const later = syncRoom(room, split, [tab("t2", { ownerInstance: "b", state: { active: true } })], { maxCols: 3, now: T0 + 1 }, "b");
    expect(later.tabs.c0?.active?.from?.[0]?.from.id).toBe("t1");
    const back = parseRooms(serializeRooms(addRoom(emptyRooms(), later)));
    expect(back.rooms[0]!.tabs.c0?.active?.from?.[0]).toMatchObject({ rel: "opened", from: { appId: B, id: "t1" } });
  });
  it("a new link leads, the remembered ones follow, at most three", () => {
    const room = roomOf([tab("t2", { ownerInstance: "b", state: { active: true }, from: [{ rel: "opened", id: "a" }, { rel: "cites", id: "b" }, { rel: "cites", id: "c" }] })]);
    const later = syncRoom(room, split, [tab("t2", { ownerInstance: "b", state: { active: true }, from: [{ rel: "opened", id: "z" }] })], { maxCols: 3, now: T0 + 1 }, "b");
    expect(later.tabs.c0?.active?.from?.map((k) => k.from.id)).toEqual(["z", "a", "b"]);
  });
});

describe("the thread (pulling it)", () => {
  // t1 -> t2 -> t4 -> t5, with t3 a sibling of t2 and a note citing t1.
  const es = [
    tab("t1", { title: "Ring buffers" }),
    tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }], openedAt: 2000 }),
    tab("t3", { title: "Lunch", from: [{ rel: "opened", id: "t1" }], openedAt: 3000 }),
    tab("t4", { title: "Back pressure", from: [{ rel: "opened", id: "t2" }], openedAt: 4000 }),
    tab("t5", { title: "Credit flow", from: [{ rel: "opened", id: "t4" }], openedAt: 5000 }),
    { appId: "notes", id: "n1", kind: "item", title: "Notes on queues", from: [{ rel: "cites", id: "t1", appId: B }] } as SbEntry,
  ];
  const g = kinGraph(es, []);

  it("walks back to where it started (the start first), then on, and leaves siblings off", () => {
    const list = g.thread(K("t4"));
    expect(list.map((r) => [r.key, r.dir, r.depth])).toEqual([[K("t1"), "from", 2], [K("t2"), "from", 1], [K("t5"), "to", 1]]);
    expect(list.some((r) => r.key === K("t3"))).toBe(false);
  });
  it("labels a step further along by the one next to it", () => {
    const list = g.thread(K("t4"));
    expect(list.map(kinRelLabel)).toEqual(["opened Durable queues", "opened it", "opened from it"]);
    const down = g.thread(K("t1"));
    expect(down.map((r) => [r.key, kinRelLabel(r)])).toEqual([
      [K("t3"), "opened from it"], [K("t2"), "opened from it"], [K("n1", "notes"), "cites it"], [K("t4"), "opened from Durable queues"], [K("t5"), "opened from Back pressure"],
    ]);
  });
  it("a direct-only thread is the same as the relatives", () => {
    expect(g.thread(K("t3")).map((r) => r.key)).toEqual(g.of(K("t3")).map((r) => r.key));
  });
  it("says how much is shown, counting further steps by which way they are", () => {
    expect(kinAnnouncement(g.thread(K("t5")))).toBe("Showing 3 related: 2 further back, 1 opened it");
    expect(kinMarkLabel(g.of(K("t5")))).toBe("Opened from Back pressure");
  });
  it("survives a loop of links without walking forever", () => {
    const loop = [tab("a", { from: [{ rel: "opened", id: "b" }] }), tab("b", { from: [{ rel: "opened", id: "a" }] })];
    expect(kinGraph(loop, []).thread(K("a")).map((r) => r.key)).toEqual([K("b")]);
  });
  it("stops at a private row and never walks through it", () => {
    const list = kinGraph([tab("t0"), tab("p", { private: true, from: [{ rel: "opened", id: "t0" }] }), tab("t2", { from: [{ rel: "opened", id: "p" }] })], []).thread(K("t2"));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: K("p"), private: true, title: null });
    expect(kinGraph([tab("p", { private: true }), tab("t2", { from: [{ rel: "opened", id: "p" }] })], []).thread(K("p"))).toEqual([]);
  });
  it("names a closed step as closed, from the copy a room keeps", () => {
    const room = roomOf([tab("t1", { title: "Ring buffers", ownerInstance: "b" }), tab("t2", { title: "Durable queues", ownerInstance: "b", state: { active: true }, from: [{ rel: "opened", id: "t1" }] })]);
    const live = [tab("t4", { from: [{ rel: "opened", id: "t2" }] })]; // t1 and t2 closed
    const list = kinGraph(live, [room]).thread(K("t4"));
    expect(list.map((r) => [r.key, r.entry, r.title, kinRelLabel(r)])).toEqual([[K("t1"), null, "Ring buffers", "opened Durable queues"], [K("t2"), null, "Durable queues", "opened it"]]);
  });
  it("reaches at most so many steps back and so many relatives", () => {
    const chain = Array.from({ length: 20 }, (_, i) => tab(`c${i}`, i ? { from: [{ rel: "opened", id: `c${i - 1}` }] } : {}));
    const back = kinGraph(chain, []).thread(K("c19"));
    expect(back).toHaveLength(KIN_THREAD_DEPTH);
    expect(back[0]!.key).toBe(K(`c${19 - KIN_THREAD_DEPTH}`));
    const fan = [tab("r"), ...Array.from({ length: 12 }, (_, i) => tab(`k${i}`, { from: [{ rel: "opened", id: "r" }] })), ...Array.from({ length: 30 }, (_, i) => tab(`g${i}`, { from: [{ rel: "opened", id: `k${i % 12}` }] }))];
    expect(kinGraph(fan, []).thread(K("r"))).toHaveLength(KIN_THREAD_MAX);
    // What the caps leave out is counted. The chain: c19 came from 19 tabs (c0 to c18); 8 are listed, so 11 more.
    expect(kinGraph(chain, []).threadMore(K("c19"))).toBe(19 - KIN_THREAD_DEPTH);
    // The fan: 12 opened from r and 30 opened from those (none of them has more than 12 children), 42 in all; 24 listed.
    expect(kinGraph(fan, []).threadMore(K("r"))).toBe(12 + 30 - KIN_THREAD_MAX);
  });
  it("counts the relatives a long thread leaves out (threadMore)", () => {
    const fifteen = [tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }] }))];
    const g = kinGraph(fifteen, []);
    const list = g.thread(K("t1"));
    expect(list).toHaveLength(12); // the newest 12 opened from it
    expect(list.map((r) => r.key)).not.toContain(K("k0"));
    expect(g.threadMore(K("t1"))).toBe(3);
    expect(kinAnnouncement(list, g.threadMore(K("t1")))).toBe("Showing 12 of 15 related: 12 opened from it");
    expect(kinAnnouncement(list)).toBe("Showing 12 related: 12 opened from it");
    expect(kinAnnouncement(list, 0)).toBe("Showing 12 related: 12 opened from it");
    // From one of them, the thread is t1 and that one's siblings are not on it: nothing left out.
    expect(g.threadMore(K("k3"))).toBe(0);
    // A private row has no thread, so nothing is left out of it.
    expect(kinGraph([tab("p", { private: true }), ...Array.from({ length: 15 }, (_, i) => tab(`q${i}`, { from: [{ rel: "opened", id: "p" }] }))], []).threadMore(K("p"))).toBe(0);
  });
  it("counts every relative a row has for its mark, though of lists at most 12 opened from it (ofCount)", () => {
    const fifteen = [tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }] }))];
    const g = kinGraph(fifteen, []);
    expect(g.of(K("t1"))).toHaveLength(12); // the list menus and actions use stays capped
    expect(g.ofCount(K("t1"))).toBe(15);
    expect(kinMarkLabel(g.of(K("t1")), g.ofCount(K("t1")))).toBe("15 related");
    expect(kinMarkLabel(g.of(K("t1")))).toBe("12 related"); // with no total, the list's length as before
    // With an opener: the opener and all 15 opened from it.
    const opened = [tab("t0", { title: "Ring buffers" }), tab("t1", { from: [{ rel: "opened", id: "t0" }] }), ...fifteen.slice(1)];
    const g2 = kinGraph(opened, []);
    expect(g2.of(K("t1"))).toHaveLength(13);
    expect(g2.ofCount(K("t1"))).toBe(16);
    expect(kinMarkLabel(g2.of(K("t1")), g2.ofCount(K("t1")))).toBe("Opened from Ring buffers, 16 related");
    // A private row has none, and a private relative is not counted, as of leaves it out.
    expect(kinGraph([tab("p", { private: true }), ...Array.from({ length: 15 }, (_, i) => tab(`q${i}`, { from: [{ rel: "opened", id: "p" }] }))], []).ofCount(K("p"))).toBe(0);
    const withPrivate = kinGraph([...fifteen, tab("hid", { private: true, from: [{ rel: "opened", id: "t1" }] })], []);
    expect(withPrivate.ofCount(K("t1"))).toBe(15);
    // The same link published twice counts once, as of lists it once.
    const twice = kinGraph([tab("a"), tab("b", { from: [{ rel: "opened", id: "a" }, { rel: "opened", id: "a" }] })], []);
    expect(twice.of(K("a"))).toHaveLength(1);
    expect(twice.ofCount(K("a"))).toBe(1);
    expect(twice.ofCount(K("b"))).toBe(1);
  });
  it("counts as of lists when a row has 12 relatives or fewer", () => {
    const short = [tab("t1", { title: "Ring buffers" }), tab("t2", { title: "Durable queues", from: [{ rel: "opened", id: "t1" }] }), tab("t3", { from: [{ rel: "opened", id: "t2" }] })];
    const g = kinGraph(short, []);
    for (const id of ["t1", "t2", "t3"]) expect(g.ofCount(K(id))).toBe(g.of(K(id)).length);
    expect(kinMarkLabel(g.of(K("t2")), g.ofCount(K("t2")))).toBe("Opened from Ring buffers, 2 related");
    expect(kinMarkLabel(g.of(K("t3")), g.ofCount(K("t3")))).toBe("Opened from Durable queues");
    const twelve = kinGraph([tab("r"), ...Array.from({ length: 12 }, (_, i) => tab(`k${i}`, { from: [{ rel: "opened", id: "r" }] }))], []);
    expect(twelve.of(K("r"))).toHaveLength(12);
    expect(twelve.ofCount(K("r"))).toBe(12);
    expect(kinMarkLabel(twelve.of(K("r")), twelve.ofCount(K("r")))).toBe("12 related");
    expect(kinGraph([tab("lone")], []).ofCount(K("lone"))).toBe(0);
  });
  it("stops counting at a private row, as the walk does", () => {
    // Back: c0 to c11, c2 private. From c11, 8 are listed (c3 to c10); the whole walk adds the private c2 and stops there.
    const chain = Array.from({ length: 12 }, (_, i) => tab(`c${i}`, { ...(i === 2 ? { private: true } : {}), ...(i ? { from: [{ rel: "opened", id: `c${i - 1}` }] } : {}) }));
    expect(kinGraph(chain, []).thread(K("c11"))).toHaveLength(KIN_THREAD_DEPTH);
    expect(kinGraph(chain, []).threadMore(K("c11"))).toBe(1);
    expect(kinGraph(chain.map((e) => ({ ...e, private: false })), []).threadMore(K("c11"))).toBe(3); // c0 to c2
    // On: 13 opened from r, and a private tab opened from r with 5 opened from it. The private one and its 5 are not on the
    // thread at all, so only the 13th is left out.
    const fan = [
      tab("r"),
      ...Array.from({ length: 13 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "r" }] })),
      tab("p", { private: true, from: [{ rel: "opened", id: "r" }] }),
      ...Array.from({ length: 5 }, (_, i) => tab(`x${i}`, { from: [{ rel: "opened", id: "p" }] })),
    ];
    expect(kinGraph(fan, []).thread(K("r"))).toHaveLength(12);
    expect(kinGraph(fan, []).threadMore(K("r"))).toBe(1);
  });
  it("lists the whole thread on Show all (threadAll), by the same rules, each relative once", () => {
    const fifteen = [tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }] }))];
    const g = kinGraph(fifteen, []);
    const all = g.threadAll(K("t1"));
    expect(all).toHaveLength(15);
    expect(new Set(all.map((r) => r.key)).size).toBe(15);
    // The 12 the capped thread lists come first, in the same order; the 3 oldest follow.
    expect(all.slice(0, 12).map((r) => r.key)).toEqual(g.thread(K("t1")).map((r) => r.key));
    expect(all.slice(12).map((r) => r.key)).toEqual([K("k2"), K("k1"), K("k0")]);
    expect(kinAnnouncement(all)).toBe("Showing 15 related: 15 opened from it");
    // From one of them: t1 only, its siblings are not on it.
    expect(g.threadAll(K("k3")).map((r) => r.key)).toEqual([K("t1")]);
    // At most max relatives; the rest is still counted by kinThreadListed.
    expect(g.threadAll(K("t1"), 10)).toHaveLength(10);
    expect(KIN_THREAD_ALL_MAX).toBe(200);
  });
  it("walks the whole chain back on Show all, past KIN_THREAD_DEPTH, the start first", () => {
    const chain = Array.from({ length: 20 }, (_, i) => tab(`c${i}`, i ? { from: [{ rel: "opened", id: `c${i - 1}` }] } : {}));
    const g = kinGraph(chain, []);
    const all = g.threadAll(K("c19"));
    expect(all).toHaveLength(19);
    expect(all.map((r) => r.key)).toEqual(Array.from({ length: 19 }, (_, i) => K(`c${i}`)));
    expect(all[0]?.depth).toBe(19);
    expect(all.at(-1)?.depth).toBe(1);
    expect(all.length).toBe(g.thread(K("c19")).length + g.threadMore(K("c19")));
    // And on: from c0, all 19 that came after it, one step each.
    expect(g.threadAll(K("c0")).map((r) => r.depth)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1));
  });
  it("stops at a private row on Show all too, and never walks through it", () => {
    const chain = Array.from({ length: 12 }, (_, i) => tab(`c${i}`, { ...(i === 2 ? { private: true } : {}), ...(i ? { from: [{ rel: "opened", id: `c${i - 1}` }] } : {}) }));
    const all = kinGraph(chain, []).threadAll(K("c11"));
    expect(all).toHaveLength(9); // c2 (private, unnamed) to c10; c0 and c1 are past it
    expect(all[0]).toMatchObject({ key: K("c2"), private: true, title: null });
    expect(all.map((r) => r.key)).not.toContain(K("c1"));
    const fan = [
      tab("r"),
      ...Array.from({ length: 13 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "r" }] })),
      tab("p", { private: true, from: [{ rel: "opened", id: "r" }] }),
      ...Array.from({ length: 5 }, (_, i) => tab(`x${i}`, { from: [{ rel: "opened", id: "p" }] })),
    ];
    const keys = kinGraph(fan, []).threadAll(K("r")).map((r) => r.key);
    expect(keys).toHaveLength(13);
    expect(keys.some((k) => k === K("p") || k.endsWith("x0"))).toBe(false);
    expect(kinGraph([tab("p", { private: true }), ...Array.from({ length: 15 }, (_, i) => tab(`q${i}`, { from: [{ rel: "opened", id: "p" }] }))], []).threadAll(K("p"))).toEqual([]);
  });
  it("kinThreadListed: the capped thread, or all of it after Show all, with what each leaves out", () => {
    const fifteen = [tab("t1"), ...Array.from({ length: 15 }, (_, i) => tab(`k${i}`, { openedAt: 2000 + i, from: [{ rel: "opened", id: "t1" }] }))];
    const g = kinGraph(fifteen, []);
    expect(kinThreadListed(g, K("t1"))).toMatchObject({ more: 3, all: false, longer: true, whole: 15 });
    expect(kinThreadListed(g, K("t1")).list).toHaveLength(12);
    const all = kinThreadListed(g, K("t1"), true);
    expect(all).toMatchObject({ more: 0, all: true, longer: true, whole: 15 });
    expect(all.list).toHaveLength(15);
    // Past the upper bound, the rest is still said.
    expect(kinThreadListed(g, K("t1"), true, 13)).toMatchObject({ more: 2, all: true, whole: 15 });
    // A thread that lists everything has nothing to show all of: Show all changes nothing.
    expect(kinThreadListed(g, K("k3"), true)).toMatchObject({ more: 0, all: false, longer: false, whole: 1 });
  });
  it("leaves nothing out of a short thread", () => {
    const short = [tab("t1"), tab("t2", { from: [{ rel: "opened", id: "t1" }] }), tab("t3", { from: [{ rel: "opened", id: "t2" }] })];
    const g = kinGraph(short, []);
    expect(g.thread(K("t2"))).toHaveLength(2);
    expect(g.threadMore(K("t2"))).toBe(0);
    expect(g.threadMore(K("t1"))).toBe(0);
  });
  it("is empty with the lab off", () => {
    expect(kinGraph(kinEntries(es, false), []).thread(K("t4"))).toEqual([]);
  });
});

describe("kin on screen, and side by side", () => {
  const active = { state: { active: true } };
  const three: ShellLayout = { mode: 3, items: [v("b", B), v("b2", B), v("ed", "editor")] };
  const es = [
    tab("t1", { ownerInstance: "b", ...active, lastActiveAt: 5 }),
    tab("t2", { ownerInstance: "b", from: [{ rel: "opened", id: "t1" }], lastActiveAt: 9 }),
    tab("t3", { ownerInstance: "b2", from: [{ rel: "opened", id: "t2" }], ...active }),
    tab("p", { ownerInstance: "b2", private: true }),
  ];
  it("frontEntryOf is the row a pane shows now, or null", () => {
    expect(frontEntryOf(three, "b", es)?.id).toBe("t1");
    expect(frontEntryOf(three, "b2", es)?.id).toBe("t3");
    expect(frontEntryOf(three, "ed", es)).toBeNull(); // the Editor published nothing
    expect(frontEntryOf(three, "gone", es)).toBeNull();
    expect(frontEntryOf(three, null, es)).toBeNull();
    // A pane with rows but none active shows no front row.
    expect(frontEntryOf(three, "b", es.map((e) => ({ ...e, state: undefined })))).toBeNull();
  });
  it("panesShowing rings the panes whose front row is on the thread, never a private one", () => {
    expect([...panesShowing(three, es, new Set([K("t1"), K("t3")]))]).toEqual(["c0", "c1"]);
    expect([...panesShowing(three, es, new Set([K("t2")]))]).toEqual([]); // open, but not in front
    expect([...panesShowing(three, es, new Set())]).toEqual([]);
    const priv = es.map((e) => (e.id === "t3" ? { ...e, private: true } : e));
    expect([...panesShowing(three, priv, new Set([K("t3")]))]).toEqual([]);
    // A column the window is too narrow for is not on screen.
    expect([...panesShowing(three, es, new Set([K("t3")]), 1)]).toEqual([]);
  });
  it("the thread shown for a row rings the panes of its relatives", () => {
    const g = kinGraph(es, []);
    const keys = new Set(g.thread(K("t2")).filter((r) => r.entry && !r.private).map((r) => r.key));
    expect([...panesShowing(three, es, keys)]).toEqual(["c0", "c1"]);
  });
  it("besideOrder puts the one further back on the left", () => {
    expect(besideOrder("row", { entry: "opener", dir: "from" })).toEqual(["opener", "row"]);
    expect(besideOrder("row", { entry: "child", dir: "to" })).toEqual(["row", "child"]);
    expect(besideOrder("row", { entry: null, dir: "to" })).toBeNull();
  });
});

describe("found by the Agent and cited by Notes (the shapes those apps publish)", () => {
  const A = "dev.mini.agent", N = "dev.mini.notes";
  // apps/agent/src/ui/sidebar.ts `foundEntries`: a row under the chat with `found` from the chat's own row (same app).
  const chat: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", lastActiveAt: 900 };
  const found: SbEntry = { appId: A, id: "found:r1:p0", kind: "item", title: "Durable queues", url: "https://example.com/queues", parentId: "c1", lastActiveAt: 950, from: [{ rel: "found", id: "c1" }] };
  // apps/notes/src/core.ts `sidebarEntries`: a pinned note with `cites` to the pinned notes it links with [[…]].
  const plan: SbEntry = { appId: N, id: "plan", kind: "item", title: "Plan", lastActiveAt: 990, from: [{ rel: "cites", id: "dq" }] };
  const dq: SbEntry = { appId: N, id: "dq", kind: "item", title: "Queue notes", lastActiveAt: 980 };

  it("shows a found row as found by its chat, and the chat as having found it", () => {
    const g = kinGraph([chat, found], []);
    const ofChat = g.of(K("c1", A));
    expect(ofChat.map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("found:r1:p0", A), "found by it"]]);
    expect(g.of(K("found:r1:p0", A)).map((r) => [r.key, kinRelLabel(r), r.title])).toEqual([[K("c1", A), "found it", "Ring buffers chat"]]);
    expect(kinMarkLabel(g.of(K("found:r1:p0", A)))).toBe("Found by Ring buffers chat");
    expect(kinAnnouncement(ofChat)).toBe("Showing 1 related: 1 found by it");
  });

  it("shows a made row as made by its chat, and the chat as having made it", () => {
    const made: SbEntry = { ...found, id: "found:r1:f0", title: "queue.ts", url: undefined, from: [{ rel: "made", id: "c1" }] };
    const g = kinGraph([chat, made, found], []);
    const ofChat = g.of(K("c1", A));
    expect(ofChat.map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("found:r1:f0", A), "made by it"], [K("found:r1:p0", A), "found by it"]]);
    expect(g.of(K("found:r1:f0", A)).map((r) => [r.key, kinRelLabel(r), r.title])).toEqual([[K("c1", A), "made it", "Ring buffers chat"]]);
    expect(kinMarkLabel(g.of(K("found:r1:f0", A)))).toBe("Made by Ring buffers chat");
    expect(kinAnnouncement(ofChat)).toBe("Showing 2 related: 1 made by it, 1 found by it");
    // A note an Agent chat made names the Agent (apps/notes `madeLinks`), and the maker leads the mark like a finder would.
    const N2 = "dev.mini.notes";
    const note: SbEntry = { appId: N2, id: "n_1", kind: "item", title: "Queue plan", lastActiveAt: 990, from: [{ rel: "made", id: "c1", appId: A }, { rel: "cites", id: "dq" }] };
    const g2 = kinGraph([chat, note, { ...dq, appId: N2 }], []);
    expect(kinMarkLabel(g2.of(K("n_1", N2)))).toBe("Made by Ring buffers chat, 2 related");
    // A private or unnamed maker is never named: the mark falls through to the next relation.
    const [maker] = g.of(K("found:r1:f0", A));
    if (!maker) throw new Error("the row has no maker");
    expect(kinMarkLabel([{ ...maker, private: true, title: null }])).toBe("1 related");
    // With the Kin switch off, a published made link is taken away like any other.
    expect(kinGraph(kinEntries([chat, made], false), []).of(K("c1", A))).toEqual([]);
  });

  it("shows a citing note's relative as cited by it, and the cited note's as citing it", () => {
    const g = kinGraph([plan, dq], []);
    expect(g.of(K("plan", N)).map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("dq", N), "cited by it"]]);
    expect(g.of(K("dq", N)).map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("plan", N), "cites it"]]);
    expect(kinMarkLabel(g.of(K("plan", N)))).toBe("Cites Queue notes");
    // A closed or unnamed one is only counted.
    expect(kinMarkLabel(kinGraph([plan], []).of(K("plan", N)))).toBe("1 related");
  });

  it("a page saved to Notes: the tab is cited in the note, and the note cites the tab (apps/notes `sourceLinks`)", () => {
    const B = "dev.mini.browser";
    const tab: SbEntry = { appId: B, id: "t7", kind: "tab", title: "Ring buffers", url: "https://example.com/rb", lastActiveAt: 900 };
    const saved: SbEntry = { appId: N, id: "n1", kind: "item", title: "Ring buffer notes", lastActiveAt: 990, from: [{ rel: "cites", id: "t7", appId: B }, { rel: "cites", id: "dq" }] };
    const g = kinGraph([tab, saved, dq], []);
    expect(g.of(K("t7", B)).map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("n1", N), "cites it"]]);
    expect(kinMarkLabel(g.of(K("t7", B)))).toBe("Cited in Ring buffer notes");
    expect(kinMarkLabel(g.of(K("n1", N)))).toBe("Cites Ring buffers, 2 related");
    expect(kinMarkLabel(g.of(K("dq", N)))).toBe("Cited in Ring buffer notes");
    expect(kinAnnouncement(g.of(K("t7", B)))).toBe("Showing 1 related: 1 cites it");
    // A private citer is never named.
    const [citer] = g.of(K("t7", B));
    if (!citer) throw new Error("the tab has no citer");
    expect(kinMarkLabel([{ ...citer, private: true, title: null }])).toBe("1 related");
  });

  it("a copy Passing paper made reads as copied from its original, and the original as copied into it (the apps' `forked`)", () => {
    // apps/notes/src/core.ts `forkLinks`: a pinned copy names the pinned note it was copied from, same app, ids only.
    const copy: SbEntry = { appId: N, id: "n_copy", kind: "item", title: "Copy of Queue notes", lastActiveAt: 995, from: [{ rel: "forked", id: "dq" }] };
    const g = kinGraph([copy, dq], []);
    expect(g.of(K("n_copy", N)).map((r) => [r.key, kinRelLabel(r), r.title])).toEqual([[K("dq", N), "copied into it", "Queue notes"]]);
    expect(g.of(K("dq", N)).map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("n_copy", N), "copied from it"]]);
    expect(kinMarkLabel(g.of(K("n_copy", N)))).toBe("Copied from Queue notes");
    expect(kinAnnouncement(g.of(K("dq", N)))).toBe("Showing 1 related: 1 copied from it");
    // An opener still leads; a copy that also cites a note says so after.
    const both: SbEntry = { ...copy, from: [{ rel: "forked", id: "dq" }, { rel: "cites", id: "plan" }] };
    expect(kinMarkLabel(kinGraph([both, dq, plan], []).of(K("n_copy", N)))).toBe("Copied from Queue notes, 2 related");
    // A private or unnamed original is never named: the mark only counts.
    const [original] = g.of(K("n_copy", N));
    if (!original) throw new Error("the copy has no original");
    expect(kinMarkLabel([{ ...original, private: true, title: null }])).toBe("1 related");
    expect(kinMarkLabel(kinGraph([copy], []).of(K("n_copy", N)))).toBe("1 related");
    // A Browser tab copy next to the tab it copied: the copy names it, and a thread through it reads the same way.
    const t1 = tab("t1", { title: "Ring buffers" }), t9 = tab("t9", { title: "Ring buffers", openedAt: 2000, from: [{ rel: "forked", id: "t1" }] });
    expect(kinMarkLabel(kinGraph([t1, t9], []).of(K("t9")))).toBe("Copied from Ring buffers");
    expect(kinGraph([t1, t9], []).thread(K("t1")).map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("t9"), "copied from it"]]);
    // With the Kin switch off, a published forked link is taken away like any other.
    expect(kinGraph(kinEntries([copy, dq], false), []).of(K("dq", N))).toEqual([]);
  });

  it("one thread runs across apps: the chat found a page, a note cites it", () => {
    const cite: SbEntry = { ...plan, from: [{ rel: "cites", id: "found:r1:p0", appId: A }] };
    const t = kinGraph([chat, found, cite], []).thread(K("plan", N));
    expect(t.map((r) => [r.key, kinRelLabel(r)])).toEqual([[K("c1", A), "found Durable queues"], [K("found:r1:p0", A), "cited by it"]]);
  });

  it("with the lab off nothing is drawn; a redacted note (Presenting, locked) keeps no links and is never named", () => {
    expect(kinEntries([chat, found, plan, dq], false).some((e) => e.from)).toBe(false);
    const hidden = { ...dq, redacted: true };
    const live = kinEntries([plan, hidden], true);
    expect(live.find((e) => e.id === "plan")!.from).toBeUndefined();
    expect(kinLinksOf({ ...plan, redacted: true })).toEqual([]);
  });
});
