// Sharing, updating and stopping between two people and one set of rooms, without a page. What is on the list can always be opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CopyRoom, fetchCopy, OFFLINE } from "../src/shelf/copy";
import type { Device } from "../src/shelf/device";
import { type Bytes, type Desk, dropNow, FULL, type ListRoom, putNow, shareFile, shelfWords, stopSharing, sweep, updateCopy } from "../src/shelf/jobs";
import { checkFile, copyRoom, SHELF_ROOM, type SharedFile, shelfRows, talkRoom } from "../src/shelf/shelf";
import { VERSIONS_ROOM } from "../src/shelf/versions";
import { err, type FakeClient, FakeRooms } from "./fake-rooms";

const text = (words: string): Bytes => ({ path: "docs/plan.md", name: "plan.md", bytes: new TextEncoder().encode(words), mtime: 5 });
const long = (letter: string) => text(letter.repeat(400_000));
function device(): Device & { all: Record<string, Record<string, unknown>>; forgot: string[] } {
  const all: Record<string, Record<string, unknown>> = {}, forgot: string[] = [];
  return { all, forgot, read: async (kind) => structuredClone(all[kind] ?? {}) as never, change: async (kind, edit) => { const now = structuredClone(all[kind] ?? {}); edit(now as never); all[kind] = now; }, forget: async (room) => { forgot.push(room); } };
}
let server: FakeRooms, amy: FakeClient, ben: FakeClient, stop: AbortController;
beforeEach(() => { server = new FakeRooms(); amy = server.client({ id: "u-amy", name: "Amy" }); ben = server.client({ id: "u-ben", name: "Ben" }); stop = new AbortController(); });
afterEach(() => { vi.useRealTimers(); });
const opener = (who: FakeClient) => (name: string, validate: (id: string, value: unknown) => string | null) => who.collab.room(name, { validate }) as Promise<CopyRoom>;
async function deskOf(who: FakeClient, over: Partial<Desk> = {}) {
  const notes = device();
  const desk: Desk & { device: typeof notes } = { open: opener(who), list: await opener(who)(SHELF_ROOM, checkFile) as ListRoom, scopeKey: "ws1", me: who.me, signal: stop.signal, now: () => server.clock, ...over, device: notes };
  return desk;
}
const listed = (desk: Desk) => shelfRows(desk.list.entries());
const calm = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("sharing", () => {
  it("puts every piece there before the list says so, and a teammate opens the same bytes", async () => {
    const a = await deskOf(amy), b = await deskOf(ben), parts: number[] = [];
    let early: string[] | undefined;
    const file = long("a");
    const out = await shareFile({ ...a, list: { ...a.list, batch: async (ops, o) => { early = server.names(); await a.list.batch(ops, o); }, get status() { return a.list.status; }, get readOnly() { return a.list.readOnly; } } as ListRoom }, file, "Check it", (done) => parts.push(done));
    expect(early).toEqual([copyRoom(out.copy)]);
    expect(parts.at(-1)).toBe(out.pieces);
    expect(listed(b)).toEqual([expect.objectContaining({ name: "plan.md", why: "Check it", by: { id: "u-amy", name: "Amy" }, version: 1 })]);
    expect(await fetchCopy(b.open, copyRoom(out.copy), "ws1", listed(b)[0] as SharedFile)).toEqual(file.bytes);
    // Where it came from stays on this device.
    expect(JSON.stringify([...server.rooms.values()].map((r) => [...r]))).not.toContain("docs");
    expect(a.device.all.mine).toEqual({ [out.id]: { path: "docs/plan.md", size: 400_000, mtime: 5 } });
    expect(a.device.all.loose).toEqual({});
  });
  it("keeps both when two people share the same name", async () => {
    const a = await deskOf(amy), b = await deskOf(ben);
    await shareFile(a, text("one"), "");
    await shareFile(b, text("two"), "");
    expect(listed(a).map((f) => f.by.name).sort()).toEqual(["Amy", "Ben"]);
  });
  it("lists a file once when this person shares it from two windows, and still a second time when they mean to", async () => {
    const a = await deskOf(amy), other = { ...await deskOf(amy), device: a.device }, again = "You share this file already";
    // The other window is done while this one still sends.
    const both = await Promise.allSettled([shareFile(a, long("a"), "One"), shareFile(other, text("a"), "Two")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain(again);
    await expect(shareFile(other, text("a"), "Three")).rejects.toThrow(again);
    expect(listed(a)).toHaveLength(1);
    await calm();
    // The copy that was not listed is cleared.
    expect(server.names().sort()).toEqual([SHELF_ROOM, copyRoom((listed(a)[0] as SharedFile).copy)].sort());
    await shareFile(a, text("b"), "Meant", undefined, true);
    expect(listed(a)).toHaveLength(2);
  });
  it("shares nothing offline, and nothing goes out by itself later", async () => {
    const a = await deskOf(amy);
    amy.online = false;
    await expect(shareFile(a, text("one"), "")).rejects.toThrow(OFFLINE);
    expect(server.names()).toEqual([]);
    amy.setOnline(true);
    expect(server.names()).toEqual([]);
  });
  it("lists nothing when the connection drops half way, and clears what had arrived once it is back", async () => {
    const a = await deskOf(amy);
    await expect(shareFile(a, long("a"), "", (done) => { if (done > 8) amy.online = false; })).rejects.toThrow(OFFLINE);
    await calm();
    expect(listed(await deskOf(ben))).toEqual([]);
    expect(Object.values(a.device.all.loose ?? {})).toEqual([expect.objectContaining({ drop: true })]);
    amy.setOnline(true);
    await sweep(a);
    expect(server.names()).toEqual([]);
    expect(a.device.all.loose).toEqual({});
  });
  it("says so when the list is full, and leaves no copy behind", async () => {
    const a = await deskOf(amy);
    const full = Object.assign(Object.create(a.list), { batch: async () => { throw Object.assign(new Error("x"), { collabCode: "collab_too_large", code: "too_large" }); } });
    const failed = await shareFile({ ...a, list: full }, text("one"), "").catch((e) => e);
    expect(shelfWords(failed)).toBe(FULL);
    await calm();
    expect(server.names()).toEqual([]);
  });
  it("stops when the workspace changes under it", async () => {
    const a = await deskOf(amy);
    await expect(shareFile(a, long("a"), "", () => stop.abort())).rejects.toThrow("workspace changed");
    expect(server.names().filter((n) => n === SHELF_ROOM)).toEqual([]);
  });
  it("still knows which file it came from when Files closes before the answer is back", async () => {
    const a = await deskOf(amy);
    // It arrives, and a teammate has it, while the page and its rooms go.
    let closed = false;
    const list = Object.assign(Object.create(a.list), { batch: async (ops: Parameters<ListRoom["batch"]>[0]) => { if (closed) throw new Error("closed"); await a.list.batch(ops); closed = true; } });
    Object.defineProperty(list, "status", { get: () => closed ? "closed" : a.list.status });
    await shareFile({ ...a, list }, text("one"), "").catch(() => {});
    const [file] = listed(await deskOf(ben));
    expect(a.device.all.mine).toEqual({ [file?.id ?? ""]: { path: "docs/plan.md", size: 3, mtime: 5 } });
    // The next visit leaves the copy alone and can update it.
    const again = await deskOf(amy);
    await sweep({ ...again, device: a.device });
    expect(await fetchCopy(opener(ben), copyRoom(file?.copy ?? ""), "ws1", file as SharedFile)).toEqual(text("one").bytes);
  });
  it("notes nothing about a file that was not shared", async () => {
    const a = await deskOf(amy);
    const full = Object.assign(Object.create(a.list), { batch: async () => { throw Object.assign(new Error("x"), { collabCode: "collab_too_large" }); } });
    await shareFile({ ...a, list: full }, text("one"), "").catch(() => {});
    expect(a.device.all.mine ?? {}).toEqual({});
  });
  it("refuses someone who can only look", async () => {
    const a = await deskOf(amy);
    amy.setScope({ capabilities: { canRead: true, canWrite: false, canArrange: false } });
    await expect(shareFile(a, text("one"), "")).rejects.toThrow("You can look here");
    expect(server.names()).toEqual([]);
  });
});

describe("opening", () => {
  it("refuses bytes that are not what was shared, and says when some are missing", async () => {
    const a = await deskOf(amy), out = await shareFile(a, text("one"), ""), room = copyRoom(out.copy);
    server.put("ws1", room, "p0000", { d: btoa("two") }, "u-mallory");
    await expect(fetchCopy(opener(ben), room, "ws1", out)).rejects.toThrow("doesn't match");
    server.drop("ws1", room, "p0000");
    await expect(fetchCopy(opener(ben), room, "ws1", out, undefined, 5)).rejects.toThrow("Part of this copy is missing");
    ben.online = false;
    await expect(fetchCopy(opener(ben), room, "ws1", out)).rejects.toThrow("You are offline");
  });
});

describe("updating", () => {
  it("swaps to a whole new copy, and keeps the one before", async () => {
    const a = await deskOf(amy), first = await shareFile(a, long("a"), "Why");
    server.clock += 1000;
    const next = await updateCopy(a, first.id, long("b"));
    await calm();
    expect(next).toMatchObject({ id: first.id, version: 2, why: "Why", at: first.at, updatedAt: server.clock });
    expect(server.names()).toEqual([SHELF_ROOM, VERSIONS_ROOM, copyRoom(first.copy), copyRoom(next?.copy ?? "")].sort());
    expect(await fetchCopy(opener(ben), copyRoom(next?.copy ?? ""), "ws1", listed(await deskOf(ben))[0] as SharedFile)).toEqual(long("b").bytes);
  });
  it("does nothing when nothing differs, and only for the person who shared it", async () => {
    const a = await deskOf(amy), first = await shareFile(a, text("one"), "");
    expect(await updateCopy(a, first.id, text("one"))).toBeUndefined();
    await expect(updateCopy(await deskOf(ben), first.id, text("two"))).rejects.toThrow("Only the person who shared this");
  });
  it("keeps the old copy whole when the last step is refused or the file was taken down", async () => {
    const a = await deskOf(amy), first = await shareFile(a, text("one"), "");
    await expect(updateCopy(a, first.id, text("two"), { onPart: () => { server.put("ws1", SHELF_ROOM, first.id, { ...first, why: "Other" }, "u-amy"); } })).rejects.toThrow("Someone changed this");
    await calm();
    expect(server.names()).toEqual([SHELF_ROOM, copyRoom(first.copy)].sort());
    await expect(updateCopy(a, first.id, text("two"), { onPart: () => { server.drop("ws1", SHELF_ROOM, first.id); } })).rejects.toThrow("no longer shared");
  });
  it("clears neither copy while it can't tell which one the list holds", async () => {
    const a = await deskOf(amy), first = await shareFile(a, text("one"), "");
    // The change arrives, the answer does not.
    const real = a.list.writeNow?.bind(a.list);
    const list = Object.assign(Object.create(a.list), { writeNow: async (...args: Parameters<NonNullable<ListRoom["writeNow"]>>) => { await real?.(...args); throw Object.assign(new Error("x"), { collabCode: "collab_offline" }); } });
    await expect(updateCopy({ ...a, list }, first.id, text("two"))).rejects.toThrow("can't tell");
    await calm();
    const now = listed(a)[0] as SharedFile;
    expect(now.version).toBe(2);
    expect(await fetchCopy(opener(ben), copyRoom(now.copy), "ws1", now)).toEqual(text("two").bytes);
    await sweep(a);
    expect(server.names()).toEqual([SHELF_ROOM, VERSIONS_ROOM, copyRoom(first.copy), copyRoom(now.copy)].sort());
  });
});

describe("one entry, now or not at all", () => {
  it("says offline only when nothing was sent, can't tell when the answer is lost, and hands a conflict on", async () => {
    const room = await opener(amy)("shelf-groups", () => null) as ListRoom, real = room.writeNow?.bind(room);
    server.put("ws1", "shelf-groups", "a", 1, "u-ben");
    let sent = 0, after: string | undefined;
    room.writeNow = async (op, current) => { sent++; const seq = await real?.(op, current) ?? 0; if (after) throw err(after); return seq; };
    amy.setOnline(false);
    await expect(putNow(room, "a", 2)).rejects.toThrow(OFFLINE);
    await expect(dropNow(room, "a")).rejects.toThrow(OFFLINE);
    expect(sent).toBe(0);
    amy.setOnline(true);
    for (after of ["collab_offline", "network_error", "timeout"]) await expect(putNow(room, "a", 2)).rejects.toThrow("can't tell");
    expect(room.get("a")?.value).toBe(2);
    after = undefined;
    await expect(dropNow(room, "a", 1)).rejects.toMatchObject({ collabCode: "collab_conflict" });
    after = "timeout";
    await expect(dropNow(room, "a")).rejects.toThrow("can't tell");
  });
});

describe("stopping", () => {
  it("takes it off the list and clears its bytes and comments", async () => {
    const a = await deskOf(amy), out = await shareFile(a, text("one"), "");
    server.put("ws1", talkRoom(out.id), "c".repeat(24), { any: "thing" }, "u-ben");
    await stopSharing(a, out);
    await calm();
    expect(server.names()).toEqual([]);
    expect(a.device.all.mine).toEqual({});
    expect(a.device.forgot).toContain(copyRoom(out.copy));
  });
  it("clears a copy an earlier run left, but not one that may still be on its way", async () => {
    const a = await deskOf(amy), old = copyRoom("1".repeat(24)), fresh = copyRoom("2".repeat(24));
    server.put("ws1", old, "p0000", { d: "AAAA" }, "u-amy");
    server.put("ws1", fresh, "p0000", { d: "AAAA" }, "u-amy");
    a.device.all.loose = { [old]: { at: server.clock - 11 * 60_000 }, [fresh]: { at: server.clock - 60_000 } };
    await sweep(a);
    expect(server.names()).toEqual([fresh]);
  });
});
