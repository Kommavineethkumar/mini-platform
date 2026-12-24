// Room open reads kv in batches (W8 item 6) and a snapshot load does not serialize every field (item 7).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WireOp } from "@mini/types";
import { makeKv, type CapCaller } from "../src/caps";
import { createCollabRoom, nextFieldVersions } from "../src/collab";
import { collabOutbox, readKvPrefix } from "../src/collabOutbox";
import { MiniApiError } from "../src/errors";
import { fakeCollabHost, fakeKv, personalScope } from "./harness";

const WS = "local:ws_1";
const ROOM = "collab/v1/p/board";
const OVERLAY = "collab/v1/o/p:local:ws_1/board";
const id = (i: number) => `c${String(i).padStart(5, "0")}`;

/**
 * `storage.kv` as `crates/mini-caps/src/kv.rs` runs it, behind the real `makeKv`: any op carrying `expectedWorkspace`
 * is refused once the workspace changed, `*Guarded` requires it, `getPrefix` is key-ordered and clamped to 1–2000,
 * `getMany` takes at most 500 keys and leaves missing ones out.
 */
function capKv(seed: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(seed));
  type Args = { entries?: Record<string, unknown>; key: string; value?: unknown; prefix?: string; limit?: number; keys: string[]; expectedWorkspace?: string; expected: unknown; replacement: { present: boolean; value?: unknown } };
  const calls: { op: string; args: Args }[] = [];
  const state = { current: WS, setMany: true };
  const copy = (v: unknown) => (v === undefined ? undefined : structuredClone(v));
  const under = (prefix: string) => [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
  const caller = {
    async cap(_cap: string, op: string, args: Args) {
      calls.push({ op, args });
      if (op.endsWith("Guarded") && args.expectedWorkspace === undefined) throw new MiniApiError("invalid_input", "storage.kv requires expectedWorkspace", 400);
      if (args.expectedWorkspace !== undefined && args.expectedWorkspace !== state.current) throw new MiniApiError("invalid_input", "storage.kv workspace changed; retry in the original workspace", 400);
      switch (op) {
        case "get": case "getGuarded": return { value: copy(store.get(args.key)) ?? null };
        case "set": case "setGuarded": store.set(args.key, copy(args.value)); return { ok: true };
        case "delete": case "deleteGuarded": store.delete(args.key); return { ok: true };
        case "list": case "listGuarded": return { keys: under(args.prefix ?? "") };
        case "getMany": {
          if (args.keys.length > 500) throw new MiniApiError("invalid_input", "`keys` may contain at most 500 items", 400);
          return { values: Object.fromEntries(args.keys.filter((k) => store.has(k)).map((k) => [k, copy(store.get(k))])) };
        }
        case "setMany": {
          if (!state.setMany) break;
          if (Object.keys(args.entries ?? {}).length > 500) throw new MiniApiError("invalid_input", "`entries` may contain at most 500 items", 400);
          for (const [k, v] of Object.entries(args.entries ?? {})) store.set(k, copy(v));
          return { ok: true };
        }
        case "getPrefix": {
          const limit = Math.min(Math.max(args.limit ?? 500, 1), 2000);
          return { entries: under(args.prefix ?? "").slice(0, limit).map((key) => ({ key, value: copy(store.get(key)) })) };
        }
        case "compareExchange": {
          const now = store.has(args.key) ? { present: true, value: store.get(args.key) } : { present: false };
          if (JSON.stringify(now) !== JSON.stringify(args.expected)) return { swapped: false };
          if (args.replacement.present) store.set(args.key, copy(args.replacement.value));
          else store.delete(args.key);
          return { swapped: true };
        }
      }
      throw new MiniApiError("not_found", `storage.kv has no operation ${op}`, 404);
    },
  } as unknown as CapCaller;
  return { kv: makeKv(caller), store, calls, state };
}

function seedRoom(entries: number, overlay = 0) {
  const seed: Record<string, unknown> = { [`${ROOM}/meta`]: { head: entries } };
  for (let i = 0; i < entries; i++) seed[`${ROOM}/e/${id(i)}`] = { value: { title: `Card ${i}`, body: "x".repeat(200), tags: ["a", "b"] }, seq: i + 1, by: "usr_me", at: i };
  seed[`${ROOM}/a/order`] = { value: ["c00000"], seq: entries, by: "usr_me" };
  for (let i = 0; i < overlay; i++) seed[`${OVERLAY}/e/${id(i)}`] = { value: { title: `Mine ${i}` } };
  return seed;
}

async function openWith(kv: ReturnType<typeof capKv>) {
  const h = fakeCollabHost(personalScope());
  h.host.kv = kv.kv;
  return createCollabRoom<{ title: string }, string[]>(h.host, "board");
}

function tally(calls: { op: string }[]) {
  const m: Record<string, number> = {};
  for (const c of calls) m[c.op] = (m[c.op] ?? 0) + 1;
  return m;
}

afterEach(() => vi.restoreAllMocks());

describe("collab room open reads kv in batches", () => {
  it("opens a 500-entry room in 4 workspace-guarded calls with every entry, the arrangement and the overlay", async () => {
    const kv = capKv(seedRoom(500, 3));
    const room = await openWith(kv);
    console.log(`[measure] 500-entry room open: ${kv.calls.length} storage.kv calls`, tally(kv.calls));
    expect(tally(kv.calls)).toEqual({ getGuarded: 1, getPrefix: 3 });
    expect(room.entries()).toHaveLength(500);
    for (let i = 0; i < 500; i++) expect(room.get(id(i))?.value).toMatchObject({ title: `Card ${i}` });
    expect(room.arrangement()).toEqual({ order: ["c00000"] });
    expect(room.personal.has("c00001")).toBe(true);
    expect(room.view().entries.find((e) => e.id === "c00001")?.value).toEqual({ title: "Mine 1" });
    for (const c of kv.calls) expect(c.args.expectedWorkspace, c.op).toBe(WS);
    room.close();
  });

  it("keeps the workspace guard: a batch read after a workspace switch is refused and the room does not open", async () => {
    const kv = capKv(seedRoom(5));
    kv.state.current = "local:ws_2";
    await expect(openWith(kv)).rejects.toThrow(/workspace changed/);
    expect(kv.calls.some((c) => c.op === "getPrefix")).toBe(true);
  });

  it("skips what is not an entry: the outbox and caches under the room prefix are never read", async () => {
    const kv = capKv({ ...seedRoom(2), [`${ROOM}/q2/0-1`]: { id: "x" }, [`${ROOM}/sent`]: [1, 2, 3], [`${ROOM}/e/bad`]: { value: 1 } });
    const room = await openWith(kv);
    expect(room.entries().map((e) => e.id).sort()).toEqual([id(0), id(1)]);
    expect(kv.calls.filter((c) => c.op === "getPrefix").map((c) => c.args.prefix)).toEqual([`${ROOM}/e/`, `${ROOM}/a/`, `${OVERLAY}/`]);
    room.close();
  });
});

describe("readKvPrefix", () => {
  it("past one getPrefix page lists the rest and fetches it with getMany in chunks of at most 500", async () => {
    const seed = Object.fromEntries(Array.from({ length: 2600 }, (_, i) => [`p/${id(i)}`, i]));
    const kv = capKv({ ...seed, other: 1 });
    const rows = await readKvPrefix(kv.kv, "p/", WS);
    expect(new Map(rows)).toEqual(new Map(Object.entries(seed)));
    expect(tally(kv.calls)).toEqual({ getPrefix: 1, listGuarded: 1, getMany: 2 });
    for (const c of kv.calls.filter((c) => c.op === "getMany")) expect(c.args.keys.length).toBeLessThanOrEqual(500);
    for (const c of kv.calls) expect(c.args.expectedWorkspace, c.op).toBe(WS);
  });

  it("falls back to one guarded get per key on a host with no batch reads", async () => {
    const kv = fakeKv(WS);
    kv.store.set("p/a", 1); kv.store.set("p/b", { x: 2 }); kv.store.set("q/c", 3);
    expect(new Map(await readKvPrefix(kv, "p/", WS))).toEqual(new Map<string, unknown>([["p/a", 1], ["p/b", { x: 2 }]]));
    expect(kv.calls.map((c) => [c.op, c.expectedWorkspace])).toEqual([["list", WS], ["get", WS], ["get", WS]]);
  });
});

describe("collab outbox read", () => {
  const validOp = (o: unknown): o is WireOp => typeof o === "object" && o !== null && (o as { op?: unknown }).op === "set";
  it("reads 300 queued writes in 2 calls instead of 301", async () => {
    const seed = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`t/q2/1-${String(i).padStart(15, "0")}`, { id: `1-${String(i).padStart(15, "0")}`, op: { op: "set", id: id(i), value: i } }]));
    const kv = capKv(seed);
    const drafts = await collabOutbox(kv.kv, "t", WS, validOp).read();
    expect(drafts).toHaveLength(300);
    expect(drafts[7].op).toMatchObject({ id: id(7), value: 7 });
    expect(tally(kv.calls)).toEqual({ getGuarded: 1, getPrefix: 1 });
  });
});

describe("nextFieldVersions", () => {
  it("versions every present field on a snapshot load without serializing any of them", () => {
    const spy = vi.spyOn(JSON, "stringify");
    const value = { title: "a", body: { deep: [1, 2, 3] }, gone: undefined, n: 0 };
    expect(nextFieldVersions(undefined, value, 7)).toEqual({ fieldVersions: { title: 7, body: 7, n: 7 } });
    expect(nextFieldVersions({ seq: 1 }, value, 7)).toEqual({ fieldVersions: { title: 7, body: 7, n: 7 } });
    expect(spy).not.toHaveBeenCalled();
  });

  it("serializes only fields whose reference changed and bumps only real differences", () => {
    const body = { deep: [1, 2, 3] };
    const previous = { value: { title: "a", body, tags: ["x"], z: -0 }, fieldVersions: { title: 1, body: 1, tags: 1, z: 1 } };
    const spy = vi.spyOn(JSON, "stringify");
    const next = nextFieldVersions(previous, { title: "b", body, tags: ["x"], z: 0, added: true }, 9);
    expect(next).toEqual({ fieldVersions: { title: 9, body: 1, tags: 1, z: 1, added: 9 } });
    expect(spy).toHaveBeenCalledTimes(6); // title, tags, added: two sides each; the shared `body` and `-0 === 0` never
  });

  it("takes the server's versions as sent", () => {
    expect(nextFieldVersions(undefined, { a: 1 }, 3, { a: 2, b: "x" })).toEqual({ fieldVersions: { a: 2 } });
  });
});

describe("many changes to a personal room at once", () => {
  const move = (n: number) => Array.from({ length: n }, (_, i) => ({ op: "set" as const, id: id(i), value: { title: `Moved ${i}` } }));
  const stored = (kv: ReturnType<typeof capKv>, i: number) => kv.store.get(`${ROOM}/e/${id(i)}`) as { value: { title: string }; seq: number };

  it("go to storage 50 to a write, each with its own number, and are there on the next open", async () => {
    const kv = capKv(seedRoom(120)), room = await openWith(kv);
    kv.calls.length = 0;
    await room.batch(move(120));
    expect(tally(kv.calls)).toEqual({ setMany: 3 });
    expect(kv.calls.every((c) => c.args.expectedWorkspace === WS)).toBe(true);
    expect(new Set(Array.from({ length: 120 }, (_, i) => stored(kv, i).seq)).size).toBe(120);
    expect(kv.store.get(`${ROOM}/meta`)).toMatchObject({ head: 240 });
    const again = await openWith(kv);
    expect(again.entries().map((e) => e.value.title)).toEqual(room.entries().map((e) => e.value.title));
    expect(again.get(id(119))).toMatchObject({ value: { title: "Moved 119" }, seq: 240 });
  });

  it("keep their order when one entry changes twice, and a removal beside them", async () => {
    const kv = capKv(seedRoom(3)), room = await openWith(kv);
    await room.batch([{ op: "set", id: id(0), value: { title: "first" } }, { op: "set", id: id(1), value: { title: "other" } }, { op: "set", id: id(0), value: { title: "second" } }, { op: "del", id: id(2) }]);
    expect(stored(kv, 0).value.title).toBe("second");
    expect(stored(kv, 2)).toMatchObject({ tomb: true });
    expect((await openWith(kv)).entries().map((e) => e.value.title).sort()).toEqual(["other", "second"]);
  });

  it("are written one by one on a host without setMany, which is asked once", async () => {
    const kv = capKv(seedRoom(60)), room = await openWith(kv);
    kv.state.setMany = false; kv.calls.length = 0;
    await room.batch(move(60));
    expect(tally(kv.calls)).toEqual({ setMany: 1, setGuarded: 62 });
    expect(stored(kv, 59).value.title).toBe("Moved 59");
  });

  it("leave nothing half stored when the workspace changed: the room shows what is there", async () => {
    const kv = capKv(seedRoom(30)), room = await openWith(kv);
    kv.state.current = "local:other";
    await expect(room.batch(move(30))).rejects.toThrow(/workspace changed/);
    expect(stored(kv, 0).value.title).toBe("Card 0");
    expect(room.get(id(0))?.value.title).toBe("Card 0");
  });
});
