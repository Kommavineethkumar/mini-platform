import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { KEY_PREFIX, RECENT_WINDOW, isTrashed, liveNotes, pinnedWidget, recentEntries, recentWidget, sidebarEntries, sortNotes, view } from "../src/core";
import { ALL_NOTES_ROW } from "../src/openRow";
import type { Note } from "../src/core";

type Order = "pinnedFirst" | "updated" | "pinnedOnly";
type ListReply = { rows: { key: string; pinned: boolean; updatedAt: number }[]; total: number };
type Store = Map<string, unknown>;

/**
 * How the host answers `storage.docs/list`: `index` is a warm index over storage (the newest `limit` live notes in
 * `order`, every note tied with the last, ties in ascending key order, `total` all the notes the order covers);
 * `absent` an older host without `storage.docs`; `noOp` one without the `list` operation; an `Error` a real
 * failure; a function a reply of its own, given what the index would say.
 */
type Docs = "index" | "absent" | "noOp" | Error | ((exact: ListReply, order: Order, limit: number) => unknown);

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const noOp = (op: string) => Object.assign(new Error(`storage.kv has no operation \`${op}\``), { code: "invalid_input" });
const byteOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function indexList(store: Store, order: Order, limit: number): ListReply {
  const rows = [...store.entries()]
    .filter(([key, v]) => key.startsWith(KEY_PREFIX) && v && !isTrashed(v as Note))
    .map(([key, v]) => ({ key, n: v as Note }))
    .filter((r) => order !== "pinnedOnly" || r.n.pinned);
  const group = (r: { n: Note }) => (order === "pinnedFirst" && r.n.pinned ? 1 : 0);
  rows.sort((a, b) => group(b) - group(a) || b.n.updatedAt - a.n.updatedAt || byteOrder(a.key, b.key));
  let end = Math.min(limit, rows.length);
  while (end > 0 && end < rows.length && group(rows[end - 1]) === group(rows[end]) && rows[end - 1].n.updatedAt === rows[end].n.updatedAt) end++;
  return { rows: rows.slice(0, end).map(({ key, n }) => ({ key, pinned: n.pinned, updatedAt: n.updatedAt })), total: rows.length };
}

type CapArgs = { key: string; keys: string[]; prefix?: string; limit?: number; value?: unknown; expectedWorkspace?: string; entries: unknown[]; order: Order; collection: string };

function host(store: Store, opts: { docs?: Docs; afterList?: (store: Store) => void; sort?: string } = {}) {
  const { docs = "index" } = opts;
  const calls: { cap: string; op: string; args: CapArgs }[] = [];
  const sidebar: unknown[][] = [];
  const logs: unknown[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const sorted = (prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort(byteOrder);
  const ctx: WorkerCtx = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings: opts.sort ? { sort: opts.sort } : {},
    log: (...a) => { logs.push(a); },
    invoke: async () => { throw new Error("not used"); },
    async cap<T>(capability: string, op: string, input?: unknown): Promise<T> {
      const args = input as CapArgs;
      const reply = (v: unknown) => v as T;
      calls.push({ cap: capability, op, args });
      if (capability === "shell.sidebar" && op === "list") return reply({ entries: [] });
      if (capability === "shell.sidebar") { sidebar.push(structuredClone(args.entries)); return reply({ count: args.entries.length }); }
      if (capability === "storage.docs") {
        if (op !== "list") throw new Error(`Unknown capability op storage.docs/${op}`);
        if (docs === "absent") throw new Error("Unknown capability storage.docs.");
        if (docs === "noOp") throw new Error("storage.docs has no operation list.");
        if (docs instanceof Error) throw docs;
        expect(args.collection).toBe("notes");
        const exact = indexList(store, args.order, args.limit ?? 0);
        const out = docs === "index" ? exact : docs(exact, args.order, args.limit ?? 0);
        opts.afterList?.(store);
        return reply(structuredClone(out));
      }
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await tick();
        if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
        switch (op.replace(/Guarded$/, "")) {
          case "get": return reply({ value: store.has(args.key) ? structuredClone(store.get(args.key)) : null });
          case "set": store.set(args.key, structuredClone(args.value)); return reply({ ok: true });
          case "delete": store.delete(args.key); return reply({ ok: true });
          case "list": return reply({ keys: sorted(args.prefix ?? "") });
          case "getPrefix": {
            const rows = sorted(args.prefix ?? "").map((key) => ({ key, value: structuredClone(store.get(key)) }));
            return reply({ entries: rows.slice(0, Math.min(2000, Math.max(1, args.limit ?? 500))) });
          }
          case "getMany": {
            if (args.keys.length > 500) throw new Error("`keys` may contain at most 500 items");
            const values: Record<string, unknown> = {};
            for (const k of [...args.keys].reverse()) if (store.has(k)) values[k] = structuredClone(store.get(k));
            return reply({ values });
          }
        }
        throw noOp(op);
      } finally {
        inFlight--;
      }
    },
  };
  const kv = (op: string) => calls.filter((c) => c.cap === "storage.kv" && c.op === op);
  return {
    ctx, calls, sidebar, logs,
    maxInFlight: () => maxInFlight,
    kv,
    kvCalls: () => calls.filter((c) => c.cap === "storage.kv"),
    docsCalls: () => calls.filter((c) => c.cap === "storage.docs"),
    /** Whether the whole library was read (the scan path). */
    scanned: () => kv("getPrefix").length > 0 || kv("list").length > 0,
    readKeys: () => kv("getMany").flatMap((c) => c.args.keys),
  };
}

const note = (id: string, updatedAt: number, pinned = false, extra: Partial<Note> = {}): Note =>
  ({ id, text: `${id.slice(2)} title\nbody of ${id}`, pinned, createdAt: 1, updatedAt, ...extra });
const put = (store: Store, ...notes: Note[]) => { for (const n of notes) store.set(KEY_PREFIX + n.id, n); return store; };

/** Mixed case ids, so key (byte) order and the list's `localeCompare` on ids disagree; ties in groups of six. */
function mixed(count = 60): Store {
  const store: Store = new Map();
  for (let i = 0; i < count; i++) {
    const id = `n_${"aBcD"[i % 4]}${String(i).padStart(2, "0")}`;
    put(store, note(id, 1000 + Math.floor(i / 6) * 10, i % 5 === 0, i % 7 === 3 ? { trashedAt: 5 } : {}));
  }
  return store;
}

/** What the scan path gives: every stored note in key order, then the existing comparators. */
const keyOrdered = (store: Store) => liveNotes([...store.entries()].filter(([k]) => k.startsWith(KEY_PREFIX)).sort(([a], [b]) => byteOrder(a, b)).map(([, v]) => v as Note));
const stamp = <T extends { updatedAt: number }>(x: T) => ({ ...x, updatedAt: 0 });
const ids = (r: { notes: { id: string }[] }) => r.notes.map((n) => n.id);

const w = worker;
const list = (ctx: WorkerCtx, input: { limit?: number; pinned?: boolean } = {}) => w["notes.list.v1"](input, ctx);
const pinned = async (ctx: WorkerCtx, limit?: number) => stamp(await w["notes.widget.pinned.v1"]({ limit }, ctx));
const recent = async (ctx: WorkerCtx, limit?: number) => stamp(await w["notes.widget.recent.v1"]({ limit }, ctx));

describe("indexed recency gives the same answers as reading the whole library", () => {
  it("list, pinned and recent widgets match the scan path for every limit, cutoff ties included", async () => {
    const store = mixed();
    for (const limit of [1, 2, 5, 6, 7, 12, 13, 40, 200, 500]) {
      for (const p of [undefined, true]) {
        const a = host(store);
        const b = host(store, { docs: "absent" });
        const got = await list(a.ctx, { limit, pinned: p });
        expect(got).toEqual(await list(b.ctx, { limit, pinned: p }));
        const live = keyOrdered(store);
        expect(got.notes).toEqual(sortNotes(p ? live.filter((n) => n.pinned) : live, "recent").slice(0, limit).map(view));
        expect(a.scanned()).toBe(false);
      }
    }
    for (const limit of [1, 2, 3, 5, 6, 7, 12, 20]) {
      const a = host(store);
      const b = host(store, { docs: "absent" });
      expect(await pinned(a.ctx, limit)).toEqual(await pinned(b.ctx, limit));
      expect(await recent(a.ctx, limit)).toEqual(await recent(b.ctx, limit));
      expect(await pinned(a.ctx, limit)).toEqual(stamp(pinnedWidget(keyOrdered(store), limit)));
      expect(await recent(a.ctx, limit)).toEqual(stamp(recentWidget(keyOrdered(store), limit)));
      expect(a.scanned()).toBe(false);
    }
  });

  it("keeps each view's own tie rule: the list by id (localeCompare), widgets and the sidebar by key order", async () => {
    // Same moment for n_B and n_a: byte order puts "note:n_B" first, localeCompare puts "n_a" first.
    const store = put(new Map(), note("n_B", 100, true), note("n_a", 100, true), note("n_c", 50));
    for (const docs of ["index", "absent"] as const) {
      const h = host(store, { docs });
      expect(ids(await list(h.ctx, { limit: 1 }))).toEqual(["n_a"]);
      expect(ids(await list(h.ctx, { limit: 1, pinned: true }))).toEqual(["n_a"]);
      const r = await recent(h.ctx, 1);
      expect(r.kind === "list" && r.items?.map((i) => [i.id, i.title])).toEqual([["n_B", "B title"]]);
      expect(r.value).toBe((r.items?.length ?? 0) + 2);
      const p = await pinned(h.ctx, 1);
      expect(p.kind === "list" && p.items?.map((i) => i.id)).toEqual(["n_B"]);
      expect(p.kind === "list" && p.footer?.text).toBe("1 more pinned");
    }
    // The list settles the cutoff tie from the index rows and reads only the note it lists; a widget reads only its `limit` keys.
    const h = host(store);
    await list(h.ctx, { limit: 1 });
    expect(h.readKeys()).toEqual(["note:n_a"]);
    const w1 = host(store);
    await recent(w1.ctx, 1);
    expect(w1.readKeys()).toEqual(["note:n_B"]);
  });

  it("the sidebar after a pin shows the same entries as a full read", async () => {
    const store = put(mixed(), note("n_pinme", 1));
    const h = host(store);
    await w["notes.update.v1"]({ id: "n_pinme", pinned: true }, h.ctx);
    expect(h.scanned()).toBe(false);
    expect(h.docsCalls().map((c) => [c.args.order, c.args.limit])).toEqual([["pinnedOnly", 50], ["updated", RECENT_WINDOW]]);
    expect(h.sidebar).toEqual([[...sidebarEntries(keyOrdered(store)), ...recentEntries(keyOrdered(store)), ALL_NOTES_ROW]]);
    expect((h.sidebar[0] as { id: string }[])[0].id).toBe("n_pinme");
  });
});

describe("footer counts come from the index total", () => {
  function library() {
    const store: Store = new Map();
    for (let i = 0; i < 30; i++) put(store, note(`n_p${String(i).padStart(2, "0")}`, 2000 + i, true));
    for (let i = 0; i < 10; i++) put(store, note(`n_u${String(i).padStart(2, "0")}`, 1000 + i));
    for (let i = 0; i < 3; i++) put(store, note(`n_t${i}`, 9000 + i, true, { trashedAt: 1 }));
    return store;
  }

  it("counts every pinned or live note while reading only the shown ones", async () => {
    const store = library();
    const h = host(store);
    const p = await pinned(h.ctx, 5);
    expect(p.kind === "list" && p.footer?.text).toBe("25 more pinned");
    expect(h.readKeys()).toHaveLength(5);
    const h2 = host(store);
    const r = await recent(h2.ctx, 5);
    expect(r.value).toBe((r.items?.length ?? 0) + 35);
    expect(r.kind === "list" && r.items?.map((i) => i.id)).toEqual(["n_p29", "n_p28", "n_p27", "n_p26", "n_p25"]);
    expect(h2.readKeys()).toHaveLength(5);
    expect(h.scanned() || h2.scanned()).toBe(false);
    expect(await pinned(host(store, { docs: "absent" }).ctx, 5)).toEqual(p);
    expect(await recent(host(store, { docs: "absent" }).ctx, 5)).toEqual(r);
  });

  it("says All notes when everything fits", async () => {
    const store = put(new Map(), note("n_a", 3, true), note("n_b", 2));
    const p = await pinned(host(store).ctx, 5);
    const r = await recent(host(store).ctx, 5);
    expect(p.kind === "list" && p.footer?.text).toBe("All notes");
    expect(r.value).toBe(r.items?.length);
  });
});

describe("an empty index answer versus no answer", () => {
  it("total 0 is a complete, empty answer: same empty states with no storage reads", async () => {
    for (const store of [new Map() as Store, put(new Map(), note("n_x", 5, true, { trashedAt: 1 }))]) {
      const h = host(store);
      expect(await pinned(h.ctx)).toEqual({ kind: "empty", title: "Pinned notes", updatedAt: 0, empty: { text: "No pinned notes yet. Pin a note to keep it here.", icon: "pin" } });
      expect(await recent(h.ctx)).toEqual({ kind: "empty", title: "Recent notes", updatedAt: 0, add: { id: "notes.create.v1", label: "Write a note", field: "text", placeholder: "Write a note", done: "Note saved" }, empty: { text: "No notes yet. Write one and it shows up here.", icon: "note" } });
      expect(await list(h.ctx)).toEqual({ notes: [] });
      expect(await list(h.ctx, { pinned: true })).toEqual({ notes: [] });
      expect(h.kvCalls()).toEqual([]);
      const b = host(store, { docs: "absent" });
      expect(await pinned(b.ctx)).toEqual(await pinned(h.ctx));
      expect(await recent(b.ctx)).toEqual(await recent(h.ctx));
    }
  });

  it.each([
    ["no rows", () => ({ rows: null, total: 0 })],
    ["no total", (e: ListReply) => ({ rows: e.rows })],
    ["an invalid row", (e: ListReply) => ({ rows: [...e.rows, 7], total: e.total })],
    ["fewer keys than the limit and total allow", (e: ListReply, _o: Order, limit: number) => ({ rows: e.rows.slice(0, Math.min(limit, e.total) - 1), total: e.total })],
    ["more keys than the total", (e: ListReply) => ({ rows: e.rows, total: e.rows.length - 1 })],
    ["a key outside Notes", (e: ListReply) => ({ rows: [{ ...e.rows[0], key: "other:x" }, ...e.rows.slice(1)], total: e.total })],
    ["empty rows with a total", (e: ListReply) => ({ rows: [], total: e.total })],
  ])("a reply with %s reads the whole library instead", async (_label, docs) => {
    const store = mixed();
    for (const run of [(c: WorkerCtx) => list(c, { limit: 7 }), (c: WorkerCtx) => list(c, { limit: 4, pinned: true }), (c: WorkerCtx) => pinned(c, 3), (c: WorkerCtx) => recent(c, 6)]) {
      const h = host(store, { docs });
      expect(await run(h.ctx)).toEqual(await run(host(store, { docs: "absent" }).ctx));
      expect(h.scanned()).toBe(true);
    }
  });
});

describe("older hosts and real failures", () => {
  it.each(["absent", "noOp"] as const)("a host whose index is %s reads the whole library", async (docs) => {
    const store = mixed();
    const h = host(store, { docs });
    expect(await list(h.ctx, { limit: 9 })).toEqual({ notes: sortNotes(keyOrdered(store)).slice(0, 9).map(view) });
    expect(await pinned(h.ctx, 4)).toEqual(stamp(pinnedWidget(keyOrdered(store), 4)));
    expect(h.scanned()).toBe(true);
  });

  it("a genuine index failure rejects lists and widgets, and the sidebar logs it without failing the save", async () => {
    const store = mixed();
    const locked = new Error("database is locked");
    await expect(list(host(store, { docs: locked }).ctx)).rejects.toThrow("database is locked");
    await expect(list(host(store, { docs: locked }).ctx, { pinned: true })).rejects.toThrow("database is locked");
    await expect(pinned(host(store, { docs: locked }).ctx)).rejects.toThrow("database is locked");
    await expect(recent(host(store, { docs: locked }).ctx)).rejects.toThrow("database is locked");
    const h = host(store, { docs: locked });
    const made = await w["notes.create.v1"]({ text: "pinned now", pinned: true, expectedWorkspace: "local:ws_1" }, h.ctx);
    expect(store.has(KEY_PREFIX + made.id)).toBe(true);
    expect(h.sidebar).toEqual([]);
    expect(h.logs).toContainEqual(["sidebar not updated", "database is locked"]);
  });

  it("the workspace guard still runs before any index or storage call", async () => {
    const h = host(mixed());
    await expect(w["notes.create.v1"]({ text: "x", pinned: true, expectedWorkspace: "local:other" }, h.ctx)).rejects.toThrow("Workspace changed");
    expect(h.calls).toEqual([]);
  });
});

describe("a note changed between the index reply and the re-read", () => {
  const cases: [string, string, (s: Store) => void][] = [
    ["moved to Trash", "note:n_D51", (s) => { const n = s.get("note:n_D51") as Note; s.set("note:n_D51", { ...n, trashedAt: 9 }); }],
    ["deleted", "note:n_D51", (s) => { s.delete("note:n_D51"); }],
    ["unpinned elsewhere without a new timestamp", "note:n_D55", (s) => { const n = s.get("note:n_D55") as Note; s.set("note:n_D55", { ...n, pinned: false }); }],
  ];

  it.each(cases)("a listed note %s sends the action to the whole library", async (label, key, change) => {
    // n_D55 is the newest pinned note and n_D51 among the newest overall.
    for (const run of [(c: WorkerCtx) => list(c, { limit: 5, pinned: true }), (c: WorkerCtx) => pinned(c, 2), (c: WorkerCtx) => recent(c, 8), (c: WorkerCtx) => list(c, { limit: 8 })]) {
      const store = mixed();
      const listedBefore = indexList(store, "updated", 8).rows.concat(indexList(store, "pinnedOnly", 5).rows).map((row) => row.key);
      expect(listedBefore).toContain("note:n_D51");
      expect(listedBefore).toContain("note:n_D55");
      const h = host(store, { afterList: change });
      const got = await run(h.ctx);
      expect(got).toEqual(await run(host(store, { docs: "absent" }).ctx));
      expect(h.scanned(), label).toBe(h.readKeys().includes(key));
    }
  });

  it("a listed note edited (newer timestamp) is restarts with a scan if its timestamp changed", async () => {
    const store = mixed();
    const edit = (s: Store) => { const n = s.get("note:n_B49") as Note; s.set("note:n_B49", { ...n, text: "edited\nnow", updatedAt: 99_999 }); };
    const h = host(store, { afterList: edit });
    const r = await recent(h.ctx, 8);
    expect(h.scanned()).toBe(true);
    expect(r).toEqual(stamp(recentWidget(keyOrdered(store), 8)));
    expect(r.kind === "list" && r.items?.[0]).toMatchObject({ id: "n_B49", title: "edited" });
    const h2 = host(store, { afterList: () => {} });
    expect(await list(h2.ctx, { limit: 8 })).toEqual({ notes: sortNotes(keyOrdered(store)).slice(0, 8).map(view) });
  });
});

describe("a pinned-first list when a pin changes under it", () => {
  const library = () => {
    const store: Store = new Map();
    for (let i = 1; i <= 6; i++) put(store, note(`n_p${i}`, 100 + i, true));
    for (let i = 1; i <= 6; i++) put(store, note(`n_u${i}`, 200 + i));
    return store;
  };
  const unpin = (id: string) => (s: Store) => { const n = s.get(KEY_PREFIX + id) as Note; s.set(KEY_PREFIX + id, { ...n, pinned: false }); };

  it("the last listed pinned note unpinned while the index stopped among pinned notes reads the whole library", async () => {
    const store = library();
    const h = host(store, { afterList: unpin("n_p4") });
    expect(ids(await list(h.ctx, { limit: 3 }))).toEqual(["n_p6", "n_p5", "n_p3"]);
    expect(h.scanned()).toBe(true);
  });

  it("a timestamp changed on the last row can bring a previously omitted note into the list", async () => {
    const store = library();
    const h = host(store, { afterList: (s) => { put(s, note("n_p4", 1, true)); } });
    expect(ids(await list(h.ctx, { limit: 3 }))).toEqual(["n_p6", "n_p5", "n_p3"]);
    expect(h.scanned()).toBe(true);
  });

  it("an unpinned note out of place among the listed ones reads the whole library", async () => {
    const store = library();
    const h = host(store, { afterList: unpin("n_p6") });
    expect(ids(await list(h.ctx, { limit: 3 }))).toEqual(["n_p5", "n_p4", "n_p3"]);
    expect(h.scanned()).toBe(true);
  });

  it("one unchanged unpinned cutoff row still uses the index", async () => {
    const store = put(new Map(), note("n_p1", 1, true), note("n_u1", 9), note("n_u2", 8));
    const h = host(store);
    expect(ids(await list(h.ctx, { limit: 2 }))).toEqual(["n_p1", "n_u1"]);
    expect(h.scanned()).toBe(false);
    const h2 = host(store);
    expect(ids(await list(h2.ctx, { limit: 3 }))).toEqual(["n_p1", "n_u1", "n_u2"]);
    expect(h2.scanned()).toBe(false);
  });
});

describe("the title sort and the warmed path", () => {
  it("a title sort never asks the index and keeps the old order", async () => {
    const store = mixed();
    const h = host(store, { sort: "title" });
    expect(await list(h.ctx, { limit: 10 })).toEqual({ notes: sortNotes(keyOrdered(store), "title").slice(0, 10).map(view) });
    expect(await list(h.ctx, { limit: 10, pinned: true })).toEqual({ notes: sortNotes(keyOrdered(store).filter((n) => n.pinned), "title").slice(0, 10).map(view) });
    expect(h.docsCalls()).toEqual([]);
    expect(h.scanned()).toBe(true);
  });

  it("a warm index on a large library reads only the listed keys, in bounded batches", async () => {
    const store: Store = new Map();
    for (let i = 0; i < 1500; i++) put(store, note(`n_${String(i).padStart(5, "0")}`, 10_000 + Math.floor(i / 3), i % 9 === 0));
    const h = host(store);
    const got = await list(h.ctx);
    expect(got).toEqual({ notes: sortNotes(keyOrdered(store)).slice(0, 200).map(view) });
    // The index names the notes tied at the cutoff as well; only the 200 the list shows are read.
    expect(indexList(store, "pinnedFirst", 200).rows.length).toBeGreaterThan(200);
    expect(h.readKeys().sort()).toEqual(got.notes.map((n) => KEY_PREFIX + n.id).sort());
    expect(h.readKeys()).toHaveLength(200);
    expect(h.scanned()).toBe(false);
    expect(h.kv("get")).toEqual([]);
    expect(h.kv("getMany").every((c) => c.args.keys.length <= 16)).toBe(true);
    expect(h.maxInFlight()).toBeLessThanOrEqual(2);
    for (const run of [(c: WorkerCtx) => pinned(c, 20), (c: WorkerCtx) => recent(c, 20)]) {
      const x = host(store);
      await run(x.ctx);
      expect(x.readKeys()).toHaveLength(20);
      expect(x.scanned()).toBe(false);
    }
  });
});

describe("many notes tied at the cutoff of a warm index", () => {
  /** Three newer notes, then forty edited at one moment (an import). Mixed-case ids: the index's key order and the list's id order disagree. */
  const library = () => {
    const store: Store = new Map();
    put(store, note("n_new1", 903), note("n_new2", 902), note("n_new3", 901));
    for (let i = 0; i < 40; i++) put(store, note(`n_${"aBcD"[i % 4]}${String(i).padStart(2, "0")}`, 500));
    return store;
  };
  const trash = (id: string) => (s: Store) => { const n = s.get(KEY_PREFIX + id) as Note; s.set(KEY_PREFIX + id, { ...n, trashedAt: 9 }); };

  it("lists the tied notes the list's own rule puts first and reads no other", async () => {
    const store = library();
    const rows = indexList(store, "pinnedFirst", 5).rows;
    expect(rows).toHaveLength(43);
    expect(rows.slice(3, 5).map((row) => row.key)).toEqual(["note:n_B01", "note:n_B05"]);
    const h = host(store);
    const got = await list(h.ctx, { limit: 5 });
    expect(ids(got)).toEqual(["n_new1", "n_new2", "n_new3", "n_a00", "n_a04"]);
    expect(got).toEqual({ notes: sortNotes(keyOrdered(store)).slice(0, 5).map(view) });
    expect(got).toEqual(await list(host(store, { docs: "absent" }).ctx, { limit: 5 }));
    expect(h.readKeys().sort()).toEqual(["note:n_a00", "note:n_a04", "note:n_new1", "note:n_new2", "note:n_new3"]);
    expect(h.scanned()).toBe(false);
  });

  it("a listed tie that changed sends the list to the library; a tie that was not listed does not", async () => {
    const listed = library();
    const a = host(listed, { afterList: trash("n_a04") });
    expect(ids(await list(a.ctx, { limit: 5 }))).toEqual(["n_new1", "n_new2", "n_new3", "n_a00", "n_a08"]);
    expect(a.scanned()).toBe(true);

    const passedOver = library();
    const b = host(passedOver, { afterList: trash("n_B01") });
    const got = await list(b.ctx, { limit: 5 });
    expect(ids(got)).toEqual(["n_new1", "n_new2", "n_new3", "n_a00", "n_a04"]);
    expect(got).toEqual(await list(host(passedOver, { docs: "absent" }).ctx, { limit: 5 }));
    expect(b.readKeys()).not.toContain("note:n_B01");
    expect(b.scanned()).toBe(false);
  });
});
