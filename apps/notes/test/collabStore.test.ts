// The room store (src/collab.ts `roomStore`): the calls of `api`, answered by a `mini.collab` room. Here: a note's kind on
// create, update and copy, as the worker keeps it (a plain note stores no `kind` key), and the kind in a search.
import { describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { personalCollabScope } from "@mini/types";
import { fakeCollabHost, fakePortal } from "../../../sdk/js/test/harness";
import { noteScope } from "./shared-portal";
import { NOTE_ENTRY_BYTES, roomStore, validNote, type NotesArrangement, type NotesRoom } from "../src/collab";
import type { Note } from "../src/core";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
async function open(): Promise<NotesRoom> {
  const kept = new Map<string, unknown>();
  const kv = {
    async get(key: string) { const v = kept.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { kept.set(key, copy(value)); },
    async delete(key: string) { kept.delete(key); },
    async list(prefix = "") { return [...kept.keys()].filter((k) => k.startsWith(prefix)); },
  };
  const scope = personalCollabScope("ws_1", { workspace: "Mine" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.notes" };
  return await createCollabRoom<Note, NotesArrangement>(host, "notes", { validate: validNote, maxEntryBytes: NOTE_ENTRY_BYTES }) as NotesRoom;
}
const note = (id: string, text: string, at: number, kind?: Note["kind"]): Note => ({ id, text, pinned: false, createdAt: at, updatedAt: at, ...(kind ? { kind } : {}) });

describe("roomStore: a note's kind", () => {
  it("creates a plain note with no `kind` key, answered as kind \"note\"", async () => {
    const room = await open(), store = roomStore(room);
    const { id, note: made } = await store.create("Hello");
    expect(made.kind).toBe("note");
    expect(room.get(id)?.value).toBeDefined();
    expect(room.get(id)?.value).not.toHaveProperty("kind");
  });

  it("creates a typed starter in the first room operation", async () => {
    const room = await open();
    const batch = vi.spyOn(room, "batch");
    const { id, note: made } = await roomStore(room).create("Starter", false, "ws_1", undefined, "notebook");
    expect(made.kind).toBe("notebook");
    expect(room.get(id)?.value.kind).toBe("notebook");
    expect(batch).toHaveBeenCalledExactlyOnceWith([{ op:"set", id, value:expect.objectContaining({text:"Starter", kind:"notebook"}) }]);
  });

  it("changes the kind, and going back to a plain note drops the key", async () => {
    const room = await open(), store = roomStore(room);
    const { id } = await store.create("Hello");
    const clip = await store.update(id, { kind: "clip" });
    expect(clip.kind).toBe("clip");
    expect(room.get(id)?.value).toMatchObject({ text: "Hello", kind: "clip" });

    // a text edit and a pin keep it
    await store.update(id, { text: "Hello again" });
    await store.update(id, { pinned: true });
    expect(room.get(id)?.value).toMatchObject({ text: "Hello again", pinned: true, kind: "clip" });

    const plain = await store.update(id, { kind: "note" });
    expect(plain.kind).toBe("note");
    expect(room.get(id)?.value).toBeDefined();
    expect(room.get(id)?.value).not.toHaveProperty("kind");
    expect(room.get(id)?.value).toMatchObject({ text: "Hello again", pinned: true });
  });

  it("writes nothing when the kind asked for is the one the note has", async () => {
    const room = await open(), store = roomStore(room);
    await room.update("n_a", note("n_a", "Article", 1, "clip"));
    await room.update("n_b", note("n_b", "Plain", 1));
    const seqs = () => [room.get("n_a")?.seq, room.get("n_b")?.seq];
    const before = seqs();
    expect((await store.update("n_a", { kind: "clip" })).updatedAt).toBe(1);
    expect((await store.update("n_b", { kind: "note" })).kind).toBe("note");
    expect(seqs()).toEqual(before);
    expect(room.get("n_b")?.value).toBeDefined();
    expect(room.get("n_b")?.value).not.toHaveProperty("kind");
  });

  it("refuses a kind that is not one, and leaves a stored kind it does not know alone on a text edit", async () => {
    const room = await open(), store = roomStore(room);
    await room.update("n_a", { ...note("n_a", "From a newer Notes", 1), kind: "podcast" } as unknown as Note);
    await expect(store.update("n_a", { kind: "podcast" as never })).rejects.toThrow(/"kind" must be one of/);
    expect((await store.update("n_a", { text: "Edited" })).kind).toBe("note");
    expect(room.get("n_a")?.value).toMatchObject({ text: "Edited", kind: "podcast" });
  });

  it("a copy of a note is what its original is; a copy of a plain note, or of one that is gone, is plain", async () => {
    const room = await open(), store = roomStore(room);
    await room.update("n_a", note("n_a", "Soup", 1, "recipe"));
    await room.update("n_b", note("n_b", "Plain", 1));
    const a = await store.create("Copy of Soup", false, undefined, "n_a");
    expect(a.note.kind).toBe("recipe");
    expect(room.get(a.id)?.value.kind).toBe("recipe");
    for (const of of ["n_b", "n_gone"]) {
      const c = await store.create("Copy", false, undefined, of);
      expect(c.note.kind).toBe("note");
      expect(room.get(c.id)?.value).toBeDefined();
      expect(room.get(c.id)?.value).not.toHaveProperty("kind");
    }
  });

  it("a fork of the room keeps every note's kind", async () => {
    const room = await open();
    await room.update("n_a", note("n_a", "Soup", 1, "recipe"));
    await room.update("n_b", note("n_b", "Plain", 1));
    const fork = await room.fork("notes.personal") as NotesRoom;
    expect((await roomStore(fork).list()).map((n) => [n.id, n.kind]).sort()).toEqual([["n_a", "recipe"], ["n_b", "note"]]);
    expect(fork.get("n_b")?.value).toBeDefined();
    expect(fork.get("n_b")?.value).not.toHaveProperty("kind");
  });
});

describe("roomStore: search with a kind", () => {
  it("takes the best 100 after the kind, so a clip ranked behind 150 plain notes is still found", async () => {
    const room = await open(), store = roomStore(room);
    // The clip is the oldest of 151 notes that match equally, so it ranks last.
    await room.batch([
      { op: "set", id: "n_clip", value: note("n_clip", "saved thing from the web", 1, "clip") },
      ...Array.from({ length: 150 }, (_, i) => ({ op: "set" as const, id: `n_${i}`, value: note(`n_${i}`, `saved thing ${i}`, 1_000 + i) })),
    ]);
    const all = await store.search("saved");
    expect(all).toHaveLength(100);
    expect(all.some((n) => n.id === "n_clip")).toBe(false);
    expect((await store.search("saved", "clip")).map((n) => n.id)).toEqual(["n_clip"]);
    expect(await store.search("saved", "note")).toHaveLength(100);
    expect(await store.search("saved", "recipe")).toEqual([]);
  });
});

describe("roomStore: a pin on top of an edit made offline", () => {
  it("keeps the words a teammate wrote meanwhile, as the edit alone does", async () => {
    const portal = fakePortal(), h = fakeCollabHost(noteScope("member"), { request: portal.request });
    const enter = async () => await createCollabRoom<Note, NotesArrangement>(h.host, "notes", { validate: validNote, maxEntryBytes: NOTE_ENTRY_BYTES, presenceMs: 0 }) as NotesRoom;
    portal.set("n_a", note("n_a", "Plan", 1));
    const room = await enter(), store = roomStore(room, () => undefined);
    portal.up = false;
    await store.update("n_a", { text: "Plan, mine" });
    await store.update("n_a", { pinned: true });
    expect(room.get("n_a")?.value).toMatchObject({ text: "Plan, mine", pinned: true });
    portal.up = true;
    portal.set("n_a", note("n_a", "Plan, theirs", 2));
    room.close();
    // The next look at the room sends what still waited here.
    const again = await enter();
    await new Promise((r) => setTimeout(r, 30));
    expect(portal.entries.n_a.value.text).toBe("Plan, theirs");
    again.close();
  });
});

describe("roomStore: a note's icon and cover", () => {
  it("is changed without touching the words or their time, stays through an edit, and a copy has it too", async () => {
    const room = await open(), store = roomStore(room);
    await room.update("n_1", note("n_1", "Plan", 10));
    await store.update("n_1", { look: { icon: "🌱", cover: "gradient:dawn" } });
    expect(room.get("n_1")?.value).toEqual({ ...note("n_1", "Plan", 10), look: { icon: "🌱", cover: "gradient:dawn" } });
    await store.update("n_1", { text: "Plan B" });
    await store.update("n_1", { pinned: true });
    expect(room.get("n_1")?.value.look).toEqual({ icon: "🌱", cover: "gradient:dawn" });
    const { id } = await store.create("Copy of Plan B", false, "ws_1", "n_1");
    expect(room.get(id)?.value.look).toEqual({ icon: "🌱", cover: "gradient:dawn" });
    await store.update("n_1", { look: { icon: null, cover: null } });
    expect(room.get("n_1")?.value).not.toHaveProperty("look");
  });
});
