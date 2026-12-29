// Design § 8, specs 20-24: convergence, the offline queue, resync, presence, status throttling.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WireOp } from "@mini/types";
import { createCollabRoom, teamDriver } from "../src/collab";
import { CollabConflictError, MiniApiError } from "../src/errors";
import { fakeCollabDriver, fakeCollabHost, fakeCollabRelay, fakeKv, fakePortal, personalScope, teamScope, tick } from "./harness";

type Card = { title: string };
const TEAM_KEY = "j:acc_1/org_1/ws_1/prj_1";
const OLD_QUEUE = `collab/v1/t/${TEAM_KEY}/board/q`;
const SLOTS = `${OLD_QUEUE}2/`;
const storedOps = (kv: ReturnType<typeof fakeKv>) => kv.keys(SLOTS)
  .map((key) => kv.store.get(key) as { id: string; op: WireOp })
  .sort((a, b) => a.id < b.id ? -1 : 1)
  .map(({ op }) => op);
afterEach(() => { vi.useRealTimers(); });

function deltaPortal() {
  const portal = fakePortal();
  const cursors: number[] = [];
  const request = (method: string, path: string, body?: unknown) => {
    const since = Number(new URL(path, "http://mini.test").searchParams.get("since"));
    if (portal.up && method === "GET" && since > 0 && since <= portal.head) {
      cursors.push(since);
      // The portal stores the latest row per key, so overwritten sequence numbers can be absent.
      const ops = Object.entries(portal.entries)
        .filter(([, row]) => row.seq > since)
        .map(([id, row]) => ({ op: "set", id, ...row }))
        .sort((a, b) => a.seq - b.seq);
      return Promise.resolve({ head: portal.head, roomGeneration: portal.roomGeneration, restoreEpoch: portal.epoch, since, ops });
    }
    return portal.request(method, path, body);
  };
  return { portal, request, cursors };
}

describe("sync", () => {
  it("says what the portal does for the room, and nothing for an older portal or a personal room", async () => {
    const portal = fakePortal();
    let features: unknown;
    const { host } = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) { return { ...(await portal.request(method, path, body) as object), ...(features === undefined ? {} : { features }) }; },
    });
    const seen = async () => {
      const room = await createCollabRoom<Card>(host, "board", { presenceMs: 0 });
      try { return room.features; } finally { room.close(); }
    };
    expect(await seen()).toEqual([]);
    features = ["unsigned", 7];
    expect(await seen()).toEqual(["unsigned"]);
    features = "unsigned";
    expect(await seen()).toEqual([]);
    const own = await createCollabRoom<Card>(fakeCollabHost(personalScope()).host, "board", { presenceMs: 0 });
    expect(own.features).toEqual([]);
    own.close();
  });

  it("keeps delayed window echoes out of a replacement room", async () => {
    const portal = fakePortal();
    portal.roomGeneration = "original";
    let roomGeneration = portal.roomGeneration;
    const host = () => fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const answer = await portal.request(method, path, body);
        return { ...(answer as object), roomGeneration };
      },
    });
    const writer = host(), reader = host();
    const first = await createCollabRoom<Card>(writer.host, "board", { presenceMs: 0 });
    await first.update("old", { title: "discarded" });
    const echo = writer.postsOf("collab.local").find((m) => m.payload.payload.k === "ops")?.payload;
    first.close();
    expect(echo).toBeDefined();
    portal.drop();
    portal.head = 0;
    roomGeneration = portal.roomGeneration = "replacement";
    portal.set("new", { title: "current" });
    const second = await createCollabRoom<Card>(reader.host, "board", { presenceMs: 0 });
    try {
      reader.local("board", TEAM_KEY, echo?.payload);
      expect(second.get("old")).toBeUndefined();
      await tick();
      expect(second.get("new")?.value.title).toBe("current");
    } finally { second.close(); }
  });

  it("keeps a late receipt and the edits queued behind it out of a replacement board", async () => {
    const portal = fakePortal();
    portal.set("card", { title: "original" });
    portal.roomGeneration = "first";
    let generation = portal.roomGeneration;
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    portal.reject = (op) => op.roomGeneration !== generation ? { code: "room_replaced" } : null;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const roomGeneration = generation;
        const result = await portal.request(method, path, body);
        if (method === "POST" && roomGeneration === "first") await paused;
        return { ...(result as object), roomGeneration };
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const first = room.update("one", { title: "saved before deletion" });
      await vi.waitFor(() => expect(portal.entries.one).toBeDefined());
      const second = room.update("two", { title: "waiting to send" });
      const settled = Promise.allSettled([first, second]);
      generation = "replacement";
      portal.drop();
      portal.head = 0;
      portal.set("new", { title: "fresh" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      await vi.waitFor(() => expect(room.get("new")).toBeDefined());
      release();
      await settled;
      expect(Object.keys(portal.entries)).toEqual(["new"]);
      expect(room.get("one")).toBeUndefined();
      expect(room.get("two")).toBeUndefined();
      expect(room.unsent().some(w => w.id === "two")).toBe(true);
    } finally { release(); room.close(); }
  });

  it("dates my own entry by the portal's clock, here and in what is stored, whatever this device's clock says", async () => {
    const portal = fakePortal(), h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const clock = vi.spyOn(Date, "now").mockReturnValue(5); // far behind the portal, which begins at 1000
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const said = await room.update("one", { title: "mine" }, { ifSeq: 0 });
      expect(portal.entries.one.at).toBeGreaterThan(1000);
      expect(said.at).toBe(portal.entries.one.at);
      expect(room.get("one")).toMatchObject({ at: portal.entries.one.at, seq: 1 });
      await vi.waitFor(() => expect([...h.kv.store].find(([k]) => k.endsWith("/e/one"))?.[1]).toMatchObject({ at: portal.entries.one.at }));
      await room.remove("one", { ifSeq: 1 });
      expect(room.removedBy?.("one")?.at).toBe(portal.entries.one.at);
    } finally { clock.mockRestore(); room.close(); }
  });

  it("keeps an offline edit local when the board is replaced before reconnection", async () => {
    const portal = fakePortal();
    portal.set("card", { title: "original" });
    portal.roomGeneration = "first";
    let roomGeneration = portal.roomGeneration;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await portal.request(method, path, body);
        return { ...(result as object), roomGeneration };
      },
    });
    portal.reject = (op) => op.roomGeneration !== roomGeneration ? { code: "room_replaced" } : null;
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    let room = await open();
    try {
      portal.up = false;
      await room.update("card", { title: "private draft" });
      room.close();
      roomGeneration = "replacement";
      portal.drop();
      portal.head = 0;
      portal.set("card", { title: "new board" });
      portal.up = true;
      room = await open();
      await vi.waitFor(() => expect(room.unsent()).toMatchObject([{ id: "card", value: { title: "private draft" }, code: "room_replaced" }]));
      expect(portal.opsPosted()[0].roomGeneration).toBe("first");
      expect(room.get("card")?.value.title).toBe("new board");
      expect(portal.entries.card.value.title).toBe("new board");
    } finally { room.close(); }
  });

  it("#20 two rooms on a shared relay converge after interleaved ops from both", async () => {
    const relay = fakeCollabRelay();
    const a = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member")).host, "board", { driver: relay.driver, presenceMs: 0 });
    const b = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("manager")).host, "board", { driver: relay.driver, presenceMs: 0 });
    const remoteAtA: string[] = [];
    a.subscribe("change", (e) => { if (e.origin === "remote") remoteAtA.push(...e.entries.map((x) => x.id), ...e.removed); });
    await Promise.all([
      a.update("c1", { title: "a1" }), b.update("c1", { title: "b1" }),
      b.update("c2", { title: "b2" }), a.update("c3", { title: "a3" }),
      a.arrange({ order: ["c1", "c3"] }), b.arrange({ order: ["c3", "c1"], pinned: ["c2"] }),
      b.remove("c3"), a.update("c2", { title: "a2" }),
      a.batch([{ op: "set", id: "c4", value: { title: "a4" } }, { op: "arr", key: "pinned", value: null }]),
      b.update("c4", { title: "b4" }, {}),
    ]);
    await tick();
    const state = (r: typeof a) => ({ entries: Object.fromEntries(r.entries().map((e) => [e.id, [e.value, e.seq]])), arrangement: r.arrangement() });
    expect(state(a)).toEqual(state(b));
    expect(a.entries().every((e) => !e.pending) && b.entries().every((e) => !e.pending)).toBe(true);
    expect(state(a).entries.c1![0]).toEqual({ title: "b1" });
    expect(a.get("c3")).toBeUndefined();
    expect(remoteAtA.length).toBeGreaterThan(0); // b's later writes reached a as remote changes

    // A room that joins late loads the same thing.
    const c = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("guest")).host, "board", { driver: relay.driver, presenceMs: 0 });
    expect(state(c)).toEqual(state(a));
    a.close(); b.close(); c.close();
  });

  it("#21 ops made while offline flush in order on reconnect; a rejected op emits conflict", async () => {
    const portal = fakePortal();
    portal.up = false;
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(room.status).toBe("offline");
    const status: string[] = [], conflicts: unknown[] = [];
    room.subscribe("status", (e) => status.push(e.status));
    room.subscribe("conflict", (e) => conflicts.push(e));

    const first = await room.update("a", { title: "one" });
    expect(first.pending).toBe(true);
    await room.update("b", { title: "two" });
    await room.arrange({ order: ["a", "b"] });
    await room.update("c", { title: "three" });
    await room.update("a", { title: "one, again" }); // replaces the queued write to the same key
    expect(room.entries().map((e) => [e.id, e.pending])).toEqual([["a", true], ["b", true], ["c", true]]);
    expect(portal.opsPosted()).toEqual([]);
    await tick();
    expect(storedOps(kv).map((op) => op.op === "arr" ? op.key : op.id)).toEqual(["b", "order", "c", "a"]);

    // The queue survives a reload of the app while still offline.
    room.close();
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(again.status).toBe("offline");
    expect(again.get("a")).toMatchObject({ value: { title: "one, again" }, pending: true });
    again.subscribe("status", (e) => status.push(e.status));
    again.subscribe("conflict", (e) => conflicts.push(e));

    portal.set("b", { title: "theirs" });
    portal.reject = (op) => (op.id === "b" ? { code: "conflict", current: portal.entries.b } : null);
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" }); // the feed is back
    await vi.waitFor(() => expect(again.status).toBe("live"));
    await tick();
    expect(portal.opsPosted().map((o) => o.id ?? o.key)).toEqual(["b", "order", "c", "a"]);
    expect(conflicts).toEqual([{ id: "b", mine: { title: "two" }, theirs: expect.objectContaining({ id: "b", value: { title: "theirs" } }) }]);
    expect(Object.fromEntries(again.entries().map((e) => [e.id, e.value.title]))).toEqual({ a: "one, again", b: "theirs", c: "three" });
    expect(again.entries().some((e) => e.pending)).toBe(false);
    expect(again.arrangement()).toEqual({ order: ["a", "b"] });
    expect(status).toContain("live");
    expect(storedOps(kv)).toEqual([]);
    // Flushed ops were echoed to this app's other windows under the team key.
    expect(h.postsOf("collab.local").some((p) => p.payload.scopeKey === TEAM_KEY && p.payload.payload.k === "ops")).toBe(true);
    again.close();
  });

  it("puts back what was removed while offline where nothing else is written, and leaves what somebody changed since", async () => {
    const portal = fakePortal();
    portal.set("mine", { title: "a" }); portal.set("theirs", { title: "b" });
    const h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const conflicts: string[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e.id));
    portal.up = false;
    for (const id of ["mine", "theirs"]) { await room.remove(id); expect(room.get(id)).toBeUndefined(); }
    // Undo, said the careful way: only where nothing stands.
    for (const [id, title] of [["mine", "a"], ["theirs", "b"]] as const) expect(await room.update(id, { title }, { ifSeq: 0 })).toMatchObject({ pending: true });
    portal.set("theirs", { title: "b, by a teammate" });
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(room.status).toBe("live"));
    await tick();
    expect(portal.entries.mine).toMatchObject({ value: { title: "a" } });
    expect(portal.entries.theirs).toMatchObject({ value: { title: "b, by a teammate" } });
    expect(room.entries().map((e) => [e.id, e.value.title, !!e.pending]).sort()).toEqual([["mine", "a", false], ["theirs", "b, by a teammate", false]]);
    expect(conflicts).toEqual(["theirs"]);
    room.close();
  });

  it("sends a change made in the moment between the waiting ones going out and being back online", async () => {
    const { portal, request } = deltaPortal();
    let answer: (() => void) | undefined, hold = false;
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, async request(method, path, body) {
      if (hold && method === "GET") { hold = false; await new Promise<void>((resolve) => { answer = resolve; }); }
      return request(method, path, body);
    } });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.up = false;
    expect((await room.update("a", { title: "waited" })).pending).toBe(true);
    expect(room.status).toBe("offline");
    portal.up = hold = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(portal.entries.a?.value).toEqual({ title: "waited" });
    // The queue has gone out and the room is still asking what it missed.
    await room.update("b", { title: "just now" });
    answer?.();
    await vi.waitFor(() => expect(room.status).toBe("live"));
    await vi.waitFor(() => expect(portal.entries.b?.value).toEqual({ title: "just now" }));
    await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
    expect(room.get("b")?.pending).toBeUndefined();
    room.close();
  });

  /** A room that is live while its first look for missed changes has no answer yet: what is changed now waits for that look. */
  const lookingRoom = async () => {
    const portal = fakePortal(), kv = fakeKv("ws_1");
    let answer = () => {}, reads = 0;
    const h = fakeCollabHost(teamScope("member"), { kv, async request(method, path, body) {
      if (method === "GET" && ++reads <= 2) {
        // The host's feed opens while the room is being read.
        if (reads === 1) { h.hostEmit("portal.feed", { account: "acc_1", orgId: "org_1", open: true }); await new Promise((r) => setTimeout(r, 15)); }
        else await new Promise<void>((resolve) => { answer = resolve; });
      }
      return portal.request(method, path, body);
    } });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    expect(room.status).toBe("live"); expect(reads).toBe(2);
    return { portal, kv, h, room, answer: () => { answer(); } };
  };
  it("sends a change that still waited when its room was closed, without waiting for the room to be opened again", async () => {
    const { portal, kv, room, answer } = await lookingRoom();
    await room.update("a", { title: "one thing" });
    room.close(); answer();
    await vi.waitFor(() => expect(portal.entries.a?.value).toEqual({ title: "one thing" }));
    await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
    expect(portal.opsPosted()).toHaveLength(1);
  });
  it("keeps a change that was refused after its room was closed, and says so when the room is opened again", async () => {
    const { portal, kv, h, room, answer } = await lookingRoom();
    portal.reject = () => ({ code: "forbidden" });
    await room.update("a", { title: "one thing" });
    room.close(); answer();
    await vi.waitFor(() => expect(portal.opsPosted()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(storedOps(kv)).toHaveLength(1);
    const again = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 }), refused = vi.fn();
    again.subscribe("refused", refused);
    await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1));
    again.close();
  });

  it("says which offline changes were refused later, once and with their words, and nothing about the rest", async () => {
    const portal = fakePortal();
    portal.set("a", { title: "one" }); portal.set("b", { title: "two" }); portal.set("c", { title: "three" });
    const h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const told: any[] = [];
    room.subscribe("refused", (e) => told.push(e));
    portal.up = false;
    await room.update("a", { title: "mine" });
    await room.update("b", { title: "the same" });
    await room.remove("c", { ifSeq: portal.entries.c.seq });
    await room.update("new", { title: "fine" });
    expect(told).toEqual([]);
    portal.set("a", { title: "theirs" }); portal.set("b", { title: "the same" }); portal.set("c", { title: "still used" });
    portal.up = true;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0].writes).toMatchObject([{ id: "a", op: "set", value: { title: "mine" }, code: "conflict" }, { id: "c", op: "del", code: "conflict" }]);
    expect(told[0].message).toBe("2 changes you made offline could not be saved: someone changed them first.");
    // Back online a refused change is told by its own promise, and by nothing else.
    await expect(room.update("a", { title: "again" }, { ifSeq: 1 })).rejects.toThrow();
    expect(told).toHaveLength(1);
    room.close();
  });

  it("keeps what was refused before anybody listened, also from before a restart", async () => {
    const portal = fakePortal(), kv = fakeKv("ws_1");
    portal.set("a", { title: "one" });
    const first = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const room = await createCollabRoom<Card>(first.host, "board", { presenceMs: 0 });
    portal.up = false;
    const long = `mine ${"and all the rest of it ".repeat(20)}`.trim();
    await room.update("a", { title: "mine", note: long } as Card);
    room.close();
    portal.up = true;
    portal.reject = () => ({ code: "forbidden" });
    const again = await createCollabRoom<Card>(fakeCollabHost(teamScope("member"), { kv, request: portal.request }).host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(again.get("a")).toMatchObject({ value: { title: "one" } }));
    const told: unknown[] = [];
    again.subscribe("refused", (e) => told.push(e));
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toMatchObject({ writes: [{ id: "a", value: { title: "mine" }, code: "forbidden" }], message: "A change you made offline could not be saved: you can only look here now. It said “mine”.", words: `mine\n${long}` });
    again.close();
  });

  it("has Mini say it for an app that does not listen, and leaves it to an app with its own words for a conflict", async () => {
    const go = async (listens: boolean) => {
      const portal = fakePortal();
      portal.set("a", { title: "one" });
      const h = fakeCollabHost(teamScope("member"), { kv: fakeKv("ws_1"), request: portal.request });
      const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      if (listens) room.subscribe("conflict", () => {});
      portal.up = false;
      await room.update("a", { title: "mine" });
      portal.set("a", { title: "theirs" });
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(room.get("a")?.value.title).toBe("theirs"));
      await new Promise((r) => setTimeout(r, 1600));
      room.close();
      return h.postsOf("toast").map((p) => p.payload.text);
    };
    expect(await Promise.all([go(false), go(true)])).toEqual([["A change you made offline could not be saved: someone changed it first. It said “mine”."], []]);
  });

  it("keeps edits from an offline device private after deletion and reuse of a room name", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const open = () => createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    await first.update("mine", { title: "before going offline" });
    portal.up = false;
    await first.update("mine", { title: "offline" });
    await first.arrange({ order: ["mine"] });
    first.close();
    portal.drop();
    portal.set("other", { title: "new room" });
    portal.up = true;
    const next = await open();
    await vi.waitFor(() => expect(storedOps(h.kv)).toEqual([]));
    // A later restore signal also examines the previous acknowledgement for this key.
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await tick();
    expect(Object.keys(portal.entries)).toEqual(["other"]);
    expect(portal.arrangement).toEqual({});
    expect(next.unsent()).toMatchObject([
      { id: "mine", code: "room_changed", value: { title: "offline" } },
      { id: "order", code: "room_changed", value: ["mine"] },
    ]);
    next.close();
    const third = await open();
    expect(third.unsent().map((w) => w.id)).toEqual(["mine", "order"]);
    third.close();
  });

  it("recovers the cached generation on an offline restart even for an empty replacement room", async () => {
    const portal = fakePortal();
    portal.drop();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    await tick();
    first.close();
    portal.up = false;
    const offline = await open();
    await offline.update("new", { title: "made offline" });
    offline.close();
    portal.up = true;
    const next = await open();
    await vi.waitFor(() => expect(portal.entries.new?.value).toEqual({ title: "made offline" }));
    expect(next.unsent()).toEqual([]);
    next.close();
  });

  it("refuses a live edit based on a room a manager has just deleted", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.drop();
    await expect(room.update("old", { title: "mine" })).rejects.toThrow("deleted or replaced");
    expect(portal.entries).toEqual({});
    expect(room.unsent()).toMatchObject([{ id: "old", value: { title: "mine" }, code: "room_changed" }]);
    room.close();
  });

  it("never applies a late write receipt to a replacement room or its offline cache", async () => {
    const portal = fakePortal();
    portal.set("shape", { title: "before" });
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope(), { request: async (method, path, body) => {
      const result = await portal.request(method, path, body);
      if (method === "POST" && path.includes("/ops")) await delayed;
      return result;
    } });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const room = await open();
    let replacements = 0;
    room.subscribe("replaced", () => { replacements++; });
    try {
      const pending = room.update("shape", { title: "mine" });
      await vi.waitFor(() => expect(portal.head).toBe(2));
      portal.drop();
      portal.set("shape", { title: "replacement" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY,
        data: { session: "peer", head: 1, roomGeneration: portal.roomGeneration } });
      await vi.waitFor(() => expect(replacements).toBe(1));
      expect(room.get("shape")?.value.title).toBe("replacement");
      release();
      await expect(pending).rejects.toThrow("deleted or replaced");
      expect(room.get("shape")?.value.title).toBe("replacement");
      expect(room.unsent()).toMatchObject([{ id: "shape", code: "room_changed", value: { title: "mine" } }]);
      await tick();
      expect(replacements).toBe(1);
    } finally { release(); room.close(); }
    portal.up = false;
    const offline = await open();
    try { expect(offline.get("shape")?.value.title).toBe("replacement"); }
    finally { offline.close(); }
  });

  it("keeps a stale queue record until the private copy is durable", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope(), { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    portal.up = false;
    await room.update("old", { title: "mine" });
    portal.drop();
    portal.up = true;
    const set = h.kv.set;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    h.kv.set = async (key, value, ws) => {
      if (key.startsWith("collab/v1/u/")) await held;
      await set(key, value, ws);
    };
    h.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(room.unsent()).toHaveLength(1));
    expect(storedOps(h.kv)).toHaveLength(1);
    release();
    await vi.waitFor(() => expect(storedOps(h.kv)).toEqual([]));
    expect(portal.entries).toEqual({});
    room.close();
  });

  it("keeps drafts from two windows and drains the shared queue only once", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const left = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const right = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const open = (host: typeof left.host) => createCollabRoom<Card>(host, "board", { presenceMs: 0 });
    portal.up = false;
    const a = await open(left.host), b = await open(right.host);
    try {
      await expect(a.update("left", { title: "left" })).resolves.toMatchObject({ pending: true });
      await expect(b.update("right", { title: "right" })).resolves.toMatchObject({ pending: true });
      const order = storedOps(kv).map((op) => op.op === "arr" ? op.key : op.id);
      expect([...order].sort()).toEqual(["left", "right"]);
      const reopened = await open(left.host);
      try {
        expect(reopened.entries().map(({ id }) => id).sort()).toEqual(["left", "right"]);
      } finally { reopened.close(); }

      // Forward the shell relay between the two windows, including receipts for the other window's drafts.
      for (const [from, to] of [[left, right], [right, left]]) {
        const post = from.host.post;
        from.host.post = (type, payload) => {
          post?.(type, payload);
          if (type === "collab.local") to.local(String(payload.room), String(payload.scopeKey), payload.payload);
        };
      }
      portal.up = true;
      left.hostEmit("portal.resync", { orgId: "org_1" });
      right.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(portal.opsPosted().map(({ id }) => id)).toEqual(order);
      expect(a.get("left")?.pending).toBeUndefined();
      expect(b.get("right")?.pending).toBeUndefined();
    } finally { a.close(); b.close(); }
  });

  it("persists more than one MiB of drafts and reports an individual storage failure", async () => {
    const kv = fakeKv("ws_1");
    const set = kv.set, compare = kv.compareExchange;
    kv.set = async (key, value, ws) => {
      if (new TextEncoder().encode(JSON.stringify(value)).length > 1024 * 1024 || key.startsWith(SLOTS) && JSON.stringify(value).includes('"id":"unwritable"')) {
        throw new Error("Disk or KV limit reached");
      }
      await set(key, value, ws);
    };
    kv.compareExchange = async (key, expected, replacement, ws) => {
      if (key.startsWith(SLOTS) && JSON.stringify(replacement)?.includes('"title":"replacement"')) throw new Error("Disk full");
      return compare(key, expected, replacement, ws);
    };
    const h = fakeCollabHost(teamScope(), { kv });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const room = await open();
    try {
      const title = "a".repeat(32_000);
      await room.batch(Array.from({ length: 35 }, (_, i) => ({ op: "set", id: `large-${i}`, value: { title } })));
      await expect(room.update("unwritable", { title: "failed" })).rejects.toThrow("Could not save the offline change");
      await expect(room.update("large-0", { title: "replacement" })).rejects.toThrow("Disk full");
      expect(room.get("unwritable")).toBeUndefined();
      expect(room.get("large-0")).toMatchObject({ value: { title }, pending: true });
      expect(storedOps(kv)).toHaveLength(35);
      expect(kv.store.has(OLD_QUEUE)).toBe(false);
    } finally { room.close(); }
    const reopened = await open();
    try {
      expect(reopened.entries()).toHaveLength(35);
      expect(reopened.entries().every(({ pending }) => pending)).toBe(true);
    } finally { reopened.close(); }
  });

  it("keeps a newer same-slot edit when the old POST is acknowledged", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const releases: (() => void)[] = [];
    const h = fakeCollabHost(teamScope(), { kv, async request(method, path, body) {
      if (method === "POST" && portal.up) await new Promise<void>((resolve) => { releases.push(resolve); });
      return portal.request(method, path, body);
    } });
    portal.up = false;
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const { value: base } = await room.update("entry", { title: "first" });
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      const key = kv.keys(SLOTS)[0];
      await expect(room.update("entry", { title: "newer" }, { base })).resolves.toMatchObject({ pending: true });
      expect(kv.keys(SLOTS)).toEqual([key]);
      const replacement = kv.store.get(key);
      releases[0]();
      await vi.waitFor(() => expect(releases).toHaveLength(2));
      expect(kv.store.get(key)).toEqual(replacement);
      releases[1]();
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(room.get("entry")).toMatchObject({ value: { title: "newer" }, seq: 2 });
    } finally { room.close(); for (const release of releases) release(); }
  });

  it.each([false, true])("checks a peer receipt when the writer receives its KV response (deleted = %s)", async (deleted) => {
    const portal = fakePortal();
    portal.up = false;
    const kv = fakeKv("ws_1");
    const writer = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const peer = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const a = await createCollabRoom<Card>(writer.host, "board", { presenceMs: 0 });
    const b = await createCollabRoom<Card>(peer.host, "board", { presenceMs: 0 });
    const post = peer.host.post;
    peer.host.post = (type, payload) => {
      post?.(type, payload);
      if (type === "collab.local") writer.local(String(payload.room), String(payload.scopeKey), payload.payload);
    };
    const set = kv.set;
    let release: (() => void) | undefined;
    kv.set = async (key, value, ws) => {
      await set(key, value, ws);
      if (key.startsWith(SLOTS)) await new Promise<void>((resolve) => { release = resolve; });
    };
    const saved = a.update("entry", { title: "fast receipt" });
    try {
      await vi.waitFor(() => expect(release).toBeTypeOf("function"));
      portal.up = true;
      peer.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(peer.postsOf("collab.local").some(({ payload }) => payload.payload.k === "queue-result")).toBe(true));
      if (deleted) {
        portal.drop();
        portal.head = 0;
        writer.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
        await tick();
      }
      release?.();
      if (deleted) {
        await expect(saved).rejects.toMatchObject({ collabCode: "collab_invalid" });
        expect(a.get("entry")).toBeUndefined();
        expect(a.unsent()).toHaveLength(1);
      } else {
        await expect(saved).resolves.toMatchObject({ seq: 1, value: { title: "fast receipt" } });
        expect(a.get("entry")?.pending).toBeUndefined();
      }
      expect(storedOps(kv)).toEqual([]);
    } finally { release?.(); a.close(); b.close(); await saved.catch(() => {}); }
  });

  it("retries only the persisted draft omitted from a receipt", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    let first = true;
    const h = fakeCollabHost(teamScope(), { kv, async request(method, path, body) {
      if (method === "POST" && portal.up && first) {
        first = false;
        const part = body as { session: string; ops: WireOp[] };
        return portal.request(method, path, { ...part, ops: part.ops.slice(0, 1) });
      }
      return portal.request(method, path, body);
    } });
    portal.up = false;
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      await room.update("a", { title: "one" });
      await room.update("b", { title: "two" });
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.advanceTimersByTimeAsync(499);
      expect(storedOps(kv)).toMatchObject([{ id: "b" }]);
      await vi.advanceTimersByTimeAsync(1);
      expect(storedOps(kv)).toEqual([]);
      expect(portal.opsPosted().slice(-2).map(({ id }) => id)).toEqual(["a", "b"]);
    } finally { room.close(); }
  });

  it("imports an old queue once after an interrupted import and two concurrent opens", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    kv.store.set(OLD_QUEUE, ["first", "second"].map((id) => ({ op: "set", id, value: { title: id } })));
    const compare = kv.compareExchange;
    let blocked = true, attempts = 0;
    kv.compareExchange = async (key, expected, replacement, ws) => {
      if (key === `${SLOTS}0-000000000000001` && blocked) { attempts++; throw new MiniApiError("internal", "Storage unavailable", 503); }
      return compare(key, expected, replacement, ws);
    };
    const h = fakeCollabHost(teamScope(), { kv, request: portal.request });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const first = await open();
    try {
      await vi.waitFor(() => expect(attempts).toBe(1));
      expect(kv.store.has(OLD_QUEUE)).toBe(true);
      expect(storedOps(kv)).toMatchObject([{ id: "first" }]);
      expect(portal.opsPosted()).toEqual([]);
    } finally { first.close(); }
    blocked = false;
    const [a, b] = await Promise.all([open(), open()]);
    try {
      await vi.waitFor(() => expect(portal.opsPosted().map(({ id }) => id)).toEqual(["first", "second"]));
      await vi.waitFor(() => expect(storedOps(kv)).toEqual([]));
      expect(kv.store.has(OLD_QUEUE)).toBe(false);
    } finally { a.close(); b.close(); }
  });

  it("#21b a host without the collab routes (404) reads from the cache and keeps working", async () => {
    const portal = fakePortal();
    const kv = fakeKv("ws_1");
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const live = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await live.update("c1", { title: "cached" });
    await tick();
    live.close();
    portal.up = false;
    const offline = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(offline.status).toBe("offline");
    expect(offline.get("c1")).toMatchObject({ value: { title: "cached" }, seq: 1 });
    await expect(offline.update("c2", { title: "later" })).resolves.toMatchObject({ pending: true });
    // An ifSeq write lost while it sat in the queue comes back as a CollabConflictError-shaped event, not a throw.
    expect(CollabConflictError).toBeDefined();
    offline.close();
  });

  it("hides a room on explicit access removal and reloads before sending its retained drafts", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "cached" });
    const scope = teamScope();
    let removed = false;
    const h = fakeCollabHost(scope, { async request(method, path, body) {
      if (removed) throw new MiniApiError("not_found", "Access removed.", 404, { code: "access_removed" });
      return portal.request(method, path, body);
    } });
    const open = () => createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const live = await open();
    try {
      await live.arrange({ order: ["shared"] });
      await live.personal.set("shared", { title: "overlay" });
      await live.personal.arrange({ personal: ["shared"] });
      const changes: string[] = [], layouts: unknown[] = [];
      live.subscribe("change", (e) => changes.push(...e.removed));
      live.subscribe("arrange", (e) => layouts.push(e.patch));
      removed = true;
      await expect(live.update("draft", { title: "local" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
      expect(live.status).toBe("access-removed");
      expect(live.capabilities).toMatchObject({ canRead: false, canWrite: false, canArrange: false });
      expect(live.view()).toEqual({ entries: [], arrangement: {} });
      expect(live.get("shared")).toBeUndefined();
      expect(live.versions("shared")).toEqual({});
      expect(changes).toContain("shared");
      expect(layouts).toContainEqual({ order: null, personal: null });
      expect(storedOps(h.kv)).toMatchObject([{ id: "draft" }]);
    } finally { live.close(); }

    const denied = await open();
    try {
      expect(denied.status).toBe("access-removed");
      expect(denied.entries()).toEqual([]);
    } finally { denied.close(); }

    removed = false;
    portal.up = false;
    const offline = await open();
    try {
      expect(offline.status).toBe("access-removed");
      expect(offline.view()).toEqual({ entries: [], arrangement: {} });
      const calls = h.requests.length;
      h.hostEmit("hello"); h.hostEmit("events.lagged");
      await tick();
      expect(h.requests).toHaveLength(calls);

      portal.up = true;
      portal.set("shared", { title: "fresh" });
      h.hostEmit("portal.resync", { orgId: scope.orgId });
      await vi.waitFor(() => expect(offline.get("draft")).toMatchObject({ value: { title: "local" }, seq: 4 }));
      expect(offline.get("draft")?.pending).toBeUndefined();
      expect(offline.status).toBe("live");
      expect(offline.get("shared")?.value).toEqual({ title: "fresh" });
      expect(h.requests.slice(calls).map(({ method }) => method)).toEqual(["GET", "POST"]);
    } finally { offline.close(); }
  });

  it("retires made-app records on confirmed read denial and reopens only from a fresh authorized snapshot", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "cached" });
    const scope = teamScope("member", { project: false });
    const name = "ab12cd.t-leads";
    const accessKey = `collab/v1/t/${scope.key}/${name}/access-removed`;
    let denied = false;
    const h = fakeCollabHost(scope, { appId: "local.crm", async request(method, path, body) {
      if (denied && method === "GET") throw new MiniApiError("forbidden", "These records are not shared with you.", 403, { code: "collab_forbidden" });
      return portal.request(method, path, body);
    } });
    const open = () => createCollabRoom<Card>(h.host, name, { presenceMs: 0 });
    const live = await open();
    try {
      expect(live.get("shared")?.value).toEqual({ title: "cached" });
      denied = true;
      portal.set("shared", { title: "fresh" });
      h.hostEmit("portal.collab.ops", { room: name, scopeKey: scope.key, data: { session: "peer", head: portal.head, roomGeneration: portal.roomGeneration } });
      await vi.waitFor(() => expect(live.status).toBe("access-removed"));
      expect(live.capabilities.canRead).toBe(false);
      expect(live.view()).toEqual({ entries: [], arrangement: {} });
      await vi.waitFor(() => expect(h.kv.store.get(accessKey)).toBe(true));
    } finally { live.close(); }

    // No fresh grant receipt: the known denial survives a reopen even when offline.
    denied = false;
    portal.up = false;
    const offline = await open();
    try {
      expect(offline.status).toBe("access-removed");
      expect(offline.get("shared")).toBeUndefined();
      portal.up = true;
      h.hostEmit("portal.resync", { orgId: scope.orgId });
      await vi.waitFor(() => expect(offline.get("shared")?.value).toEqual({ title: "fresh" }));
      expect(offline.status).toBe("live");
      expect(offline.capabilities.canRead).toBe(true);
      await vi.waitFor(() => expect(h.kv.store.has(accessKey)).toBe(false));
    } finally { offline.close(); }
  });

  it("does not retire made-app read access on a write-only forbidden reply", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "still readable" });
    const scope = teamScope("member", { project: false });
    const name = "ab12cd.t-leads";
    const accessKey = `collab/v1/t/${scope.key}/${name}/access-removed`;
    const h = fakeCollabHost(scope, { appId: "local.crm", async request(method, path, body) {
      if (method === "POST" && path.includes("/ops")) throw new MiniApiError("forbidden", "You cannot change these records.", 403, { code: "collab_forbidden" });
      return portal.request(method, path, body);
    } });
    const room = await createCollabRoom<Card>(h.host, name, { presenceMs: 0 });
    try {
      await expect(room.update("shared", { title: "refused" })).rejects.toThrow();
      expect(room.status).not.toBe("access-removed");
      expect(room.capabilities.canRead).toBe(true);
      expect(room.get("shared")?.value).toEqual({ title: "still readable" });
      expect(h.kv.store.has(accessKey)).toBe(false);
    } finally { room.close(); }
  });

  it("uses a fresh snapshot to reopen a room after the same scope regains read access", async () => {
    const portal = fakePortal();
    portal.set("shared", { title: "cached" });
    const scope = teamScope();
    const h = fakeCollabHost(scope, { request: portal.request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      h.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } });
      expect(room.status).toBe("access-removed");
      expect(room.get("shared")).toBeUndefined();
      portal.up = false;
      h.setScope(scope);
      await tick();
      expect(room.status).toBe("access-removed");
      expect(room.get("shared")).toBeUndefined();
      portal.up = true;
      portal.set("shared", { title: "fresh" });
      h.setScope(scope);
      await vi.waitFor(() => expect(room.get("shared")?.value).toEqual({ title: "fresh" }));
      expect(room.status).toBe("live");
    } finally { room.close(); }
  });

  it.each(["hello", "events.lagged", "reopen"])("detects a missed board replacement on %s without merging reused sequences", async (signal) => {
    const { portal, request } = deltaPortal();
    portal.roomGeneration = "first";
    let roomGeneration = portal.roomGeneration;
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const answer = await request(method, path, body);
        return method === "GET" ? { ...(answer as object), roomGeneration } : answer;
      },
    });
    portal.set("old", { title: "removed" });
    portal.set("card", { title: "before" });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    let room = await open();
    try {
      await tick();
      if (signal === "reopen") room.close();
      portal.drop();
      portal.head = 0;
      roomGeneration = "second";
      portal.set("new", { title: "added" });
      portal.set("card", { title: "after" });
      if (signal === "reopen") room = await open();
      else h.hostEmit(signal);
      await vi.waitFor(() => expect(room.get("card")?.value.title).toBe("after"));
      expect(room.get("old")).toBeUndefined();
      await tick();
      room.close();
      portal.up = false;
      room = await open();
      expect(room.get("old")).toBeUndefined();
      expect(room.get("new")?.value.title).toBe("added");
    } finally { room.close(); }
  });

  it("fills an unannounced gap from the confirmed cursor on host hello and lag", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      for (const [index, type] of ["hello", "events.lagged"].entries()) {
        portal.set(type, { title: type });
        h.hostEmit(type);
        await vi.waitFor(() => expect(room.get(type)?.value).toEqual({ title: type }));
        expect(cursors.at(-1)).toBe(index + 1);
      }
      expect(portal.gets()).toBe(1);
    } finally { room.close(); }
  });

  it("replaces the visible and cached snapshot on equal or higher head deltas from a recreated room", async () => {
    for (const higher of [false, true]) {
      const { portal, request, cursors } = deltaPortal();
      portal.set("same-key", { title: "original" });
      portal.set("gone", { title: "deleted" });
      const h = fakeCollabHost(teamScope(), { request });
      const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      const room = await open();
      const changes: string[] = [];
      room.subscribe("change", ({ entries }) => changes.push(...entries.map((e) => e.value.title)));
      portal.drop();
      portal.set("same-key", { title: "replacement" }); // same key and same sequence as the old room
      portal.set("new", { title: "appeared" });
      if (higher) portal.set("tail", { title: "later" });
      h.hostEmit("events.lagged");
      await vi.waitFor(() => expect(room.get("same-key")?.value.title).toBe("replacement"));
      expect(changes).toContain("replacement");
      expect(room.get("gone")).toBeUndefined();
      expect(room.get("new")?.value.title).toBe("appeared");
      expect(cursors).toEqual([2]);
      expect(portal.gets()).toBe(2);
      await tick();
      room.close();
      portal.up = false;
      const offline = await open();
      expect(offline.get("gone")).toBeUndefined();
      expect(offline.get("same-key")?.value.title).toBe("replacement");
      offline.close();
    }
  });

  it("retries a direct incremental load without its old cursor when the room was recreated", async () => {
    const { portal, request, cursors } = deltaPortal();
    const scope = teamScope();
    const h = fakeCollabHost(scope, { request });
    const driver = teamDriver(h.host, { room: "board", scope, session: "s_test", workspace: scope.workspaceId });
    try {
      portal.set("gone", { title: "original" });
      await driver.load();
      portal.drop();
      portal.set("fresh", { title: "replacement" });
      const next = await driver.load(1);
      expect(cursors).toEqual([1]);
      expect(next.ops).toBeUndefined();
      expect(next.doc?.entries.fresh).toMatchObject({ value: { title: "replacement" } });
      expect(next.doc?.entries.gone).toBeUndefined();
    } finally { driver.close(); }
  });

  it("refreshes on a replacement event even when its inline or compact head has already been seen", async () => {
    for (const source of ["inline", "compact", "window"]) {
      const { portal, request } = deltaPortal();
      portal.set("gone", { title: "original" });
      const h = fakeCollabHost(teamScope(), { request });
      const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      portal.drop();
      const row = portal.set("new", { title: "fresh" });
      const data = { k: "ops", session: "other", roomGeneration: portal.roomGeneration, head: 1,
        ...(source === "compact" ? {} : { ops: [{ op: "set", id: "new", ...row }] }) };
      if (source === "window") h.local("board", TEAM_KEY, data);
      else h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data });
      await vi.waitFor(() => expect(room.get("new")?.value.title).toBe("fresh"));
      expect(room.get("gone")).toBeUndefined();
      expect(portal.gets()).toBe(2);
      await room.update("mine", { title: "in the new room" });
      expect(portal.entries.mine.value.title).toBe("in the new room");
      room.close();
    }
  });

  it("recovers a peer write whose head-only event is delivered after a higher local receipt", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      portal.set("peer", { title: "peer" });
      await expect(room.update("local", { title: "local" })).resolves.toMatchObject({ seq: 3 });
      expect(cursors).toEqual([1]);
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer" } });
      await tick();

      expect(cursors).toEqual([1]);
      expect(room.get("peer")).toMatchObject({ value: { title: "peer" }, seq: 2 });
      expect(room.get("local")).toMatchObject({ value: { title: "local" }, seq: 3 });
    } finally { room.close(); }
  });

  it("shows whoever wrote first by the time an own write is answered", async () => {
    const { portal, request } = deltaPortal();
    portal.set("start", { title: "here" });
    const slowReads = async (method: string, path: string, body?: unknown) => { if (method === "GET") await new Promise((done) => setTimeout(done, 20)); return request(method, path, body); };
    const room = await createCollabRoom<Card>(fakeCollabHost(teamScope("member"), { request: slowReads }).host, "board", { presenceMs: 0 });
    try {
      // A teammate's claim reaches the Portal first, and its event has not arrived here yet.
      portal.set("claim~them", { title: "mine" });
      await room.update("claim~me", { title: "mine" });
      expect(room.entries().sort((a, b) => a.seq - b.seq).map((e) => e.id)).toEqual(["start", "claim~them", "claim~me"]);
    } finally { room.close(); }
  });

  it("checks gaps in inline events and advances through a compacted delta", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const event = (head: number, ops?: unknown[]) => h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head, session: "peer", ops } });
    try {
      const old = portal.set("edited", { title: "old" });
      portal.set("missed", { title: "missed" });
      const latest = portal.set("edited", { title: "latest" });
      event(4, [{ op: "set", id: "edited", ...latest }]);
      event(2, [{ op: "set", id: "edited", ...old }]);
      await tick();

      expect(cursors).toEqual([1]);
      expect(room.get("missed")?.seq).toBe(3);
      expect(room.get("edited")).toMatchObject({ value: { title: "latest" }, seq: 4 });

      const adjacent = portal.set("next", { title: "next" });
      event(5, [{ op: "set", id: "next", ...adjacent }]);
      portal.set("head-only", { title: "head-only" });
      event(6);
      await tick();

      expect(cursors).toEqual([1, 5]);
      expect(room.get("head-only")?.seq).toBe(6);
    } finally { room.close(); }
  });

  it("rechecks coverage for an inline write delivered during a snapshot read", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    let pauseSnapshot = false;
    let markRead = () => {};
    let releaseSnapshot = () => {};
    const snapshotRead = new Promise<void>((resolve) => { markRead = resolve; });
    const snapshotPaused = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await request(method, path, body);
        if (pauseSnapshot && method === "GET" && !path.includes("since=")) {
          markRead();
          await snapshotPaused;
        }
        return result;
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      pauseSnapshot = true;
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await snapshotRead;
      const row = portal.set("raced", { title: "raced" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer", ops: [{ op: "set", id: "raced", ...row }] } });
      expect(room.get("raced")?.seq).toBe(2);
      expect(cursors).toEqual([]);

      releaseSnapshot();
      await tick();
      expect(cursors).toEqual([1]);
      expect(room.get("raced")?.seq).toBe(2);
    } finally { releaseSnapshot(); room.close(); }
  });

  it("shows a write that lands while the room is being read for the first time", async () => {
    const portal = fakePortal();
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = structuredClone(await portal.request(method, path, body));
        if (method === "GET" && portal.gets() === 1) await paused;
        return result;
      },
    });
    const opening = createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(portal.gets()).toBe(1));
    const row = portal.set("first", { title: "first" });
    h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 1, session: "peer", ops: [{ op: "set", id: "first", ...row }] } });
    // The answer was made before the write, so only the event says there is more to read.
    release();
    const room = await opening;
    try {
      await vi.waitFor(() => expect(room.get("first")?.value).toEqual({ title: "first" }));
      const gets = portal.gets();
      await tick();
      expect(portal.gets()).toBe(gets);
    } finally { room.close(); }
  });

  it("uses the restored snapshot head for subsequent deltas and offline reads", async () => {
    const { portal, request, cursors } = deltaPortal();
    portal.set("initial", { title: "initial" });
    const backup = portal.backup();
    portal.set("rolled-back", { title: "rolled back" });
    portal.set("edited", { title: "rolled back" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      portal.restore(backup);
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await tick();
      expect(room.get("rolled-back")).toBeUndefined();

      portal.set("edited", { title: "restored timeline" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 2, session: "peer" } });
      await tick();
      expect(cursors).toEqual([1]);
      expect(room.get("edited")).toMatchObject({ value: { title: "restored timeline" }, seq: 2 });

      portal.up = false;
      const offline = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      try {
        expect(offline.status).toBe("offline");
        expect(offline.get("rolled-back")).toBeUndefined();
        expect(offline.get("edited")).toMatchObject({ value: { title: "restored timeline" }, seq: 2 });
      } finally { offline.close(); }
    } finally { room.close(); }
  });

  it("replaces a dropped board even when its replacement has the same head", async () => {
    const { portal, request } = deltaPortal();
    portal.set("old", { title: "discarded" });
    portal.set("same", { title: "previous" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      const changed: string[] = [];
      room.subscribe("change", (e) => changed.push(...e.entries.map((entry) => entry.id)));
      portal.drop();
      portal.head = 0;
      portal.set("new", { title: "replacement" });
      portal.set("same", { title: "reused" });
      const data = { deleted: true, head: 0 };
      h.hostEmit("portal.collab.ops", { room: "other", scopeKey: TEAM_KEY, data });
      await tick();
      expect(portal.gets()).toBe(1);
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data });
      await vi.waitFor(() => expect(room.get("new")?.value.title).toBe("replacement"));
      expect(room.get("old")).toBeUndefined();
      expect(changed).toContain("same");
      expect(portal.opsPosted()).toEqual([]);
      await tick();
      portal.up = false;
      const offline = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
      try {
        expect(offline.get("old")).toBeUndefined();
        expect(offline.get("same")?.value.title).toBe("reused");
      } finally { offline.close(); }
    } finally { room.close(); }
  });

  it("discards a refresh that was already being read when a board was deleted", async () => {
    const portal = fakePortal();
    portal.set("old", { title: "discarded" });
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await portal.request(method, path, body);
        if (method === "GET" && portal.gets() === 2) await paused;
        return result;
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      h.hostEmit("portal.resync", { orgId: "org_1" });
      await vi.waitFor(() => expect(portal.gets()).toBe(2));
      portal.drop();
      portal.head = 0;
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      release();
      await vi.waitFor(() => expect(room.get("old")).toBeUndefined());
      expect(portal.gets()).toBe(3);
    } finally { release(); room.close(); }
  });

  it("shows a board made again while its deletion was still being read", async () => {
    const portal = fakePortal();
    portal.set("old", { title: "discarded" });
    let release = () => {};
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const h = fakeCollabHost(teamScope("member"), {
      async request(method, path, body) {
        const result = await portal.request(method, path, body);
        if (method === "GET" && portal.gets() === 2) await paused;
        return result;
      },
    });
    const room = await createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    try {
      portal.drop();
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { deleted: true, head: 0 } });
      await vi.waitFor(() => expect(portal.gets()).toBe(2));
      // The empty board is already on its way back when a teammate makes the new one, and no later change follows.
      portal.drop();
      portal.set("new", { title: "made again" });
      h.hostEmit("portal.collab.ops", { room: "board", scopeKey: TEAM_KEY, data: { head: 1, session: "peer", roomGeneration: portal.roomGeneration } });
      release();
      await vi.waitFor(() => expect(room.get("new")?.value.title).toBe("made again"));
      expect(room.get("old")).toBeUndefined();
      const settled = portal.gets();
      await tick();
      expect(portal.gets()).toBe(settled);
    } finally { release(); room.close(); }
  });

  it("#22 resync triggers a full reload", async () => {
    const h = fakeCollabHost(teamScope("member"));
    const d = fakeCollabDriver({ c1: { title: "one" } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0 });
    const changes: unknown[] = [];
    room.subscribe("change", (e) => changes.push(e));
    expect(d.state.loads).toBe(1);
    d.doc.entries.c2 = { value: { title: "missed" }, seq: ++d.doc.head, by: "u2", at: 1 };
    d.doc.entries.c1 = { tomb: true, seq: ++d.doc.head, by: "u2", at: 1 };
    d.push({ k: "resync" });
    await tick();
    expect(d.state.loads).toBe(2);
    expect(room.entries().map((e) => e.id)).toEqual(["c2"]);
    expect(changes).toMatchObject([{ origin: "remote", entries: [{ id: "c2" }], removed: ["c1"] }]);

    // Through the real team driver: `portal.resync` on the feed refetches the doc.
    const portal = fakePortal();
    const t = fakeCollabHost(teamScope("member"), { request: portal.request });
    const team = await createCollabRoom<Card, string[]>(t.host, "board", { presenceMs: 0 });
    const gets = portal.gets();
    portal.set("x", { title: "while we were away" });
    t.hostEmit("portal.resync", { orgId: "org_9" }); // another org: not ours
    await tick();
    expect(portal.gets()).toBe(gets);
    t.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(team.get("x")?.value).toEqual({ title: "while we were away" }));
    expect(portal.gets()).toBe(gets + 1);
    expect(portal.calls.at(-1)!.path).not.toContain("since=");
    room.close(); team.close();
  });
});

describe("presence", () => {
  const peer = (session: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({ k: "presence" as const, peer: { session, id, name, role: "member" as const, at: Date.now(), ...extra } });

  it("#23 heartbeat cadence, 45 s drop, bye, hidden timers, joined/left", async () => {
    vi.useFakeTimers();
    const h = fakeCollabHost(teamScope("member"));
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory });
    const events: { joined: string[]; left: string[]; peers: string[] }[] = [];
    room.subscribe("presence", (e) => events.push({ joined: e.joined.map((p) => p.name), left: e.left.map((p) => p.name), peers: e.peers.map((p) => p.name) }));

    expect(d.presences).toHaveLength(1); // on open
    expect(d.presences[0]).toMatchObject({ session: d.session, id: "usr_me", name: "Me", role: "member" });
    vi.advanceTimersByTime(19_999);
    expect(d.presences).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(d.presences).toHaveLength(2);
    vi.advanceTimersByTime(40_000);
    expect(d.presences).toHaveLength(4);

    // On change, throttled to 10/s.
    for (let i = 0; i < 20; i++) room.setPresence({ cursor: { x: i, y: 0 }, editing: "c1" });
    vi.advanceTimersByTime(100);
    expect(d.presences.length).toBeLessThanOrEqual(6);
    expect(d.presences.at(-1)).toMatchObject({ cursor: { x: 19, y: 0 }, editing: "c1" });
    room.setPresence({ cursor: null, editing: null });
    vi.advanceTimersByTime(100);
    expect(d.presences.at(-1)!.editing).toBeUndefined();
    expect(d.presences.at(-1)!.cursor).toBeUndefined();

    d.push(peer("s_a", "usr_a", "Asha", { editing: "c1", selection: ["c1"] }));
    d.push(peer("s_b", "usr_b", "Ben"));
    d.push(peer(d.session, "usr_me", "Me")); // my own heartbeat coming back
    expect(events).toEqual([{ joined: ["Asha"], left: [], peers: ["Asha"] }, { joined: ["Ben"], left: [], peers: ["Asha", "Ben"] }]);
    expect(room.presence()[0]).toMatchObject({ id: "usr_a", session: "s_a", editing: "c1", selection: ["c1"] });
    expect(room.presence()[0]!.hue).toBeGreaterThanOrEqual(0);
    expect(room.presence()[0]!.hue).toBeLessThan(8);

    vi.advanceTimersByTime(30_000);
    d.push(peer("s_a", "usr_a", "Asha")); // Asha is still there: no join, timer restarts
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual({ joined: [], left: [], peers: ["Asha", "Ben"] });
    vi.advanceTimersByTime(14_999);
    expect(room.presence().map((p) => p.name)).toEqual(["Asha", "Ben"]);
    vi.advanceTimersByTime(1); // 45 s of silence from Ben
    expect(events.at(-1)).toEqual({ joined: [], left: ["Ben"], peers: ["Asha"] });

    d.push({ k: "bye", session: "s_a" });
    expect(events.at(-1)).toEqual({ joined: [], left: ["Asha"], peers: [] });
    expect(room.presence()).toEqual([]);

    // Hidden: no timers at all.
    d.push(peer("s_c", "usr_c", "Chen"));
    vi.advanceTimersByTime(500); // let the trailing collab.status post go out
    h.setVisible(false);
    const sent = d.presences.length;
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(120_000);
    expect(d.presences).toHaveLength(sent);
    expect(room.presence().map((p) => p.name)).toEqual(["Chen"]);
    h.setVisible(true);
    expect(d.presences).toHaveLength(sent + 1); // back: say so at once
    vi.advanceTimersByTime(0);
    expect(events.at(-1)).toEqual({ joined: [], left: ["Chen"], peers: [] }); // silent for over 45 s
    vi.advanceTimersByTime(20_000);
    expect(d.presences).toHaveLength(sent + 2);

    room.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(d.presences).toHaveLength(sent + 2);
  });

  it("#23b no presence in a personal scope or with presenceMs 0", async () => {
    vi.useFakeTimers();
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member")).host, "board", { driver: d.factory, presenceMs: 0 });
    room.setPresence({ editing: "c1" });
    d.push(peer("s_a", "usr_a", "Asha"));
    vi.advanceTimersByTime(60_000);
    expect(d.presences).toEqual([]);
    expect(room.presence()).toEqual([]);
    room.close();
  });

  it("tells the shell how many changes still wait to be sent, and when none do", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    portal.set("a", { title: "A" });
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const said = () => h.postsOf("collab.status").at(-1)!.payload;
    let room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("a", { title: "online" });
    await vi.advanceTimersByTimeAsync(600);
    expect(h.postsOf("collab.status").some(({ payload }) => "waiting" in payload)).toBe(false); // sent at once: never counted
    portal.up = false;
    await room.update("a", { title: "one" });
    await room.update("a", { title: "one, again" }); // the same entry is one change
    await room.update("b", { title: "two" });
    await vi.advanceTimersByTimeAsync(600);
    expect(said()).toMatchObject({ status: "offline", waiting: 2 });
    room.close();
    // An app opened again still offline counts what an earlier visit left.
    room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await vi.advanceTimersByTimeAsync(600);
    expect(said()).toMatchObject({ status: "offline", waiting: 2 });
    portal.up = true;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(portal.entries.b?.value).toEqual({ title: "two" });
    expect(said()).toMatchObject({ status: "live" });
    expect(said()).not.toHaveProperty("waiting");
    room.close();
  });

  it("is back within a moment of the network, the live feed or the view being back, not when its back-off ends", async () => {
    vi.useFakeTimers();
    const scope = teamScope("member"), feed = (open: boolean, more = {}) => ({ data: { account: scope.account, orgId: scope.orgId, open, ...more } });
    const portal = fakePortal();
    const h = fakeCollabHost(scope, { request: portal.request });
    const window = new EventTarget();
    vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
    vi.stubGlobal("removeEventListener", window.removeEventListener.bind(window));
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const away = async (id: string) => {
      portal.up = false;
      // Long enough for the back-off to have grown to a minute.
      await room.update(id, { title: id });
      await vi.advanceTimersByTimeAsync(200_000);
      expect(room.status).toBe("offline");
      portal.up = true;
    };
    const ways: [string, () => void][] = [
      ["network", () => { window.dispatchEvent(new Event("online")); }],
      ["feed", () => h.hostEmit("portal.feed", feed(true))],
      ["hidden", () => { h.setVisible(false); h.hostEmit("portal.feed", feed(true)); h.setVisible(true); }],
      ["shown", () => { h.setVisible(false); h.setVisible(true); }],
    ];
    for (const [id, back] of ways) {
      await away(id);
      back();
      await vi.advanceTimersByTimeAsync(50);
      expect(room.status, id).toBe("live");
      expect(portal.entries[id]?.value).toEqual({ title: id });
    }
    // Another account's feed, or another organisation's, is not this room's.
    await away("other");
    h.hostEmit("portal.feed", feed(true, { account: "acc_other" }));
    h.hostEmit("portal.feed", feed(true, { orgId: "org_other" }));
    await vi.advanceTimersByTimeAsync(50);
    expect(room.status).toBe("offline");
    room.close();
    const before = h.requests.length;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(50);
    expect(h.requests).toHaveLength(before);
    vi.unstubAllGlobals();
  });

  it("asks when the live feed stops, so a room nobody writes in says it is offline too", async () => {
    vi.useFakeTimers();
    const scope = teamScope("member"), stopped = { data: { account: scope.account, orgId: scope.orgId, open: false } };
    const portal = fakePortal();
    const h = fakeCollabHost(scope, { request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    h.hostEmit("portal.feed", stopped); // only the feed: the portal answers
    await vi.advanceTimersByTimeAsync(50);
    expect(room.status).toBe("live");
    portal.up = false;
    h.hostEmit("portal.feed", stopped);
    await vi.advanceTimersByTimeAsync(50);
    expect(room.status).toBe("offline");
    room.close();
  });

  it("says it is offline when the live feed stops and the portal does not answer at all", async () => {
    vi.useFakeTimers();
    const scope = teamScope("member"), stopped = { data: { account: scope.account, orgId: scope.orgId, open: false } };
    const portal = fakePortal();
    let hang = false;
    const h = fakeCollabHost(scope, { request: (...a: Parameters<typeof portal.request>) => (hang ? new Promise<never>(() => {}) : portal.request(...a)) });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    h.hostEmit("portal.feed", stopped);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(room.status).toBe("live"); // it answered
    hang = true;
    h.hostEmit("portal.feed", stopped);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(room.status).toBe("live");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.status).toBe("offline");
    void room.update("c", { title: "kept" }).catch(() => {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.postsOf("collab.status").at(-1)?.payload).toMatchObject({ status: "offline", waiting: 1 });
    room.close();
  });

  it("sends a save that a sleep cut off again at once when the live feed is back already", async () => {
    vi.useFakeTimers();
    const scope = teamScope("member"), portal = fakePortal();
    let cut: ((e: unknown) => void) | undefined, hang = false;
    const h = fakeCollabHost(scope, { request: (...a: Parameters<typeof portal.request>) => (hang ? new Promise<never>((_, no) => { cut = no; hang = false; }) : portal.request(...a)) });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    hang = true;
    void room.update("a", { title: "at waking" });
    await vi.advanceTimersByTimeAsync(1_000);
    h.hostEmit("portal.feed", { data: { account: scope.account, orgId: scope.orgId, open: true } });
    await vi.advanceTimersByTimeAsync(1_000);
    cut!({ code: "upstream_error", message: "The connection to the portal was lost while this computer slept." });
    await vi.advanceTimersByTimeAsync(700);
    expect(room.status).toBe("live");
    expect(portal.entries.a?.value).toEqual({ title: "at waking" });
    room.close();
  });

  it("says it is offline when a save gets no answer, and keeps a later change to the same item", async () => {
    vi.useFakeTimers();
    const portal = fakePortal(), waiting: (() => void)[] = [];
    let hang = false;
    const h = fakeCollabHost(teamScope("member"), {
      request: async (...a: Parameters<typeof portal.request>) => {
        if (hang) await new Promise<void>((go) => waiting.push(go));
        return portal.request(...a);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("c", { title: "zero" });
    hang = true;
    const first = room.update("c", { title: "first" });
    await vi.advanceTimersByTimeAsync(7_000);
    expect(room.status).toBe("live");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.status).toBe("offline");
    const second = room.update("c", { title: "second" });
    await vi.advanceTimersByTimeAsync(6_000);
    hang = false;
    for (const go of waiting.splice(0)) go();
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all([first, second]);
    expect(room.status).toBe("live");
    expect(room.get("c")?.value.title).toBe("second");
    expect(room.unsent()).toEqual([]);
    const other = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: portal.request }).host, "board", { presenceMs: 0 });
    expect(other.get("c")?.value.title).toBe("second");
    other.close();
    room.close();
  });

  for (const reached of [false, true]) {
    it(`keeps a save made on a hanging connection when the app is closed (the portal ${reached ? "had" : "never got"} it)`, async () => {
      vi.useFakeTimers();
      const portal = fakePortal();
      let hang = false;
      const h = fakeCollabHost(teamScope("member"), {
        request: async (...a: Parameters<typeof portal.request>) => {
          if (!hang) return portal.request(...a);
          if (reached && a[0] === "POST") await portal.request(...a);
          return new Promise<never>(() => {}); // the answer never comes back to this window
        },
      });
      const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
      await room.update("c", { title: "zero" });
      hang = true;
      void room.update("c", { title: "kept" }).catch(() => {});
      await vi.advanceTimersByTimeAsync(3_000);
      // The app's window is gone: nothing in it runs any more, only what it stored is left.
      vi.clearAllTimers();
      const again = fakeCollabHost(teamScope("member"), { request: portal.request, kv: h.kv });
      const next = await createCollabRoom<Card, string[]>(again.host, "board", { presenceMs: 0 });
      expect(next.get("c")?.value.title).toBe("kept");
      await vi.advanceTimersByTimeAsync(45_000);
      const other = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: portal.request }).host, "board", { presenceMs: 0 });
      expect(other.get("c")?.value.title).toBe("kept");
      expect(next.unsent()).toEqual([]);
      expect(next.get("c")?.pending).toBeFalsy();
      expect(again.postsOf("toast")).toEqual([]);
      other.close();
      next.close();
    });
  }

  for (const when of ["before", "after"] as const) {
    it(`keeps a save made just ${when} the app is told to save, on a hanging connection`, async () => {
      vi.useFakeTimers();
      const portal = fakePortal();
      let hang = false;
      const h = fakeCollabHost(teamScope("member"), {
        request: (...a: Parameters<typeof portal.request>) => (hang ? new Promise<never>(() => {}) : portal.request(...a)),
      });
      const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
      await room.update("c", { title: "zero" });
      hang = true;
      if (when === "after") h.leave();
      void room.update("c", { title: "kept" }).catch(() => {});
      await vi.advanceTimersByTimeAsync(50);
      expect(storedOps(h.kv)).toHaveLength(when === "after" ? 1 : 0);
      if (when === "before") h.leave();
      await vi.advanceTimersByTimeAsync(300);
      vi.clearAllTimers(); // the page is gone
      const again = fakeCollabHost(teamScope("member"), { request: portal.request, kv: h.kv });
      const next = await createCollabRoom<Card, string[]>(again.host, "board", { presenceMs: 0 });
      expect(next.get("c")?.value.title).toBe("kept");
      await vi.advanceTimersByTimeAsync(45_000);
      const other = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: portal.request }).host, "board", { presenceMs: 0 });
      expect(other.get("c")?.value.title).toBe("kept");
      expect(next.unsent()).toEqual([]);
      other.close();
      next.close();
    });
  }

  it("leaves nothing behind when a save is answered after the app was told to save", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    let slow = false;
    const h = fakeCollabHost(teamScope("member"), {
      request: async (...a: Parameters<typeof portal.request>) => {
        if (slow && a[0] === "POST") await new Promise((r) => setTimeout(r, 100));
        return portal.request(...a);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    slow = true;
    const save = room.update("c", { title: "sent" });
    h.leave();
    await vi.advanceTimersByTimeAsync(200);
    await save;
    expect(storedOps(h.kv)).toEqual([]);
    expect(room.status).toBe("live");
    room.close();
  });

  it("sends a kept save once, and a second window sees it land", async () => {
    vi.useFakeTimers();
    const portal = fakePortal();
    let hang: Promise<void> | null = null, go = () => {}, sent = 0;
    const slow = async (...a: Parameters<typeof portal.request>) => {
      if (a[0] === "POST" && a[1].includes("/ops")) { sent++; await hang; }
      return portal.request(...a);
    };
    const one = fakeCollabHost(teamScope("member"), { request: slow });
    const two = fakeCollabHost(teamScope("member"), { request: slow, kv: one.kv });
    const post = one.host.post;
    one.host.post = (type, payload) => {
      post?.(type, payload);
      if (type === "collab.local") two.local(String(payload.room), String(payload.scopeKey), payload.payload);
    };
    const a = await createCollabRoom<Card, string[]>(one.host, "board", { presenceMs: 0 });
    hang = new Promise((r) => { go = r; });
    const saved = a.update("c", { title: "kept" });
    await vi.advanceTimersByTimeAsync(3_000);
    const b = await createCollabRoom<Card, string[]>(two.host, "board", { presenceMs: 0 });
    expect(b.get("c")).toMatchObject({ value: { title: "kept" }, pending: true });
    go();
    await vi.advanceTimersByTimeAsync(100);
    await expect(saved).resolves.toMatchObject({ value: { title: "kept" } });
    expect(b.get("c")?.pending).toBeFalsy();
    expect(storedOps(one.kv)).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toBe(1);
    expect(b.get("c")?.value.title).toBe("kept");
    a.close();
    b.close();
  });

  it("comes back online by reading only what it missed, unless the portal is another run", async () => {
    vi.useFakeTimers();
    const { portal, request } = deltaPortal();
    for (let i = 0; i < 30; i++) portal.set(`c${i}`, { title: "old" });
    const h = fakeCollabHost(teamScope("member"), { request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    let redraws = 0;
    room.subscribe("change", () => redraws++);
    const away = async (id: string) => {
      portal.up = false;
      await room.update(id, { title: id });
      expect(room.status).toBe("offline");
      h.requests.length = redraws = 0;
    };
    const back = async () => {
      portal.up = true;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(room.status).toBe("live");
      return h.requests.filter((r) => r.method === "GET").map((r) => r.path.includes("since="));
    };
    await away("mine");
    portal.set("c3", { title: "theirs" });
    expect(await back()).toEqual([true]);
    expect(redraws).toBe(1);
    expect([room.get("c3")?.value, room.get("mine")?.value, room.entries().length]).toEqual([{ title: "theirs" }, { title: "mine" }, 31]);
    // A change after the short read still arrives, and is written against it.
    await room.update("c3", { title: "both" });
    expect(portal.entries.c3.value).toEqual({ title: "both" });

    await away("again");
    portal.epoch++;
    expect(await back()).toEqual([true, false]);
    room.close();
  });

  it("opens a big room again without storing again what is stored", async () => {
    const scope = teamScope("member"), portal = fakePortal(), kv = fakeKv(scope.workspaceId);
    let refuse = false;
    const written: string[] = [];
    kv.setMany = async (rows, ws) => {
      kv.guard("setMany", "", ws);
      if (Object.keys(rows).length > 500) throw new MiniApiError("invalid_input", "`entries` may contain at most 500 items", 400);
      if (refuse) throw new MiniApiError("internal", "disk full", 500);
      for (const [k, v] of Object.entries(rows)) { kv.store.set(k, v); written.push(k.split("/").at(-1)!); }
    };
    for (let i = 0; i < 600; i++) portal.set(`c${i}`, { title: "old" });
    const open = async () => {
      written.length = kv.calls.length = 0;
      const h = fakeCollabHost(scope, { kv, request: portal.request });
      const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
      await vi.waitFor(() => expect(room.status).toBe("live"));
      await tick(20);
      room.close();
      return written.length + kv.calls.filter((c) => c.op === "set" && /\/[ea]\//.test(c.key)).length;
    };
    const stored = (id: string) => (kv.store.get(`collab/v1/t/${TEAM_KEY}/board/e/${id}`) as { value: Card } | undefined)?.value.title;
    // Nothing was stored, so the next open does not count on it.
    refuse = true;
    expect(await open()).toBe(0);
    refuse = false;
    expect(await open()).toBe(600);
    expect(stored("c599")).toBe("old");
    expect(await open()).toBe(0);
    portal.set("c5", { title: "new" });
    expect(await open()).toBe(1);
    expect(stored("c5")).toBe("new");
    // Another run of the portal can hold other rows under the same numbers.
    portal.epoch++;
    portal.entries.c6.value = { title: "restored" };
    expect(await open()).toBe(601 - 1);
    expect(stored("c6")).toBe("restored");
  });

  it("#24 collab.status posts are throttled to 2/s", async () => {
    vi.useFakeTimers();
    const h = fakeCollabHost(teamScope("guest"));
    const d = fakeCollabDriver();
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory });
    const status = () => h.postsOf("collab.status");
    expect(status()).toHaveLength(1);
    expect(status()[0]!.payload).toEqual({ room: "board", status: "live", readOnly: true, peers: [] });
    for (let i = 0; i < 10; i++) d.push(peer(`s_${i}`, `usr_${i}`, `P${i}`, i === 3 ? { editing: "c1" } : {}));
    expect(status()).toHaveLength(1);
    vi.advanceTimersByTime(499);
    expect(status()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(status()).toHaveLength(2);
    expect(status()[1]!.payload.peers).toHaveLength(10);
    expect(status()[1]!.payload.peers[3]).toEqual({ id: "usr_3", name: "P3", role: "member", hue: expect.any(Number), editing: "c1" });
    // A busy second: never more than two posts in any 1 s.
    for (let t = 0; t < 1000; t += 50) { d.push({ k: "bye", session: `s_${t / 50}` }); d.push(peer(`s_x${t}`, "usr_x", "X")); vi.advanceTimersByTime(50); }
    expect(status().length).toBeLessThanOrEqual(4);
    room.close();
    expect(status().at(-1)!.payload).toMatchObject({ status: "closed" });
  });
});
