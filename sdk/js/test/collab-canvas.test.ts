// What a canvas needs from a room: per-property merges of concurrent edits, no flicker from stale server values while
// a local edit is pending, and `live` presence that is shared but never stored.
import { afterEach, describe, expect, it, vi } from "vitest";
import { COLLAB_LIMITS, type WireOp } from "@mini/types";
import { createCollabRoom, mergeFields } from "../src/collab";
import { MiniApiError } from "../src/errors";
import { fakeCollabDriver, fakeCollabHost, fakeKv, personalScope, teamScope, tick } from "./harness";

type Shape = { x: number; y: number; w: number; fill: string };
const KEY = "j:acc_1/org_1/ws_1/prj_1";
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
afterEach(() => { vi.useRealTimers(); });

/**
 * The portal's collab routes as the real team driver sees them, with the portal's rules: `ifSeq` is compare-and-set,
 * a mismatch with `base` is merged per field (a receipt carries `value` only when the merge changed it), and every
 * applied op and heartbeat reaches the other hosts on the feed.
 */
function mergingPortal() {
  const hosts: ReturnType<typeof fakeCollabHost>[] = [];
  const p = {
    up: true, head: 0, entries: {} as Record<string, any>,
    /** Holds writes in flight (a slow round trip) until it resolves. */
    gate: null as Promise<void> | null,
    /** Refuses the op with the returned code (a 403, 413 or 422 as a receipt), before anything else is checked. */
    refuse: null as ((op: WireOp) => string | undefined) | null,
    /** Somebody else's change, straight on the server. */
    write(id: string, value: unknown) {
      p.entries[id] = { value: copy(value), seq: ++p.head, by: "usr_other", at: 1 };
      for (const h of hosts) h.hostEmit("portal.collab.ops", { room: "canvas", scopeKey: KEY, data: { head: p.head, session: "s_other", ops: [{ op: "set", id, value, seq: p.head, by: "usr_other", at: 1 }] } });
    },
    host(name: string) {
      const h = fakeCollabHost({ ...teamScope("member"), self: { id: `usr_${name}`, name } }, { request: (m, path, body) => p.request(h, m, path, body) });
      hosts.push(h);
      return h;
    },
    async request(from: ReturnType<typeof fakeCollabHost>, method: string, path: string, body?: any): Promise<unknown> {
      if (!p.up) throw new MiniApiError("not_found", "No collab routes.", 404);
      if (method === "GET") return { doc: { v: 1, room: "canvas", head: p.head, entries: copy(p.entries), arrangement: {} }, head: p.head };
      const others = hosts.filter((h) => h !== from);
      if (path.includes("/presence")) {
        for (const h of others) h.hostEmit("portal.collab.presence", { room: "canvas", scopeKey: KEY, data: { session: body.session, peer: copy(body) } });
        return {};
      }
      if (p.gate) await p.gate;
      const applied: unknown[] = [], rejected: unknown[] = [], numbered: WireOp[] = [];
      (body.ops as any[]).forEach((op, i) => {
        const refused = p.refuse?.(op);
        if (refused) { rejected.push({ i, code: refused }); return; }
        const cur = p.entries[op.id];
        const live = cur && !cur.tomb ? cur.seq : 0;
        let value = op.value;
        if ((op.ifSeq !== undefined && op.ifSeq !== live) || (op.base !== undefined && !live)) {
          const merged = op.base !== undefined && cur && !cur.tomb ? mergeFields(op.base, op.value, cur.value) : null;
          if (!merged?.ok) { rejected.push({ i, code: "conflict", ...(cur ? { current: copy(cur) } : {}) }); return; }
          value = merged.value;
        }
        const seq = ++p.head;
        p.entries[op.id] = op.op === "del" ? { tomb: true, seq, by: "usr_x", at: 1 } : { value: copy(value), seq, by: "usr_x", at: 1 };
        applied.push({ i, seq, ...(JSON.stringify(value) !== JSON.stringify(op.value) ? { value: copy(value) } : {}) });
        numbered.push(op.op === "del" ? { op: "del", id: op.id, seq } : { op: "set", id: op.id, value: copy(value), seq });
      });
      if (numbered.length) for (const h of others) h.hostEmit("portal.collab.ops", { room: "canvas", scopeKey: KEY, data: { head: p.head, session: body.session, ops: numbered } });
      return { head: p.head, applied, rejected };
    },
  };
  return p;
}

const shape = (o: Partial<Shape> = {}): Shape => ({ x: 0, y: 0, w: 10, fill: "accent", ...o });

describe("canvas edits", () => {
  it("concurrent sets with base on different properties of one entry both survive", async () => {
    const portal = mergingPortal();
    const a = await createCollabRoom<Shape>(portal.host("Asha").host, "canvas", { presenceMs: 0 });
    const b = await createCollabRoom<Shape>(portal.host("Ben").host, "canvas", { presenceMs: 0 });
    await a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    await tick();
    expect(b.get("a:1")?.value).toEqual(shape());

    const seenByA: Shape[] = [];
    a.subscribe("change", (e) => { for (const x of e.entries) if (x.id === "a:1") seenByA.push(x.value); });
    const base = a.get("a:1")!.value;
    await Promise.all([
      a.batch([{ op: "set", id: "a:1", value: { ...base, x: 40 }, base }]),
      b.batch([{ op: "set", id: "a:1", value: { ...base, fill: "ok" }, base }]),
    ]);
    await tick();
    expect(portal.entries["a:1"].value).toEqual(shape({ x: 40, fill: "ok" }));
    expect(a.get("a:1")?.value).toEqual(shape({ x: 40, fill: "ok" }));
    expect(b.get("a:1")?.value).toEqual(shape({ x: 40, fill: "ok" }));
    expect(a.get("a:1")?.pending).toBeUndefined();
    // Whoever's write was merged on the server hears about the merge, so a canvas redraws it.
    expect(seenByA.at(-1)).toEqual(shape({ x: 40, fill: "ok" }));
    a.close(); b.close();
  });

  it("an entry made and changed without a connection arrives as a new one, beside other changes in the same request", async () => {
    const portal = mergingPortal();
    const h = portal.host("Asha");
    const a = await createCollabRoom<Shape>(h.host, "canvas", { presenceMs: 0 });
    await a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    const refused = vi.fn(), clash = vi.fn();
    a.subscribe("refused", refused); a.subscribe("conflict", clash);
    portal.up = false;
    for (const id of ["a:2", "a:3"]) {
      await a.update(id, shape()).catch(() => {});
      await a.update(id, shape({ fill: "pasted" }), { base: shape() }).catch(() => {});
    }
    await a.update("a:1", shape({ x: 40 }), { base: shape() }).catch(() => {});
    await tick();
    // Somebody took an entry of this name away meanwhile: that is still theirs to say.
    portal.write("a:3", shape()); portal.entries["a:3"] = { tomb: true, seq: ++portal.head, by: "Ben", at: 9 };
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(a.get("a:2")).toMatchObject({ value: shape({ fill: "pasted" }) }));
    await vi.waitFor(() => expect(a.entries().some((e) => e.pending)).toBe(false));
    expect(portal.entries["a:2"].value).toEqual(shape({ fill: "pasted" }));
    expect(portal.entries["a:1"].value).toEqual(shape({ x: 40 }));
    expect(portal.entries["a:3"].tomb).toBe(true);
    expect(clash.mock.calls.map(([e]) => e.id)).toEqual(["a:3"]);
    a.close();
  });

  it("an unsent edit replaced by a later one keeps the base both started from", async () => {
    const portal = mergingPortal();
    const h = portal.host("Asha");
    const a = await createCollabRoom<Shape>(h.host, "canvas", { presenceMs: 0 });
    await a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    portal.up = false;
    await a.batch([{ op: "set", id: "a:1", value: { ...a.get("a:1")!.value, x: 40 }, base: a.get("a:1")!.value }]).catch(() => {});
    await tick();
    expect(a.status).toBe("offline");
    // The second edit replaces the first in the offline queue; its base is read from what the view shows.
    await a.batch([{ op: "set", id: "a:1", value: { ...a.get("a:1")!.value, w: 99 }, base: a.get("a:1")!.value }]);
    expect(a.get("a:1")).toMatchObject({ value: shape({ x: 40, w: 99 }), pending: true });
    portal.up = true;
    portal.write("a:1", shape({ fill: "danger" }));
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(a.status).toBe("live"));
    await vi.waitFor(() => expect(a.get("a:1")?.pending).toBeUndefined());
    expect(portal.entries["a:1"].value).toEqual(shape({ x: 40, w: 99, fill: "danger" }));
    expect(a.get("a:1")?.value).toEqual(shape({ x: 40, w: 99, fill: "danger" }));
    a.close();
  });

  it("edits of one property sent before the last is acknowledged build on it, not conflict with it", async () => {
    const portal = mergingPortal();
    const a = await createCollabRoom<Shape>(portal.host("Asha").host, "canvas", { presenceMs: 0 });
    await a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    const conflicts: unknown[] = [];
    a.subscribe("conflict", (e) => conflicts.push(e));
    let release!: () => void;
    portal.gate = new Promise<void>((r) => { release = r; });
    // A drag on a slow connection: three moves, each read from the view, while a teammate changes the fill.
    const writes = [5, 6, 7].map((x) => a.batch([{ op: "set", id: "a:1", value: { ...a.get("a:1")!.value, x }, base: a.get("a:1")!.value }]));
    portal.gate = null;
    portal.write("a:1", shape({ fill: "danger" }));
    release();
    await Promise.all(writes);
    await tick();
    expect(conflicts).toEqual([]);
    expect(portal.entries["a:1"].value).toEqual(shape({ x: 7, fill: "danger" }));
    expect(a.get("a:1")?.value).toEqual(shape({ x: 7, fill: "danger" }));
    a.close();
  });

  // Task 10b (AP-15): Canvas places a text box (a create) and writes the pasted text (an update with `base`) at once.
  it("one author's update sent before their own create is acknowledged is kept, with no conflict (personal room)", async () => {
    const kv = fakeKv("ws_1");
    const room = await createCollabRoom<Shape>(fakeCollabHost(personalScope("ws_1"), { kv }).host, "canvas");
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    const create = room.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    const update = room.batch([{ op: "set", id: "a:1", value: shape({ fill: "pasted" }), base: shape() }]);
    await expect(Promise.all([create, update])).resolves.toBeDefined();
    await tick();
    expect(conflicts).toEqual([]);
    expect(room.get("a:1")).toMatchObject({ value: shape({ fill: "pasted" }), seq: 2 });
    expect(room.get("a:1")?.pending).toBeUndefined();
    expect(kv.store.get("collab/v1/p/canvas/e/a:1")).toMatchObject({ value: shape({ fill: "pasted" }) });
    room.close();
  });

  it("a write from elsewhere that lands between my create and my update is still a conflict (personal room)", async () => {
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(personalScope("ws_1"), { kv });
    const room = await createCollabRoom<Shape>(h.host, "canvas");
    const conflicts: { theirs?: { by?: string } }[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e as never));
    // The person's other window writes the shape just after my create is stored (on the create's meta write).
    const set = kv.set.bind(kv);
    let other = true;
    kv.set = async (key: string, value: unknown, ws?: string) => {
      await set(key, value, ws);
      if (other && key === "collab/v1/p/canvas/meta") {
        other = false;
        h.local("canvas", "p:ws_1", { k: "ops", head: 2, session: "s_other", ops: [{ op: "set", id: "a:1", value: shape({ fill: "other" }), seq: 2, by: "usr_other", at: 2 }] });
      }
    };
    const create = room.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    const update = room.batch([{ op: "set", id: "a:1", value: shape({ fill: "pasted" }), base: shape() }]).then(() => true, () => false);
    await create;
    expect(await update).toBe(false);
    await tick();
    expect(conflicts).toHaveLength(1);
    expect(conflicts).toMatchObject([{ theirs: { by: "usr_other" } }]);
    expect(room.get("a:1")?.value).toEqual(shape({ fill: "other" }));
    room.close();
  });

  it("shows what the app's worker stores in an open personal room, and what it takes away again", async () => {
    const kv = fakeKv("ws_1"), h = fakeCollabHost(personalScope("ws_1"), { kv });
    const room = await createCollabRoom<Shape>(h.host, "canvas", { workerWrites: (id) => id.startsWith("ag") }), changes: unknown[] = [];
    await room.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    room.subscribe("change", (c) => changes.push([c.entries.map((e) => e.id), c.removed, c.origin]));
    const worker = async (id: string, rec: unknown, workspace = "ws_1") => { await kv.set(`collab/v1/p/canvas/e/${id}`, rec, "ws_1"); h.hostEmit("storage.changed", { workspace, key: `collab/v1/p/canvas/e/${id}` }); };
    await worker("ag1:1", { value: shape(), seq: 2, by: "me", at: 5 });
    await worker("ag1:2", { value: shape({ fill: "blue" }), seq: 3, by: "me", at: 5 });
    await worker("b:1", { value: shape(), seq: 4, by: "me", at: 5 }); // not a worker's id: nobody else writes those
    await vi.waitFor(() => expect(room.get("ag1:2")?.value).toEqual(shape({ fill: "blue" })));
    expect([room.get("ag1:1")?.seq, room.get("b:1")]).toEqual([2, undefined]);
    // The person goes on with one of them, and the worker takes the other back.
    await room.update("ag1:1", shape({ fill: "mine" }));
    await worker("ag1:2", { tomb: true, seq: 9, by: "me", at: 6 });
    h.hostEmit("storage.changed", { workspace: "ws_1", key: "collab/v1/p/canvas/e/ag1:1" });
    await vi.waitFor(() => expect(room.get("ag1:2")).toBeUndefined());
    expect(room.get("ag1:1")?.value).toEqual(shape({ fill: "mine" }));
    expect(changes).toEqual([[["ag1:1", "ag1:2"], [], "window"], [["ag1:1"], [], "local"], [[], ["ag1:2"], "window"]]);
    room.close();
  });

  it("another person's write to the same property between my create and my update is still a conflict (team room)", async () => {
    const portal = mergingPortal();
    const a = await createCollabRoom<Shape>(portal.host("Asha").host, "canvas", { presenceMs: 0 });
    const conflicts: unknown[] = [];
    a.subscribe("conflict", (e) => conflicts.push(e));
    let release!: () => void, releaseUpdate!: () => void;
    portal.gate = new Promise<void>((r) => { release = r; });
    const create = a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    const update = a.batch([{ op: "set", id: "a:1", value: shape({ fill: "pasted" }), base: shape() }]).then(() => true, () => false);
    await tick();
    // The create lands; the update waits behind a second gate while Ben changes the same property.
    const held = new Promise<void>((r) => { releaseUpdate = r; });
    release();
    portal.gate = held;
    await create;
    portal.write("a:1", shape({ fill: "ben" }));
    releaseUpdate();
    expect(await update).toBe(false);
    await tick();
    expect(conflicts).toHaveLength(1);
    expect(portal.entries["a:1"].value).toEqual(shape({ fill: "ben" }));
    a.close();
  });

  it("a key with a pending local op ignores older server values arriving for it", async () => {
    const d = fakeCollabDriver({ "a:1": shape() });
    const room = await createCollabRoom<Shape>(fakeCollabHost(teamScope("member")).host, "canvas", { driver: d.factory, presenceMs: 0 });
    const xs: number[] = [];
    room.subscribe("change", (e) => { for (const x of e.entries) if (x.id === "a:1") xs.push(x.value.x); });
    let release!: () => void;
    d.state.gate = new Promise<void>((r) => { release = r; });

    const first = room.batch([{ op: "set", id: "a:1", value: shape({ x: 5 }), base: shape() }]);
    const second = room.batch([{ op: "set", id: "a:1", value: shape({ x: 6 }), base: shape({ x: 5 }) }]);
    // A teammate's write numbered before mine, and a late copy of the original, both arrive while mine is unsent.
    d.doc.entries["a:1"] = { value: shape({ x: 1 }), seq: ++d.doc.head, by: "usr_b", at: 2 };
    d.push({ k: "ops", head: 2, session: "s_other", ops: [{ op: "set", id: "a:1", value: shape({ x: 1 }), seq: 2, by: "usr_b", at: 2 }], origin: "remote" });
    d.push({ k: "ops", head: 2, session: "s_other", ops: [{ op: "set", id: "a:1", value: shape(), seq: 1, by: "usr_seed", at: 1 }], origin: "remote" });
    expect(room.get("a:1")).toMatchObject({ value: { x: 6 }, pending: true });

    // The portal numbers my first edit; the second is still pending, so the first's value must not show either.
    release();
    d.state.gate = null;
    await Promise.all([first, second]);
    await tick();
    expect(room.get("a:1")?.value.x).toBe(6);
    expect(room.get("a:1")?.pending).toBeUndefined();
    expect(xs).toEqual([5, 6]);
    expect(xs).not.toContain(1);
    room.close();
  });
});

/**
 * Task 10b fix round 1 (ruling 24): the same person writes an entry and writes it again at once, through `update`,
 * `patch` or `remove`, as apps do without awaiting. The second write's expected version is read before the first is
 * stored; once the first lands as sent, it must not be refused as a conflict with the person's own write.
 */
describe("my own writes in a row", () => {
  type Room = Awaited<ReturnType<typeof createCollabRoom<Shape>>>;
  const STORED = "collab/v1/p/canvas/e/a:1";

  async function personal() {
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(personalScope("ws_1"), { kv });
    const room = await createCollabRoom<Shape>(h.host, "canvas");
    const conflicts: { theirs?: { by?: string } }[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e as never));
    /** The person's other window writes the entry just after my next write is stored (on that write's meta write). */
    const otherWritesAfterMine = (value: Shape) => {
      const set = kv.set.bind(kv);
      let armed = true;
      kv.set = async (key: string, v: unknown, ws?: string) => {
        await set(key, v, ws);
        if (armed && key === "collab/v1/p/canvas/meta") {
          armed = false;
          const seq = (room.get("a:1")?.seq ?? 0) + 1;
          h.local("canvas", "p:ws_1", { k: "ops", head: seq, session: "s_other", ops: [{ op: "set", id: "a:1", value, seq, by: "usr_other", at: 2 }] });
        }
      };
    };
    return { kv, h, room, conflicts, otherWritesAfterMine };
  }

  /** Asha's room on a portal that holds her first write in flight until `land()`; Ben can write before her second goes out. */
  async function team() {
    const portal = mergingPortal();
    const room = await createCollabRoom<Shape>(portal.host("Asha").host, "canvas", { presenceMs: 0 });
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    let release!: () => void, releaseSecond!: () => void;
    portal.gate = new Promise<void>((r) => { release = r; });
    /** Let the first write land and hold the second; `between` runs after the first is stored, then the second goes. */
    const land = async (first: Promise<unknown>, between?: () => void) => {
      await tick();
      portal.gate = new Promise<void>((r) => { releaseSecond = r; });
      release();
      await first.catch(() => {});
      between?.();
      releaseSecond();
    };
    return { portal, room, conflicts, land };
  }

  const create = (room: Room, value = shape()) => room.batch([{ op: "set", id: "a:1", value, ifSeq: 0 }]);
  const settled = (p: Promise<unknown>) => p.then(() => true, () => false);

  describe("kept, with no conflict", () => {
    it("(i) personal: a create, then update(key, value) at once", async () => {
      const { kv, room, conflicts } = await personal();
      const first = create(room);
      const second = room.update("a:1", shape({ fill: "pasted" }));
      await expect(Promise.all([first, second])).resolves.toBeDefined();
      await tick();
      expect(conflicts).toEqual([]);
      expect(room.get("a:1")).toMatchObject({ value: shape({ fill: "pasted" }), seq: 2 });
      expect(kv.store.get(STORED)).toMatchObject({ value: shape({ fill: "pasted" }) });
      room.close();
    });

    it("(ii) personal: a create, then update(key, value, { base }) at once", async () => {
      const { kv, room, conflicts } = await personal();
      const first = create(room);
      const second = room.update("a:1", shape({ fill: "pasted" }), { base: shape() });
      await expect(Promise.all([first, second])).resolves.toBeDefined();
      await tick();
      expect(conflicts).toEqual([]);
      expect(kv.store.get(STORED)).toMatchObject({ value: shape({ fill: "pasted" }) });
      room.close();
    });

    it("(iii) personal: update, then update at once", async () => {
      const { kv, room, conflicts } = await personal();
      await create(room);
      const first = room.update("a:1", shape({ x: 5 }));
      const second = room.update("a:1", shape({ x: 5, fill: "second" }));
      await expect(Promise.all([first, second])).resolves.toBeDefined();
      await tick();
      expect(conflicts).toEqual([]);
      expect(room.get("a:1")).toMatchObject({ value: shape({ x: 5, fill: "second" }), seq: 3 });
      expect(kv.store.get(STORED)).toMatchObject({ value: shape({ x: 5, fill: "second" }) });
      room.close();
    });

    it("(iv) personal: a create, then remove at once (a remove carries no expected version unless given one)", async () => {
      const { kv, room, conflicts } = await personal();
      const first = create(room);
      const second = room.remove("a:1");
      await expect(Promise.all([first, second])).resolves.toBeDefined();
      await tick();
      expect(conflicts).toEqual([]);
      expect(room.get("a:1")).toBeUndefined();
      expect(kv.store.get(STORED)).toMatchObject({ tomb: true });
      room.close();
    });

    it("(v) personal: a create, then patch at once", async () => {
      const { kv, room, conflicts } = await personal();
      const first = create(room);
      const second = room.patch("a:1", { fill: "pasted" }, shape());
      await expect(Promise.all([first, second])).resolves.toBeDefined();
      await tick();
      expect(conflicts).toEqual([]);
      expect(kv.store.get(STORED)).toMatchObject({ value: shape({ fill: "pasted" }) });
      room.close();
    });

    it("(i) team: a create, then update(key, value) at once", async () => {
      const { portal, room, conflicts, land } = await team();
      const first = create(room);
      const second = settled(room.update("a:1", shape({ fill: "pasted" })));
      await land(first);
      expect(await second).toBe(true);
      await tick();
      expect(conflicts).toEqual([]);
      expect(portal.entries["a:1"].value).toEqual(shape({ fill: "pasted" }));
      room.close();
    });

    it("(iii) team: update, then update at once", async () => {
      const { portal, room, conflicts, land } = await team();
      portal.write("a:1", shape());
      await tick();
      const first = room.update("a:1", shape({ x: 5 }));
      const second = settled(room.update("a:1", shape({ x: 5, fill: "second" })));
      await land(first);
      expect(await second).toBe(true);
      await tick();
      expect(conflicts).toEqual([]);
      expect(portal.entries["a:1"].value).toEqual(shape({ x: 5, fill: "second" }));
      room.close();
    });
  });

  describe("guards", () => {
    it.each([
      ["(i) update", (room: Room) => room.update("a:1", shape({ fill: "pasted" }))],
      ["(ii) update with base", (room: Room) => room.update("a:1", shape({ fill: "pasted" }), { base: shape() })],
    ])("personal: another author's write stored between my create and my %s is refused", async (_, second) => {
      const { room, conflicts, otherWritesAfterMine } = await personal();
      otherWritesAfterMine(shape({ fill: "other" }));
      const first = create(room);
      const mine = settled(second(room));
      await first;
      expect(await mine).toBe(false);
      await tick();
      expect(conflicts).toMatchObject([{ theirs: { by: "usr_other" } }]);
      expect(room.get("a:1")?.value).toEqual(shape({ fill: "other" }));
      room.close();
    });

    it("personal: another author's write stored between my two updates is refused (iii)", async () => {
      const { room, conflicts, otherWritesAfterMine } = await personal();
      await create(room);
      otherWritesAfterMine(shape({ fill: "other" }));
      const first = room.update("a:1", shape({ x: 5 }));
      const mine = settled(room.update("a:1", shape({ x: 5, fill: "second" })));
      await first;
      expect(await mine).toBe(false);
      await tick();
      expect(conflicts).toMatchObject([{ theirs: { by: "usr_other" } }]);
      expect(room.get("a:1")?.value).toEqual(shape({ fill: "other" }));
      room.close();
    });

    it("team: Ben's write between my create and my update without base is refused (i; nothing to merge on)", async () => {
      const { portal, room, conflicts, land } = await team();
      const first = create(room);
      const mine = settled(room.update("a:1", shape({ fill: "pasted" })));
      await land(first, () => portal.write("a:1", shape({ w: 99 })));
      expect(await mine).toBe(false);
      await tick();
      expect(conflicts).toHaveLength(1);
      expect(portal.entries["a:1"].value).toEqual(shape({ w: 99 }));
      room.close();
    });

    it("team: Ben's write to another property between my create and my update with base is merged (ii)", async () => {
      const { portal, room, conflicts, land } = await team();
      const first = create(room);
      const mine = settled(room.update("a:1", shape({ fill: "pasted" }), { base: shape() }));
      await land(first, () => portal.write("a:1", shape({ w: 99 })));
      expect(await mine).toBe(true);
      await tick();
      expect(conflicts).toEqual([]);
      expect(portal.entries["a:1"].value).toEqual(shape({ w: 99, fill: "pasted" }));
      room.close();
    });

    it("team: Ben's write between my two updates is refused (iii)", async () => {
      const { portal, room, conflicts, land } = await team();
      portal.write("a:1", shape());
      await tick();
      const first = room.update("a:1", shape({ x: 5 }));
      const mine = settled(room.update("a:1", shape({ x: 5, fill: "second" })));
      await land(first, () => portal.write("a:1", shape({ w: 99 })));
      expect(await mine).toBe(false);
      await tick();
      expect(conflicts).toHaveLength(1);
      expect(portal.entries["a:1"].value).toEqual(shape({ w: 99 }));
      room.close();
    });

    it("an ifSeq the caller gives is respected as given, never moved on to my own write", async () => {
      const { kv, room, conflicts } = await personal();
      const first = create(room);
      const mine = settled(room.update("a:1", shape({ fill: "pasted" }), { ifSeq: 0 }));
      await first;
      expect(await mine).toBe(false);
      await tick();
      expect(conflicts).toHaveLength(1);
      expect(kv.store.get(STORED)).toMatchObject({ value: shape(), seq: 1 });
      room.close();
    });

    it.each(["forbidden", "too_large", "invalid", "conflict"])("team: my create refused (%s) leaves my update unsent, not applied over nothing", async (code) => {
      const { portal, room, land } = await team();
      portal.refuse = (op) => (op.op === "set" && op.ifSeq === 0 && op.value && (op.value as Shape).fill === "accent" ? code : undefined);
      const said: string[] = [];
      room.subscribe("unsent", (e) => said.push(e.message));
      const first = create(room);
      const mine = settled(room.update("a:1", shape({ fill: "pasted" })));
      await land(first);
      expect(await mine).toBe(false);
      await tick();
      expect(portal.entries["a:1"]).toBeUndefined();
      expect(room.get("a:1")).toBeUndefined();
      expect(room.unsent()).toMatchObject([{ id: "a:1", op: "set", value: shape({ fill: "pasted" }), code }]);
      // No portal was restored here: it says what happened.
      expect(said.at(-1)).toBe(`1 change could not be saved, because ${code === "conflict" ? "someone changed it first" : "the change before it was not"}. It is kept on this device until it is sent again or discarded.`);
      room.close();
    });

    it("personal: my create not stored (the store failed) leaves my update refused, not applied over nothing", async () => {
      const { kv, room } = await personal();
      const set = kv.set.bind(kv);
      let fail = true;
      kv.set = async (key: string, v: unknown, ws?: string) => {
        if (fail && key === STORED) { fail = false; throw new Error("disk full"); }
        await set(key, v, ws);
      };
      const first = settled(create(room));
      const mine = room.update("a:1", shape({ fill: "pasted" })).then(() => null, (e: unknown) => e);
      expect(await first).toBe(false);
      expect(await mine).toBeInstanceOf(Error);
      await tick();
      expect(kv.store.get(STORED)).toBeUndefined();
      expect(room.get("a:1")).toBeUndefined();
      room.close();
    });
  });
});

describe("live presence", () => {
  it("round-trips to peers promptly and is never written to the entries or kv", async () => {
    const portal = mergingPortal();
    const ha = portal.host("Asha"), hb = portal.host("Ben");
    const a = await createCollabRoom<Shape>(ha.host, "canvas");
    const b = await createCollabRoom<Shape>(hb.host, "canvas");
    await a.batch([{ op: "set", id: "a:1", value: shape(), ifSeq: 0 }]);
    await tick(120);
    const heartbeats = () => ha.requests.filter((r) => r.path.includes("/presence")).length;
    const before = heartbeats();

    a.setPresence({ cursor: { x: 3, y: 4 }, live: { drag: { ids: ["a:1"], dx: 12, dy: -3 } } });
    await vi.waitFor(() => expect(b.presence().find((p) => p.id === "usr_Asha")?.live).toEqual({ drag: { ids: ["a:1"], dx: 12, dy: -3 } }));
    // Sent on change (within the 10/s throttle), not on the next 20 s heartbeat.
    expect(heartbeats()).toBeGreaterThan(before);
    expect(b.presence().find((p) => p.id === "usr_Asha")?.cursor).toEqual({ x: 3, y: 4 });

    a.setPresence({ live: null });
    await vi.waitFor(() => expect(b.presence().find((p) => p.id === "usr_Asha")?.live).toBeUndefined());
    expect(b.presence().find((p) => p.id === "usr_Asha")?.cursor).toEqual({ x: 3, y: 4 });

    // Never stored: not in the entries, not in either device's kv, never an op.
    for (const r of [a, b]) expect(r.entries().map((e) => e.value)).toEqual([shape()]);
    for (const h of [ha, hb]) expect(JSON.stringify([...h.kv.store.entries()])).not.toContain("drag");
    expect(JSON.stringify(ha.requests.filter((r) => r.path.includes("/ops")).map((r) => r.body))).not.toContain("drag");
    a.close(); b.close();
  });

  it("drops a live part that would take the heartbeat over the portal's limit, and keeps the cursor", async () => {
    vi.useFakeTimers();
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Shape>(fakeCollabHost(teamScope("member")).host, "canvas", { driver: d.factory });
    room.setPresence({ cursor: { x: 1, y: 1 }, live: { drag: { ids: Array.from({ length: 400 }, (_, i) => `abcdef:${i}`), dx: 1, dy: 1 } } });
    vi.advanceTimersByTime(100);
    expect(d.presences.at(-1)).toMatchObject({ cursor: { x: 1, y: 1 } });
    expect(d.presences.at(-1)!.live).toBeUndefined();
    expect(JSON.stringify(d.presences.at(-1)).length).toBeLessThanOrEqual(COLLAB_LIMITS.presenceBytes);
    room.setPresence({ live: { drag: { ids: ["abcdef:1"], dx: 1, dy: 1 } } });
    vi.advanceTimersByTime(100);
    expect(d.presences.at(-1)!.live).toEqual({ drag: { ids: ["abcdef:1"], dx: 1, dy: 1 } });
    // Select all on a big canvas: the selection is cut short rather than the heartbeat refused.
    const all = Array.from({ length: 400 }, (_, i) => `abcdef:${i}`);
    room.setPresence({ selection: all, live: null });
    vi.advanceTimersByTime(100);
    const beat = d.presences.at(-1)!;
    expect(JSON.stringify(beat).length).toBeLessThanOrEqual(COLLAB_LIMITS.presenceBytes);
    expect(beat.cursor).toEqual({ x: 1, y: 1 });
    expect(beat.selection!.length).toBeGreaterThan(0);
    expect(all.slice(0, beat.selection!.length)).toEqual(beat.selection);
    room.close();
  });
});
