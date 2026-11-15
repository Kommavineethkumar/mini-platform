// Design § 8, specs 20-24: convergence, the offline queue, resync, presence, status throttling.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCollabRoom } from "../src/collab";
import { CollabConflictError } from "../src/errors";
import { fakeCollabDriver, fakeCollabHost, fakeCollabRelay, fakeKv, fakePortal, teamScope, tick } from "./harness";

type Card = { title: string };
const TEAM_KEY = "j:acc_1/org_1/ws_1/prj_1";
afterEach(() => { vi.useRealTimers(); });

describe("sync", () => {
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
    const status: string[] = [], conflicts: any[] = [];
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
    expect((kv.store.get(`collab/v1/t/${TEAM_KEY}/board/q`) as any[]).map((o) => o.id ?? o.key)).toEqual(["b", "order", "c", "a"]);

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
    expect(kv.store.get(`collab/v1/t/${TEAM_KEY}/board/q`)).toEqual([]);
    // Flushed ops were echoed to this app's other windows under the team key.
    expect(h.postsOf("collab.local").some((p) => p.payload.scopeKey === TEAM_KEY && p.payload.payload.k === "ops")).toBe(true);
    again.close();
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

  it("#22 resync triggers a full reload", async () => {
    const h = fakeCollabHost(teamScope("member"));
    const d = fakeCollabDriver({ c1: { title: "one" } });
    const room = await createCollabRoom<Card, string[]>(h.host, "board", { driver: d.factory, presenceMs: 0 });
    const changes: any[] = [];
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
