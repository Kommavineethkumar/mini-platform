// Restore and resend (docs/PORTAL_API.md): a team room keeps its own acknowledged writes for a bounded window and,
// when the host says the portal was restored, sends again the ones the restored portal no longer holds.
import { describe, expect, it, vi } from "vitest";
import { RESEND_WINDOW, createCollabRoom, missingWrites, retainSent, type SentWrite } from "../src/collab";
import { MiniApiError } from "../src/errors";
import { fakeCollabHost, fakeKv, fakePortal, personalScope, teamScope, tick } from "./harness";

type Card = { title: string };
const set = (id: string, title: string, at: number, kept = at): SentWrite => ({ op: { op: "set", id, value: { title } }, at, kept });

describe("retention window", () => {
  it("keeps the latest write per key, drops what is older than the window, and caps the count", () => {
    const now = 10 * 86_400_000;
    let list = retainSent([], [set("a", "1", now - 1), set("b", "1", now - 1)], now);
    list = retainSent(list, [set("a", "2", now)], now);
    expect(list.map((s) => [s.op.op === "set" && s.op.id, (s.op as any).value.title])).toEqual([["b", "1"], ["a", "2"]]);

    const old = retainSent([set("x", "old", 5, now - RESEND_WINDOW.maxAgeMs - 1)], [set("y", "new", now)], now);
    expect(old.map((s) => (s.op as any).id)).toEqual(["y"]);

    const many = retainSent([], Array.from({ length: 5 }, (_, i) => set(`k${i}`, "v", now)), now, { maxWrites: 3, maxAgeMs: 1e12 });
    expect(many.map((s) => (s.op as any).id)).toEqual(["k2", "k3", "k4"]);
  });
});

describe("missingWrites", () => {
  it("never restores a previous board's receipts into a new board at the same path", () => {
    const old = { ...set("private", "old board", 100), roomGeneration: "previous" };
    const current = { ...set("lost", "current board", 100), roomGeneration: "current" };
    expect(missingWrites([old, current], { roomGeneration: "current", entries: {} }).map(o => o.op === "set" && o.id)).toEqual(["lost"]);
  });

  it("re-sends only what the restored rows predate, compare-and-set against them", () => {
    const sent: SentWrite[] = [
      set("kept", "mine", 100), // the backup has it (same `at`)
      set("newer", "mine", 100), // someone wrote over it since: theirs stays
      set("lost", "mine", 200), // restored row is older: send again on it
      set("gone", "mine", 200), // the backup predates the entry: create it
      { op: { op: "del", id: "deleted" }, at: 200, kept: 0 }, // a delete the backup predates
      { op: { op: "del", id: "never" }, at: 200, kept: 0 }, // deleted and absent: nothing to do
      { op: { op: "arr", key: "order", value: ["lost"] }, at: 200, kept: 0 },
      set("legacy", "mine", 200), // a row without `at` (older portal): left alone
    ];
    const doc = {
      entries: {
        kept: { value: { title: "mine" }, seq: 1, at: 100 }, newer: { value: { title: "theirs" }, seq: 2, at: 150 },
        lost: { value: { title: "before" }, seq: 3, at: 50 }, deleted: { value: { title: "x" }, seq: 4, at: 50 },
        legacy: { value: { title: "?" }, seq: 5 },
      },
      arrangement: { order: { value: [], seq: 6, at: 50 } },
    };
    expect(missingWrites(sent, doc)).toEqual([
      { op: "set", id: "lost", value: { title: "mine" }, ifSeq: 3 },
      { op: "set", id: "gone", value: { title: "mine" }, ifSeq: 0 },
      { op: "del", id: "deleted", ifSeq: 4 },
      { op: "arr", key: "order", value: ["lost"], ifSeq: 6 },
    ]);
  });
});

describe("resend after a restore", () => {
  it("does not resurrect acknowledged writes after an observed room deletion", async () => {
    const kv = fakeKv(teamScope("member").workspaceId);
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("card", { title: "discarded" });
    const hasReceipts = () => [...kv.store.keys()].some((k) => k.endsWith("/sent"));
    await vi.waitFor(() => expect(hasReceipts()).toBe(true));
    portal.drop();
    h.hostEmit("portal.collab.ops", { room: "board", scopeKey: teamScope("member").key, data: { deleted: true, head: 0 } });
    await vi.waitFor(() => expect(room.get("card")).toBeUndefined());
    await vi.waitFor(() => expect(hasReceipts()).toBe(false));
    const gets = portal.gets();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.gets()).toBeGreaterThan(gets));
    await tick();
    expect(portal.opsPosted()).toHaveLength(1);
    expect(portal.entries.card).toBeUndefined();
    room.close();
    const reopened = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const before = portal.gets();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.gets()).toBeGreaterThan(before));
    expect(portal.opsPosted()).toHaveLength(1);
    reopened.close();
  });

  it("cancels a restore if deletion arrives during its read", async () => {
    const portal = fakePortal();
    let deleting = false;
    const h = fakeCollabHost(teamScope("member"), { request: async (method, path, body) => {
      if (deleting && method === "GET") {
        deleting = false;
        portal.drop();
        h.hostEmit("portal.collab.ops", { room: "board", scopeKey: teamScope("member").key, data: { deleted: true, head: 0 } });
      }
      return portal.request(method, path, body);
    } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("card", { title: "discarded" });
    await tick();
    deleting = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(deleting).toBe(false));
    await tick();
    expect(portal.opsPosted()).toHaveLength(1);
    expect(portal.entries.card).toBeUndefined();
    room.close();
  });

  it("brings a post-backup write back exactly once, ignores a plain resync, and never re-sends twice", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("before", { title: "in the backup" });
    const backup = portal.backup();
    await room.update("after", { title: "made after the backup" });
    await tick();

    // A plain resync (a restart: nothing lost) sends nothing.
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.gets()).toBeGreaterThanOrEqual(2));
    await tick();
    expect(portal.opsPosted().filter((o) => o.id === "after")).toHaveLength(1);

    portal.restore(backup);
    expect(portal.entries.after).toBeUndefined();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.entries.after?.value).toEqual({ title: "made after the backup" }));
    expect(portal.opsPosted().filter((o) => o.id === "after")).toHaveLength(2);
    expect(portal.opsPosted().filter((o) => o.id === "before")).toHaveLength(1);
    await vi.waitFor(() => expect(room.get("after")?.value).toEqual({ title: "made after the backup" }));

    // Repeating the signal is safe: the portal holds it now.
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await tick(); await tick();
    expect(portal.opsPosted().filter((o) => o.id === "after")).toHaveLength(2);
    room.close();
  });

  it("re-sends a kept write when the room was closed while the restore signal went out, and opens after it", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("before", { title: "in the backup" });
    const backup = portal.backup();
    await first.update("after", { title: "made after the backup" });
    await tick();
    first.close();

    // The app is closed: the host's `portal.resync` (a live event, no backlog) reaches no room.
    portal.restore(backup);
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await tick();
    expect(portal.entries.after).toBeUndefined();

    // The person opens the app again on the same host (same kv, so the kept write is still there).
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(portal.entries.after?.value).toEqual({ title: "made after the backup" }));
    again.close();
  });

  it("still re-sends a lost write when the first re-send after a restore fails for a non-offline reason", async () => {
    const portal = fakePortal();
    let failGets = 0;
    const h = fakeCollabHost(teamScope("member"), {
      request: (m, path, body) => {
        if (m === "GET" && failGets > 0) { failGets--; return Promise.reject(new MiniApiError("internal", "The portal had a problem.", 500)); }
        return portal.request(m, path, body);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const backup = portal.backup();
    await room.update("lost", { title: "made after the backup" });
    await tick();
    portal.restore(backup);
    expect(portal.entries.lost).toBeUndefined();

    // The restored portal is up but answers its first read with a 500: the room is still online, nothing went to the queue.
    failGets = 1;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(failGets).toBe(0));
    // No user action, no further signal: the write comes back on its own.
    await vi.waitFor(() => expect(portal.entries.lost?.value).toEqual({ title: "made after the backup" }), { timeout: 3000 });
    expect(portal.opsPosted().filter((o) => o.id === "lost")).toHaveLength(2);
    room.close();
  });

  it("surfaces a conflict instead of overwriting a write someone made on the restored portal", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: (m, path, body) => portal.request(m, path, body) });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    const backup = portal.backup();
    await room.update("c1", { title: "mine" });
    portal.restore(backup);
    portal.set("c1", { title: "theirs, on the restored portal" });
    // Their write is newer than mine by the portal's clock: it holds, nothing is sent.
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(room.get("c1")?.value).toEqual({ title: "theirs, on the restored portal" }));
    expect(portal.opsPosted().filter((o) => o.id === "c1")).toHaveLength(1);

    // A row restored older than mine but changed between the read and the re-send: a conflict, theirs kept.
    await room.update("c2", { title: "mine" });
    const b2 = portal.backup();
    delete b2.entries.c2;
    portal.restore(b2);
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    const real = portal.request;
    portal.request = async (method, path, body) => {
      const r = await real(method, path, body);
      if (method === "GET") portal.set("c2", { title: "raced in" });
      return r;
    };
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(conflicts).toHaveLength(1));
    expect(conflicts[0]).toMatchObject({ id: "c2", mine: { title: "mine" } });
    expect(portal.entries.c2.value).toEqual({ title: "raced in" });
    // Theirs holds, and mine is not lost: it stays on this device as not sent until the person decides.
    expect(room.unsent()).toEqual([expect.objectContaining({ id: "c2", value: { title: "mine" }, code: "conflict" })]);
    room.close();
  });

  it("keeps nothing for a personal room, so nothing private is ever re-sent", async () => {
    const kv = fakeKv();
    const h = fakeCollabHost(personalScope(), { kv, request: async () => { throw new Error("a personal room never calls the portal"); } });
    const room = await createCollabRoom<Card, string[]>(h.host, "notes", { presenceMs: 0 });
    await room.update("p1", { title: "private" });
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await tick();
    expect(h.requests).toHaveLength(0);
    expect([...kv.store.keys()].some((k) => k.endsWith("/sent"))).toBe(false);
    room.close();
  });
});

// Opening a room never re-sends by itself. Kept writes go out again only on the host's restore signal: the room cannot
// tell a room that was deleted on purpose from one restored to a backup, so a re-send on open would bring deleted rooms back.
describe("opening a room re-sends nothing", () => {
  const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

  it("does not bring back a room that was deleted while it was closed", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("card", { title: "mine" });
    await vi.waitFor(() => expect(portal.entries.card).toBeDefined());
    first.close();
    portal.drop(); // the room is deleted: the portal holds no rows for it, tombstones included
    const posted = portal.opsPosted().length;

    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    expect(portal.opsPosted()).toHaveLength(posted);
    expect(portal.entries.card).toBeUndefined();
    again.close();
  });

  it("sends nothing on an ordinary open when nothing was deleted or restored", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("card", { title: "mine" });
    await vi.waitFor(() => expect(portal.entries.card).toBeDefined());
    first.close();
    const posted = portal.opsPosted().length;
    const gets = portal.calls.filter((c) => c.method === "GET").length;

    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    expect(portal.opsPosted()).toHaveLength(posted);
    // One read for the open itself, none for a kept-writes check.
    expect(portal.calls.filter((c) => c.method === "GET")).toHaveLength(gets + 1);
    again.close();
  });

  it("does not bring back a row another member deleted, on open or on a restore signal", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("card", { title: "mine" });
    await vi.waitFor(() => expect(portal.entries.card).toBeDefined());
    first.close();
    // Another member deletes the row while this one is away: a tombstone written after this member's write.
    portal.entries.card = { tomb: true, seq: ++portal.head, by: "usr_other", at: ++portal.clock };
    const posted = portal.opsPosted().length;

    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(portal.opsPosted()).toHaveLength(posted);
    expect(portal.entries.card.tomb).toBe(true);
    again.close();
  });

  it("on the first open after the update (no remembered value) re-sends nothing and records it; a later restore re-sends", async () => {
    const kv = fakeKv(teamScope("member").workspaceId);
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("before", { title: "in the backup" });
    const backup = portal.backup();
    await first.update("after", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.after).toBeDefined());
    first.close();
    // A profile from before the update: kept writes, but no remembered value.
    for (const k of [...kv.store.keys()]) if (k.endsWith("/epoch")) kv.store.delete(k);
    expect([...kv.store.keys()].some((k) => k.endsWith("/sent"))).toBe(true);
    portal.drop();
    const posted = portal.opsPosted().length;

    const second = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    expect(portal.opsPosted()).toHaveLength(posted);
    expect(portal.entries.after).toBeUndefined();
    await vi.waitFor(() => expect([...kv.store.keys()].some((k) => k.endsWith("/epoch"))).toBe(true));
    second.close();

    // Now a genuine restore while the app is closed: the next open sees a new value and re-sends the kept writes.
    portal.restore(backup);
    const third = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(portal.entries.after?.value).toEqual({ title: "made after the backup" }));
    third.close();
  });

  it("re-sends a kept write on the live restore signal when the room remembers no epoch (a host that never saw the old one)", async () => {
    // The failing rollout-rehearsal runs: the host's event feed never reached the pre-restore portal, so it had no epoch
    // to hand the room, and the restored portal's epoch is the first it sees. The live signal must re-send anyway.
    const portal = fakePortal();
    let hostKnowsEpoch = false;
    const request = async (method: string, path: string, body?: unknown) => {
      const r = await portal.request(method, path, body);
      if (!hostKnowsEpoch && r && typeof r === "object") delete (r as Record<string, unknown>).restoreEpoch;
      return r;
    };
    const kv = fakeKv(teamScope("member").workspaceId);
    const h = fakeCollabHost(teamScope("member"), { kv, request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("before", { title: "in the backup" });
    const backup = portal.backup();
    await room.update("after", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.after).toBeDefined());
    await settle();
    expect([...kv.store.keys()].some((k) => k.endsWith("/epoch"))).toBe(false);

    portal.restore(backup);
    hostKnowsEpoch = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.entries.after?.value).toEqual({ title: "made after the backup" }));
    // The epoch it is now synced under is remembered, so the next open does not run the re-send again.
    await vi.waitFor(() => expect([...kv.store.keys()].some((k) => k.endsWith("/epoch"))).toBe(true));
    room.close();
  });
});

// A re-send cut short must not count as done: the room remembers the epoch it is synced under only once every missing
// write was answered, so the next open (or the next retry) sends what is left. More than one request's worth of lost
// writes (opsPerRequest = 50), so a cut after the first part leaves some behind.
describe("a re-send cut short", () => {
  const settle = async () => { for (let i = 0; i < 40; i++) await tick(); };
  type Room = Awaited<ReturnType<typeof createCollabRoom<Card, string[]>>>;
  const N = 60;
  const lostBack = (portal: ReturnType<typeof fakePortal>) => Object.keys(portal.entries).filter((k) => /^k\d+$/.test(k)).length;
  const epochOf = (kv: ReturnType<typeof fakeKv>) => [...kv.store.entries()].find(([k]) => k.endsWith("/epoch"))?.[1];

  /** A room with N writes after the backup, then the portal restored to the backup. `hook` sees every request after the restore. */
  async function restoredRoom(hook: (method: string, path: string, room: Room, h: ReturnType<typeof fakeCollabHost>) => Promise<void> | void) {
    const portal = fakePortal();
    const kv = fakeKv(teamScope("member").workspaceId);
    let restored = false;
    let room: Room | null = null;
    const h: ReturnType<typeof fakeCollabHost> = fakeCollabHost(teamScope("member"), {
      kv,
      request: async (method: string, path: string, body?: unknown) => {
        if (restored && room) await hook(method, path, room, h);
        return portal.request(method, path, body);
      },
    });
    room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    await room.update("before", { title: "in the backup" });
    await settle();
    const backup = portal.backup();
    for (let i = 0; i < N; i++) await room.update(`k${i}`, { title: `after ${i}` });
    await vi.waitFor(() => expect(portal.entries[`k${N - 1}`]).toBeDefined());
    await settle();
    portal.restore(backup);
    restored = true;
    return { portal, kv, h, room, restoreAt: portal.opsPosted().length };
  }
  const reopen = async (h: ReturnType<typeof fakeCollabHost>) => {
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    again.close();
  };

  it("brings every write back on the next open when the room closes during the first send", async () => {
    let cut = false;
    const { portal, h } = await restoredRoom((method, _p, room) => { if (method === "POST" && !cut) { cut = true; room.close(); } });
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(cut).toBe(true);
    expect(lostBack(portal)).toBe(50); // the part in flight was answered; the rest was not sent
    await reopen(h);
    expect(lostBack(portal)).toBe(N);
  });

  it("brings every write back on the next open when the room closes after the read, before the first send", async () => {
    let cut = false;
    const { portal, h } = await restoredRoom((method, path, room) => {
      if (method === "GET" && !path.includes("since") && !cut) { cut = true; queueMicrotask(() => room.close()); }
    });
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(cut).toBe(true);
    expect(lostBack(portal)).toBe(0);
    await reopen(h);
    expect(lostBack(portal)).toBe(N);
  });

  it("records the epoch after a finished re-send, and a further open sends nothing", async () => {
    const { portal, kv, h, room, restoreAt } = await restoredRoom(() => {});
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(lostBack(portal)).toBe(N));
    await settle();
    expect(epochOf(kv)).toBe(portal.epoch);
    room.close();
    const posted = portal.opsPosted().length;
    expect(posted - restoreAt).toBe(N);
    await reopen(h);
    expect(portal.opsPosted()).toHaveLength(posted);
  });

  it("brings every write back after the app quits mid re-send, even on a host that never learned the old epoch", async () => {
    // The app quitting: the in-flight send never answers and nothing after it runs. The room remembered no epoch
    // (a host with no epoch before the restore), so only the mark written before the first send tells the next open.
    let quit = false;
    const { portal, kv, h } = await restoredRoom(async (method) => {
      if (method === "POST" && !quit) { quit = true; await new Promise(() => {}); }
    });
    for (const k of [...kv.store.keys()]) if (k.endsWith("/epoch")) kv.store.delete(k);
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(quit).toBe(true);
    expect(lostBack(portal)).toBe(0);
    // A new app on the same profile: same kv, same portal.
    const next = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const again = await createCollabRoom<Card, string[]>(next.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(lostBack(portal)).toBe(N));
    again.close();
  });

  it("finishes the re-send when the host comes back after going offline mid re-send", async () => {
    let posts = 0;
    const { portal, kv, h, room } = await restoredRoom((method) => {
      if (method === "POST" && ++posts === 2) throw new MiniApiError("network_error", "The portal cannot be reached.");
    });
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(lostBack(portal)).toBe(50);
    expect(epochOf(kv)).not.toBe(portal.epoch); // not done yet: not recorded
    // Back: the app comes to the front (hidden, then shown), so the room syncs at once instead of after its back-off.
    h.setVisible(false);
    h.setVisible(true);
    await vi.waitFor(() => expect(lostBack(portal)).toBe(N));
    await vi.waitFor(() => expect(epochOf(kv)).toBe(portal.epoch));
    room.close();
  });

  it("runs one re-send at a time when a second restore signal arrives during one, and sends each write once", async () => {
    let again = false;
    const { portal, kv, h, room, restoreAt } = await restoredRoom((method) => {
      if (method === "POST" && !again) { again = true; h.hostEmit("portal.resync", { orgId: "org_1", restored: true }); }
    });
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(lostBack(portal)).toBe(N));
    await settle();
    expect(again).toBe(true);
    expect(portal.opsPosted().length - restoreAt).toBe(N);
    expect(conflicts).toHaveLength(0);
    expect(epochOf(kv)).toBe(portal.epoch);
    room.close();
  });
});

describe("the unfinished re-send mark and refused re-sends", () => {
  const settle = async () => { for (let i = 0; i < 40; i++) await tick(); };
  /** The unfinished mark: its own key. An epoch of 0 (how round 4 stored it) counts too, so a fake epoch fails these tests. */
  const owedOf = (kv: ReturnType<typeof fakeKv>) => [...kv.store.entries()].some(([k, v]) => k.endsWith("/resend-owed") || (k.endsWith("/epoch") && v === 0));
  /** A member's room on `portal`; `hideEpoch()` makes the host leave `restoreEpoch` out of reads (a host that has seen no epoch). */
  function member(portal: ReturnType<typeof fakePortal>, kv = fakeKv(teamScope("member").workspaceId), opts: { hideEpoch?: () => boolean; refuse?: () => boolean; status?: number } = {}) {
    const request = async (method: string, path: string, body?: unknown) => {
      if (method === "POST" && opts.refuse?.()) {
        if (opts.status === 409) throw new MiniApiError("conflict", "The room changed.", 409);
        throw new MiniApiError("forbidden", "No write access.", 403);
      }
      const r = await portal.request(method, path, body);
      if (opts.hideEpoch?.() && method === "GET" && r && typeof r === "object") delete (r as Record<string, unknown>).restoreEpoch;
      return r;
    };
    return { kv, h: fakeCollabHost(teamScope("member"), { kv, request }) };
  }

  it("does not bring back a room deleted after a false restore signal that found nothing missing on a host with no epoch", async () => {
    const portal = fakePortal();
    let hidden = false;
    const { kv, h } = member(portal, undefined, { hideEpoch: () => hidden });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("mine", { title: "kept" });
    await vi.waitFor(() => expect(portal.entries.mine).toBeDefined());
    await settle();
    hidden = true; // the host has no epoch at the signal (a first sign-in: nothing was lost), and learns one later
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    room.close();
    hidden = false;
    portal.drop(); // the owner deletes the room
    const posted = portal.opsPosted().length;
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    again.close();
    expect(owedOf(kv)).toBe(false);
    expect(portal.opsPosted()).toHaveLength(posted);
    expect(portal.entries.mine).toBeUndefined();
  });

  it("leaves no unfinished mark when a signal finds nothing missing, with and without a host epoch", async () => {
    for (const hidden of [false, true]) {
      const portal = fakePortal();
      const { kv, h } = member(portal, undefined, { hideEpoch: () => hidden });
      const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
      await room.update("mine", { title: "kept" });
      await vi.waitFor(() => expect(portal.entries.mine).toBeDefined());
      await settle();
      h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
      await settle();
      expect(owedOf(kv)).toBe(false);
      room.close();
    }
  });

  it("finishes a real restore on a host with no epoch, clears the mark, and a later ordinary open sends nothing", async () => {
    const portal = fakePortal();
    let hidden = true; // no epoch until after the re-send; the host learns one before the later open
    const { kv, h } = member(portal, undefined, { hideEpoch: () => hidden });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    await room.update("after", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.after).toBeDefined());
    await settle();
    portal.restore(backup);
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.entries.after?.value).toEqual({ title: "made after the backup" }));
    await settle();
    expect(owedOf(kv)).toBe(false);
    room.close();
    hidden = false;
    portal.drop(); // deleted later, on purpose
    const posted = portal.opsPosted().length;
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    again.close();
    expect(portal.opsPosted()).toHaveLength(posted);
    expect(portal.entries.after).toBeUndefined();
  });

  it("tries a permanently refused re-send once, sends the rest, finishes, and a reopen does not retry it", async () => {
    // A member whose write access went with the restore: the portal refuses the first part (403) and takes the second.
    const portal = fakePortal();
    let refuse = false, posts = 0, gets = 0;
    const { kv, h } = member(portal, undefined, {
      refuse: () => { if (!refuse) return false; posts++; return posts === 1; },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    for (let i = 0; i < 60; i++) await room.update(`k${i}`, { title: `after ${i}` });
    await vi.waitFor(() => expect(portal.entries.k59).toBeDefined());
    await settle();
    portal.restore(backup);
    const getsAt = portal.calls.filter((c) => c.method === "GET").length;
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicts: unknown[] = [];
    room.subscribe("conflict", (e) => conflicts.push(e));
    refuse = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await new Promise((r) => setTimeout(r, 200));
    gets = portal.calls.filter((c) => c.method === "GET").length - getsAt;
    const errors = errs.mock.calls.length;
    errs.mockRestore();
    expect(posts).toBe(2); // one refused, one taken; before the fix this looped (1000 POSTs in 200 ms)
    expect(gets).toBeLessThanOrEqual(3); // the re-send's read and the reload after it
    expect(errors).toBe(1);
    expect(conflicts).toHaveLength(50); // each refused write reaches the app as a refused change
    expect(Object.keys(portal.entries).filter((k) => /^k\d+$/.test(k))).toHaveLength(10);
    expect(owedOf(kv)).toBe(false);
    room.close();
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await new Promise((r) => setTimeout(r, 100));
    again.close();
    expect(posts).toBe(2);
  });

  it("keeps a re-send the portal refuses with 409 as not sent, tells the app in words, and keeps it across a reopen", async () => {
    const portal = fakePortal();
    let refuse = false;
    const { kv, h } = member(portal, undefined, { refuse: () => refuse, status: 409 });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    await room.update("lost", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.lost).toBeDefined());
    await settle();
    portal.restore(backup);
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    const told: { writes: { id: string; value?: unknown; code: string }[]; message: string }[] = [];
    room.subscribe("unsent", (e) => told.push(e));
    refuse = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    errs.mockRestore();
    // Typed and user-visible: the edit itself, why it was refused, and a sentence the app can show as it is.
    expect(told[0].writes).toEqual([expect.objectContaining({ id: "lost", value: { title: "made after the backup" }, code: "conflict" })]);
    expect(told[0].message).toMatch(/1 change .*could not be saved/);
    expect(room.unsent()).toEqual(told[0].writes);
    expect(portal.entries.lost).toBeUndefined();
    expect(owedOf(kv)).toBe(false);
    room.close();
    // Never dropped: a reopen (the app restarted) still has it, and sends nothing on its own.
    refuse = false;
    const posted = portal.opsPosted().length;
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    expect(again.unsent()).toEqual([expect.objectContaining({ id: "lost", value: { title: "made after the backup" }, code: "conflict" })]);
    expect(portal.opsPosted()).toHaveLength(posted);
    // The person decides: send it again as an ordinary write, then let it go.
    await again.update("lost", again.unsent()[0].value as Card);
    await again.discardUnsent(["lost"]);
    expect(again.unsent()).toEqual([]);
    expect(portal.entries.lost).toBeDefined();
    again.close();
    const third = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(third.unsent()).toEqual([]);
    third.close();
  });

  it("discarding an entry write keeps an arrangement write with the same id, and the other way round (final review B-2)", async () => {
    const portal = fakePortal();
    const kv = fakeKv(teamScope("member").workspaceId);
    const { h } = member(portal, kv);
    const first = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await first.update("seed", { title: "so the room's keys exist" });
    await settle();
    first.close();
    const unsentKey = ([...kv.store.keys()].find((k) => k.endsWith("/sent")) ?? "").replace("collab/v1/t/", "collab/v1/u/").replace(/\/sent$/, "");
    const entry = { id: "x", op: "set", value: { title: "an entry" }, code: "conflict", at: 1 } as const;
    const arrangement = { id: "x", op: "arr", value: ["x"], code: "conflict", at: 2 } as const;
    kv.store.set(unsentKey, [entry, arrangement]);
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    await vi.waitFor(() => expect(room.unsent()).toHaveLength(2));
    // A plain id is an entry id, as before.
    await room.discardUnsent(["x"]);
    expect(room.unsent()).toEqual([arrangement]);
    // A write from `unsent()` is matched on what it is: an arrangement key does not take an entry with it.
    kv.store.set(unsentKey, [entry, arrangement]);
    room.close();
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    await vi.waitFor(() => expect(again.unsent()).toHaveLength(2));
    await again.discardUnsent(again.unsent().filter((w) => w.op === "arr"));
    expect(again.unsent()).toEqual([entry]);
    expect(kv.store.get(unsentKey)).toEqual([entry]);
    again.close();
  });

  it("merges a refusal that arrives while the room is loading with the unsent writes kept earlier, losing neither", async () => {
    const portal = fakePortal();
    let refuse = false, refusals = 0;
    const kv = fakeKv(teamScope("member").workspaceId);
    const { h } = member(portal, kv, { refuse: () => { if (refuse) refusals++; return refuse; }, status: 409 });
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    // Session 1: "new" is written after the backup. An earlier refusal left "old" in the saved unsent list.
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    await room.update("new", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.new).toBeDefined());
    await settle();
    room.close();
    const unsentKey = ([...kv.store.keys()].find((k) => k.endsWith("/sent")) ?? "").replace("collab/v1/t/", "collab/v1/u/").replace(/\/sent$/, "");
    kv.store.set(unsentKey, [{ id: "old", op: "set", value: { title: "kept earlier" }, code: "conflict", at: 1 }]);
    // Session 2: the saved unsent list is slow to read, and the refused re-send lands before it is read.
    portal.restore(backup);
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const get = kv.get;
    kv.get = async (key: string, ws?: string) => { if (key.startsWith("collab/v1/u/")) await held; return get(key, ws); };
    refuse = true;
    const gets = portal.calls.length, refusedBefore = refusals;
    const opening = createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    // The room's portal read is done; only the saved unsent list is still being read when "new" is refused.
    await vi.waitFor(() => expect(portal.calls.length).toBeGreaterThan(gets));
    await settle();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(refusals).toBeGreaterThan(refusedBefore));
    await settle();
    release();
    const again = await opening;
    await vi.waitFor(() => expect(again.unsent().map((w) => w.id).sort()).toEqual(["new", "old"]));
    await settle();
    errs.mockRestore();
    // Both are on the device, not only in memory.
    expect((kv.store.get(unsentKey) as { id: string }[]).map((w) => w.id).sort()).toEqual(["new", "old"]);
    again.close();
  });

  it("says when the unsent writes could not be stored on this device", async () => {
    const portal = fakePortal();
    let refuse = false;
    const kv = fakeKv(teamScope("member").workspaceId);
    const set = kv.set;
    kv.set = async (key: string, value: unknown, ws?: string) => {
      if (key.startsWith("collab/v1/u/")) throw new Error("disk full");
      return set(key, value, ws);
    };
    const { h } = member(portal, kv, { refuse: () => refuse, status: 409 });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    await room.update("lost", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.lost).toBeDefined());
    await settle();
    portal.restore(backup);
    const errs = vi.spyOn(console, "error").mockImplementation(() => {});
    const told: { writes: { id: string }[]; message: string; stored: boolean }[] = [];
    room.subscribe("unsent", (e) => told.push(e));
    refuse = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    errs.mockRestore();
    // Still in memory and still reported, but the app is told the copy on this device is not there.
    expect(told[0].writes.map((w) => w.id)).toEqual(["lost"]);
    expect(told[0].stored).toBe(false);
    expect(told[0].message).toMatch(/could not be stored on this device/);
    expect(owedOf(kv)).toBe(true);
    room.close();
    // A later open can still recover the draft after storage becomes writable.
    kv.set = set;
    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(owedOf(kv)).toBe(false));
    expect(again.unsent()).toEqual([expect.objectContaining({ id: "lost", code: "conflict" })]);
    again.close();
  });

  it("keeps a draft locally when the room was deleted after the app quit mid re-send", async () => {
    const portal = fakePortal();
    let quit = false;
    const kv = fakeKv(teamScope("member").workspaceId);
    const h = fakeCollabHost(teamScope("member"), {
      kv,
      request: async (method: string, path: string, body?: unknown) => {
        if (quit && method === "POST") return new Promise(() => {});
        return portal.request(method, path, body);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    const backup = portal.backup();
    await room.update("after", { title: "made after the backup" });
    await vi.waitFor(() => expect(portal.entries.after).toBeDefined());
    await settle();
    portal.restore(backup);
    quit = true; // the app quits with the re-send in flight
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(owedOf(kv)).toBe(true);
    portal.drop(); // the room is deleted before this member opens it again
    const posted = portal.opsPosted().length;
    const next = fakeCollabHost(teamScope("member"), { kv, request: portal.request });
    const again = await createCollabRoom<Card, string[]>(next.host, "board", { presenceMs: 0 });
    await vi.waitFor(() => expect(owedOf(kv)).toBe(false));
    expect(again.unsent()).toEqual([expect.objectContaining({ id: "after", value: { title: "made after the backup" }, code: "room_changed" })]);
    again.close();
    const third = await createCollabRoom<Card, string[]>(next.host, "board", { presenceMs: 0 });
    expect(third.unsent().map((w) => w.id)).toEqual(["after"]);
    await third.discardUnsent(["after"]);
    next.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    expect(third.unsent()).toEqual([]);
    expect(portal.entries).toEqual({});
    expect(portal.opsPosted()).toHaveLength(posted);
    third.close();
  });

  it("preserves a concurrent deletion and rearrangement between the restored GET and the replay", async () => {
    const portal = fakePortal();
    let race = false;
    const h = fakeCollabHost(teamScope("member"), {
      request: async (method, path, body) => {
        if (race && method === "POST" && path.includes("/ops")) {
          race = false;
          await portal.request(method, path, { ops: [
            { op: "set", id: "card", value: { title: "other" } },
            { op: "del", id: "card" },
            { op: "arr", key: "order", value: ["other"] },
          ] });
        }
        return portal.request(method, path, body);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.arrange({ order: ["first"] });
    const backup = portal.backup();
    await room.update("card", { title: "mine" });
    await room.arrange({ order: ["card"] });
    await settle();
    portal.restore(backup);
    race = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.opsPosted().at(-1)?.op).toBe("restore"));
    expect(portal.entries.card.tomb).toBe(true);
    expect(portal.arrangement.order.value).toEqual(["other"]);
    await vi.waitFor(() => expect(room.unsent()).toHaveLength(2));
    await settle();
    room.close();

    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    expect(again.unsent()).toEqual([
      expect.objectContaining({ id: "card", value: { title: "mine" }, code: "conflict" }),
      expect.objectContaining({ id: "order", value: ["card"], code: "conflict" }),
    ]);
    again.close();
  });

  it("can still recover writes over the exact tombstones that were in the backup", async () => {
    const portal = fakePortal();
    const h = fakeCollabHost(teamScope("member"), { request: portal.request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.remove("card");
    await room.arrange({ order: null });
    const backup = portal.backup();
    await room.update("card", { title: "mine" });
    await room.arrange({ order: ["card"] });
    await settle();
    portal.restore(backup);
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.arrangement.order.value).toEqual(["card"]));
    expect(portal.entries.card.value).toEqual({ title: "mine" });
    expect(portal.opsPosted().slice(-2)).toMatchObject([
      { op: "restore", restoreOp: "set", ifSeq: backup.entries.card.seq },
      { op: "restore", restoreOp: "arr", ifSeq: backup.arrangement.order.seq },
    ]);
    expect(room.unsent()).toEqual([]);
    room.close();
  });

  it("checks the room generation again at apply time if a manager deletes and replaces it after GET", async () => {
    const portal = fakePortal();
    const backup = portal.backup();
    let replace = false;
    const h = fakeCollabHost(teamScope("member"), {
      request: async (method: string, path: string, body?: unknown) => {
        if (replace && method === "POST") {
          replace = false;
          portal.drop();
          portal.set("new", { title: "fresh room" });
        }
        return portal.request(method, path, body);
      },
    });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("old", { title: "previous room" });
    await settle();
    portal.restore(backup);
    replace = true;
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(room.unsent()).toEqual([expect.objectContaining({ id: "old", code: "room_changed" })]));
    expect(portal.opsPosted().at(-1)).toMatchObject({ op: "restore", restoreOp: "set", roomGeneration: backup.roomGeneration, ifSeq: 0 });
    expect(Object.keys(portal.entries)).toEqual(["new"]);
    room.close();
  });

  it("recovers writes made in the replacement room without replaying the deleted room's receipts", async () => {
    const portal = fakePortal();
    const { h, kv } = member(portal);
    const old = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await old.update("old", { title: "previous room" });
    await settle();
    old.close();
    portal.drop();
    const backup = portal.backup();
    const current = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await current.update("new", { title: "current room" });
    await settle();
    portal.restore(backup);
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await vi.waitFor(() => expect(portal.entries.new?.value).toEqual({ title: "current room" }));
    expect(portal.entries.old).toBeUndefined();
    expect(current.unsent()).toEqual([expect.objectContaining({ id: "old", code: "room_changed" })]);
    expect(owedOf(kv)).toBe(false);
    current.close();
  });

  it("keeps unverifiable writes on the device when the receipt or the restored portal predates generations", async () => {
    for (const legacy of ["POST", "GET"]) {
      const portal = fakePortal();
      const backup = portal.backup();
      const h = fakeCollabHost(teamScope("member"), {
        request: async (method: string, path: string, body?: unknown) => {
          const result = await portal.request(method, path, body);
          if (method === legacy) delete (result as Record<string, unknown>).roomGeneration;
          return result;
        },
      });
      const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
      await room.update("old", { title: "legacy" });
      await settle();
      portal.restore(backup);
      h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
      await vi.waitFor(() => expect(room.unsent()).toEqual([expect.objectContaining({ id: "old", code: "room_unverified" })]));
      expect(portal.opsPosted()).toHaveLength(1);
      expect(portal.entries).toEqual({});
      room.close();
    }
  });

  it("clears a left-over mark when the open finds nothing missing, so a room deleted later stays deleted", async () => {
    // A re-send cut short after its writes had already landed: the mark stays, but the portal holds every kept write.
    // A mark that is never cleared makes every open re-send again; the GET cap stops that loop so the test fails instead of hanging.
    const portal = fakePortal();
    const kv = fakeKv(teamScope("member").workspaceId);
    let gets = 0;
    const request = (method: string, path: string, body?: unknown) =>
      method === "GET" && ++gets > 30 ? new Promise<never>(() => {}) : portal.request(method, path, body);
    const h = fakeCollabHost(teamScope("member"), { kv, request });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("mine", { title: "kept" });
    await vi.waitFor(() => expect(portal.entries.mine).toBeDefined());
    await settle();
    room.close();
    const sentKey = [...kv.store.keys()].find((k) => k.endsWith("/sent"));
    expect(sentKey).toBeDefined();
    kv.store.set(String(sentKey).replace(/\/sent$/, "/resend-owed"), true);
    const posted = portal.opsPosted().length;

    const again = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    again.close();
    expect(owedOf(kv)).toBe(false);
    expect(portal.opsPosted()).toHaveLength(posted);

    portal.drop(); // deleted, no epoch change
    const third = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await settle();
    third.close();
    expect(gets).toBeLessThanOrEqual(30);
    expect(Object.keys(portal.entries)).toHaveLength(0);
    expect(portal.opsPosted()).toHaveLength(posted);
  });

  it("never writes the mark when the re-send's read finds every kept write present", async () => {
    const portal = fakePortal();
    const { kv, h } = member(portal);
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { presenceMs: 0 });
    await room.update("mine", { title: "kept" });
    await vi.waitFor(() => expect(portal.entries.mine).toBeDefined());
    await settle();
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    await settle();
    room.close();
    expect(kv.calls.some((c) => c.op === "set" && c.key.endsWith("/resend-owed"))).toBe(false);
  });
});
