// A portal that is there but cannot take ops now (429, a 5xx that is not "unreachable"): the team driver keeps the ops and
// sends them again after the wait the answer asked for, instead of dropping them as refused.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCollabRoom, mergeFields, teamDriver } from "../src/collab";
import { CollabPermissionError, MiniApiError } from "../src/errors";
import { errorFrom } from "../src/http";
import { fakeCollabHost, fakePortal, teamScope } from "./harness";

type Card = { title: string };
afterEach(() => { vi.useRealTimers(); });

/** The fake portal, answering the next POSTs to /ops with each error in `refuse` in turn (`null`: let it through). */
function refusingPortal() {
  const portal = fakePortal();
  const refuse: (MiniApiError | null)[] = [];
  const posts: { at: number; ops: number; refused?: number }[] = [];
  let gate: Promise<void> | null = null;
  const request = async (method: string, path: string, body?: any) => {
    if (method === "POST" && path.includes("/ops")) {
      const e = refuse.shift();
      posts.push({ at: Date.now(), ops: body.ops.length, ...(e ? { refused: e.status } : {}) });
      if (e) throw e;
      if (gate) { const g = gate; gate = null; await g; }
    }
    return portal.request(method, path, body);
  };
  /** Hold the next POST that goes through until the returned function is called. */
  const holdNext = () => { let open!: () => void; gate = new Promise<void>((r) => { open = r; }); return () => open(); };
  return { portal, refuse, posts, request, holdNext };
}
const rateLimited = (retryAfterMs?: number) => new MiniApiError("rate_limited" as never, "Slow down.", 429, undefined, retryAfterMs);

describe("transient refusals", () => {
  it("keeps a write refused with 429 pending and sends it again after Retry-After", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: p.request }).host, "board", { presenceMs: 0 });
    const errors: unknown[] = [];
    room.subscribe("conflict", (e) => errors.push(e));
    p.refuse.push(rateLimited(1000));
    const first = await room.update("c1", { title: "moved" });
    expect(first).toMatchObject({ value: { title: "moved" }, pending: true });
    expect(room.get("c1")).toMatchObject({ value: { title: "moved" }, pending: true });
    await vi.advanceTimersByTimeAsync(999);
    expect(p.posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.posts.map((x) => x.refused ?? "ok")).toEqual([429, "ok"]);
    expect(p.portal.entries.c1.value).toEqual({ title: "moved" });
    expect(room.get("c1")).toMatchObject({ value: { title: "moved" }, seq: p.portal.entries.c1.seq });
    expect(room.get("c1")!.pending).toBeFalsy();
    expect(errors).toEqual([]);
    room.close();
  });

  it("flushes a large batch in order through a 429 and a 500 without dropping an op", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: p.request }).host, "board", { presenceMs: 0 });
    const ops = Array.from({ length: 120 }, (_, i) => ({ op: "set" as const, id: `s${i}`, value: { title: `t${i}` } }));
    // The first 50 go through; the next 50 meet a 429 (no Retry-After), then a 500, then go; the last 20 wait behind them.
    p.refuse.push(null, rateLimited(), new MiniApiError("internal", "Database is busy.", 500));
    await room.batch(ops);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(p.posts.map((x) => `${x.ops}:${x.refused ?? "ok"}`)).toEqual(["50:ok", "50:429", "50:500", "50:ok", "20:ok"]);
    // 0.5 s, then 1 s: backing off, not hammering.
    expect(p.posts[2]!.at - p.posts[1]!.at).toBe(500);
    expect(p.posts[3]!.at - p.posts[2]!.at).toBe(1000);
    expect(p.posts.filter((x) => !x.refused).reduce((n, x) => n + x.ops, 0)).toBe(120);
    expect(Object.keys(p.portal.entries)).toHaveLength(120);
    expect(p.portal.opsPosted().map((o) => o.id)).toEqual(ops.map((o) => o.id));
    expect(room.entries().filter((e) => e.pending)).toEqual([]);
    expect(room.get("s119")).toMatchObject({ value: { title: "t119" }, seq: 120 });
    room.close();
  });

  it("keeps edits through a 401 (signed out for a moment) and sends them once it is back", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: p.request }).host, "board", { presenceMs: 0 });
    p.refuse.push(new MiniApiError("unauthenticated", "Sign in again.", 401));
    await room.update("c1", { title: "a" });
    await room.update("c2", { title: "b" });
    expect(room.entries().map((e) => [e.id, !!e.pending])).toEqual([["c1", true], ["c2", true]]);
    await vi.advanceTimersByTimeAsync(500);
    expect(p.posts.map((x) => x.refused ?? "ok")).toEqual([401, "ok"]);
    expect(Object.keys(p.portal.entries)).toEqual(["c1", "c2"]);
    expect(room.entries().filter((e) => e.pending)).toEqual([]);
    room.close();
  });

  it("still drops ops the portal refuses for good (403)", async () => {
    const p = refusingPortal();
    const room = await createCollabRoom<Card, string[]>(fakeCollabHost(teamScope("member"), { request: p.request }).host, "board", { presenceMs: 0 });
    p.refuse.push(new MiniApiError("forbidden", "No.", 403));
    await expect(room.update("c1", { title: "x" })).rejects.toBeInstanceOf(CollabPermissionError);
    expect(room.get("c1")).toBeUndefined();
    expect(p.posts).toHaveLength(1);
    room.close();
  });
});

describe("a second edit of a key while the first is in flight", () => {
  it("goes out on the base the first one stored, so the portal merges it instead of refusing it", async () => {
    vi.useFakeTimers();
    type Box = { x: number; y: number };
    const p = refusingPortal();
    // The portal's compare-and-set: a stale ifSeq is merged against base field by field, or refused as a conflict.
    p.portal.reject = (op) => {
      const cur = p.portal.entries[op.id];
      if (op.op !== "set" || op.ifSeq === undefined || (cur?.seq ?? 0) === op.ifSeq) return null;
      const m = op.base === undefined ? { ok: false as const } : mergeFields(op.base, op.value, cur.value);
      if (!m.ok) return { code: "conflict", current: cur };
      op.value = m.value;
      return null;
    };
    p.portal.set("s1", { x: 100, y: 0 });
    const room = await createCollabRoom<Box, string[]>(fakeCollabHost(teamScope("member"), { request: p.request }).host, "board", { presenceMs: 0 });
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    // A drag commits twice, the way Canvas writes (the value and the value it started from). The first waits out a 429...
    p.refuse.push(rateLimited(500));
    await room.batch([{ op: "set", id: "s1", value: { x: 110, y: 0 }, base: room.get("s1")!.value }]);
    const release = p.holdNext();
    await vi.advanceTimersByTimeAsync(500);
    // ...and is on the wire when the second one is made.
    await room.batch([{ op: "set", id: "s1", value: { x: 120, y: 0 }, base: room.get("s1")!.value }]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    const sent = p.portal.opsPosted().filter((o) => o.id === "s1");
    expect(sent.map((o) => o.value.x)).toEqual([110, 120]);
    expect(sent[1].base).toEqual({ x: 110, y: 0 });
    expect(conflicts).toEqual([]);
    expect(p.portal.entries.s1.value).toEqual({ x: 120, y: 0 });
    expect(room.get("s1")).toMatchObject({ value: { x: 120, y: 0 }, seq: p.portal.entries.s1.seq });
    room.close();
  });
});

describe("Retry-After", () => {
  it("is read from the header, else from the host's detail", () => {
    const body = (detail?: unknown) => ({ error: { code: "rate_limited", message: "Slow down.", ...(detail ? { detail } : {}) } });
    expect(errorFrom(429, "", body(), "2").retryAfterMs).toBe(2000);
    expect(errorFrom(429, "", body(), "0.5").retryAfterMs).toBe(500);
    expect(errorFrom(429, "", body({ retryAfterMs: 1500 })).retryAfterMs).toBe(1500);
    expect(errorFrom(429, "", body({ retryAfterSec: 3 })).retryAfterMs).toBe(3000);
    expect(errorFrom(429, "", "slow", new Date(Date.now() + 10_000).toUTCString()).retryAfterMs).toBeGreaterThan(8_000);
    expect(errorFrom(429, "", body()).retryAfterMs).toBeUndefined();
  });
});

describe("one online compare-and-set, never a draft or a replay", () => {
  const change = { op: "set" as const, id: "frame", value: { title: "Complete" }, ifSeq: 1 };
  const yes = () => true;
  const setup = async (p: ReturnType<typeof refusingPortal>) => {
    p.portal.set("frame", { title: "Original" });
    const h = fakeCollabHost(teamScope("member"), { request: p.request });
    const open = () => createCollabRoom<Card>(h.host, "board", { presenceMs: 0 });
    const room = await open();
    if (!room.writeNow) throw new Error("Missing online write");
    return { h, room, write: room.writeNow, open };
  };

  it.each([rateLimited(), new MiniApiError("internal", "Transient", 500), new MiniApiError("network_error", "Lost connection")])("does not queue after %s", async (failure) => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const { room, write, open } = await setup(p);
    p.refuse.push(failure);
    await expect(write(change, yes)).rejects.toThrow();
    expect(room.get("frame")?.pending).toBeFalsy();
    expect(room.get("frame")?.value.title).toBe("Original");
    expect(room.unsent()).toEqual([]);
    room.close();
    const next = await open();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(p.posts).toHaveLength(1);
    expect(next.get("frame")?.value.title).toBe("Original");
    next.close();
  });

  it("does not replay a POST whose response was lost after the portal stored the edit", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const send = p.request;
    p.request = async (method, path, body) => {
      const reply = await send(method, path, body);
      if (method === "POST" && path.includes("/ops")) throw new MiniApiError("network_error", "Lost response");
      return reply;
    };
    const { room, write, open } = await setup(p);
    await expect(write(change, yes)).rejects.toThrow();
    expect(room.get("frame")?.pending).toBeFalsy();
    expect(room.unsent()).toEqual([]);
    room.close();
    const next = await open();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(next.get("frame")?.value.title).toBe("Complete");
    expect(next.unsent()).toEqual([]);
    expect(p.posts).toHaveLength(1);
    next.close();
  });

  it("treats a receipt for a different op as unconfirmed, not as a pending draft", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const send = p.request;
    p.request = async (method, path, body) => {
      const reply = await send(method, path, body);
      return method === "POST" && path.includes("/ops") ? { applied: [{ i: 7, seq: 2 }] } : reply;
    };
    const { room, write } = await setup(p);
    await expect(write(change, yes)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(room.get("frame")?.pending).toBeFalsy();
    expect(room.unsent()).toEqual([]);
    expect(p.posts).toHaveLength(1);
    room.close();
  });

  it.each([undefined, "", "   "])("requires a server generation for immediate writes (%s), without blocking ordinary edits", async (generation) => {
    const p = refusingPortal();
    const send = p.request;
    p.request = async (method, path, body) => {
      const reply = await send(method, path, body);
      return method === "GET" && reply && typeof reply === "object" ? { ...reply, roomGeneration: generation } : reply;
    };
    const { room, write } = await setup(p);
    await expect(write(change, yes)).rejects.toThrow();
    expect(p.posts).toHaveLength(0);
    expect(room.get("frame")?.pending).toBeFalsy();
    expect(room.unsent()).toEqual([]);
    if (generation === undefined) {
      // The normal send still works. Even a generation echoed on its POST is not a live room load.
      await expect(room.update("other", { title: "Ordinary" })).resolves.toMatchObject({ seq: 2 });
      await expect(write(change, yes)).rejects.toThrow();
      expect(p.posts).toHaveLength(1);
    }
    room.close();
  });

  it("does not treat a cached generation as evidence from a live Portal load", async () => {
    const p = refusingPortal(), scope = teamScope("member");
    const request = async (method: string, path: string, body?: unknown) =>
      method === "GET" ? { ops: [], head: 1 } : p.request(method, path, body);
    const h = fakeCollabHost(scope, { request });
    h.kv.store.set(`collab/v1/t/${scope.key}/board/meta`, { head: 1, roomGeneration: "initial" });
    const driver = teamDriver(h.host, { room: "board", scope, session: "strict", workspace: scope.workspaceId });
    try {
      await driver.load(1);
      expect(driver.roomGeneration).toBe("initial");
      if (!driver.sendNow) throw new Error("Missing online write");
      driver.pinGeneration?.([change]);
      await expect(driver.sendNow(change, yes)).rejects.toThrow();
      expect(p.posts).toHaveLength(0);
    } finally { driver.close(); }
  });

  it("will not jump an outbox or append to it", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const { room, write } = await setup(p);
    p.refuse.push(rateLimited(1000));
    await room.update("other", { title: "A normal draft" });
    await expect(write(change, yes)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(p.portal.opsPosted().map((o) => o.id)).toEqual(["other"]);
    expect(room.get("frame")?.pending).toBeFalsy();
    room.close();
  });

  it("rejects an expired queued operation before sending it", async () => {
    const p = refusingPortal();
    const { room, write } = await setup(p);
    const release = p.holdNext();
    const normal = room.update("other", { title: "First" });
    let current = true;
    const queued = write(change, () => current);
    current = false;
    release();
    await normal;
    await expect(queued).rejects.toThrow();
    expect(p.portal.opsPosted().map((o) => o.id)).toEqual(["other"]);
    expect(room.get("frame")?.pending).toBeFalsy();
    room.close();
  });

  it("retains neither a set nor a cursor deletion as a restore receipt", async () => {
    vi.useFakeTimers();
    const p = refusingPortal();
    const { room, write, open } = await setup(p);
    const old = p.portal.backup();
    const seq = await write(change, yes);
    expect(seq).toBe(2);
    await write({ op: "del", id: "frame", ifSeq: seq }, yes);
    expect(p.portal.opsPosted().map((o) => [o.op, o.ifSeq, "base" in o])).toEqual([["set", 1, false], ["del", 2, false]]);
    await vi.advanceTimersByTimeAsync(1000);
    room.close();
    p.portal.restore(old);
    const next = await open();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(next.get("frame")?.value.title).toBe("Original");
    expect(p.posts).toHaveLength(2);
    next.close();
  });

  it("rejects stale revisions, even if the other writer only changed an unrelated field", async () => {
    const p = refusingPortal();
    const { room, write } = await setup(p);
    p.portal.set("frame", { title: "Original", x: 77 });
    await expect(write(change, yes)).rejects.toMatchObject({ code: "conflict" });
    expect(room.get("frame")?.value).toEqual({ title: "Original", x: 77 });
    expect(p.posts).toHaveLength(1);
    room.close();
  });

  it("does not silently fall back to ordinary writes for an unavailable driver", async () => {
    const p = refusingPortal();
    const h = fakeCollabHost(teamScope("member"), { request: p.request });
    const room = await createCollabRoom<Card>(h.host, "board", { scope: "personal", presenceMs: 0 });
    const initial = await room.update("frame", { title: "Private" });
    if (!room.writeNow) throw new Error("Missing online write");
    await expect(room.writeNow({ ...change, ifSeq: initial.seq }, yes)).rejects.toThrow();
    expect(room.get("frame")?.value.title).toBe("Private");
    expect(p.posts).toHaveLength(0);
    room.close();
  });
});
