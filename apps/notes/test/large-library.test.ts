import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { KEY_PREFIX, liveNotes, pinnedWidget, recentEntries, recentWidget, searchNotes, sidebarEntries, sortNotes, trashedNotes, view } from "../src/core";
import { ALL_NOTES_ROW } from "../src/openRow";
import type { Note } from "../src/core";

/**
 * A `storage.kv` that answers the way crates/mini-caps/src/kv.rs does: `getPrefix` stops silently at `limit`
 * (500 when absent, clamped to 1–2000), `getMany` takes at most 500 keys and leaves out keys that are gone, `list`
 * is sorted, and an operation the host lacks is `invalid_input` "storage.kv has no operation `op`".
 */
type HostOptions = {
  getPrefix?: boolean;
  getMany?: boolean;
  /** An older host that returns every row whatever `limit` says. */
  ignoreLimit?: boolean;
  /** Answer `getMany` with a shape that names nothing. */
  malformedGetMany?: boolean;
  /** Throw this from the nth call (1-based) of `op`. */
  fail?: { op: string; nth?: number; error: Error };
  /** Answer every other `getMany` late, so replies in flight together come back out of order. */
  lateGetMany?: boolean;
  indexedKeys?: string[] | null | Error;
  /** What the index answers a `storage.docs` `list` with. Left out, the host has no index. */
  indexedList?: { rows: { key: string; pinned: boolean; updatedAt: number }[]; total: number };
  /** The person's `sort` setting. */
  sort?: string;
};

const noOp = (op: string) => Object.assign(new Error(`storage.kv has no operation \`${op}\``), { code: "invalid_input" });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

type CapArgs = {
  entries: unknown[];
  expectedWorkspace?: string;
  key: string;
  keys: string[];
  limit?: number;
  prefix?: string;
  value?: unknown;
};

function hostCtx(opts: HostOptions = {}) {
  const { getPrefix = true, getMany = true } = opts;
  const store = new Map<string, unknown>();
  const calls: { op: string; args: CapArgs }[] = [];
  const sidebar: { entries: unknown[] }[] = [];
  const logs: unknown[][] = [];
  const counts = new Map<string, number>();
  let inFlight = 0;
  let maxInFlight = 0;
  const sorted = (prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
  const ctx: WorkerCtx = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings: opts.sort ? { sort: opts.sort } : {},
    log: (...a) => { logs.push(a); },
    invoke: async () => { throw new Error("not used"); },
    async cap<T>(capability: string, op: string, input?: unknown): Promise<T> {
      const args = input as CapArgs;
      const reply = (value: unknown) => value as T;
      if (capability === "shell.sidebar" && op === "list") return reply({ entries: [] });
      if (capability === "shell.sidebar") { sidebar.push(structuredClone(args)); return reply({ count: args.entries.length }); }
      if (capability === "storage.docs") {
        if (op === "list" && opts.indexedList) return reply(structuredClone(opts.indexedList));
        if (opts.indexedKeys instanceof Error) throw opts.indexedKeys;
        if (opts.indexedKeys === undefined) throw new Error("Unknown capability storage.docs.");
        return reply({ keys: opts.indexedKeys });
      }
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      calls.push({ op, args });
      const n = (counts.get(op) ?? 0) + 1;
      counts.set(op, n);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await tick(); // a real process boundary: let concurrent calls overlap so the bound is observable
        if (opts.lateGetMany && op === "getMany" && n % 2 === 1) { await tick(); await tick(); }
        if (opts.fail && opts.fail.op === op && (opts.fail.nth ?? 1) === n) throw opts.fail.error;
        if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
        switch (op.replace(/Guarded$/, "")) {
          case "get": return reply({ value: store.has(args.key) ? structuredClone(store.get(args.key)) : null });
          case "set": store.set(args.key, structuredClone(args.value)); return reply({ ok: true });
          case "delete": store.delete(args.key); return reply({ ok: true });
          case "list": return reply({ keys: sorted(args.prefix ?? "") });
          case "getPrefix": {
            if (!getPrefix) throw noOp(op);
            const lim = args.limit ?? 500;
            const rows = sorted(args.prefix ?? "").map((key) => ({ key, value: structuredClone(store.get(key)) }));
            return reply({ entries: opts.ignoreLimit ? rows : rows.slice(0, Math.min(2000, Math.max(1, lim))) });
          }
          case "getMany": {
            if (!getMany) throw noOp(op);
            if (!Array.isArray(args.keys)) throw Object.assign(new Error("`keys` must be an array"), { code: "invalid_input" });
            if (args.keys.length > 500) throw Object.assign(new Error("`keys` may contain at most 500 items"), { code: "invalid_input" });
            if (opts.malformedGetMany) return reply({ values: null });
            const values: Record<string, unknown> = {};
            for (const k of [...args.keys].reverse()) if (store.has(k)) values[k] = structuredClone(store.get(k)); // a HashMap: no promised order
            return reply({ values });
          }
        }
        throw noOp(op);
      } finally {
        inFlight--;
      }
    },
  };
  return { ctx, store, calls, sidebar, logs, maxInFlight: () => maxInFlight, ops: (op: string) => calls.filter((c) => c.op === op) };
}

const BIG = 200_000;
const SEEDED = 1200;

/**
 * 1,200 ordinary notes, then the ones that tell a complete read from a truncated one. They sort after every
 * seeded key, so a reader that trusts the first 500 rows never sees them.
 */
function seed(store: Map<string, unknown>, count = SEEDED) {
  const notes: Note[] = [];
  for (let i = 0; i < count; i++) {
    const id = `n_${String(i).padStart(5, "0")}`;
    notes.push({ id, text: `Note ${i}\nordinary body ${i}`, pinned: false, createdAt: 1_000 + i, updatedAt: 1_000 + i });
  }
  const t = 9_000_000;
  notes.push(
    { id: "n_zz_big", text: `Long read\n${"x".repeat(BIG - 10)}`, pinned: false, createdAt: t, updatedAt: t + 1 },
    { id: "n_zz_latest", text: "Latest thought\nwritten last", pinned: false, createdAt: t, updatedAt: t + 50 },
    { id: "n_zz_needle", text: "Quokka sighting\nRottnest island", pinned: false, createdAt: t, updatedAt: t + 2 },
    { id: "n_zz_pinned", text: "Pinned far away\nkeep me in view", pinned: true, createdAt: t, updatedAt: t + 3 },
    { id: "n_zz_trashed", text: "Thrown out\nold", pinned: false, createdAt: t, updatedAt: t + 4, trashedAt: t + 5 },
  );
  for (const n of notes) store.set(KEY_PREFIX + n.id, n);
  return notes;
}

const w = worker;
const stamp = <T extends { updatedAt: number }>(x: T) => ({ ...x, updatedAt: 0 });

/** Lists, widgets and trash must match the core functions applied to the whole library, not just its first page. */
async function expectListsComplete(ctx: WorkerCtx, all: Note[]) {
  const live = liveNotes(all);
  expect((await w["notes.list.v1"]({ limit: 500 }, ctx)).notes).toEqual(sortNotes(live).slice(0, 500).map(view));
  const head = (await w["notes.list.v1"](undefined, ctx)).notes.map((n: { id: string }) => n.id);
  expect(head.slice(0, 4)).toEqual(["n_zz_pinned", "n_zz_latest", "n_zz_needle", "n_zz_big"]);
  expect((await w["notes.list.v1"]({ pinned: true }, ctx)).notes.map((n: { id: string }) => n.id)).toEqual(["n_zz_pinned"]);
  expect(stamp(await w["notes.widget.pinned.v1"](undefined, ctx))).toEqual(stamp(pinnedWidget(live)));
  expect(stamp(await w["notes.widget.recent.v1"]({ limit: 3 }, ctx))).toEqual(stamp(recentWidget(live, 3)));
  expect((await w["notes.trash.list.v1"](undefined, ctx)).notes.map((n: { id: string }) => n.id)).toEqual(trashedNotes(all).map((n) => n.id));
  expect((await w["notes.trash.list.v1"](undefined, ctx)).notes.map((n: { id: string }) => n.id)).toEqual(["n_zz_trashed"]);
}

/** Every read action, search included. */
async function expectComplete(ctx: WorkerCtx, all: Note[]) {
  await expectListsComplete(ctx, all);
  expect((await w["notes.search.v1"]({ query: "quokka" }, ctx)).notes).toEqual(searchNotes(liveNotes(all), "quokka"));
  expect((await w["notes.search.v1"]({ query: "quokka" }, ctx)).notes.map((n: { id: string }) => n.id)).toEqual(["n_zz_needle"]);
}

describe("a library larger than one getPrefix page", () => {
  it("reads every note through getMany batches and keeps list, search, widgets, trash and the sidebar exact", async () => {
    const h = hostCtx();
    const all = seed(h.store);
    // One pass: the first window is reused and every key past it is fetched once. Then the listed notes, and only they, are read again.
    const got = await w["notes.list.v1"](undefined, h.ctx);
    const fetched = h.ops("getMany").flatMap((c) => c.args.keys);
    const pass = fetched.slice(0, SEEDED + 5 - 32);
    expect(new Set(pass).size).toBe(pass.length);
    expect(pass.every((k) => k > `${KEY_PREFIX}n_00031`)).toBe(true);
    expect(fetched.slice(pass.length).sort()).toEqual(got.notes.map((n: { id: string }) => KEY_PREFIX + n.id).sort());
    expect(got.notes).toHaveLength(200);
    expect(h.ops("getPrefix").map((c) => c.args.limit)).toEqual([32]);
    expect(h.ops("list")).toHaveLength(1);
    expect(Math.max(...h.ops("getMany").map((c) => c.args.keys.length))).toBeLessThanOrEqual(16);
    await expectComplete(h.ctx, all);

    // A pin through the real action republishes the sidebar from the whole library.
    const created = await w["notes.create.v1"]({ text: "Fresh pin\nnew", pinned: true }, h.ctx);
    const now = [...h.store.values()] as Note[];
    expect(h.sidebar.at(-1)).toEqual({ entries: published(liveNotes(now)) });
    const entries = h.sidebar.at(-1)?.entries as { id: string }[] | undefined;
    expect(entries?.slice(0, 2).map((e) => e.id)).toEqual([created.id, "n_zz_pinned"]);
    expect(entries?.slice(2)).toEqual([...recentEntries(liveNotes(now)), ALL_NOTES_ROW]);

    // Bounded: small getMany batches, never a per-key fan-out, never a burst of parallel calls.
    expect(h.ops("getMany").length).toBeGreaterThan(0);
    expect(Math.max(...h.ops("getMany").map((c) => c.args.keys.length))).toBeLessThanOrEqual(32);
    expect(h.ops("get")).toHaveLength(0);
    expect(h.maxInFlight()).toBeLessThanOrEqual(4);
  });

  it("keeps the one-call fast path for a library within one window", async () => {
    for (const sort of [undefined, "title"]) {
      const h = hostCtx({ sort });
      const all = seed(h.store, 26); // 26 + 5 = 31 rows: one short of a window
      expect((await w["notes.list.v1"]({ limit: 500 }, h.ctx)).notes).toEqual(sortNotes(liveNotes(all), sort ? "title" : "recent").map(view));
      expect(h.calls.map((c) => c.op)).toEqual(["getPrefix"]);
      expect((await w["notes.trash.list.v1"](undefined, h.ctx)).notes).toEqual(trashedNotes(all).map(view));
      expect(h.calls.map((c) => c.op)).toEqual(["getPrefix", "getPrefix"]);
    }
  });

  it("a window that is exactly full is checked against list, and nothing is re-read when it was complete", async () => {
    const h = hostCtx();
    const all = seed(h.store, 27); // 27 + 5 = 32 rows: a full window that happens to be the whole library
    expect((await w["notes.list.v1"]({ limit: 500 }, h.ctx)).notes).toEqual(sortNotes(liveNotes(all)).slice(0, 500).map(view));
    expect((await w["notes.trash.list.v1"](undefined, h.ctx)).notes.map((n: { id: string }) => n.id)).toEqual(["n_zz_trashed"]);
    expect(h.calls.map((c) => c.op)).toEqual(["getPrefix", "list", "getPrefix", "list"]);
    expect(h.ops("getMany")).toHaveLength(0);
    expect(h.ops("get")).toHaveLength(0);
    await expectComplete(h.ctx, all); // widgets and search read in windows of their own, so they are checked after the count
  });

  it("an older host that ignores limit returns everything; list confirms it with no extra reads", async () => {
    const h = hostCtx({ ignoreLimit: true });
    const all = seed(h.store);
    await expectComplete(h.ctx, all);
    expect(h.ops("getMany")).toHaveLength(0);
    expect(h.ops("get")).toHaveLength(0);
  });

  it("a host without getMany falls back to bounded one-by-one reads", async () => {
    const h = hostCtx({ getMany: false });
    const all = seed(h.store);
    await expectComplete(h.ctx, all);
    expect(h.ops("get").length).toBeGreaterThan(0);
    expect(h.maxInFlight()).toBeLessThanOrEqual(8);
  });

  it("a host with neither getPrefix nor getMany still reads the whole library", async () => {
    const h = hostCtx({ getPrefix: false, getMany: false });
    const all = seed(h.store);
    await expectComplete(h.ctx, all);
    expect(h.maxInFlight()).toBeLessThanOrEqual(8);
  });

  it("a getMany reply that names nothing is not read as 'all deleted'", async () => {
    const h = hostCtx({ malformedGetMany: true });
    const all = seed(h.store);
    await expectComplete(h.ctx, all);
  });

  it("a note deleted between the page and the batch is simply absent", async () => {
    const h = hostCtx();
    seed(h.store);
    const base = h.ctx.cap.bind(h.ctx);
    h.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const r = await base<T>(capability, op, args);
      if (op === "list") h.store.delete(`${KEY_PREFIX}n_zz_needle`);
      return r;
    };
    expect((await w["notes.search.v1"]({ query: "quokka" }, h.ctx)).notes).toEqual([]);
    expect((await w["notes.list.v1"]({ pinned: true }, h.ctx)).notes.map((n: { id: string }) => n.id)).toEqual(["n_zz_pinned"]);
  });
});

describe("search reads a large library in bounded windows", () => {
  const ids = (r: { notes: { id: string }[] }) => r.notes.map((n) => n.id);
  const pad = (i: number, width = 5) => String(i).padStart(width, "0");

  /** 1,200 notes that all match "e" with one of two scores and one of four edit times: nearly every row is a tie. */
  function seedTies(store: Map<string, unknown>) {
    const notes: Note[] = [];
    for (let i = 0; i < SEEDED; i++) {
      const note: Note = { id: `n_${pad(i)}`, text: `Entry ${i % 3 === 0 ? "alpha" : "beta"}\nshared body e e e`, pinned: i % 5 === 0, createdAt: 1_000, updatedAt: 1_000 + (i % 4) };
      if (i % 97 === 0) note.trashedAt = 2_000;
      notes.push(note);
      store.set(KEY_PREFIX + note.id, note);
    }
    return notes;
  }

  it("rereads only indexed keys, keeps exact ranking, and skips false positives", async () => {
    const indexedKeys = ["n_00000", "n_zz_needle", "n_zz_vanished"].map((id) => KEY_PREFIX + id);
    const h = hostCtx({ indexedKeys });
    const notes = seed(h.store);
    const result = await w["notes.search.v1"]({ query: "quokka island" }, h.ctx);
    expect(result.notes).toEqual(searchNotes(liveNotes(notes), "quokka island"));
    expect(h.calls.map(({ op, args }) => [op, args.keys])).toEqual([["getMany", indexedKeys]]);
  });

  it("distinguishes an empty index answer, a cold index, and a storage failure", async () => {
    const empty = hostCtx({ indexedKeys: [] });
    seed(empty.store);
    expect(await w["notes.search.v1"]({ query: "unknown" }, empty.ctx)).toEqual({ notes: [] });
    expect(empty.calls).toEqual([]);

    const cold = hostCtx({ indexedKeys: null });
    seed(cold.store);
    expect(ids(await w["notes.search.v1"]({ query: "quokka" }, cold.ctx))).toEqual(["n_zz_needle"]);
    expect(cold.ops("list")).toHaveLength(1);

    const error = new Error("Your data is locked.");
    const locked = hostCtx({ indexedKeys: error });
    await expect(w["notes.search.v1"]({ query: "quokka" }, locked.ctx)).rejects.toBe(error);
    expect(locked.calls).toEqual([]);
  });

  it("a broad query over tied notes keeps the whole-library order, key order within a tie, on every host", async () => {
    const hosts: HostOptions[] = [{}, { lateGetMany: true }, { getMany: false }, { getPrefix: false }, { getPrefix: false, getMany: false }];
    for (const opts of hosts) {
      const h = hostCtx(opts);
      const live = liveNotes(seedTies(h.store));
      const cases = [["e", 200], ["entry", 50], ["alpha e", 200], ["shared BODY", 1], ["beta", undefined]] as const;
      // One-key reads are slow in this double: those hosts get the broadest case only.
      for (const [query, limit] of opts.getMany === false ? cases.slice(0, 1) : cases) {
        expect((await w["notes.search.v1"]({ query, limit }, h.ctx)).notes).toEqual(searchNotes(live, query, limit));
      }
      // Pinned and edited last: 60 notes tie for first place, and the ones with the lowest keys win it.
      expect(ids(await w["notes.search.v1"]({ query: "e", limit: 7 }, h.ctx))).toEqual([15, 35, 55, 75, 95, 115, 135].map((i) => `n_${pad(i)}`));
      expect(h.calls.every((c) => ["getPrefix", "list", "getMany", "get"].includes(c.op))).toBe(true); // a search writes nothing
    }

    const h = hostCtx();
    seedTies(h.store);
    await w["notes.search.v1"]({ query: "e", limit: 200 }, h.ctx);
    expect(h.ops("getPrefix").map((c) => c.args.limit)).toEqual([32]);
    expect(h.ops("list")).toHaveLength(1);
    expect(Math.max(...h.ops("getMany").map((c) => c.args.keys.length))).toBe(16);
    expect(h.ops("get")).toHaveLength(0);
    expect(h.maxInFlight()).toBe(2);
    expect(h.ops("getMany")).toHaveLength(Math.ceil((SEEDED - 32) / 16) + Math.ceil(200 / 16));
    // Each key past the opening page is read once to rank it, and only the 200 chosen are read again.
    expect(h.ops("getMany").flatMap((c) => c.args.keys)).toHaveLength(SEEDED - 32 + 200);
  });

  it("a blank query answers without touching storage, and still checks its input", async () => {
    const h = hostCtx({ fail: { op: "getPrefix", error: new Error("database is locked") } });
    seed(h.store);
    expect(await w["notes.search.v1"]({ query: "" }, h.ctx)).toEqual({ notes: [] });
    expect(await w["notes.search.v1"]({ query: " \n\t ", limit: 200 }, h.ctx)).toEqual({ notes: [] });
    expect(h.calls).toEqual([]);
    await expect(w["notes.search.v1"]({ query: "", limit: 0 }, h.ctx)).rejects.toThrow('"limit"');
  });

  it("returns the full ranked reply even when it contains several megabytes of text", async () => {
    const h = hostCtx();
    const all: Note[] = [];
    // In key order: 30 full-length notes that match weakly, 600 that do not match, 40 short ones that match in the title.
    for (let i = 0; i < 30; i++) all.push({ id: `n_a${pad(i, 3)}`, text: `Heavy ${i}\nzebra `.padEnd(BIG, "x"), pinned: false, createdAt: 1, updatedAt: 1_000 + i });
    for (let i = 0; i < 600; i++) all.push({ id: `n_b${pad(i, 3)}`, text: `Filler ${i}\nnothing here`, pinned: false, createdAt: 1, updatedAt: 2_000 + i });
    for (let i = 0; i < 40; i++) all.push({ id: `n_c${pad(i, 3)}`, text: `Zebra crossing ${i}\nstripes`, pinned: false, createdAt: 1, updatedAt: 3_000 + i });
    for (const n of all) h.store.set(KEY_PREFIX + n.id, n);

    // The 30 heavy notes (6,000,000 characters) hold the top places until the short ones arrive; none is in the reply.
    const best = await w["notes.search.v1"]({ query: "zebra", limit: 40 }, h.ctx);
    expect(best.notes).toEqual(searchNotes(all, "zebra", 40));
    expect(ids(best).every((id) => id.startsWith("n_c"))).toBe(true);

    expect((await w["notes.search.v1"]({ query: "zebra", limit: 200 }, h.ctx)).notes).toEqual(searchNotes(all, "zebra", 200));

    const one = hostCtx();
    for (const n of all.slice(0, 25)) one.store.set(KEY_PREFIX + n.id, n);
    expect((await w["notes.search.v1"]({ query: "zebra" }, one.ctx)).notes).toEqual(searchNotes(all.slice(0, 25), "zebra"));
    expect(one.calls.map((c) => c.op)).toEqual(["getPrefix"]);
  });

  it("a chosen note edited before its text is fetched is searched again, never returned stale or dropped", async () => {
    const key = `${KEY_PREFIX}n_zz_needle`;
    /** Edit the needle each time it is about to be read for the reply (its 2nd, 4th... read), `times` at most. */
    const editing = (times: number) => {
      const h = hostCtx();
      seed(h.store);
      const base = h.ctx.cap.bind(h.ctx);
      let reads = 0;
      let edits = 0;
      h.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
        if (op === "getMany" && (args as CapArgs).keys.includes(key) && ++reads % 2 === 0 && edits < times) {
          edits++;
          h.store.set(key, { ...(h.store.get(key) as Note), text: `Quokka colony ${edits}\nRottnest island`, updatedAt: 9_100_000 + edits });
        }
        return base<T>(capability, op, args);
      };
      return h;
    };

    const once = editing(1);
    const found = await w["notes.search.v1"]({ query: "quokka" }, once.ctx);
    expect(found.notes).toEqual(searchNotes([once.store.get(key) as Note], "quokka"));
    expect(found.notes.map((n: { title: string }) => n.title)).toEqual(["Quokka colony 1"]);
    expect(once.ops("list")).toHaveLength(2);
    expect(once.ops("getPrefix")).toHaveLength(1);

    const always = editing(Number.POSITIVE_INFINITY);
    await expect(w["notes.search.v1"]({ query: "quokka" }, always.ctx)).rejects.toThrow("Notes changed while they were being searched. Search again.");
    expect(always.ops("list")).toHaveLength(2);
  });
});

describe("real storage errors are not read as an empty library", () => {
  const locked = () => Object.assign(new Error("database is locked"), { code: "internal" });
  const denied = () => Object.assign(new Error("storage.kv is not granted to this app"), { code: "permission_denied" });

  it("a getPrefix failure rejects the action instead of guessing", async () => {
    const h = hostCtx({ fail: { op: "getPrefix", error: locked() } });
    seed(h.store);
    await expect(w["notes.list.v1"](undefined, h.ctx)).rejects.toThrow("database is locked");
    expect(h.ops("list")).toHaveLength(0);
  });

  it("a list failure after a full page rejects", async () => {
    const h = hostCtx({ fail: { op: "list", error: denied() } });
    seed(h.store);
    await expect(w["notes.search.v1"]({ query: "quokka" }, h.ctx)).rejects.toThrow("not granted");
  });

  it("a getMany failure mid-run rejects with no per-key retry, and the sidebar is left alone", async () => {
    const h = hostCtx({ fail: { op: "getMany", nth: 3, error: locked() } });
    seed(h.store);
    await expect(w["notes.list.v1"](undefined, h.ctx)).rejects.toThrow("database is locked");
    expect(h.ops("get")).toHaveLength(0);

    const g = hostCtx({ fail: { op: "getMany", nth: 2, error: locked() } });
    seed(g.store);
    await expect(w["notes.create.v1"]({ text: "Pin me", pinned: true }, g.ctx)).resolves.toHaveProperty("id");
    expect(g.sidebar).toEqual([]);
    expect(g.logs.some((l) => l[0] === "sidebar not updated" && String(l[1]).includes("locked"))).toBe(true);
  });

  it("a list reply without keys is an error, not zero notes", async () => {
    const h = hostCtx({ getPrefix: false });
    seed(h.store);
    const base = h.ctx.cap.bind(h.ctx);
    h.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => (op === "list" ? {} as T : base<T>(capability, op, args));
    await expect(w["notes.list.v1"](undefined, h.ctx)).rejects.toThrow();
  });
});

const WINDOW = 32; // the worker's read window: two `getMany` batches of 16

/**
 * Pinned, plain and trashed notes interleaved. Sixteen neighbours share each edit time, and each such run starts
 * halfway through a `getMany` batch, so it is split between two replies of one window or between two windows. Every
 * cut-off a widget or the sidebar makes therefore falls inside a run of ties that only key order can decide.
 */
function mixed(store: Map<string, unknown>, count = SEEDED): Note[] {
  const notes: Note[] = [];
  for (let i = 0; i < count; i++) {
    const n: Note = { id: `n_${String(i).padStart(5, "0")}`, text: `Title ${i}\nbody of ${i}`, pinned: i % 3 === 0, createdAt: 1_000, updatedAt: 5_000 + (Math.floor((i + 8) / 16) % 40) };
    if (i % 7 === 0) n.trashedAt = 6_000;
    notes.push(n);
    store.set(KEY_PREFIX + n.id, n);
  }
  return notes;
}

/** The store as one whole read would see it: every live note, in key order. */
const inKeyOrder = (store: Map<string, unknown>) =>
  liveNotes([...store.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v as Note));

async function expectWidgets(h: ReturnType<typeof hostCtx>, limits = [1, 5, 20]) {
  const live = inKeyOrder(h.store);
  for (const limit of limits) {
    expect(stamp(await w["notes.widget.pinned.v1"]({ limit }, h.ctx))).toEqual(stamp(pinnedWidget(live, limit)));
    expect(stamp(await w["notes.widget.recent.v1"]({ limit }, h.ctx))).toEqual(stamp(recentWidget(live, limit)));
  }
}

/** What the worker publishes from a whole library: the pinned rows, the recent ones (flow TAB-30), and "All notes" when there are more. */
const published = (notes: Note[]) => {
  const rows = [...sidebarEntries(notes), ...recentEntries(notes)];
  return liveNotes(notes).length > rows.length ? [...rows, ALL_NOTES_ROW] : rows;
};

/** Pin one more note through the real action, and return what the sidebar was then told. */
async function sidebarAfterPin(h: ReturnType<typeof hostCtx>, id: string) {
  await w["notes.update.v1"]({ id, pinned: true }, h.ctx);
  return h.sidebar.at(-1);
}

describe("widgets and the sidebar while the index cannot answer", () => {
  it("1,200 mixed notes: both widgets and the sidebar match one whole-library sort, with replies out of order", async () => {
    const h = hostCtx({ lateGetMany: true });
    mixed(h.store);
    await expectWidgets(h);

    const pinned = await w["notes.widget.pinned.v1"](undefined, h.ctx);
    expect(pinned.title).toBe("Pinned notes");
    expect(pinned.items?.map((i) => i.id)).toEqual(["n_00618", "n_00621", "n_00624", "n_00627", "n_00600"]);
    expect(pinned.items?.[0]).toMatchObject({ title: "Title 618", subtitle: "body of 618" });
    expect(pinned.footer?.text).toBe("337 more pinned");

    const recent = await w["notes.widget.recent.v1"]({ limit: 20 }, h.ctx);
    expect(recent.title).toBe("Recent notes");
    expect(recent.items).toHaveLength(20);
    expect(recent.items?.slice(0, 3).map((i) => i.id)).toEqual(["n_00617", "n_00618", "n_00619"]);
    expect(recent.value).toBe((recent.items?.length ?? 0) + 1008);

    const sent = await sidebarAfterPin(h, "n_00001");
    expect(sent).toEqual({ entries: published(inKeyOrder(h.store)) });
    expect(sent?.entries.filter((e) => (e as { actions?: { id: string }[] }).actions?.some((a) => a.id === "unpin"))).toHaveLength(50); // the pinned rows
    expect(sent?.entries.slice(50)).toEqual([...recentEntries(inKeyOrder(h.store)), ALL_NOTES_ROW]);
    expect(sent?.entries[0]).toMatchObject({ id: "n_00001" }); // just edited, so it is the newest
  });

  it("reads one window at a time: a 32-row first page, then each other key once, 16 to a batch and two in flight", async () => {
    const h = hostCtx({ lateGetMany: true });
    mixed(h.store);
    await w["notes.widget.recent.v1"]({ limit: 20 }, h.ctx);
    expect(h.calls.slice(0, 2).map((c) => [c.op, c.args.limit])).toEqual([["getPrefix", WINDOW], ["list", undefined]]);
    expect(h.ops("getPrefix")).toHaveLength(1);
    const fetched = h.ops("getMany").flatMap((c) => c.args.keys);
    expect(fetched).toHaveLength(SEEDED - WINDOW);
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(fetched.every((k) => k > `${KEY_PREFIX}n_00031`)).toBe(true); // the first page is used, not read again
    expect(Math.max(...h.ops("getMany").map((c) => c.args.keys.length))).toBe(16);
    expect(h.ops("get")).toHaveLength(0);
    expect(h.maxInFlight()).toBe(2);
    // A window is asked for only after the one before it has been answered, so the batches are sent in key order.
    const firsts = h.ops("getMany").map((c) => String(c.args.keys[0]));
    expect(firsts).toEqual([...firsts].sort());
  });

  it("a library that fits in one window is one getPrefix, and one that exactly fills it is confirmed by list alone", async () => {
    const small = hostCtx();
    mixed(small.store, WINDOW - 1);
    await w["notes.widget.pinned.v1"](undefined, small.ctx);
    expect(small.calls.map((c) => [c.op, c.args.limit])).toEqual([["getPrefix", WINDOW]]);
    await expectWidgets(small);
    expect(await sidebarAfterPin(small, "n_00001")).toEqual({ entries: published(inKeyOrder(small.store)) });

    const full = hostCtx();
    mixed(full.store, WINDOW);
    await w["notes.widget.recent.v1"](undefined, full.ctx);
    expect(full.calls.map((c) => c.op)).toEqual(["getPrefix", "list"]);
    await expectWidgets(full);
  });

  it("says so when nothing is pinned or nothing is live, and counts only what a widget would show", async () => {
    const h = hostCtx();
    for (const n of mixed(h.store, 90)) h.store.set(KEY_PREFIX + n.id, { ...n, pinned: false, trashedAt: n.id < "n_00080" ? 1 : undefined });
    expect(stamp(await w["notes.widget.pinned.v1"](undefined, h.ctx))).toEqual(stamp(pinnedWidget([], 5)));
    const recent = await w["notes.widget.recent.v1"](undefined, h.ctx);
    expect(recent.items).toHaveLength(5);
    expect(recent.value).toBe(10); // 10 live notes past the trashed 80, none of them in the first window
    for (const [k, v] of h.store) h.store.set(k, { ...(v as Note), trashedAt: 1 });
    expect(stamp(await w["notes.widget.recent.v1"](undefined, h.ctx))).toEqual(stamp(recentWidget([], 5)));
  });

  it("older hosts: without getPrefix, without getMany, with neither, and one that ignores limit", async () => {
    const noPrefix = hostCtx({ getPrefix: false });
    mixed(noPrefix.store);
    await expectWidgets(noPrefix, [5]);
    expect(Math.max(...noPrefix.ops("getMany").map((c) => c.args.keys.length))).toBe(16);
    expect(noPrefix.maxInFlight()).toBe(2);

    const noMany = hostCtx({ getMany: false });
    mixed(noMany.store, 300);
    await expectWidgets(noMany, [5]);
    expect(noMany.ops("get").length).toBeGreaterThan(0);
    expect(noMany.maxInFlight()).toBeLessThanOrEqual(8);
    expect(await sidebarAfterPin(noMany, "n_00001")).toEqual({ entries: published(inKeyOrder(noMany.store)) });

    const neither = hostCtx({ getPrefix: false, getMany: false });
    mixed(neither.store, 300);
    await expectWidgets(neither, [20]);
    expect(neither.maxInFlight()).toBeLessThanOrEqual(8);

    // This host has already sent every note in its first reply; nothing is read a second time.
    const all = hostCtx({ ignoreLimit: true });
    mixed(all.store);
    await expectWidgets(all, [5]);
    expect(all.ops("getMany")).toHaveLength(0);
    expect(all.ops("get")).toHaveLength(0);
    expect(await sidebarAfterPin(all, "n_00001")).toEqual({ entries: published(inKeyOrder(all.store)) });
  });

  it("a batch that fails ends the read: the widget rejects with the real error and no later window is asked for", async () => {
    const locked = () => Object.assign(new Error("database is locked"), { code: "internal" });
    const h = hostCtx({ fail: { op: "getMany", nth: 5, error: locked() } });
    mixed(h.store);
    await expect(w["notes.widget.recent.v1"](undefined, h.ctx)).rejects.toThrow("database is locked");
    await tick();
    await tick();
    expect(h.ops("getMany").length).toBeLessThanOrEqual(6); // the failed batch, its pair, and the two windows before
    expect(h.ops("get")).toHaveLength(0);

    for (const op of ["getPrefix", "list"]) {
      const g = hostCtx({ fail: { op, error: locked() } });
      mixed(g.store);
      await expect(w["notes.widget.pinned.v1"](undefined, g.ctx)).rejects.toThrow("database is locked");
      expect(g.ops("getMany")).toHaveLength(0);
    }
  });

  it("a failed read leaves the sidebar as it was, and the action that asked for it still succeeds", async () => {
    const h = hostCtx({ fail: { op: "getMany", nth: 3, error: new Error("database is locked") } });
    mixed(h.store);
    await expect(w["notes.update.v1"]({ id: "n_00001", pinned: true }, h.ctx)).resolves.toHaveProperty("note.pinned", true);
    expect(h.sidebar).toHaveLength(0);
    expect(h.logs.some(([l]) => l === "sidebar not updated")).toBe(true);
  });

  it("an index row that no longer matches its note is not shown: the library is read instead, and the count is its own", async () => {
    const stale = { key: `${KEY_PREFIX}n_00003`, pinned: true, updatedAt: 1 }; // the note has been edited since
    const h = hostCtx({ indexedList: { rows: [stale], total: 999 } });
    mixed(h.store, 200);
    const live = inKeyOrder(h.store);
    expect(stamp(await w["notes.widget.pinned.v1"]({ limit: 1 }, h.ctx))).toEqual(stamp(pinnedWidget(live, 1)));
    expect((await w["notes.widget.pinned.v1"]({ limit: 1 }, h.ctx)).footer?.text).toBe("56 more pinned");
    expect(stamp(await w["notes.widget.recent.v1"]({ limit: 1 }, h.ctx))).toEqual(stamp(recentWidget(live, 1)));
    expect(Math.max(...h.ops("getMany").map((c) => c.args.keys.length))).toBeLessThanOrEqual(16);
  });
});

describe("a list ranks a library it does not hold, then reads only what it lists", () => {
  const note = (i: number, text: string, updatedAt: number, extra: Partial<Note> = {}): Note =>
    ({ id: `n_${String(i).padStart(3, "0")}`, text, pinned: false, createdAt: 1, updatedAt, ...extra });
  const put = (store: Map<string, unknown>, notes: Note[]) => { for (const n of notes) store.set(KEY_PREFIX + n.id, n); return notes; };
  /** 120 notes, four windows: titles alike but for case and accents, edit and delete times that tie, some pinned, a fifth in Trash. */
  const library = (store: Map<string, unknown>) => {
    const titles = ["Résumé", "resume", "Alpha", "alpha", "Zebra", "beta"];
    return put(store, Array.from({ length: 120 }, (_, i) =>
      note(i, `${titles[i % 6]}\nbody ${i}`, 1_000 + (i % 7), { pinned: i % 11 === 0, ...(i % 5 === 3 ? { trashedAt: 50 + (i % 4) } : {}) })));
  };
  const stored = (store: Map<string, unknown>) => [...store.keys()].sort().map((k) => store.get(k) as Note);
  const keysOf = (r: { notes: { id: string }[] }) => r.notes.map((n) => KEY_PREFIX + n.id);
  /** Runs `change` just before the host answers a `getMany` for exactly `size` keys: the read of the listed notes. */
  const beforeRead = (h: ReturnType<typeof hostCtx>, size: number, change: () => void) => {
    const base = h.ctx.cap.bind(h.ctx);
    h.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "getMany" && (args as { keys: string[] }).keys.length === size) change();
      return base<T>(capability, op, args);
    };
  };
  const once = (change: () => void) => { let done = false; return () => { if (!done) { done = true; change(); } }; };

  it("lists, sorts by title and lists Trash exactly as sorting the whole library would", async () => {
    for (const sort of [undefined, "title"] as const) {
      for (const limit of [1, 5, 33, 200]) {
        const h = hostCtx({ sort, lateGetMany: true });
        const all = library(h.store);
        const by = sort ?? "recent";
        expect((await w["notes.list.v1"]({ limit }, h.ctx)).notes).toEqual(sortNotes(liveNotes(all), by).slice(0, limit).map(view));
        expect((await w["notes.list.v1"]({ limit, pinned: true }, h.ctx)).notes).toEqual(sortNotes(liveNotes(all).filter((n) => n.pinned), by).slice(0, limit).map(view));
        expect((await w["notes.trash.list.v1"]({ limit }, h.ctx)).notes).toEqual(trashedNotes(all).slice(0, limit).map(view));
      }
    }
  });

  it("reads a library of long notes once, a window at a time, and then the listed notes alone", async () => {
    for (const [action, sort] of [["notes.list.v1", undefined], ["notes.list.v1", "title"], ["notes.trash.list.v1", undefined]] as const) {
      const h = hostCtx({ sort });
      const all = put(h.store, Array.from({ length: 360 }, (_, i) => note(i, `Note ${i % 9}\n${"x".repeat(20_000)}`, 1_000 + (i % 13), i % 2 ? { trashedAt: 10 + (i % 5) } : {})));
      const got = await w[action]({ limit: 5 }, h.ctx);
      const want = action === "notes.trash.list.v1" ? trashedNotes(all) : sortNotes(liveNotes(all), sort ?? "recent");
      expect(got.notes).toEqual(want.slice(0, 5).map(view));
      expect(h.calls.slice(0, 2).map((c) => c.op)).toEqual(["getPrefix", "list"]);
      expect(h.ops("getPrefix").map((c) => c.args.limit)).toEqual([32]);
      expect(h.ops("list")).toHaveLength(1);
      expect(h.ops("get")).toHaveLength(0);
      const batches = h.ops("getMany").map((c) => c.args.keys as string[]);
      expect(Math.max(...batches.map((b) => b.length))).toBeLessThanOrEqual(16);
      expect(h.maxInFlight()).toBeLessThanOrEqual(2);
      // Every key past the first window once, in key order; then one batch more, of the five listed.
      expect(batches.slice(0, -1).flat()).toEqual(all.slice(32).map((n) => KEY_PREFIX + n.id));
      expect([...(batches.at(-1) ?? [])].sort()).toEqual(keysOf(got).sort());
    }
  });

  it("keeps using single-key reads after an older host refuses getMany", async () => {
    const h = hostCtx({ getMany: false });
    const all = library(h.store);
    const result = await w["notes.list.v1"]({ limit: 5 }, h.ctx);
    expect(result.notes).toEqual(sortNotes(liveNotes(all)).slice(0, 5).map(view));
    expect(h.ops("getMany")).toHaveLength(1);
    expect(h.maxInFlight()).toBeLessThanOrEqual(8);
  });

  it("a listed note edited before it is read again is listed in its new place, without a second pass", async () => {
    const h = hostCtx();
    const first = sortNotes(liveNotes(library(h.store)));
    const edited = first[4] as Note;
    beforeRead(h, 5, once(() => h.store.set(KEY_PREFIX + edited.id, { ...edited, text: "Edited", updatedAt: 9_999 })));
    const got = await w["notes.list.v1"]({ limit: 5 }, h.ctx);
    expect(got.notes).toEqual(sortNotes(liveNotes(stored(h.store))).slice(0, 5).map(view));
    expect(got.notes.find((n: { id: string }) => n.id === edited.id)?.text).toBe("Edited");
    expect(h.ops("list")).toHaveLength(1);
  });

  it("a listed note that fell back, went to Trash or was deleted before it is read again sends the list round once more", async () => {
    const changes: [string, "notes.list.v1" | "notes.trash.list.v1", string | undefined, (store: Map<string, unknown>, n: Note) => void][] = [
      ["an older edit time", "notes.list.v1", undefined, (s, n) => s.set(KEY_PREFIX + n.id, { ...n, updatedAt: 0 })],
      ["unpinned", "notes.list.v1", undefined, (s, n) => s.set(KEY_PREFIX + n.id, { ...n, pinned: false })],
      ["moved to Trash", "notes.list.v1", undefined, (s, n) => s.set(KEY_PREFIX + n.id, { ...n, trashedAt: 99 })],
      ["deleted", "notes.list.v1", undefined, (s, n) => s.delete(KEY_PREFIX + n.id)],
      ["a later title", "notes.list.v1", "title", (s, n) => s.set(KEY_PREFIX + n.id, { ...n, text: "Zulu" })],
      ["restored", "notes.trash.list.v1", undefined, (s, n) => s.set(KEY_PREFIX + n.id, { ...n, trashedAt: undefined })],
      ["an older delete time", "notes.trash.list.v1", undefined, (s, n) => s.set(KEY_PREFIX + n.id, { ...n, trashedAt: 1 })],
    ];
    for (const [label, action, sort, change] of changes) {
      const h = hostCtx({ sort });
      const all = library(h.store);
      const whole = (notes: Note[]) => (action === "notes.trash.list.v1" ? trashedNotes(notes) : sortNotes(liveNotes(notes), sort === "title" ? "title" : "recent"));
      const moved = whole(all)[0] as Note;
      beforeRead(h, 5, once(() => change(h.store, moved)));
      const got = await w[action]({ limit: 5 }, h.ctx);
      expect(got.notes, label).toEqual(whole(stored(h.store)).slice(0, 5).map(view));
      expect(keysOf(got), label).not.toContain(KEY_PREFIX + moved.id);
      expect(h.ops("list"), label).toHaveLength(2);
    }
  });

  it("a library that keeps moving under the list is an error, not a list with a note missing", async () => {
    const h = hostCtx();
    library(h.store);
    beforeRead(h, 5, () => {
      const top = sortNotes(liveNotes(stored(h.store)))[0] as Note;
      h.store.delete(KEY_PREFIX + top.id);
    });
    await expect(w["notes.list.v1"]({ limit: 5 }, h.ctx)).rejects.toThrow("Notes changed while they were being listed. List them again.");
    expect(h.ops("list")).toHaveLength(2);
  });
});
