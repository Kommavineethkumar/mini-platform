// What changed in a shared file: which line belongs to which version, what is kept and what goes, and what a failure half way
// leaves. The list always names a copy that can be opened.
import { beforeEach, describe, expect, it } from "vitest";
import { changesOf } from "../src/shelf/changes";
import { type CopyRoom, fetchCopy, OFFLINE } from "../src/shelf/copy";
import type { Device } from "../src/shelf/device";
import { type Desk, type ListRoom, shareFile, shelfWords, stopSharing, sweep, tidyVersions, updateCopy } from "../src/shelf/jobs";
import { checkFile, copyRoom, type Row, SHELF_ROOM, type SharedFile, shelfRows } from "../src/shelf/shelf";
import { checkStory, cleanNote, tidyOf, toldOf, toldRows, type Version, VERSIONS_ROOM, versionsIn, withNext } from "../src/shelf/versions";
import { err, type FakeClient, FakeRooms } from "./fake-rooms";

const ID = "a".repeat(24), AMY = { id: "u-amy", name: "Amy" }, NOW = 1_800_000_000_000, HOUR = 3_600_000;
const copyOf = (n: number) => String(n).repeat(24);
const ver = (n: number, over: Partial<Version> = {}): Version => ({ version: n, copy: copyOf(n), sha256: "0".repeat(64), size: 10, pieces: 1, at: NOW - 10 + n, ...over });
const listed = (n: number, over: Partial<SharedFile> = {}): SharedFile => { const { note: _note, at, ...rest } = ver(n); return { v: 1, id: ID, name: "Plan.md", by: AMY, at: 1, updatedAt: at, ...rest, ...over }; };
const story = (versions: unknown, over: object = {}) => ({ v: 1, id: ID, by: AMY, at: NOW, versions, ...over });
const row = (value: unknown, over: Partial<Row> = {}): Row => ({ id: ID, value, by: AMY.id, at: NOW, seq: 7, ...over });

describe("what is said about a version", () => {
  it("takes only well formed versions, and does not mind a field a later Files added", () => {
    expect(checkStory(ID, story([ver(2, { note: "New dates" }), ver(1)]))).toBeNull();
    expect(checkStory(ID, story([{ ...ver(2), later: true }], { more: 1 }))).toBeNull();
    for (const bad of [[], "x", [ver(1), ver(2), ver(3), ver(4)], [ver(1), ver(1)], [ver(1), ver(2, { copy: copyOf(1) })], [ver(0)], [ver(1, { copy: "../x" })],
      [ver(1, { size: 9e9 })], [ver(1, { pieces: 2 })], [ver(1, { note: "two\nlines" })], [ver(1, { note: "x".repeat(121) })], [ver(1, { note: "" })], [ver(1, { note: "a\u202eb" })], [ver(1, { sha256: "z" })], [null]])
      expect(checkStory(ID, story(bad)), JSON.stringify(bad)).not.toBeNull();
    expect(checkStory("b".repeat(24), story([ver(1)]))).toBe("wrong id");
    expect(checkStory(ID, null)).not.toBeNull();
    expect(cleanNote("  New\ndates  ")).toBe("New dates");
  });
  it("counts only when the sharer wrote it, and leaves unknown fields out", () => {
    expect(versionsIn(row(story([{ ...ver(1), later: true }, ver(2)])), AMY.id)).toEqual([ver(2), ver(1)]);
    expect(versionsIn(row(story([ver(1)]), { by: "u-mallory" }), AMY.id)).toEqual([]);
    expect(versionsIn(row(story([ver(1)], { by: { id: "u-mallory", name: "M" } }), { by: "u-mallory" }), AMY.id)).toEqual([]);
    expect(toldRows([row(story([ver(2, { note: "x" }), ver(1)]), { by: "u-mallory" })], [listed(2)]).get(ID)).toEqual({});
  });
  it("gives the line of the version in use, and the one before", () => {
    expect(toldOf(listed(2), [ver(2, { note: "New dates" }), ver(1)])).toEqual({ note: "New dates", before: ver(1) });
    expect(toldOf(listed(1), [])).toEqual({});
    // An update on its way is not told before the list names it.
    expect(toldOf(listed(2), [ver(3, { note: "Secret" }), ver(2, { note: "Old" }), ver(1)])).toEqual({ note: "Old", before: ver(1) });
  });
  it("offers no version that an older Files removed with its own update", () => {
    const byOld = listed(3);
    expect(toldOf(byOld, [ver(2, { note: "New dates" })])).toEqual({});
    expect(toldOf(byOld, [ver(2, { note: "New dates" }), ver(1)])).toEqual({ before: ver(1) });
  });
  it("keeps three while an update is on its way, and two after", () => {
    const { going, after } = withNext(listed(2), [ver(2, { note: "Old" }), ver(1)], ver(3, { note: "New" }));
    expect(going.map((v) => [v.version, v.note])).toEqual([[3, "New"], [2, "Old"], [1, undefined]]);
    expect(after.map((v) => v.version)).toEqual([3, 2]);
  });
});

describe("what may be cleared", () => {
  const old = { at: NOW - HOUR };
  it("leaves what is needed, and what may still be on its way", () => {
    expect(tidyOf([row(story([ver(2), ver(1)]), old)], [listed(2, { updatedAt: NOW - HOUR })], AMY.id, NOW)).toEqual([]);
    expect(tidyOf([row(story([ver(3), ver(2), ver(1)]))], [listed(2, { updatedAt: NOW - HOUR })], AMY.id, NOW)).toEqual([]);
    expect(tidyOf([row(story([ver(3), ver(2), ver(1)]), old)], [listed(2, { updatedAt: NOW })], AMY.id, NOW)).toEqual([]);
  });
  it("drops an update that never arrived, and the oldest after one that did", () => {
    expect(tidyOf([row(story([ver(3), ver(2), ver(1)]), old)], [listed(2, { updatedAt: NOW - HOUR })], AMY.id, NOW)).toMatchObject([{ id: ID, seq: 7, drop: [copyOf(3)], keep: [{ version: 2 }, { version: 1 }] }]);
    expect(tidyOf([row(story([ver(3), ver(2), ver(1)]), old)], [listed(3, { updatedAt: NOW - HOUR })], AMY.id, NOW)).toMatchObject([{ drop: [copyOf(1)] }]);
  });
  it("clears after a stopped share: its own sharer soon, anyone after a week", () => {
    const left = [row(story([ver(2), ver(1)]), old)];
    expect(tidyOf(left, [], AMY.id, NOW)).toEqual([{ id: ID, seq: 7, drop: [copyOf(2), copyOf(1)] }]);
    expect(tidyOf(left, [], "u-ben", NOW)).toEqual([]);
    expect(tidyOf(left, [], "u-ben", NOW + 8 * 24 * HOUR)).toHaveLength(1);
  });
  it("never touches a copy that the list or another entry needs, whatever an entry says", () => {
    const B = "b".repeat(24), C = "c".repeat(24);
    const trap = { id: B, value: story([ver(1), ver(2), ver(5)], { id: B, by: { id: "u-mallory", name: "M" } }), by: "u-mallory", at: 1, seq: 9 };
    const other = row(story([ver(9), ver(2)], { id: C }), { id: C, at: NOW });
    expect(tidyOf([trap, other], [listed(1), listed(9, { id: C })], "u-ben", NOW)).toEqual([{ id: B, seq: 9, drop: [copyOf(5)] }]);
  });
});

describe("updating between two people", () => {
  let server: FakeRooms, amy: FakeClient, ben: FakeClient;
  beforeEach(() => { server = new FakeRooms(); amy = server.client(AMY); ben = server.client({ id: "u-ben", name: "Ben" }); });
  const words = (text: string) => ({ path: "docs/plan.md", name: "plan.md", bytes: new TextEncoder().encode(text), mtime: 5 });
  const opener = (who: FakeClient) => (name: string, validate: (id: string, value: unknown) => string | null) => who.collab.room(name, { validate }) as Promise<CopyRoom>;
  async function deskOf(who: FakeClient, over: Partial<Desk> = {}) {
    const all: Record<string, Record<string, unknown>> = {};
    const device: Device = { read: async (kind) => structuredClone(all[kind] ?? {}) as never, change: async (kind, edit) => { const now = structuredClone(all[kind] ?? {}); edit(now as never); all[kind] = now; }, forget: async () => {} };
    return { all, open: opener(who), list: await opener(who)(SHELF_ROOM, checkFile) as ListRoom, scopeKey: "ws1", me: who.me, signal: new AbortController().signal, now: () => server.clock, device, ...over };
  }
  const now = (desk: Desk) => shelfRows(desk.list.entries())[0] as SharedFile;
  const told = (file: SharedFile) => toldOf(file, versionsIn([...server.room("ws1", VERSIONS_ROOM)].map(([id, e]) => ({ id, ...e })).find((r) => r.id === file.id), file.by.id));
  const read = async (desk: Desk, file: Pick<SharedFile, "copy" | "size" | "pieces" | "sha256">) => new TextDecoder().decode(await fetchCopy(desk.open, copyRoom(file.copy), "ws1", file, undefined, 5));
  const calm = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("gives a teammate the line and the version before, and a list an older Files can read", async () => {
    const a = await deskOf(amy), b = await deskOf(ben), first = await shareFile(a, words("one"), "");
    expect(server.names()).not.toContain(VERSIONS_ROOM);
    await updateCopy(a, first.id, words("two"), { note: "  New dates\non page 2 " });
    expect(Object.keys(now(b)).sort()).toEqual(Object.keys(first).sort());
    const { note, before } = told(now(b));
    expect(note).toBe("New dates on page 2");
    expect(await read(b, before as Version)).toBe("one");
    await updateCopy(a, first.id, words("three"));
    await calm();
    expect(told(now(b))).toMatchObject({ before: { version: 2, note: "New dates on page 2" } });
    expect(told(now(b)).note).toBeUndefined();
    expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(2);
    expect(a.all.loose).toEqual({});
  });
  it("brings the version before back as a new one, and knows that the person's own file differs then", async () => {
    const a = await deskOf(amy), first = await shareFile(a, words("one"), "");
    await updateCopy(a, first.id, words("two"));
    const before = told(now(a)).before as Version;
    await updateCopy(a, first.id, { path: "", mtime: null, bytes: new TextEncoder().encode(await read(a, before)) }, { back: true, note: "Brought back version 1" });
    await calm();
    expect(now(a).version).toBe(3);
    expect(await read(a, now(a))).toBe("one");
    expect(told(now(a))).toMatchObject({ note: "Brought back version 1", before: { version: 2 } });
    expect(a.all.mine).toEqual({ [first.id]: { path: "docs/plan.md", size: 3, mtime: -1 } });
  });
  it("leaves the version in use, its line and the one before when the last step is refused", async () => {
    const a = await deskOf(amy), first = await shareFile(a, words("one"), "");
    await updateCopy(a, first.id, words("two"), { note: "Second" });
    const list = Object.assign(Object.create(a.list), { writeNow: async () => { throw err("collab_conflict"); } });
    const failed = await updateCopy({ ...a, list }, first.id, words("three"), { note: "Third" }).catch((e) => e);
    expect(shelfWords(failed)).toContain("Someone changed this");
    await calm();
    expect(told(now(a))).toMatchObject({ note: "Second", before: { version: 1 } });
    expect(await read(a, now(a))).toBe("two");
    expect(await read(a, told(now(a)).before as Version)).toBe("one");
    expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(2);
    expect(JSON.stringify([...server.room("ws1", VERSIONS_ROOM).values()])).not.toContain("Third");
  });
  it("changes nothing when what changed can't be noted, and says that it is full", async () => {
    const a = await deskOf(amy), first = await shareFile(a, words("one"), "");
    const open: Desk["open"] = async (name, check) => { const room = await a.open(name, check); if (name === VERSIONS_ROOM) room.batch = async () => { throw err("collab_too_large"); }; return room; };
    const failed = await updateCopy({ ...a, open }, first.id, words("two")).catch((e) => e);
    expect(shelfWords(failed)).toContain("is full");
    await calm();
    expect(now(a).version).toBe(1);
    expect(server.names()).toEqual([SHELF_ROOM, copyRoom(first.copy)].sort());
  });
  it("sends nothing later after the connection drops half way, and keeps what was there", async () => {
    const a = await deskOf(amy), first = await shareFile(a, words("one"), "");
    await expect(updateCopy(a, first.id, words("two"), { onPart: () => { amy.online = false; } })).rejects.toThrow(OFFLINE);
    amy.setOnline(true);
    await sweep(a);
    expect(server.names()).toEqual([SHELF_ROOM, copyRoom(first.copy)].sort());
    expect(await read(a, now(a))).toBe("one");
  });
  it("clears up after an answer that was lost, once it is clear which version is in use", async () => {
    const a = await deskOf(amy), first = await shareFile(a, words("one"), "");
    await updateCopy(a, first.id, words("two"));
    const list = Object.assign(Object.create(a.list), { writeNow: async () => { throw err("collab_offline"); } });
    await expect(updateCopy({ ...a, list }, first.id, words("three"))).rejects.toThrow("can't tell");
    expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(3);
    await tidyVersions(a);
    expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(3);
    server.clock += HOUR;
    await tidyVersions(a);
    expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(2);
    expect(await read(a, now(a))).toBe("two");
    expect(await read(a, told(now(a)).before as Version)).toBe("one");
  });
  it("takes both versions away when sharing stops, also for an owner, and never another file's copy", async () => {
    const a = await deskOf(amy), b = await deskOf(ben), first = await shareFile(a, words("one"), ""), other = await shareFile(b, words("other"), "");
    await updateCopy(a, first.id, words("two"));
    await stopSharing(b, shelfRows(b.list.entries()).find((f) => f.id === first.id) as SharedFile);
    await calm();
    expect(server.names()).toEqual([SHELF_ROOM, copyRoom(other.copy)].sort());

    const trap = await shareFile(a, words("trap"), "");
    server.put("ws1", VERSIONS_ROOM, trap.id, story([{ ...ver(1), copy: other.copy }], { id: trap.id }), AMY.id);
    await stopSharing(b, trap);
    await calm();
    expect(server.names()).toEqual([SHELF_ROOM, copyRoom(other.copy)].sort());
  });
});

describe("what differs", () => {
  const side = (name: string, text: string | Uint8Array<ArrayBuffer>) => ({ name, bytes: typeof text === "string" ? new TextEncoder().encode(text) : text });
  it("compares text by line, pictures by looking, and says the size of the rest", () => {
    const text = changesOf("Plan.md", side("version 1", "one\ntwo\nthree\n"), side("version 2", "one\n2\nthree\nfour\n"));
    expect(text).toMatchObject({ kind: "text", answer: { line: "2 places differ" } });
    expect(text.answer.more).toContain("version 2");
    expect(changesOf("a.png", side("a", "x"), side("b", "y")).kind).toBe("pictures");
    expect(changesOf("a.zip", side("a", new Uint8Array([0, 1])), side("b", new Uint8Array([0, 2])))).toMatchObject({ kind: "facts", answer: { line: "The file is different" } });
    expect(changesOf("a.md", side("a", "x"), side("b", "x"))).toMatchObject({ kind: "facts", equal: true });
    expect(changesOf("a.txt", side("a", "\n".repeat(60_001)), side("b", "y"))).toMatchObject({ kind: "facts" });
    // An invisible mark at the start is a difference too, and said in words.
    expect(changesOf("a.txt", side("a", "x"), side("b", "\ufeffx")).answer.line).toContain("invisible mark");
  });
});
