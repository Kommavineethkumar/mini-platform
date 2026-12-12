// A note's kind (core.ts `NoteKind`): what a kept thing is. A stored note with no `kind` is a plain note and stays stored
// exactly as it was; the actions always say the kind, default a web capture to a clip, and filter by kind on every read path.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker, { CAPTURE_SOURCE_APP } from "../src/worker";
import { APP_ID, KEY_PREFIX, NOTE_KINDS, isTrashed, kindOf, optionalKind, searchNotes, sortNotes, trashedNotes, view, withKind } from "../src/core";
import type { Note, NoteKind } from "../src/core";
import manifest from "../manifest.json";
import { fakeCtx } from "./fake-ctx";

const w = worker;
const stored = (f: { store: Map<string, unknown> }, id: string) => f.store.get(KEY_PREFIX + id) as Note;
const KIND_ERROR = '"kind" must be one of: note, clip, bookmark, transcript, recipe, notebook';

describe("kindOf, withKind and optionalKind", () => {
  it("reads a note with no kind, or one it does not know, as a plain note", () => {
    expect(NOTE_KINDS).toEqual(["note", "clip", "bookmark", "transcript", "recipe", "notebook"]);
    expect(kindOf({})).toBe("note");
    expect(kindOf(null)).toBe("note");
    expect(kindOf(undefined)).toBe("note");
    expect(kindOf({ kind: "podcast" })).toBe("note");
    expect(kindOf({ kind: 3 })).toBe("note");
    expect(kindOf({ kind: "toString" })).toBe("note");
    for (const kind of NOTE_KINDS) expect(kindOf({ kind })).toBe(kind);
  });

  it("never writes kind: note, and leaves the note it was given alone", () => {
    const clip = { id: "n_1", kind: "clip" as NoteKind };
    expect(withKind(clip, "note")).toEqual({ id: "n_1" });
    expect(Object.keys(withKind(clip, "note"))).toEqual(["id"]);
    expect(clip).toEqual({ id: "n_1", kind: "clip" });
    expect(withKind({ id: "n_1" } as { id: string; kind?: NoteKind }, "recipe")).toEqual({ id: "n_1", kind: "recipe" });
  });

  it("a view always carries the kind, without touching the stored note", () => {
    const plain: Note = { id: "n_1", text: "Plain", pinned: false, createdAt: 1, updatedAt: 1 };
    expect(view(plain)).toEqual({ ...plain, title: "Plain", kind: "note" });
    expect(plain).not.toHaveProperty("kind");
    expect(view({ ...plain, kind: "recipe" }).kind).toBe("recipe");
    expect(view({ ...plain, kind: "podcast" as NoteKind }).kind).toBe("note");
  });

  it("takes a known kind or none, and says which kinds there are otherwise", () => {
    expect(optionalKind(undefined)).toBeUndefined();
    expect(optionalKind(null)).toBeUndefined();
    expect(optionalKind("clip")).toBe("clip");
    for (const bad of ["Clip", "", "podcast", 1, {}, ["clip"], "constructor"]) expect(() => optionalKind(bad), JSON.stringify(bad)).toThrow(KIND_ERROR);
  });
});

describe("notes.create.v1 and kind", () => {
  it("a note with no kind is a plain note, stored exactly as before", async () => {
    const f = fakeCtx();
    const { id, note } = await w["notes.create.v1"]({ text: "Groceries\nmilk" }, f.ctx);
    expect(note.kind).toBe("note");
    expect(stored(f, id)).not.toHaveProperty("kind");
    expect(Object.keys(stored(f, id))).toEqual(["id", "text", "pinned", "createdAt", "updatedAt"]);
    expect(stored(f, id)).toEqual({ id, text: "Groceries\nmilk", pinned: false, createdAt: note.createdAt, updatedAt: note.updatedAt });
  });

  it("an explicit kind: note stores no kind either, even on a web capture", async () => {
    const f = fakeCtx();
    const a = await w["notes.create.v1"]({ text: "Plain", kind: "note" }, f.ctx);
    const b = await w["notes.create.v1"]({ text: "Page", url: "https://example.com/a", kind: "note" }, f.ctx);
    for (const r of [a, b]) {
      expect(r.note.kind).toBe("note");
      expect(stored(f, r.id)).not.toHaveProperty("kind");
    }
  });

  it("keeps the kind it is given", async () => {
    const f = fakeCtx();
    for (const kind of NOTE_KINDS.filter((k) => k !== "note")) {
      const { id, note } = await w["notes.create.v1"]({ text: `A ${kind}`, kind }, f.ctx);
      expect(note.kind).toBe(kind);
      expect(stored(f, id).kind).toBe(kind);
    }
    // The kind asked for wins over the clip a url would make it.
    const { id } = await w["notes.create.v1"]({ text: "Soup", url: "https://example.com/soup", kind: "recipe" }, f.ctx);
    expect(stored(f, id).kind).toBe("recipe");
  });

  it("a capture that names a web page is a clip", async () => {
    const f = fakeCtx();
    const page = await w["notes.create.v1"]({ text: "Ring buffers", url: "https://example.com/ring", sourceTitle: "Ring buffers" }, f.ctx);
    expect(page.note.kind).toBe("clip");
    expect(stored(f, page.id).kind).toBe("clip");
    expect((await w["notes.create.v1"]({ text: "Old", url: "HTTP://example.com" }, f.ctx)).note.kind).toBe("clip");
  });

  it("a capture from a Browser tab is a clip, with or without a url", async () => {
    const f = fakeCtx();
    f.ctx.actor = { kind: "app", appId: CAPTURE_SOURCE_APP } as WorkerCtx["actor"];
    const { id, note } = await w["notes.create.v1"]({ text: "Saved selection", kinFrom: "t7" }, f.ctx);
    expect(note.source).toEqual({ appId: CAPTURE_SOURCE_APP, id: "t7" });
    expect(note.kind).toBe("clip");
    expect(stored(f, id).kind).toBe("clip");
  });

  it("what names no web page stays a plain note", async () => {
    const f = fakeCtx();
    const plain = async (input: Parameters<(typeof w)["notes.create.v1"]>[0]) => {
      const { id, note } = await w["notes.create.v1"](input, f.ctx);
      expect(note.kind, JSON.stringify(input)).toBe("note");
      expect(stored(f, id), JSON.stringify(input)).not.toHaveProperty("kind");
    };
    await plain({ text: "From a document", sourceTitle: "Spec", app: "Editor" });
    await plain({ text: "A letter", url: "mailto:a@example.com" });
    await plain({ text: "Not a link", url: "javascript:alert(1)" });
    await plain({ text: "Not a link", url: "example.com/page" });
    // `kinFrom` from anyone but the Browser names no tab: a person's, and an agent run's (its chat, a `made` link).
    await plain({ text: "By hand", kinFrom: "t7" });
    f.ctx.actor = { kind: "agent", appId: "dev.mini.agent" } as WorkerCtx["actor"];
    await plain({ text: "By the Agent", kinFrom: "c_1" });
  });

  it("refuses a kind it does not know, and stores nothing", async () => {
    const f = fakeCtx();
    for (const kind of ["podcast", "Clip", "", 7]) {
      await expect(w["notes.create.v1"]({ text: "x", kind: kind as NoteKind }, f.ctx), JSON.stringify(kind)).rejects.toThrow(KIND_ERROR);
    }
    expect(f.store.size).toBe(0);
  });

  it("a copy keeps what its original is", async () => {
    const f = fakeCtx();
    const recipe = await w["notes.create.v1"]({ text: "Soup", kind: "recipe" }, f.ctx);
    const plain = await w["notes.create.v1"]({ text: "Plain" }, f.ctx);
    // Passing paper's Copy: Notes itself makes the call and names the note it copied.
    f.ctx.actor = { kind: "app", appId: APP_ID } as WorkerCtx["actor"];
    const copy = await w["notes.create.v1"]({ text: "Copy of Soup", forkOf: recipe.id }, f.ctx);
    expect(copy.note).toMatchObject({ kind: "recipe", forkedFrom: recipe.id });
    expect(stored(f, copy.id).kind).toBe("recipe");
    const plainCopy = await w["notes.create.v1"]({ text: "Copy of Plain", forkOf: plain.id }, f.ctx);
    expect(plainCopy.note).toMatchObject({ kind: "note", forkedFrom: plain.id });
    expect(stored(f, plainCopy.id)).not.toHaveProperty("kind");
    // Anyone else's `forkOf` names no original, so it lends no kind.
    f.ctx.actor = { kind: "user" };
    const other = await w["notes.create.v1"]({ text: "Copy of Soup", forkOf: recipe.id }, f.ctx);
    expect(other.note.kind).toBe("note");
    expect(other.note).not.toHaveProperty("forkedFrom");
  });
});

describe("a note's kind stays with it", () => {
  it("through edits, pins, Trash, restore and a version put back", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Soup\nfirst", kind: "recipe" }, f.ctx);
    const kind = () => stored(f, id).kind;

    expect((await w["notes.update.v1"]({ id, text: "Soup\nsecond, with more" }, f.ctx)).note.kind).toBe("recipe");
    expect(kind()).toBe("recipe");
    expect((await w["notes.update.v1"]({ id, pinned: true }, f.ctx)).note.kind).toBe("recipe");
    expect(kind()).toBe("recipe");

    await w["notes.delete.v1"]({ id }, f.ctx);
    expect(isTrashed(stored(f, id))).toBe(true);
    expect(kind()).toBe("recipe");
    expect((await w["notes.trash.list.v1"]({}, f.ctx)).notes.map((n) => n.kind)).toEqual(["recipe"]);
    expect((await w["notes.restore.v1"]({ id }, f.ctx)).note.kind).toBe("recipe");
    expect(kind()).toBe("recipe");

    const { revisions } = await w["notes.revisions.list.v1"]({ id }, f.ctx);
    expect(revisions.map((r) => r.text)).toEqual(["Soup\nfirst"]);
    const back = await w["notes.revisions.restore.v1"]({ id, revisionId: revisions[0]!.id }, f.ctx);
    expect(back.note).toMatchObject({ kind: "recipe", text: "Soup\nfirst", pinned: true });
    expect(kind()).toBe("recipe");
  });

  it("a plain note stays stored without a kind through the same changes", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Plain\nfirst" }, f.ctx);
    await w["notes.update.v1"]({ id, text: "Plain\nsecond, with more", pinned: true }, f.ctx);
    await w["notes.delete.v1"]({ id }, f.ctx);
    expect((await w["notes.restore.v1"]({ id }, f.ctx)).note.kind).toBe("note");
    const { revisions } = await w["notes.revisions.list.v1"]({ id }, f.ctx);
    expect((await w["notes.revisions.restore.v1"]({ id, revisionId: revisions[0]!.id }, f.ctx)).note.kind).toBe("note");
    expect(Object.keys(stored(f, id)).sort()).toEqual(["createdAt", "id", "pinned", "text", "updatedAt"]);
  });

  it("a note stored before kinds existed lists and reads as a plain note, untouched", async () => {
    const f = fakeCtx();
    const old = { id: "n_old1", text: "Old note", pinned: false, createdAt: 1, updatedAt: 2 };
    f.store.set(KEY_PREFIX + old.id, structuredClone(old));
    expect((await w["notes.list.v1"]({}, f.ctx)).notes).toEqual([{ ...old, title: "Old note", kind: "note" }]);
    expect((await w["notes.list.v1"]({ kind: "note" }, f.ctx)).notes.map((n) => n.id)).toEqual(["n_old1"]);
    expect((await w["notes.list.v1"]({ kind: "clip" }, f.ctx)).notes).toEqual([]);
    expect(f.store.get(KEY_PREFIX + old.id)).toEqual(old);
  });
});

describe("notes.update.v1 reclassifies a note", () => {
  it("sets a kind, changes it, and takes it off again", async () => {
    const f = fakeCtx();
    const { id, note } = await w["notes.create.v1"]({ text: "Soup\nonions", pinned: true }, f.ctx);
    const asRecipe = await w["notes.update.v1"]({ id, kind: "recipe" }, f.ctx);
    expect(asRecipe.note).toMatchObject({ kind: "recipe", text: "Soup\nonions", pinned: true });
    expect(asRecipe.note.updatedAt).toBeGreaterThanOrEqual(note.updatedAt);
    expect(asRecipe).not.toHaveProperty("undo");
    expect(stored(f, id).kind).toBe("recipe");

    expect((await w["notes.update.v1"]({ id, kind: "notebook", text: "Soup\nonions and leeks" }, f.ctx)).note).toMatchObject({ kind: "notebook", text: "Soup\nonions and leeks" });
    expect(stored(f, id).kind).toBe("notebook");

    expect((await w["notes.update.v1"]({ id, kind: "note" }, f.ctx)).note.kind).toBe("note");
    expect(stored(f, id)).not.toHaveProperty("kind");
    expect(Object.keys(stored(f, id)).sort()).toEqual(["createdAt", "id", "pinned", "text", "updatedAt"]);
  });

  it("writes nothing when the note is already that kind", async () => {
    const f = fakeCtx();
    const plain = await w["notes.create.v1"]({ text: "Plain" }, f.ctx);
    const clip = await w["notes.create.v1"]({ text: "Clip", kind: "clip" }, f.ctx);
    const before = [structuredClone(stored(f, plain.id)), structuredClone(stored(f, clip.id))];
    const sets = () => f.calls.filter((c) => c.op === "set").length;
    const wrote = sets();
    expect((await w["notes.update.v1"]({ id: plain.id, kind: "note" }, f.ctx)).note.kind).toBe("note");
    expect((await w["notes.update.v1"]({ id: clip.id, kind: "clip" }, f.ctx)).note.kind).toBe("clip");
    expect(sets()).toBe(wrote);
    expect([stored(f, plain.id), stored(f, clip.id)]).toEqual(before);
  });

  it("refuses a kind it does not know and a note in Trash, leaving the note as it was", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Clip", kind: "clip" }, f.ctx);
    const before = structuredClone(stored(f, id));
    await expect(w["notes.update.v1"]({ id, kind: "podcast" as NoteKind, text: "changed" }, f.ctx)).rejects.toThrow(KIND_ERROR);
    expect(stored(f, id)).toEqual(before);
    await w["notes.delete.v1"]({ id }, f.ctx);
    await expect(w["notes.update.v1"]({ id, kind: "recipe" }, f.ctx)).rejects.toThrow("That note is in Trash");
    expect(stored(f, id).kind).toBe("clip");
  });
});

// ---------------------------------------------------------------- the kind filter, on every way a host can answer

type Host = { docs: boolean; getPrefix: boolean; getMany: boolean };
/** A current host (the `storage.docs` index and batched reads), and the older ones the worker falls back for. */
const HOSTS: Record<string, Host> = {
  "index": { docs: true, getPrefix: true, getMany: true },
  "no index": { docs: false, getPrefix: true, getMany: true },
  "no index, no getPrefix": { docs: false, getPrefix: false, getMany: true },
  "no index, no getPrefix, no getMany": { docs: false, getPrefix: false, getMany: false },
};

const byteOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `storage.kv` with the index beside it as the host keeps it: rows of live notes by recency, and search candidates by one term. */
function host(store: Map<string, unknown>, h: Host, settings: Record<string, unknown> = {}) {
  const calls: { cap: string; op: string }[] = [];
  const keys = (prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort(byteOrder);
  const notes = () => keys(KEY_PREFIX).map((key) => ({ key, n: store.get(key) as Note }));
  const ctx: WorkerCtx = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings,
    log: () => {},
    invoke: async () => { throw new Error("not used"); },
    async cap<T>(capability: string, op: string, input?: unknown): Promise<T> {
      const args = input as { key: string; keys: string[]; prefix?: string; limit?: number; value?: unknown; order: string; term: string };
      const reply = (v: unknown) => structuredClone(v) as T;
      calls.push({ cap: capability, op });
      if (capability === "shell.sidebar") return reply({});
      if (capability === "storage.docs") {
        if (!h.docs) throw new Error("Unknown capability storage.docs.");
        if (op === "search") return reply({ keys: notes().filter(({ n }) => n.text.toLowerCase().includes(args.term)).map(({ key }) => key) });
        if (op !== "list") throw new Error(`Unknown capability op storage.docs/${op}`);
        const group = (n: Note) => (args.order === "pinnedFirst" && n.pinned ? 1 : 0);
        const rows = notes().filter(({ n }) => !isTrashed(n) && (args.order !== "pinnedOnly" || n.pinned))
          .sort((a, b) => group(b.n) - group(a.n) || b.n.updatedAt - a.n.updatedAt || byteOrder(a.key, b.key));
        return reply({ rows: rows.slice(0, args.limit).map(({ key, n }) => ({ key, pinned: n.pinned, updatedAt: n.updatedAt })), total: rows.length });
      }
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      switch (op) {
        case "get": return reply({ value: store.get(args.key) ?? null });
        case "set": store.set(args.key, structuredClone(args.value)); return reply({});
        case "list": return reply({ keys: keys(args.prefix ?? "") });
        case "getPrefix":
          if (!h.getPrefix) break;
          return reply({ entries: keys(args.prefix ?? "").slice(0, args.limit ?? 500).map((key) => ({ key, value: store.get(key) })) });
        case "getMany":
          if (!h.getMany) break;
          return reply({ values: Object.fromEntries(args.keys.filter((k) => store.has(k)).map((k) => [k, store.get(k)])) });
      }
      throw new Error(`storage.kv has no operation \`${op}\``);
    },
  };
  return { ctx, docs: (op: string) => calls.filter((c) => c.cap === "storage.docs" && c.op === op).length };
}

/**
 * A library of `count` notes with distinct edit times, newest last in key order. The kinds cycle, but the newest
 * dozen are all plain notes: a filter that looked only at the newest `limit` notes of any kind would find none.
 * Every seventh is pinned, every ninth in Trash, and every note says "kettle" (every third also "copper").
 */
function library(count: number): Map<string, unknown> {
  const store = new Map<string, unknown>();
  const cycle: NoteKind[] = ["note", "clip", "recipe", "clip", "transcript", "note", "bookmark", "notebook"];
  for (let i = 0; i < count; i++) {
    const kind = i >= count - 12 ? "note" : cycle[i % cycle.length]!;
    const id = `n_${String(i).padStart(4, "0")}`;
    const n = withKind<Note>({
      id, text: `Item ${i} ${kind}\nkettle${i % 3 === 0 ? " copper" : ""}`, pinned: i % 7 === 0, createdAt: 1, updatedAt: 1000 + i,
      ...(i % 9 === 4 ? { trashedAt: 5000 + i } : {}),
    }, kind);
    store.set(KEY_PREFIX + id, n);
  }
  return store;
}

const all = (store: Map<string, unknown>) => [...store.keys()].sort(byteOrder).map((k) => store.get(k) as Note);
const live = (store: Map<string, unknown>) => all(store).filter((n) => !isTrashed(n));
const ofKind = (kind: NoteKind | undefined) => (n: Note) => kind === undefined || kindOf(n) === kind;
const ids = (r: { notes: { id: string }[] }) => r.notes.map((n) => n.id);

// 30 notes fit one read; 90 take several windows (32 notes each), so the list and the search rank what they do not hold.
for (const size of [30, 90]) {
  for (const [name, h] of Object.entries(HOSTS)) {
    describe(`filtering by kind: ${size} notes, host with ${name}`, () => {
      const store = library(size);

      it("lists only that kind, the limit counted after the filter", async () => {
        for (const kind of NOTE_KINDS) {
          for (const limit of [1, 3, 200]) {
            for (const pinned of [undefined, true]) {
              const want = sortNotes(live(store).filter(ofKind(kind)).filter((n) => !pinned || n.pinned)).slice(0, limit).map(view);
              const got = await w["notes.list.v1"]({ kind, limit, pinned }, host(store, h).ctx);
              expect(got.notes, `${kind} limit ${limit} pinned ${pinned}`).toEqual(want);
              expect(got.notes.every((n) => n.kind === kind)).toBe(true);
            }
          }
        }
        // The library has more clips than three, and the three newest notes of any kind are not clips.
        expect((await w["notes.list.v1"]({ kind: "clip", limit: 3 }, host(store, h).ctx)).notes).toHaveLength(3);
        expect(sortNotes(live(store)).slice(0, 3).map(kindOf)).not.toContain("clip");
      });

      it("lists every kind when none is asked for, each note saying its kind", async () => {
        const a = host(store, h);
        const got = await w["notes.list.v1"]({ limit: 500 }, a.ctx);
        expect(got.notes).toEqual(sortNotes(live(store)).map(view));
        expect(new Set(got.notes.map((n) => n.kind))).toEqual(new Set(NOTE_KINDS));
        // The index answers an unfiltered list; a kind filter reads the library, as the index holds no kinds.
        if (h.docs) expect(a.docs("list")).toBe(1);
        const b = host(store, h);
        await w["notes.list.v1"]({ kind: "clip" }, b.ctx);
        expect(b.docs("list")).toBe(0);
      });

      it("filters a list sorted by title the same way", async () => {
        const got = await w["notes.list.v1"]({ kind: "recipe", limit: 4 }, host(store, h, { sort: "title" }).ctx);
        expect(got.notes).toEqual(sortNotes(live(store).filter(ofKind("recipe")), "title").slice(0, 4).map(view));
      });

      it("searches only that kind, the limit counted after the filter", async () => {
        for (const query of ["kettle", "copper kettle", "item"]) {
          for (const kind of [undefined, ...NOTE_KINDS]) {
            for (const limit of [2, 50, 200]) {
              const want = searchNotes(live(store).filter(ofKind(kind)), query, limit);
              const got = await w["notes.search.v1"]({ query, kind, limit }, host(store, h).ctx);
              expect(got.notes, `${query} ${kind} limit ${limit}`).toEqual(want);
              expect(got.notes.every((n) => n.kind === (kind ?? n.kind) && n.kind === kindOf(n))).toBe(true);
            }
          }
        }
        // More than two clips say "kettle"; the two best matches of any kind are not both clips.
        expect((await w["notes.search.v1"]({ query: "kettle", kind: "clip", limit: 2 }, host(store, h).ctx)).notes).toHaveLength(2);
        expect(searchNotes(live(store), "kettle", 2).map(kindOf)).not.toEqual(["clip", "clip"]);
      });

      it("lists Trash by kind too", async () => {
        const trashed = trashedNotes(all(store));
        expect(new Set(trashed.map(kindOf)).size).toBeGreaterThan(1);
        expect((await w["notes.trash.list.v1"]({}, host(store, h).ctx)).notes).toEqual(trashed.map(view));
        for (const kind of NOTE_KINDS) {
          for (const limit of [1, 200]) {
            const got = await w["notes.trash.list.v1"]({ kind, limit }, host(store, h).ctx);
            expect(got.notes, `${kind} limit ${limit}`).toEqual(trashed.filter(ofKind(kind)).slice(0, limit).map(view));
          }
        }
      });

      it("refuses a filter it does not know before reading anything", async () => {
        const a = host(store, h);
        await expect(w["notes.list.v1"]({ kind: "podcast" as NoteKind }, a.ctx)).rejects.toThrow(KIND_ERROR);
        await expect(w["notes.search.v1"]({ query: "kettle", kind: "clips" as NoteKind }, a.ctx)).rejects.toThrow(KIND_ERROR);
        await expect(w["notes.trash.list.v1"]({ kind: "" as NoteKind }, a.ctx)).rejects.toThrow(KIND_ERROR);
      });
    });
  }
}

describe("the kind filter follows a note that is reclassified", () => {
  it("on the test double's own storage (fake-ctx: no index, one-key reads)", async () => {
    const f = fakeCtx();
    const soup = await w["notes.create.v1"]({ text: "Soup kettle" }, f.ctx);
    const page = await w["notes.create.v1"]({ text: "Page kettle", url: "https://example.com/kettle" }, f.ctx);
    expect(ids(await w["notes.list.v1"]({ kind: "clip" }, f.ctx))).toEqual([page.id]);
    expect(ids(await w["notes.list.v1"]({ kind: "note" }, f.ctx))).toEqual([soup.id]);
    expect(ids(await w["notes.list.v1"]({ kind: "recipe" }, f.ctx))).toEqual([]);
    await w["notes.update.v1"]({ id: soup.id, kind: "recipe" }, f.ctx);
    expect(ids(await w["notes.list.v1"]({ kind: "recipe" }, f.ctx))).toEqual([soup.id]);
    expect(ids(await w["notes.list.v1"]({ kind: "note" }, f.ctx))).toEqual([]);
    expect(ids(await w["notes.search.v1"]({ query: "kettle", kind: "recipe" }, f.ctx))).toEqual([soup.id]);
    expect(ids(await w["notes.search.v1"]({ query: "kettle", kind: "clip" }, f.ctx))).toEqual([page.id]);
    expect((await w["notes.search.v1"]({ query: "kettle" }, f.ctx)).notes.map((n) => n.kind).sort()).toEqual(["clip", "recipe"]);
    await w["notes.delete.v1"]({ id: soup.id }, f.ctx);
    expect(ids(await w["notes.list.v1"]({ kind: "recipe" }, f.ctx))).toEqual([]);
    expect(ids(await w["notes.trash.list.v1"]({ kind: "recipe" }, f.ctx))).toEqual([soup.id]);
    expect(ids(await w["notes.trash.list.v1"]({ kind: "clip" }, f.ctx))).toEqual([]);
  });
});

describe("the manifest declares kind where the actions take it", () => {
  const input = (id: string) => (manifest.actions.find((a) => a.id === id)!.input as unknown as { properties: Record<string, { type?: string; enum?: string[] }> }).properties;
  it("with the same kinds as NOTE_KINDS", () => {
    for (const id of ["notes.create.v1", "notes.list.v1", "notes.search.v1", "notes.update.v1", "notes.trash.list.v1"]) {
      expect(input(id).kind, id).toMatchObject({ type: "string", enum: [...NOTE_KINDS] });
    }
  });
});
