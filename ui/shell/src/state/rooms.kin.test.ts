// @vitest-environment happy-dom
// Kin in the Rooms model (state/rooms.ts, ROOMS-SPEC.md 3.8): published `from` turned into the model's links, the lab
// switch, privacy, the copy rooms keep, and the relatives of an entry.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  addRoom, emptyRooms, kinAnnouncement, kinEntries, kinGraph, kinLabel, kinLinksOf, kinMarkLabel, kinOf, parseRooms, refOf, roomFromArrangement, serializeRooms, syncRoom, type Room,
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
    const many = tab("x", { from: [{ rel: "opened", id: "a" }, { rel: "made" as never, id: "m" }, { rel: "cites", id: "b" }, { rel: "cites", id: "c" }, { rel: "cites", id: "d" }] });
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
