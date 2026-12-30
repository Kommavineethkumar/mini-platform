// Records an app made in Builder shares with a workspace (docs/design/builder-team-data.md): off until someone turns it on,
// each person chooses, roles, offline, conflicts, someone removed, and turning it off again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRole, CollabScope } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { openTeamRecords, type RecordRow, type RecordStore, type RecordValue, type TeamRecords } from "../src/teamRecords";
import type { TeamReads } from "../src/teamJoin";
import { levelOf, readRoles } from "../src/teamRoles";
import { pageStore, readsOf, type PageStore } from "../src/teamRecordsPage";
import { fakeCollabHost, fakeKv, fakePortal, personalScope, teamScope, tick } from "./harness";

const KEY = "k3y9";

/** A private store as mini.table keeps it on one device. */
function privateStores(seed: Record<string, RecordRow[]> = {}) {
  const data = new Map(Object.entries(seed).map(([t, rows]) => [t, new Map(rows.map((r) => [r.id, r.value]))]));
  const of = (t: string) => { const m = data.get(t) ?? new Map(); data.set(t, m); return m; };
  const store = (t: string): RecordStore => ({
    load: async () => [...of(t)].map(([id, value]) => ({ id, value })),
    set: async (id, value) => { if (!self.broken) of(t).set(id, value); },
    remove: async (id) => { of(t).delete(id); },
    subscribe: () => () => {},
    readOnly: false,
  });
  const self = { broken: false, store, rows: (t: string) => [...of(t)].map(([id, value]) => ({ id, value })) };
  return self;
}

/** One Portal with a room per path, and people on their own devices. */
function office() {
  const rooms = new Map<string, ReturnType<typeof fakePortal>>();
  const people: { host: ReturnType<typeof fakeCollabHost>; id: string }[] = [];
  const state = { up: true, full: false, /** A Portal that knows levels, and who runs the workspace. */ levels: null as null | { runs: string[] }, /** A Portal that keeps what records were before. */ past: null as null | ((method: string, q: URLSearchParams, room: string) => unknown), wait: null as Promise<void> | null, /** One person hears later what is said of sharing than anything else. */ slowly: null as { who: string; until: Promise<void> } | null, removed: new Set<string>(), refuse: null as null | ((room: string, op: { op: string; id: string; value?: unknown }) => { code: string; current?: unknown } | null) };
  const roomOf = (path: string) => {
    const name = decodeURIComponent(path.split("?")[0]?.split("/")[6] ?? "");
    let r = rooms.get(name);
    if (!r) { r = fakePortal(); r.merges = true; rooms.set(name, r); }
    return { name, room: r };
  };
  function person(id: string, role: CollabRole = "member", o: { project?: boolean; mine?: Record<string, RecordRow[]>; kv?: ReturnType<typeof fakeKv> } = {}) {
    const scope: CollabScope = { ...teamScope(role, { project: o.project ?? false }), self: { id, name: id[0]?.toUpperCase() + id.slice(1) } };
    const kv = o.kv ?? fakeKv(scope.workspaceId);
    const sends: string[] = [];
    const host = fakeCollabHost(scope, {
      kv,
      async request(method, path, body) {
        if (state.removed.has(id)) throw new MiniApiError("not_found", "Workspace not found.", 404);
        if (state.wait) await state.wait;
        if (!state.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
        const { name, room } = roomOf(path);
        if (method === "POST" && path.includes("/ops")) sends.push(name);
        if (state.slowly?.who === id && method === "GET" && name === `${KEY}.sharing`) await state.slowly.until;
        if (state.full && method === "POST" && name.includes(".t-")) throw new MiniApiError("invalid_input", "This room is full (2000 entries, 4 MB).", 413, { entries: 2001, maxEntries: 2000 });
        if (state.past && /\/past\?/.test(path)) return state.past(method, new URL(`http://x${path}`).searchParams, name);
        room.reject = (op) => state.refuse?.(name, op) ?? null;
        if (method === "DELETE") { room.drop(); announce(name, { deleted: true, head: 0, roomGeneration: room.roomGeneration }); return { ok: true, deleted: true }; }
        room.who = id;
        // The Portal has one clock for all its rooms.
        room.clock = Math.max(...[...rooms.values()].map((r) => r.clock));
        if (state.levels) {
          const can = canOf(id), what = name.slice(KEY.length + 1), no = new MiniApiError("forbidden", "These records are not shared with you.", 403, { code: "collab_forbidden", can: "none" });
          if (can === "none" && what !== "sharing") throw no;
          const gate = room.reject;
          // The part of crates/mini-portal/src/service/collab_roles.rs that these tests need.
          room.reject = (op) => {
            const was = room.entries[op.id], own = op.op !== "arr" && (!was || was.tomb || (was.value.addedById ?? was.by) === id);
            const may = what === "sharing" ? op.id === `p-${id}` || can === "manage" || (!rooms.get(name)?.entries.roles && !rooms.get(name)?.entries.sharing?.value?.on) : can === "edit" || can === "manage" || (can === "add" && own);
            return may ? gate(op) : { code: "not_yours" };
          };
        }
        const res = await room.request(method, path, body);
        if ((state.levels || state.past) && method === "GET") Object.assign(res as object, { made: { can: state.levels ? canOf(id) : "manage", ...(state.past ? { past: true } : {}) } });
        if (path.includes("/presence")) for (const p of people) p.host.hostEmit("portal.collab.presence", { orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `dev.test.app/${name}` }, data: { peer: body } });
        if (method === "POST" && path.includes("/ops")) announce(name, { head: room.head, roomGeneration: room.roomGeneration, session: (body as { session?: string }).session });
        return res;
      },
    });
    const mine = privateStores(o.mine);
    people.push({ host, id });
    const open = async (tables = ["deals"], version?: string, reads?: TeamReads) => { const t = await openTeamRecords(host.host, { key: KEY, tables, mine: mine.store, ...(version ? { version } : {}), ...(reads ? { reads: () => reads } : {}) }); await t.checked; return t; };
    return { host, mine, kv, open, scope, sent: (room: string) => sends.filter((n) => n === `${KEY}.${room}`).length };
  }
  const canOf = (id: string) => {
    const said = rooms.get(`${KEY}.sharing`)?.entries ?? {}, roles = readRoles(said), sharer = said.sharing?.value?.by?.id;
    return state.levels?.runs.includes(id) || (!roles && sharer === id) ? "manage" : levelOf(roles, id);
  };
  const announce = (room: string, data: Record<string, unknown>) => {
    for (const p of people) if (!state.removed.has(p.id)) p.host.hostEmit("portal.collab.ops", {
      orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `dev.test.app/${room}` }, data,
    });
  };
  return { rooms, person, state, tell: (n: string, data: Record<string, unknown>) => announce(`${KEY}.${n}`, data), room: (n: string) => rooms.get(`${KEY}.${n}`) };
}

const rowsOf = async (t: TeamRecords, table = "deals") => (await t.store(table).load()).sort((a, b) => (a.id < b.id ? -1 : 1));
const settle = () => tick(30);

describe("the same person on another computer", () => {
  it("goes on with the shared records without being asked again, unless there are records of their own", async () => {
    const o = office(), sam = await o.person("sam").open();
    await sam.share({ copy: false });
    const first = await o.person("kim").open();
    expect(first.state()).toMatchObject({ using: "mine", undecided: true });
    await first.join();
    await sam.store("deals").set("a", { name: "Acme" });

    const second = await o.person("kim").open();
    expect(second.state()).toMatchObject({ using: "team", undecided: false });
    expect(await rowsOf(second)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);

    const own = await o.person("kim", "member", { mine: { deals: [{ id: "z", value: { name: "Only here" } }] } }).open();
    expect(own.state()).toMatchObject({ using: "mine", undecided: true });

    // Who went back to their own records is asked nothing here either, and is not taken along.
    second.close();
    own.close();
    await first.leave();
    await settle();
    expect((await o.person("kim").open()).state()).toMatchObject({ using: "mine", undecided: true });
  });
});

describe("off until someone turns it on", () => {
  it("in a personal workspace there is nothing to share and nothing is sent", async () => {
    const h = fakeCollabHost(personalScope());
    const mine = privateStores({ deals: [{ id: "a", value: { name: "Mine" } }] });
    const t = await openTeamRecords(h.host, { key: KEY, tables: ["deals"], mine: mine.store });
    await t.checked;
    expect(t.state()).toMatchObject({ available: false, using: "mine" });
    expect(await rowsOf(t)).toMatchObject([{ id: "a", value: { name: "Mine" } }]);
    expect(h.requests).toEqual([]);
    await expect(t.share({ copy: true })).rejects.toThrow(/team workspace/i);
  });

  it("in a team workspace records stay on this device until a person shares", async () => {
    const o = office(), sam = o.person("sam");
    const t = await sam.open();
    expect(t.state()).toMatchObject({ available: true, shared: false, using: "mine", undecided: false, canShare: true, workspace: "Design" });
    await t.store("deals").set("a", { name: "Private" });
    expect(sam.mine.rows("deals")).toMatchObject([{ id: "a", value: { name: "Private" } }]);
    expect(JSON.stringify([...o.rooms.values()].map((r) => r.entries))).not.toContain("Private");
  });

  it("sharing without my records starts empty; with them, everyone who joins sees them", async () => {
    const o = office(), sam = o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } });
    const t = await sam.open();
    await t.share({ copy: false });
    expect(t.state()).toMatchObject({ shared: true, using: "team", sharedBy: "Sam" });
    expect(await rowsOf(t)).toEqual([]);

    const o2 = office(), kim = o2.person("kim", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } });
    const k = await kim.open();
    await k.share({ copy: true });
    expect(k.state()).toMatchObject({ shared: true, using: "team" });
    expect(await rowsOf(k)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
    // The private copy is never taken away.
    expect(kim.mine.rows("deals")).toHaveLength(1);
    const lee = await o2.person("lee").open();
    await lee.join();
    expect(await rowsOf(lee)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
  });

  it("somebody who joins may bring their own along: only what is not there, and nobody else's is written over", async () => {
    const o = office(), sam = await o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } }).open();
    await sam.share({ copy: true });
    const kim = o.person("kim", "member", { mine: { deals: [{ id: "a", value: { name: "Kim's Acme" } }, { id: "k", value: { name: "Birch" } }] } }), k = await kim.open();
    await k.share({ copy: true }); await settle();
    expect(k.state()).toMatchObject({ using: "team", sharedBy: "Sam" });
    for (const t of [k, sam]) expect((await rowsOf(t)).map((r) => (r.value as { name: string }).name).sort()).toEqual(["Acme", "Birch"]);
    expect(kim.mine.rows("deals")).toHaveLength(2);
  });

  it("a viewer or guest cannot turn it on", async () => {
    for (const role of ["viewer", "guest"] as const) {
      const o = office(), t = await o.person("vi", role).open();
      expect(t.state().canShare).toBe(false);
      await expect(t.share({ copy: false })).rejects.toThrow();
      expect(o.room("sharing")?.opsPosted() ?? []).toEqual([]);
    }
  });

  it("sharing needs the Portal: offline it says so and changes nothing", async () => {
    const o = office(), sam = o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } });
    const t = await sam.open();
    o.state.up = false;
    await expect(t.share({ copy: true })).rejects.toThrow(/offline|connected/i);
    expect(t.state()).toMatchObject({ shared: false, using: "mine" });
    o.state.up = true;
    await settle();
    expect(o.room("sharing")?.entries.sharing).toBeUndefined();
    t.close();
  });

  it("if some of my records are refused, it says so, and they are still here", async () => {
    const o = office(), sam = o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }, { id: "b", value: { name: "Beta" } }] } });
    o.state.refuse = (room, op) => (room.endsWith("t-deals") && op.id === "b" && op.op === "set" ? { code: "collab_too_large" } : null);
    const t = await sam.open();
    await expect(t.share({ copy: true })).rejects.toThrow(/^Sharing is on, but not all of your records went along: /);
    expect(t.state()).toMatchObject({ shared: true, using: "team" });
    expect(sam.mine.rows("deals")).toHaveLength(2);
  });

  it("if the connection goes while sharing, no private record leaves, then or later", async () => {
    const mine = { deals: [{ id: "a", value: { name: "Private" } }] };
    const o = office(), sam = o.person("sam", "member", { mine }), s = await sam.open();
    // The Portal answers the look before sharing, and nothing after it.
    const ask = sam.host.host.request as NonNullable<typeof sam.host.host.request>;
    let posts = 0;
    sam.host.host.request = (async (method: string, path: string, body?: unknown) => { if (method === "POST") { posts++; o.state.up = false; } return ask(method, path, body); }) as typeof ask;
    await expect(s.share({ copy: true })).rejects.toThrow(/offline/i);
    expect(posts).toBe(1);
    expect(s.state()).toMatchObject({ shared: false, using: "mine" });
    o.state.up = true; sam.host.host.request = ask;
    const kim = await o.person("kim").open();
    await kim.share({ copy: false }); await settle();
    await s.join(); await settle();
    expect(await rowsOf(kim)).toEqual([]);
    expect(JSON.stringify([...o.rooms.values()].map((r) => r.entries))).not.toContain("Private");
  });

  it("if it goes after sharing is on, my records wait and arrive like any change", async () => {
    const o = office(), sam = o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } }), s = await sam.open();
    const ask = sam.host.host.request as NonNullable<typeof sam.host.host.request>;
    sam.host.host.request = (async (method: string, path: string, body?: unknown) => { const r = await ask(method, path, body); if (method === "POST" && path.includes(".sharing")) o.state.up = false; return r; }) as typeof ask;
    await s.share({ copy: true }).catch(() => {});
    sam.host.host.request = ask; o.state.up = true;
    sam.host.hostEmit("hello", {}); await settle();
    await expect.poll(async () => o.room("t-deals")?.entries.a?.value, { timeout: 3000 }).toEqual({ name: "Acme" });
  });
});

describe("the app open twice on one device", () => {
  it("one choice for both: leaving or joining in one is not undone by the other", async () => {
    const o = office(), kv = fakeKv("ws_1"), a = await o.person("sam", "member", { kv }).open(), b = await o.person("sam", "member", { kv }).open();
    const kim = await o.person("kim").open();
    await kim.share({ copy: false }); await settle();
    await a.join(); await settle();
    expect(b.state().using).toBe("team");
    await a.leave(); await settle();
    expect(b.state().using).toBe("mine");
    expect(kim.people().map((p) => p.name)).toEqual(["Kim"]);
    expect(await kv.get("team/v1/in-use")).toBeUndefined();
    await b.join(); await settle();
    expect(a.state().using).toBe("team");
    expect(await kv.get("team/v1/in-use")).toBeTruthy();
  });
});

describe("one change that waits for its answer", () => {
  it("settles once the Portal has it, and changes nothing when it cannot be reached, now or later", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open(), kim = await o.person("kim").open(), vi1 = await o.person("vi", "viewer").open();
    await s.share({ copy: false }); await settle(); await kim.join(); await vi1.join();
    await s.now("deals", "a", { name: "Acme" });
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Acme" });
    await settle();
    expect(await rowsOf(s)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
    expect(await rowsOf(kim)).toHaveLength(1);
    // The first that finds nobody there cannot know; after it, nothing is sent at all.
    o.state.up = false;
    await expect(s.now("deals", "a", { name: "Lost" })).rejects.toThrow(/not known whether this change was saved/);
    sam.host.hostEmit("hello", {}); await settle();
    await expect(s.now("deals", "a", null)).rejects.toThrow("The workspace cannot be reached right now, so nothing was changed.");
    o.state.up = true; sam.host.hostEmit("hello", {}); await settle();
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Acme" });
    await expect(vi1.now("deals", "a", null)).rejects.toThrow("You can look at these records but not change them.");
    await s.now("deals", "a", null); await settle();
    expect(await rowsOf(kim)).toEqual([]);
  });
});

describe("slow and broken connections", () => {
  const request = (p: { host: { host: { request?: unknown } } }) => p.host.host.request as (method: string, path: string, body?: unknown) => Promise<unknown>;
  it("an answer that comes late in one pane does not undo what was chosen in the other", async () => {
    const o = office(), kv = fakeKv("ws_1"), pa = o.person("sam", "member", { kv }), a = await pa.open(), b = await o.person("sam", "member", { kv }).open();
    await (await o.person("kim").open()).share({ copy: false }); await settle();
    await a.join(); await settle();
    const ask = request(pa);
    let go = () => {};
    const slow = new Promise<void>((r) => { go = r; });
    pa.host.host.request = (async (m: string, p: string, body?: unknown) => { const r = await ask(m, p, body); if (m === "GET" && p.includes(".sharing")) await slow; return r; }) as never;
    pa.host.hostEmit("hello", {}); await settle();
    await b.leave(); await settle();
    go(); await settle();
    expect([a.state().using, b.state().using]).toEqual(["mine", "mine"]);
    b.close();
    pa.host.hostEmit("hello", {}); await settle();
    expect(a.state().using).toBe("mine");
  });

  it("a lost answer is looked up: a change that arrived is not called lost, and a second one builds on it", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open();
    await s.share({ copy: false }); await settle();
    const ask = request(sam);
    let lose = true;
    sam.host.host.request = (async (m: string, p: string, body?: unknown) => { const r = await ask(m, p, body); if (lose && m === "POST") { lose = false; throw new MiniApiError("timeout", "No answer."); } return r; }) as never;
    await s.now("deals", "a", { name: "Acme", stage: "new" });
    await s.now("deals", "a", { name: "Acme", stage: "won" });
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Acme", stage: "won" });
  });

  it("sharing again with my records sends the ones I changed since", async () => {
    const o = office(), sam = o.person("sam");
    const rows = [{ id: "a", value: { name: "Lead" } as Record<string, unknown>, at: 1 }];
    const t = await openTeamRecords(sam.host.host, { key: KEY, tables: ["deals"], mine: () => ({ load: async () => rows, set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false }) });
    await t.checked;
    await t.share({ copy: true }); await settle(); await t.stop({}); await settle();
    rows[0] = { id: "a", value: { name: "Won" }, at: Date.now() + 1000 };
    await t.share({ copy: true }); await settle();
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Won" });
  });
});

describe("who uses the shared records", () => {
  it("names the people who joined and may change them, to each other only, and forgets one who goes back to their own", async () => {
    const o = office(), sam = await o.person("sam").open(), kim = await o.person("kim").open(), vi1 = await o.person("vi", "viewer").open();
    expect(sam.people()).toEqual([]);
    await sam.share({ copy: false }); await settle();
    expect(kim.people()).toEqual([]);
    await kim.join(); await vi1.join(); await settle();
    for (const t of [sam, kim, vi1]) expect(t.people()).toEqual([{ id: "kim", name: "Kim" }, { id: "sam", name: "Sam" }]);
    await kim.leave(); await settle();
    expect(kim.people()).toEqual([]);
    expect(sam.people()).toEqual([{ id: "sam", name: "Sam" }]);
    // Sharing again asks everyone again, so nobody is named until they join.
    await kim.join(); await settle(); await sam.stop({}); await settle();
    await sam.share({ copy: false }); await settle();
    expect(sam.people().map((p) => p.name)).toEqual(["Sam"]);
  });
  it("says which version of the app each of them has, the newer one for someone with two devices, and nothing that is no version", async () => {
    const o = office(), sam = o.person("sam"), kim = o.person("kim"), s = await sam.open(["deals"], "1.0.1"), k = await kim.open();
    await s.share({ copy: false }); await settle(); await k.join(); await settle();
    // Kim's app is from before this: nobody can tell which version it is.
    expect(s.people()).toEqual([{ id: "kim", name: "Kim" }, { id: "sam", name: "Sam", version: "1.0.1" }]);
    k.close();
    const newer = await kim.open(["deals"], "1.0.10"); await settle();
    const said = () => s.people().find((p) => p.id === "kim")?.version;
    expect(said()).toBe("1.0.10");
    newer.close();
    const writes = () => kim.host.requests.filter((r) => r.method === "POST" && r.path.includes("/ops")).length, before = writes();
    const old = await kim.open(["deals"], "1.0.9"); await settle();
    expect(said()).toBe("1.0.10");
    expect(writes()).toBe(before);
    await old.leave(); await settle();
    expect(s.people().map((p) => p.name)).toEqual(["Sam"]);
    const room = o.room("sharing");
    if (room) room.entries["p-kim"] = { ...room.entries["p-sam"], value: { name: "Kim", version: "<b>9" } } as never;
    const again = await sam.open(["deals"], "1.0.1"); await settle();
    expect(again.people().find((p) => p.id === "kim")).toEqual({ id: "kim", name: "Kim" });
  });
  it("the app hears of someone new, and opening the app again writes nothing", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open();
    await s.share({ copy: false }); await settle();
    let heard = 0;
    s.store("deals").subscribe(() => { heard++; });
    const kim = await o.person("kim").open();
    await kim.join(); await settle();
    expect(heard).toBeGreaterThan(0);
    const writes = () => sam.host.requests.filter((r) => r.method === "POST" && r.path.includes("/ops")).length, before = writes();
    s.close();
    const again = await sam.open(); await settle();
    expect(again.people().map((p) => p.name)).toEqual(["Kim", "Sam"]);
    expect(writes()).toBe(before);
  });
});

describe("two people who did the same", () => {
  const next = { task: "Send the list", due: "2027-01-04", createdAt: 5, addedBy: "Sam", addedById: "sam" };
  async function both() {
    const o = office(), sam = await o.person("sam").open(), kimP = o.person("kim"), kim = await kimP.open(), lost = vi.fn();
    await sam.share({ copy: false }); await settle(); await kim.join(); await settle();
    kim.onLost(lost);
    return { o, sam, kim, kimP, lost, now: () => o.room("t-deals")?.entries["a~2"]?.value };
  }
  it("at the same moment: the first one stands, and the second is told of no loss, as there is none", async () => {
    const { sam, kim, lost, now } = await both();
    const done = await Promise.allSettled([sam.store("deals").set("a~2", next), kim.store("deals").set("a~2", { ...next, createdAt: 6, addedBy: "Kim", addedById: "kim" })]); await settle();
    expect(done.map((d) => d.status)).toEqual(["fulfilled", "rejected"]);
    expect(now()).toMatchObject({ addedBy: "Sam" });
    expect([kim.state().notice, lost.mock.calls]).toEqual([undefined, []]);
  });
  it("the same step of a record ticked by two at once: whoever was first did it, and the other is told of no loss", async () => {
    const { sam, kim, lost, now } = await both(), step = (by: string) => ({ ...next, "~:s.photos": { t: "Photos taken", by, at: 5 } });
    await sam.store("deals").set("a~2", next); await settle();
    const done = await Promise.allSettled([sam.store("deals").set("a~2", step("Sam"), next), kim.store("deals").set("a~2", step("Kim"), next)]); await settle();
    expect(done.map((d) => d.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(now()).toMatchObject({ "~:s.photos": { by: "Sam" } });
    expect([kim.state().notice, lost.mock.calls, kim.clashes()]).toEqual([undefined, [], []]);
  });
  it("what somebody did right after such a step goes along, and is not kept as if it had been lost", async () => {
    const { sam, kim, lost, now } = await both(), step = (id: string, by: string) => ({ [`~:s.${id}`]: { t: id, by, at: 5 } }), start = { ...next, status: "Planned" };
    await sam.store("deals").set("a~2", start); await settle();
    // Kim ticks both steps and finishes it before the first tick has its answer. Sam ticks the first one at the same moment.
    const one = { ...start, ...step("photos", "Kim") }, two = { ...one, ...step("told", "Kim") }, three = { ...two, status: "Done" }, deals = kim.store("deals");
    const done = await Promise.allSettled([sam.store("deals").set("a~2", { ...start, ...step("photos", "Sam") }, start), deals.set("a~2", one, start), deals.set("a~2", two, one), deals.set("a~2", three, two)]); await settle();
    expect(done.map((d) => d.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
    expect(now()).toMatchObject({ "~:s.photos": { by: "Sam" }, "~:s.told": { by: "Kim" }, status: "Done" });
    expect([kim.state().notice, kim.state().unsent, lost.mock.calls]).toEqual([undefined, 0, []]);
  });
  it("what was made on top of a change that was not taken is told once, and is not offered again over what others did", async () => {
    const { sam, kim, now } = await both(), start = { ...next, status: "Planned" }, deals = kim.store("deals");
    await sam.store("deals").set("a~2", start); await settle();
    const one = { ...start, task: "Kim's words" }, two = { ...one, task: "Kim's last words" };
    const done = await Promise.allSettled([sam.store("deals").set("a~2", { ...start, task: "Sam's words" }, start), deals.set("a~2", one, start), deals.set("a~2", two, one)]); await settle();
    expect(done.map((d) => d.status)).toEqual(["fulfilled", "rejected", "rejected"]);
    expect([now()?.task, kim.state().unsent, kim.state().notice]).toEqual(["Sam's words", 0, "Sam changed this first, so your change was not saved."]);
  });
  it("a number that Mini gives on top of a change that is not taken comes a moment later, and nobody is told of it", async () => {
    const { o, sam } = await both(), hers = { ...next, addedBy: "Lee", addedById: "lee" }, leeP = o.person("lee"), ask = leeP.host.host.request as NonNullable<typeof leeP.host.host.request>;
    const tick = (by: string) => ({ ...hers, "~:s.photos": { t: "Photos taken", by, at: 5 } });
    let edit: Promise<unknown> | undefined;
    leeP.host.host.request = (async (method: string, path: string, body?: unknown) => {
      const ops = JSON.stringify(body ?? "");
      // Lee ticks a step as the number of the record is claimed, and Sam is first with the same step.
      if (method === "POST" && path.includes(".n-deals") && !edit) { edit = lee.store("deals").set("a~2", tick("Lee"), hers).catch((e: Error) => e.message); await sam.store("deals").set("a~2", tick("Sam"), hers); }
      if (method === "POST" && path.includes(".t-deals") && ops.includes('"by":"Lee"')) await new Promise((r) => setTimeout(r, 150));
      return ask(method as "POST", path, body);
    }) as typeof ask;
    const lee = await openTeamRecords(leeP.host.host, { key: KEY, tables: ["deals"], mine: leeP.mine.store, numbers: { deals: { lead: "D-", width: 1, first: 1 } } });
    await lee.checked; await lee.join(); await settle();
    await Promise.all(["a~2", "b"].map((id) => lee.store("deals").set(id, hers)));
    await vi.waitFor(() => expect(o.room("t-deals")?.entries["a~2"]?.value).toMatchObject({ "~:s.photos": { by: "Sam" }, "~:no": "D-1" }), { timeout: 5000 });
    expect([await edit, lee.state().unsent]).toEqual([undefined, 0]);
  });
  it("one of them without a connection: the same once it is back, and what differs is still told", async () => {
    for (const task of [next.task, "Send another list"]) {
      const { o, sam, kim, kimP, lost, now } = await both(), ask = kimP.host.host.request;
      kimP.host.host.request = (async () => { throw new MiniApiError("network_error", "Offline."); }) as typeof ask;
      await kim.store("deals").set("a~2", { ...next, task, createdAt: 6, addedBy: "Kim", addedById: "kim" }).catch(() => {});
      await sam.store("deals").set("a~2", next);
      kimP.host.host.request = ask; kimP.host.hostEmit("hello", {}); await settle(); await settle();
      expect(o.room("t-deals")).toBeDefined(); expect(now()).toMatchObject({ addedBy: "Sam", task: next.task });
      expect(lost.mock.calls).toHaveLength(task === next.task ? 0 : 1);
    }
  });
});

describe("an answer that fails as the app opens", () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  it("the team's records are offered moments later, and a Portal that stays away is asked less and less", async () => {
    const o = office(), kim = o.person("kim"), s = await o.person("sam").open(), pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    await s.share({ copy: false });
    o.state.up = false;
    const k = await kim.open();
    await pass(1000);
    expect(k.state().shared).toBe(false);
    o.state.up = true; await pass(1500);
    expect(k.state()).toMatchObject({ shared: true, undecided: true });
    // Away for two minutes: a few looks, then one every half minute.
    const ask = kim.host.host.request as (method: string, path: string, body?: unknown) => Promise<unknown>;
    let looks = 0;
    kim.host.host.request = (async (method: string, path: string, body?: unknown) => { if (method === "GET") looks++; return ask(method, path, body); }) as typeof kim.host.host.request;
    o.state.up = false; kim.host.hostEmit("hello", {});
    await pass(120_000);
    expect(looks).toBeGreaterThan(4); expect(looks).toBeLessThan(9);
  });
});

describe("what is new since this person was last here", () => {
  const MIN = 60_000;
  beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const said = (t: TeamRecords) => t.news().map((c) => `${c.by} ${c.added ? "added" : "changed"} ${String(c.value.name)}`);
  /** Sam and Kim use the same records; Sam closes the app after a look at them. */
  async function two() {
    const o = office(), sam = o.person("sam"), kim = o.person("kim");
    const s = await sam.open(), k = await kim.open();
    await s.share({ copy: false });
    await s.store("deals").set("a", { name: "Acme", createdAt: 1 });
    await pass(10);
    await k.join(); await pass(5000);
    return { o, sam, kim, s, k };
  }
  /** The Portal's clock in this test counts changes; a record made after them has a later time than any. */
  const NOW = 5000;

  it("nothing is new to someone who just joined, and one's own changes never are", async () => {
    const { s, k } = await two();
    expect(said(k)).toEqual([]);
    await s.store("deals").set("b", { name: "Beta", createdAt: NOW }); await pass(10);
    expect(said(s)).toEqual([]);
    expect(k.state().news).toBe(1);
    expect(said(k)).toEqual(["Sam added Beta"]);
  });
  it("names who added and who changed, newest first, until it is read", async () => {
    const { s, k } = await two();
    await s.store("deals").set("b", { name: "Beta", createdAt: NOW }); await pass(10);
    await s.store("deals").set("a", { name: "Acme Ltd", createdAt: 1 }); await pass(10);
    expect(said(k)).toEqual(["Sam changed Acme Ltd", "Sam added Beta"]);
    await k.readNews();
    expect(k.state().news).toBe(0);
  });
  it("closing it for a moment keeps what is new; after a while away only what came since then is", async () => {
    const { kim, s, k } = await two();
    await s.store("deals").set("b", { name: "Beta", createdAt: NOW }); await pass(5000);
    k.close();
    await s.store("deals").set("c", { name: "Cedar", createdAt: NOW }); await pass(MIN);
    const soon = await kim.open(); await pass(10);
    expect(said(soon)).toEqual(["Sam added Cedar", "Sam added Beta"]);
    await pass(5000); soon.close();
    await s.store("deals").set("d", { name: "Delta", createdAt: NOW }); await pass(45 * MIN);
    const later = await kim.open(); await pass(10);
    expect(said(later)).toEqual(["Sam added Delta"]);
  });
  it("says what a changed record was, also when it changed while the app was closed, and forgets it once read", async () => {
    const { kim, s, k } = await two();
    await s.store("deals").set("a", { name: "Acme", stage: "Won", createdAt: 1 }); await pass(10);
    expect(k.news()).toMatchObject([{ id: "a", value: { stage: "Won" }, was: { name: "Acme", createdAt: 1 } }]);
    k.close();
    await s.store("deals").set("a", { name: "Acme Ltd", stage: "Won", createdAt: 1 }); await pass(MIN);
    const again = await kim.open(); await pass(1000);
    // Still what it was before all that is new, not before the last of it.
    expect(again.news()).toEqual([{ table: "deals", id: "a", by: "Sam", at: expect.any(Number), added: false, value: { name: "Acme Ltd", stage: "Won", createdAt: 1 }, was: { name: "Acme", createdAt: 1 } }]);
    await again.readNews();
    expect([...kim.kv.store.keys()].filter((key) => key.endsWith("/was"))).toEqual([]);
    await s.store("deals").set("a", { name: "Acme Inc", stage: "Won", createdAt: 1 }); await pass(10);
    expect(again.news()).toMatchObject([{ was: { name: "Acme Ltd" } }]);
  });
  it("names what someone removed, here or while the app was closed, and puts it back for everyone", async () => {
    const { kim, s, k } = await two();
    await s.store("deals").set("b", { name: "Beta", createdAt: 1 }); await pass(5000);
    await k.readNews();
    await s.store("deals").remove("a"); await pass(1000);
    expect(k.news()).toMatchObject([{ id: "a", by: "Sam", gone: true, value: { name: "Acme" } }]);
    expect(s.news()).toEqual([]);
    k.close();
    await s.store("deals").remove("b"); await pass(MIN);
    const again = await kim.open(); await pass(1000);
    expect(again.news().map((c) => [c.id, c.gone, c.value.name])).toEqual([["b", true, "Beta"], ["a", true, "Acme"]]);
    await again.putBack("deals", "a"); await pass(1000);
    expect(await rowsOf(s)).toMatchObject([{ id: "a", value: { name: "Acme", createdAt: 1 } }]);
    expect(again.news().map((c) => c.id)).toEqual(["b"]);
    // Once read, it is no news any more, and there is nothing left to put back.
    await again.readNews();
    expect(again.state().news).toBe(0);
    await again.putBack("deals", "b"); await pass(10);
    expect(await rowsOf(s)).toHaveLength(1);
  });
  it("puts many back in one go, and leaves the ones that are there again", async () => {
    const { s, k } = await two(), ids = Array.from({ length: 150 }, (_, i) => `n${i}`);
    await s.many("deals", ids.map((id) => ({ id, value: { name: id, createdAt: 1 } })), () => undefined); await pass(5000);
    await k.readNews();
    await s.many("deals", ids.map((id) => ({ id, value: null })), () => undefined); await pass(1000);
    expect(k.news()).toHaveLength(150);
    await s.store("deals").set("n0", { name: "Mine now", createdAt: 1 }); await pass(1000);
    await k.putAllBack("deals", ids); await pass(1000);
    const names = (await rowsOf(s)).map((r) => (r.value as { name: string }).name);
    expect(names).toHaveLength(151);
    expect(names).toContain("Mine now");
    expect(names).not.toContain("n0");
  });
  it("a record someone put back first is left as it is, and says who did", async () => {
    const o = office(), sam = o.person("sam"), kim = o.person("kim"), lee = o.person("lee");
    const s = await sam.open(), k = await kim.open(), l = await lee.open();
    await s.share({ copy: false });
    await s.store("deals").set("a", { name: "Acme", createdAt: 1 }); await pass(10);
    await k.join(); await l.join(); await pass(5000);
    await s.store("deals").remove("a"); await pass(1000);
    await l.putBack("deals", "a"); await pass(10);
    expect(k.news()).toMatchObject([{ by: "Lee", back: true, added: false }]);
    await l.store("deals").set("a", { name: "Acme, again", createdAt: 1 }); await pass(10);
    await k.putBack("deals", "a"); await pass(10);
    expect(await rowsOf(k)).toMatchObject([{ value: { name: "Acme, again" } }]);
    // Changed since: that is what is new, and what the record was before it.
    expect(k.news()).toMatchObject([{ by: "Lee", added: false, was: { name: "Acme" }, value: { name: "Acme, again" } }]);
    expect(k.news()[0]).not.toHaveProperty("gone");
    expect(k.news()[0]).not.toHaveProperty("back");
  });
  it("two people who put the same record back at once both get what they asked for, and neither is told of a lost change", async () => {
    const o = office(), sam = o.person("sam"), kim = o.person("kim"), lee = o.person("lee");
    const s = await sam.open(), k = await kim.open(), l = await lee.open();
    await s.share({ copy: false });
    await s.store("deals").set("a", { name: "Acme", createdAt: 1 }); await pass(10);
    await k.join(); await l.join(); await pass(5000);
    await s.store("deals").remove("a"); await pass(1000);
    await Promise.all([k.putBack("deals", "a"), l.putBack("deals", "a")]); await pass(1000);
    for (const x of [s, k, l]) expect(await rowsOf(x)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
    for (const x of [k, l]) expect(x.state().notice).toBeUndefined();
    // A change of one's own that is lost later is still said.
    await Promise.all([k.store("deals").set("a", { name: "K", createdAt: 1 }), l.store("deals").set("a", { name: "L", createdAt: 1 })].map((x) => x.catch(() => {}))); await pass(1000);
    expect([k, l].filter((x) => x.state().notice)).toHaveLength(1);
  });
  it("whoever removed a record hears that it was put back, and never of the removal", async () => {
    const { kim, s, k } = await two();
    await k.store("deals").remove("a"); await pass(5000);
    expect(k.news()).toEqual([]);
    k.close();
    await s.putBack("deals", "a"); await pass(MIN);
    const again = await kim.open(); await pass(1000);
    expect(again.news()).toMatchObject([{ by: "Sam", back: true, value: { name: "Acme" } }]);
  });
  it("says who added a record and who else changed it, and calls one's own record changed, not added", async () => {
    const o = office(), sam = o.person("sam"), kim = o.person("kim"), lee = o.person("lee");
    const s = await sam.open(), k = await kim.open(), l = await lee.open();
    await s.share({ copy: false });
    await s.store("deals").set("a", { name: "Acme", createdAt: 1, addedById: "sam" }); await pass(10);
    await k.join(); await l.join(); await pass(5000);
    await k.store("deals").set("m", { name: "Mine", createdAt: Date.now(), addedById: "kim" }); await pass(10);
    await s.store("deals").set("m", { name: "Mine", stage: "Won", createdAt: Date.now(), addedById: "kim" }); await pass(10);
    expect(k.news()).toMatchObject([{ id: "m", by: "Sam", added: false, was: { name: "Mine" } }]);
    await k.readNews();
    const made = Date.now();
    await s.store("deals").set("b", { name: "Beta", createdAt: made, addedById: "sam" }); await pass(10);
    await l.store("deals").set("b", { name: "Beta", stage: "Won", createdAt: made, addedById: "sam" }); await pass(10);
    await s.store("deals").set("a", { name: "Acme", stage: "Won", createdAt: 1, addedById: "sam" }); await pass(10);
    await l.store("deals").set("a", { name: "Acme", stage: "Won", owner: "Kim", createdAt: 1, addedById: "sam" }); await pass(10);
    expect(k.news().map((c) => [c.id, c.by, c.also, c.added])).toEqual([["a", "Lee", ["Sam"], false], ["b", "Sam", ["Lee"], true]]);
    expect(k.news()[0]).toMatchObject({ was: { name: "Acme" } });
  });
  it("a record made earlier on a device that was offline is added, not changed", async () => {
    const { kim, s, k } = await two();
    await pass(5 * MIN);
    await s.store("deals").set("a", { name: "Acme Ltd", createdAt: 1 }); await pass(5000);
    await k.readNews();
    await s.store("deals").set("old", { name: "From the train", createdAt: 5, addedById: "sam" }); await pass(1000);
    expect(said(k)).toEqual(["Sam added From the train"]);
    k.close();
    const again = await kim.open(); await pass(1000);
    expect(said(again)).toEqual(["Sam added From the train"]);
    expect(again.news()[0]).not.toHaveProperty("was");
  });
  it("a device whose clock runs ahead misses nothing of what others do after its own change", async () => {
    const { kim, s, k } = await two();
    const last = kim.kv.store;
    await k.store("deals").set("mine", { name: "Mine", createdAt: Date.now() + 9 * MIN, addedById: "kim" });
    await pass(5000);
    const seen = [...last].find(([key]) => key.endsWith("/visit"))?.[1] as { seen: number };
    const there = await rowsOf(s);
    expect(seen.seen).toBe(there.find((r) => r.id === "a")?.at);
  });
  it("an app that stays open with nothing new hardly writes, and its other window hears that the list was read", async () => {
    const { kim, s, k } = await two();
    const set = kim.host.host.kv.set;
    let writes = 0;
    kim.host.host.kv.set = (async (...a: Parameters<typeof set>) => { if (String(a[0]).startsWith("team/v1/")) writes++; return set(...a); }) as typeof set;
    const other = await kim.open(); await pass(5000);
    writes = 0;
    await pass(25 * MIN);
    expect(writes).toBeLessThan(6);
    await s.store("deals").set("a", { name: "Acme Ltd", createdAt: 1 }); await pass(1000);
    expect([k.state().news, other.state().news]).toEqual([1, 1]);
    kim.host.host.post = (type, payload) => { const m = payload as { room: string; scopeKey: string; payload: unknown }; if (type === "collab.local") kim.host.local(m.room, m.scopeKey, m.payload); };
    await k.readNews(); await pass(10);
    expect([k.state().news, other.state().news]).toEqual([0, 0]);
  });
  it("what a person chose is not undone by a window that was only looking", async () => {
    const { kim, k } = await two();
    const other = await kim.open(); await pass(5000);
    const set = kim.host.host.kv.set;
    // A slow disk: whatever is written lands late.
    kim.host.host.kv.set = (async (...a: Parameters<typeof set>) => { await new Promise((r) => setTimeout(r, 400)); return set(...a); }) as typeof set;
    const left = k.leave(); await pass(6000); await left; await pass(20 * MIN);
    expect([k.state().using, other.state().using]).toEqual(["mine", "mine"]);
  });
  it("a viewer sees what was removed and cannot put it back; a whole table that was deleted is not a list of removed records", async () => {
    const o = office(), sam = o.person("sam", "owner"), vic = o.person("vic", "viewer");
    const s = await sam.open(), v = await vic.open();
    await s.share({ copy: false });
    for (const id of ["a", "b"]) await s.store("deals").set(id, { name: id, createdAt: 1 });
    await pass(10); await v.join(); await pass(5000);
    await s.store("deals").remove("a"); await pass(1000);
    expect(v.news()).toMatchObject([{ id: "a", gone: true }]);
    await expect(v.putBack("deals", "a")).rejects.toThrow("You can look at these records but not change them.");
    await s.stop({ remove: true }); await pass(1000);
    expect(v.news()).toEqual([]);
    expect([...vic.kv.store.keys()].filter((key) => key.endsWith("/was"))).toEqual([]);
  });
  it("one's own change to a record ends what was new about it", async () => {
    const { s, k } = await two();
    await s.store("deals").set("a", { name: "Acme Ltd", createdAt: 1 }); await pass(10);
    await k.store("deals").set("a", { name: "Acme Ltd", stage: "Won", createdAt: 1 }); await pass(10);
    expect(k.news()).toEqual([]);
    await s.store("deals").set("a", { name: "Acme Ltd", stage: "Lost", createdAt: 1 }); await pass(10);
    expect(k.news()).toMatchObject([{ was: { stage: "Won" } }]);
  });
  it("what arrived while the app was out of sight does not count as seen", async () => {
    const { kim, s, k } = await two();
    kim.host.setVisible(false); await pass(10);
    await s.store("deals").set("b", { name: "Beta", createdAt: NOW }); await pass(60 * MIN);
    kim.host.setVisible(true); await pass(10);
    expect(said(k)).toEqual(["Sam added Beta"]);
  });
  it("sharing again starts afresh", async () => {
    const { s, k } = await two();
    await s.store("deals").set("b", { name: "Beta", createdAt: NOW }); await pass(10);
    expect(k.state().news).toBe(1);
    await s.stop({}); await pass(10);
    expect(k.state().news).toBe(0);
    await s.share({ copy: false }); await pass(10); await k.join(); await pass(5000);
    expect(k.state().news).toBe(0);
  });
  it("says who else has the app open, and nobody once they closed it", async () => {
    const { s, k } = await two();
    await pass(20_000);
    expect(s.state().here).toEqual(["Kim"]);
    expect(k.state().here).toEqual(["Sam"]);
    k.close(); await pass(3 * MIN);
    expect(s.state().here).toEqual([]);
  });
});

describe("limits, and changes that could not be sent", () => {
  it("more records than a shared table holds: it says so before anything is sent", async () => {
    const many = Array.from({ length: 2001 }, (_, i) => ({ id: `r${i}`, value: { name: `Deal ${i}` } }));
    const o = office(), sam = o.person("sam", "member", { mine: { deals: many } }), t = await sam.open();
    await expect(t.share({ copy: true })).rejects.toThrow("A shared table holds 2,000 records, and this app has 2,001 in one. Remove some, or share without them.");
    expect(t.state()).toMatchObject({ shared: false, using: "mine" });
    expect(o.room("t-deals")?.opsPosted() ?? []).toEqual([]);
  });

  it("a full table is called full, not the record too large", async () => {
    const o = office(), sam = await o.person("sam").open();
    await sam.share({ copy: false });
    o.state.full = true;
    await expect(sam.store("deals").set("a", { name: "Acme" })).rejects.toThrow("There is no more room in this shared table.");
  });

  it("changes the Portal lost can be sent again, or let go, and are never dropped by reading the message", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open(), lee = await o.person("lee").open();
    await s.share({ copy: false }); await settle(); await lee.join();
    await s.store("deals").set("a", { name: "Acme", stage: "new" });
    o.state.up = false;
    await s.store("deals").set("a", { name: "Acme", stage: "won" });
    await s.store("deals").set("b", { name: "Beta" });
    const room = o.room("t-deals"); room?.drop();
    o.state.up = true;
    sam.host.hostEmit("hello", {});
    await expect.poll(() => s.state().unsent, { timeout: 3000 }).toBeGreaterThan(0);
    const waiting = s.state().unsent;
    expect(s.state().notice).toMatch(/could not be saved/);
    s.dismiss();
    expect(s.state().unsent).toBe(waiting);
    await s.resend();
    expect(s.state()).toMatchObject({ unsent: 0 });
    expect(s.state().notice).toBeUndefined();
    await settle();
    expect((await rowsOf(lee)).map((r) => r.value.name)).toContain("Beta");
  });

  it("a lost change does not go over what someone wrote in the same record since", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open(), lee = await o.person("lee").open();
    await s.share({ copy: false }); await settle(); await lee.join();
    await s.store("deals").set("a", { name: "Acme" });
    o.state.up = false;
    await s.store("deals").set("a", { name: "Sam's" });
    o.room("t-deals")?.drop();
    o.state.up = true;
    sam.host.hostEmit("hello", {});
    await expect.poll(() => s.state().unsent, { timeout: 3000 }).toBe(1);
    // The pretend Portal's own clock is far behind this one.
    const room = o.room("t-deals"); if (room) room.clock = Date.now() + 60_000;
    room?.set("a", { name: "Lee's" });
    sam.host.hostEmit("portal.resync", {}); await settle();
    await s.resend();
    expect(s.state()).toMatchObject({ unsent: 1, notice: "1 change was not sent, because someone changed the same record since." });
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Lee's" });
    await s.letGo();
    expect(s.state().unsent).toBe(0);
    expect(await rowsOf(s)).toMatchObject([{ id: "a", value: { name: "Lee's" } }]);
  });

  it("nor does it where this device's clock is ahead of the Portal's, and a teammate's older record can still be changed", async () => {
    const o = office(), sam = o.person("sam"), s = await sam.open(), lee = await o.person("lee").open();
    await s.share({ copy: false }); await settle(); await lee.join();
    await lee.store("deals").set("a", { name: "Acme" }); await lee.store("deals").set("b", { name: "Beta" }); await settle();
    const room = o.room("t-deals"); if (!room) throw new Error("no table");
    const kept = room.backup();
    o.state.up = false;
    await s.store("deals").set("a", { name: "Sam's" }); await s.store("deals").set("b", { name: "Sam's too" });
    room.drop(); Object.assign(room, structuredClone({ head: kept.head, entries: kept.entries }));
    o.state.up = true;
    sam.host.hostEmit("hello", {});
    await expect.poll(() => s.state().unsent, { timeout: 3000 }).toBe(2);
    await settle();
    room.set("a", { name: "Lee's" });
    sam.host.hostEmit("portal.resync", {}); await settle();
    await s.resend();
    expect(room.entries.a.value).toEqual({ name: "Lee's" });
    expect(room.entries.b.value).toEqual({ name: "Sam's too" });
    expect(s.state()).toMatchObject({ unsent: 1, notice: "1 change was not sent, because someone changed the same record since." });
  });
});

describe("each person chooses", () => {
  it("a teammate is told, keeps private records private until they join, and can go back", async () => {
    const o = office(), sam = await o.person("sam").open();
    const kimP = o.person("kim", "member", { mine: { deals: [{ id: "k", value: { name: "Kim only" } }] } });
    const kim = await kimP.open();
    let told = 0;
    kim.onState(() => { told++; });
    await sam.share({ copy: false });
    await sam.store("deals").set("s", { name: "From Sam" });
    await settle();
    expect(told).toBeGreaterThan(0);
    expect(kim.state()).toMatchObject({ shared: true, using: "mine", undecided: true, sharedBy: "Sam" });
    expect(await rowsOf(kim)).toMatchObject([{ id: "k", value: { name: "Kim only" } }]);
    await kim.store("deals").set("k2", { name: "Still private" });
    expect(JSON.stringify(o.room("t-deals")?.entries)).not.toContain("private");

    await kim.join();
    expect(kim.state()).toMatchObject({ using: "team", undecided: false });
    expect(await rowsOf(kim)).toMatchObject([{ id: "s", value: { name: "From Sam" } }]);
    await kim.leave();
    expect((await rowsOf(kim)).map((r) => r.id)).toEqual(["k", "k2"]);
    expect(kim.state()).toMatchObject({ using: "mine", undecided: false, shared: true });

    // The choice is kept for the next time the app opens.
    kim.close();
    expect((await kimP.open()).state()).toMatchObject({ using: "mine", undecided: false });
  });

  it("two apps with the same id but different keys never meet", async () => {
    const o = office(), sam = await o.person("sam").open();
    await sam.share({ copy: false });
    const lee = o.person("lee");
    const other = await openTeamRecords(lee.host.host, { key: "other", tables: ["deals"], mine: lee.mine.store });
    await other.checked;
    expect(other.state()).toMatchObject({ shared: false, using: "mine" });
  });
});

describe("working together", () => {
  const both = async (roleB: CollabRole = "member") => {
    const o = office(), sam = await o.person("sam").open(), kimP = o.person("kim", roleB), kim = await kimP.open();
    await sam.share({ copy: false });
    await settle();
    await kim.join();
    return { o, sam, kim, kimP };
  };

  it("a change shows for the other person, and the table hears of it", async () => {
    const { sam, kim } = await both();
    let heard = 0;
    kim.store("deals").subscribe(() => { heard++; });
    await sam.store("deals").set("a", { name: "Acme", stage: "new" });
    await settle();
    expect(heard).toBeGreaterThan(0);
    expect(await rowsOf(kim)).toMatchObject([{ id: "a", value: { name: "Acme", stage: "new" } }]);
    await kim.store("deals").remove("a");
    await settle();
    expect(await rowsOf(sam)).toEqual([]);
  });

  it("a viewer sees the records and cannot change them", async () => {
    const { o, sam, kim } = await both("viewer");
    await sam.store("deals").set("a", { name: "Acme" });
    await settle();
    expect(kim.store("deals").readOnly).toBe(true);
    expect(kim.state().readOnly).toBe(true);
    expect(await rowsOf(kim)).toHaveLength(1);
    const before = o.room("t-deals")?.opsPosted().length;
    await expect(kim.store("deals").set("a", { name: "Changed" })).rejects.toThrow("You can look at these records but not change them.");
    await expect(kim.store("deals").remove("a")).rejects.toThrow("You can look at these records but not change them.");
    expect(o.room("t-deals")?.opsPosted()).toHaveLength(before ?? 0);
  });

  it("an edit goes out with what it started from, so the Portal can merge two people's fields", async () => {
    const { o, sam } = await both();
    await sam.store("deals").set("a", { name: "Acme", stage: "new" });
    await sam.store("deals").set("a", { name: "Acme", stage: "won" }, { name: "Acme", stage: "new" });
    expect(o.room("t-deals")?.opsPosted().at(-1)).toMatchObject({ id: "a", value: { stage: "won" }, base: { stage: "new" } });
  });

  it("when someone changed the same thing first, the person is told and theirs is kept", async () => {
    const { o, sam } = await both();
    await sam.store("deals").set("a", { stage: "new" });
    const theirs = o.room("t-deals")?.set("a", { stage: "lost" });
    o.state.refuse = (room, op) => (room.endsWith("t-deals") && op.id === "a" ? { code: "conflict", current: theirs } : null);
    await expect(sam.store("deals").set("a", { stage: "won" }, { stage: "new" })).rejects.toThrow(/changed this first/);
    expect(sam.state().notice).toMatch(/changed this first/);
    expect(await rowsOf(sam)).toMatchObject([{ id: "a", value: { stage: "lost" } }]);
    sam.dismiss();
    expect(sam.state().notice).toBeUndefined();
  });

  it("says who was first", async () => {
    const { o, sam, kim } = await both();
    await sam.store("deals").set("a", { owner: "" }); await settle();
    await kim.store("deals").set("a", { owner: "Kim" }, { owner: "" }); await settle();
    const theirs = o.room("t-deals")?.entries.a;
    o.state.refuse = (room, op) => (room.endsWith("t-deals") && op.id === "a" ? { code: "conflict", current: theirs } : null);
    const why = "Kim changed this first, so your change was not saved.";
    await expect(sam.store("deals").set("a", { owner: "Sam" }, { owner: "" })).rejects.toThrow(why);
    expect(sam.state().notice).toBe(why);
  });

  it("offline: the records are still there, changes wait, and go out when the Portal is back", async () => {
    const { o, sam, kim, kimP } = await both();
    await sam.store("deals").set("a", { name: "Acme" });
    await settle();
    kim.close();
    o.state.up = false;
    const again = await kimP.open();
    expect(again.state()).toMatchObject({ shared: true, using: "team", offline: true });
    expect(await rowsOf(again)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
    await again.store("deals").set("b", { name: "Written offline" });
    expect(await rowsOf(again)).toHaveLength(2);
    expect(o.room("t-deals")?.entries.b).toBeUndefined();
    o.state.up = true;
    kimP.host.hostEmit("portal.resync", { orgId: "org_1" });
    await tick(900);
    expect(o.room("t-deals")?.entries.b.value).toEqual({ name: "Written offline" });
    expect(again.state().offline).toBe(false);
  });

  it("words written offline that may no longer be sent go back to the person, with why", async () => {
    const { o, sam, kim, kimP } = await both();
    await sam.store("deals").set("a", { name: "Acme", note: "" });
    await settle();
    const lost = vi.fn(), own = { load: async () => [], put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {}, lost } as PageStore;
    const page = pageStore(own, kim, ["deals"]);
    page.watch(() => {});
    await page.load("deals");
    o.state.up = false;
    page.put("deals", { id: "a", name: "Acme", note: "A long note from the train", createdAt: 1, updatedAt: 1 });
    await settle();
    expect(lost).not.toHaveBeenCalled();
    const theirs = o.room("t-deals")?.set("a", { name: "Acme", note: "Sam was first" });
    o.state.refuse = (room, op) => (room.endsWith("t-deals") && op.id === "a" ? { code: "forbidden", current: theirs } : null);
    o.state.up = true;
    kimP.host.hostEmit("portal.resync", { orgId: "org_1" });
    await tick(900);
    expect(lost.mock.calls).toEqual([["deals", expect.objectContaining({ id: "a", note: "A long note from the train" }), expect.stringMatching(/look at these records but not change them/)]]);
    expect(await page.load("deals")).toMatchObject([{ id: "a", note: "Sam was first" }]);
    // The page says why, with the words, so the line above it does not say it a second time.
    expect(kim.state().notice).toBeUndefined();
  });

  it("someone removed from the workspace loses the shared records, and keeps their own", async () => {
    const { o, sam, kim, kimP } = await both();
    await kimP.mine.store("deals").set("k", { name: "Kim only" });
    await sam.store("deals").set("a", { name: "Acme" });
    await settle();
    o.state.removed.add("kim");
    kimP.host.hostEmit("portal.resync", { orgId: "org_1" });
    await tick(60);
    expect(kim.state()).toMatchObject({ using: "mine", removed: true });
    expect(await rowsOf(kim)).toMatchObject([{ id: "k", value: { name: "Kim only" } }]);
    expect(kimP.kv.keys("collab/v1/t/").filter((k) => /\/e\//.test(k) && k.includes("t-deals"))).toEqual([]);
  });

  it("in a project, sharing is still with the whole workspace", async () => {
    const o = office(), sam = await o.person("sam", "member", { project: true }).open();
    await sam.share({ copy: false });
    const kim = await o.person("kim").open();
    expect(kim.state()).toMatchObject({ shared: true, workspace: "Design" });
    await kim.join();
    await sam.store("deals").set("a", { name: "From a project" });
    await settle();
    expect(await rowsOf(kim)).toMatchObject([{ id: "a", value: { name: "From a project" } }]);
    expect(o.room("t-deals")?.calls.every((c) => c.path.startsWith("/api/v1/collab/workspace/ws_1/"))).toBe(true);
  });

  it("someone removed finds out from their own change too, with no word from the Portal", async () => {
    const { o, sam, kim } = await both();
    await sam.store("deals").set("a", { name: "Acme" });
    await settle();
    o.state.removed.add("kim");
    await kim.store("deals").set("b", { name: "Too late" }).catch(() => {});
    await tick(60);
    expect(kim.state()).toMatchObject({ using: "mine", removed: true });
    expect(await rowsOf(kim)).toEqual([]);
  });
});

/** An app whose "client" is "customer" now, as it reads what is stored: a change under the older name since is the later one. */
function renamed(): { reads: TeamReads; was: RecordValue } {
  const reads = readsOf({ one: "deal", title: "name", fields: [{ name: "name", type: "text" }, { name: "customer", type: "text", was: ["client"] }], read: (v) => {
    const { client, "~~customer": mark, ...rest } = v as RecordValue;
    return client !== undefined && client !== mark ? { ...rest, customer: client } : rest;
  } });
  if (!reads) throw new Error("no reads");
  return { reads, was: { name: "Acme", client: "Acorn", customer: "Acorn", "~~customer": "Acorn" } };
}

describe("back from being offline, where someone changed the same record", () => {
  const start = { name: "Acme", stage: "New", owner: "", note: "" }, plainStart: RecordValue = start;
  /** Kim is offline and does `mine`; Sam does `theirs` meanwhile; then Kim is back. */
  const apart = async (mine: (kim: TeamRecords) => Promise<unknown>, theirs: (set: (value: object) => void, drop: () => void) => void, roleB: CollabRole = "member", as?: { reads: TeamReads; start: RecordValue }) => {
    const start = as?.start ?? plainStart;
    const o = office(), sam = await o.person("sam").open(), kimP = o.person("kim", roleB), kim = await kimP.open(undefined, undefined, as?.reads);
    await sam.share({ copy: false }); await settle(); await kim.join();
    await sam.store("deals").set("a", start); await settle();
    o.state.up = false;
    await mine(kim); await settle();
    const waited = kim.waiting();
    const room = o.room("t-deals");
    if (!room) throw new Error("no room");
    theirs((value) => { room.set("a", { ...start, ...value }).by = "sam"; }, () => { room.entries.a = { tomb: true, value: null, seq: ++room.head, by: "sam", at: ++room.clock }; });
    o.state.up = true;
    const back = async () => { kimP.host.hostEmit("portal.resync", { orgId: "org_1" }); await tick(900); };
    await back();
    return { o, sam, kim, kimP, waited, back, now: () => (room.entries.a.tomb ? undefined : room.entries.a.value) };
  };

  it("photos both put on the record are both there, and nobody is asked", async () => {
    const file = (id: string) => ({ id, name: `${id}.jpg`, type: "image/jpeg", size: 10 });
    const { kim, now } = await apart((k) => k.store("deals").set("a", { ...start, photos: [file("mine")] }, start), (set) => set({ photos: [file("theirs")] }));
    expect(now()).toMatchObject({ photos: [file("theirs"), file("mine")] });
    expect(kim.clashes()).toEqual([]);
  });

  it("says what waits, and one of them can be taken back while it does", async () => {
    const o = office(), sam = await o.person("sam").open();
    await sam.share({ copy: false });
    await sam.store("deals").set("a", start); await sam.store("deals").set("b", { name: "Beta" }); await settle();
    o.state.up = false;
    await sam.store("deals").set("a", { ...start, stage: "Won" }, start);
    await sam.store("deals").set("c", { name: "Cedar" });
    await sam.store("deals").remove("b"); await settle();
    expect(sam.waiting().map((w) => [w.what, w.id, w.value.name]).sort()).toEqual([["added", "c", "Cedar"], ["changed", "a", "Acme"], ["removed", "b", "Beta"]]);
    expect(sam.state()).toMatchObject({ offline: true, waiting: 3 });
    await sam.takeBack("deals", "a"); await sam.takeBack("deals", "b"); await sam.takeBack("deals", "c");
    expect(sam.waiting()).toEqual([]);
    expect(sam.state().waiting).toBeUndefined();
    expect((await rowsOf(sam)).map((r) => [r.id, r.value.stage])).toEqual([["a", "New"], ["b", undefined]]);
    o.state.up = true;
    await tick(100);
    expect(o.room("t-deals")?.entries.a.value).toMatchObject({ stage: "New" });
    expect(o.room("t-deals")?.entries.c).toBeUndefined();
  });

  it("different fields join by themselves, and it says how it went", async () => {
    const { kim, now } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won" }, start), (set) => set({ owner: "Lee" }));
    expect(now()).toMatchObject({ stage: "Won", owner: "Lee" });
    expect(kim.clashes()).toEqual([]);
    expect(kim.state().back).toMatchObject({ sent: 1 });
  });

  it("a record added and changed at once arrives, and nothing is asked", async () => {
    const made = { name: "Birch", stage: "New", createdAt: 2, addedById: "kim" };
    const { kim, sam } = await apart(async (k) => { const deals = k.store("deals"); await deals.set("n", made); await deals.set("n", { ...made, name: "Birch for Kim" }, made); }, (set) => set({ owner: "Lee" }));
    expect(kim.clashes()).toEqual([]);
    expect((await rowsOf(sam)).find((r) => r.id === "n")?.value).toMatchObject({ name: "Birch for Kim", addedById: "kim" });
  });

  it("only the field both changed is asked about, the rest goes in", async () => {
    const { kim, now, waited } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won", owner: "Kim" }, start), (set) => set({ stage: "Lost", note: "They said no" }));
    expect(waited).toHaveLength(1);
    expect(now()).toMatchObject({ stage: "Lost", owner: "Kim", note: "They said no" });
    expect(kim.clashes()).toMatchObject([{ kind: "field", field: "stage", mine: "Won", theirs: "Lost", id: "a" }]);
    expect(kim.state()).toMatchObject({ clashes: 1 });
    expect(kim.state().notice).toBeUndefined();
    await kim.settleClash("deals/a/stage", "mine"); await settle();
    expect(now()).toMatchObject({ stage: "Won", owner: "Kim", note: "They said no" });
    expect(kim.state().clashes).toBeUndefined();
  });

  it("several fields of one record are answered in one change", async () => {
    const { kim, now } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won", owner: "Kim" }, start), (set) => set({ stage: "Lost", owner: "Sam" }));
    expect(now()).toMatchObject({ stage: "Lost", owner: "Sam" });
    await kim.settleClash(kim.clashes().map((c) => c.key), "mine"); await settle();
    expect(now()).toMatchObject({ stage: "Won", owner: "Kim" });
    expect(kim.clashes()).toEqual([]);
  });

  it("keeps what they did, or both of two texts, when the person says so", async () => {
    for (const [keep, note] of [["theirs", "Theirs"], ["both", "Theirs\n\nMine"]] as const) {
      const { kim, now } = await apart((k) => k.store("deals").set("a", { ...start, note: "Mine" }, start), (set) => set({ note: "Theirs" }));
      await kim.settleClash("deals/a/note", keep); await settle();
      expect(now()).toMatchObject({ note });
      expect(kim.clashes()).toEqual([]);
    }
  });

  describe("a field that was renamed, stored under its older name and a mark too", () => {
    const { reads, was } = renamed(), of = (customer: string) => ({ ...was, client: customer, customer, "~~customer": customer });
    it("is one question, and what stays is stored under every name", async () => {
      for (const keep of ["mine", "theirs"] as const) {
        const { kim, now } = await apart((k) => k.store("deals").set("a", of("Birch"), was), (set) => set(of("Cedar")), "member", { reads, start: was });
        expect(kim.clashes()).toMatchObject([{ kind: "field", field: "customer", mine: "Birch", theirs: "Cedar", one: true }]);
        await kim.settleClash("deals/a/customer", keep); await settle();
        expect(now()).toEqual(of(keep === "mine" ? "Birch" : "Cedar"));
        expect(kim.clashes()).toEqual([]);
        expect(kim.state().clashes).toBeUndefined();
      }
    });
    it("is asked about by its name of now when a teammate's earlier version changed the older one", async () => {
      for (const keep of ["mine", "theirs"] as const) {
        const { kim, now } = await apart((k) => k.store("deals").set("a", of("Birch"), was), (set) => set({ ...was, client: "Cedar" }), "member", { reads, start: was });
        expect(kim.clashes()).toMatchObject([{ kind: "field", field: "customer", mine: "Birch", theirs: "Cedar" }]);
        await kim.settleClash("deals/a/customer", keep); await settle();
        expect(reads.read(now() as RecordValue).customer).toBe(keep === "mine" ? "Birch" : "Cedar");
        expect((now() as RecordValue).client).toBe(keep === "mine" ? "Birch" : "Cedar");
        expect(kim.clashes()).toEqual([]);
      }
    });
    it("goes with the other fields of the record in one answer", async () => {
      for (const keep of ["mine", "theirs"] as const) {
        const { kim, now } = await apart((k) => k.store("deals").set("a", { ...of("Birch"), name: "Mine" }, was), (set) => set({ ...was, client: "Cedar", name: "Theirs" }), "member", { reads, start: was });
        expect(kim.clashes().map((c) => c.field).sort()).toEqual(["customer", "name"]);
        await kim.settleClash(kim.clashes().map((c) => c.key), keep); await settle();
        expect(reads.read(now() as RecordValue)).toMatchObject(keep === "mine" ? { name: "Mine", customer: "Birch" } : { name: "Theirs", customer: "Cedar" });
        expect(kim.clashes()).toEqual([]);
      }
    });
    it("is named once when the record is gone", async () => {
      const { kim } = await apart((k) => k.store("deals").set("a", of("Birch"), was), (_set, drop) => drop(), "member", { reads, start: was });
      expect(kim.clashes()).toMatchObject([{ kind: "gone", changed: ["customer"] }]);
    });
  });

  it("asks before a removal takes a teammate's change along", async () => {
    const { kim, now } = await apart((k) => k.store("deals").remove("a"), (set) => set({ stage: "Won" }));
    expect(now()).toMatchObject({ stage: "Won" });
    expect(kim.clashes()).toMatchObject([{ kind: "removed", changed: ["stage"] }]);
    await kim.settleClash("deals/a", "mine"); await settle();
    expect(now()).toBeUndefined();
    expect(kim.clashes()).toEqual([]);
  });

  it("a removal nobody touched goes out without a question", async () => {
    const { kim, now } = await apart((k) => k.store("deals").remove("a"), () => {});
    expect(now()).toBeUndefined();
    expect(kim.clashes()).toEqual([]);
  });

  it("brings back what a teammate removed, with what was changed", async () => {
    const { kim, now } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won" }, start), (_set, drop) => drop());
    expect(now()).toBeUndefined();
    expect(kim.clashes()).toMatchObject([{ kind: "gone", changed: ["stage"] }]);
    await kim.settleClash("deals/a", "mine"); await settle();
    expect(now()).toMatchObject({ name: "Acme", stage: "Won" });
    expect(kim.clashes()).toEqual([]);
  });

  it("the question is still there after the app was closed, and goes when somebody settles it", async () => {
    const { sam, kim, kimP } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won" }, start), (set) => set({ stage: "Lost" }));
    kim.close();
    const again = await kimP.open(); await settle();
    expect(again.clashes()).toMatchObject([{ field: "stage", mine: "Won", theirs: "Lost" }]);
    await sam.store("deals").set("a", { ...start, stage: "Won" }, { ...start, stage: "Lost" }); await tick(100);
    expect(again.clashes()).toEqual([]);
    expect(again.state().clashes).toBeUndefined();
  });

  it("two questions at once are both kept, though the disk is slower with the first", async () => {
    const o = office(), sam = await o.person("sam").open(), kimP = o.person("kim"), kim = await kimP.open();
    await sam.share({ copy: false }); await settle(); await kim.join();
    for (const id of ["a", "b"]) await sam.store("deals").set(id, start);
    await settle();
    o.state.up = false;
    for (const id of ["a", "b"]) await kim.store("deals").set(id, { ...start, stage: "Won" }, start);
    await settle();
    const room = o.room("t-deals"), set = kimP.host.host.kv.set;
    for (const id of ["a", "b"]) { const row = room?.set(id, { ...start, stage: "Lost" }); if (row) row.by = "sam"; }
    let nth = 0;
    kimP.host.host.kv.set = (async (...a: Parameters<typeof set>) => { if (String(a[0]).endsWith("/clash") && nth++ === 0) await new Promise((r) => setTimeout(r, 200)); return set(...a); }) as typeof set;
    o.state.up = true;
    kimP.host.hostEmit("portal.resync", { orgId: "org_1" }); await tick(1200);
    expect(kim.clashes()).toHaveLength(2);
    kim.close();
    const again = await kimP.open(); await settle();
    expect(again.clashes().map((c) => c.id).sort()).toEqual(["a", "b"]);
  });

  it("asks nothing about records this person no longer shares", async () => {
    const { kim } = await apart((k) => k.store("deals").set("a", { ...start, stage: "Won" }, start), (set) => set({ stage: "Lost" }));
    await kim.leave();
    expect(kim.clashes()).toEqual([]);
    expect(kim.state().clashes).toBeUndefined();
  });
});

describe("what people say about a record", () => {
  const both = async (roleB: CollabRole = "member") => {
    const o = office(), samP = o.person("sam"), sam = await samP.open(), kimP = o.person("kim", roleB), kim = await kimP.open();
    await sam.share({ copy: false });
    await sam.store("deals").set("a", { name: "Acme", createdAt: 1 });
    await settle(); await kim.join(); await settle();
    return { o, sam, samP, kim, kimP };
  };
  it("lists what somebody was asked to approve, the last one first, and nothing of a record that is gone", async () => {
    const { o, sam, kim } = await both(), asked = { v: 1, state: "asked", by: "Sam", from: "sam", people: [{ id: "kim", name: "Kim" }] };
    await sam.store("deals").set("b", { name: "Beta", createdAt: 2 }); await settle();
    const write = async (id: string, value: unknown) => {
      const name = `${KEY}.links`, room = o.rooms.get(name);
      if (!room) throw new Error("no room");
      room.entries[id] = { value, seq: ++room.head, by: "sam", at: room.head } as never;
      o.tell("links", { head: room.head }); await settle();
    };
    expect(kim.approvals()).toEqual([]);
    await write("approval:deals:a", asked); await write("approval:deals:b", asked); await write("approval:deals:gone", asked); await write("approval:deals:x y", asked); await write("task:deals:a", asked);
    expect(kim.approvals().map((x) => [x.id, x.value.name, x.approval.people?.[0]?.name])).toEqual([["b", "Beta", "Kim"], ["a", "Acme", "Kim"]]);
    await sam.store("deals").remove("b"); await settle();
    expect(kim.approvals().map((x) => x.id)).toEqual(["a"]);
    await kim.leave(); await settle(); expect(kim.approvals()).toEqual([]);
  });

  it("keeps what is asked of a record that was joined into another, once and with that one, and gives it back when that is undone", async () => {
    const { o, sam, kim } = await both(), of = (who: string, name: string, ask: string) => ({ v: 1, state: "asked", by: "Sam", from: "sam", ask, to: [name], people: [{ id: who, name }] });
    await sam.store("deals").set("b", { name: "Acme Ltd" }); await settle();
    const room = o.rooms.get(`${KEY}.links`);
    if (!room) throw new Error("no room");
    for (const [id, value] of [["approval:deals:a", of("kim", "Kim", "m1")], ["approval:deals:b", of("lee", "Lee", "m2")]] as const) room.entries[id] = { value, seq: ++room.head, by: "sam", at: room.head } as never;
    o.tell("links", { head: room.head }); await settle();
    const asks = (t: TeamRecords) => t.approvals().map((x) => `${x.id}: ${x.approval.ask} ${x.approval.people?.map((p) => p.name).sort().join()}`).sort();
    expect(asks(kim)).toEqual(["a: m1 Kim", "b: m2 Lee"]);
    await sam.store("deals").set("b", { name: "Acme Ltd", "~:joined": ["a"] }); await sam.store("deals").remove("a"); await settle();
    // Kim reads the one that waits for Kim. Sam asked both.
    expect(asks(kim)).toEqual(["b: m1 Kim,Lee"]); expect(kim.links("deals", "b").approval).toMatchObject({ state: "asked", ask: "m1", to: ["Lee", "Kim"].sort() });
    expect(asks(sam)).toEqual(["b: m2 Kim,Lee"]);
    await sam.store("deals").set("a", { name: "Acme", createdAt: 1 }); await sam.store("deals").set("b", { name: "Acme Ltd" }); await settle();
    expect(asks(kim)).toEqual(["a: m1 Kim", "b: m2 Lee"]);
  });

  const lines = (t: TeamRecords, id = "a") => t.comments("deals", id).map((c) => `${c.mine ? "me" : c.by}: ${c.text}`);

  it("reaches everyone who uses the records, oldest first, and only its writer can take it back", async () => {
    const { sam, kim } = await both();
    expect(kim.state().talk).toBe(true);
    await sam.comment("deals", "a", "  Who calls them?  "); await settle();
    await kim.comment("deals", "a", "I do."); await settle();
    expect(lines(sam)).toEqual(["me: Who calls them?", "Kim: I do."]);
    expect(lines(kim)).toEqual(["Sam: Who calls them?", "me: I do."]);
    const [first] = kim.comments();
    await expect(kim.uncomment(first?.key ?? "")).rejects.toThrow(/person who said it/);
    await sam.uncomment(first?.key ?? ""); await settle();
    expect(lines(kim)).toEqual(["me: I do."]);
    // The record itself is as it was.
    expect(await rowsOf(kim)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
  });

  it("keeps the name of whoever wrote it, for when they have left, and believes the Portal over it", async () => {
    const { o, sam, kim } = await both();
    await kim.comment("deals", "a", "I do."); await settle();
    expect(JSON.stringify(o.room("comments")?.entries)).toContain('"by":"Kim"');
    expect(lines(sam)).toEqual(["Kim: I do."]);
  });

  it("an answer belongs to the talk it answers in, also once the one that began it is taken back", async () => {
    const { sam, kim } = await both();
    await sam.comment("deals", "a", "Who calls them?"); await settle();
    const first = kim.comments()[0]?.key ?? "";
    await kim.comment("deals", "a", "I do.", first); await settle();
    // Answering the answer goes on in that talk.
    await sam.comment("deals", "a", "Thanks", sam.comments()[1]?.key); await settle();
    expect(sam.comments().map((c) => c.re)).toEqual([undefined, first, first]);
    await sam.uncomment(first); await settle();
    await kim.comment("deals", "a", "Done", sam.comments()[0]?.key); await settle();
    expect(kim.comments().map((c) => [c.text, c.re])).toEqual([["I do.", first], ["Thanks", first], ["Done", first]]);
  });

  it("only its writer changes the words, and it stands where it was said", async () => {
    const { sam, kim } = await both();
    await sam.comment("deals", "a", "Cal them"); await settle();
    await kim.comment("deals", "a", "OK"); await settle();
    const [first] = kim.comments(), k = first?.key ?? "";
    await expect(kim.recomment(k, "Mine now")).rejects.toThrow(/person who said it/);
    await expect(sam.recomment(k, " ")).rejects.toThrow("Write your comment first.");
    await sam.recomment(k, "Call them"); await settle();
    expect(lines(kim)).toEqual(["Sam: Call them", "me: OK"]);
    expect(kim.comments()[0]).toMatchObject({ changed: true, at: first?.at });
    await sam.uncomment(k); await settle();
    await expect(sam.recomment(k, "Again")).rejects.toThrow("This comment was taken back.");
  });

  it("anyone who may comment resolves a talk for everyone, and an answer opens it again", async () => {
    const { o, sam, kim } = await both();
    const done = (t: TeamRecords) => t.comments("deals", "a").map((c) => (c.done ? c.done.mine ? "me" : c.done.by : "open"));
    await sam.comment("deals", "a", "Who calls them?"); await settle();
    const k = sam.comments()[0]?.key ?? "";
    await kim.comment("deals", "a", "I do.", k); await settle();
    await kim.settle(kim.comments()[1]?.key ?? "", true); await settle();
    expect([done(sam), done(kim)]).toEqual([["Kim", "Kim"], ["me", "me"]]);
    await sam.settle(k, false); await settle();
    expect([done(sam), done(kim)]).toEqual([["open", "open"], ["open", "open"]]);
    await sam.settle(k, true); await settle();
    expect(done(kim)).toEqual(["Sam", "Sam"]);
    await kim.comment("deals", "a", "Wait", k); await settle();
    expect(done(sam)).toEqual(["open", "open", "open"]);
    // Each keeps one mark of their own for a talk, and none of them is a comment.
    await sam.settle(k, true); await settle();
    expect(Object.entries(o.room("comments")?.entries ?? {}).filter(([id, e]) => id.startsWith("d-") && !e.tomb)).toHaveLength(2);
    expect(lines(kim)).toEqual(["Sam: Who calls them?", "me: I do.", "me: Wait"]);
    await expect(sam.settle("nothing", true)).rejects.toThrow("This comment was taken back.");
  });

  it("whoever asked hears of an answer and that it was resolved, and changed words are not new again", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms), o = office(), sam = await o.person("sam").open(), kim = await o.person("kim").open();
      await sam.share({ copy: false }); await sam.store("deals").set("a", { name: "Acme", createdAt: 1 }); await pass(10);
      await kim.join(); await pass(5000);
      await sam.comment("deals", "a", "Who calls them?"); await pass(10);
      const k = sam.comments()[0]?.key ?? "";
      await kim.comment("deals", "a", "I do.", k); await pass(10);
      expect(sam.news().map((c) => c.said)).toEqual([{ key: kim.comments()[1]?.key, text: "I do.", answer: true }]);
      await sam.readNews(); await pass(5000);
      await kim.recomment(kim.comments()[1]?.key ?? "", "I do, today."); await pass(10);
      expect([sam.comments()[1]?.text, sam.state().news]).toEqual(["I do, today.", 0]);
      await kim.settle(k, true); await pass(10);
      expect(sam.news().map((c) => [c.by, c.said?.text, c.said?.settled])).toEqual([["Kim", "Who calls them?", true]]);
      // One's own doing is no news.
      expect(kim.news().filter((c) => c.said?.settled)).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("goes out of sight with its record, and comes back with it", async () => {
    const { sam, kim } = await both();
    await kim.comment("deals", "a", "Keep this one"); await settle();
    await sam.store("deals").remove("a"); await settle();
    expect([lines(sam), lines(kim)]).toEqual([[], []]);
    await expect(kim.comment("deals", "a", "Why?")).rejects.toThrow("Someone removed this record.");
    await kim.store("deals").set("a", { name: "Acme" }); await settle();
    expect(lines(sam)).toEqual(["Kim: Keep this one"]);
  });

  it("goes along with a record that was joined into another, and back to its own when that is undone", async () => {
    const { sam, kim } = await both();
    await sam.store("deals").set("b", { name: "Acme Ltd" }); await settle();
    await kim.comment("deals", "a", "On the old one"); await sam.comment("deals", "b", "On the new one"); await settle();
    // What is drawn beside the records hears of it once both have arrived, news or not.
    let drawn: string[] = [];
    const off = kim.onState(() => { drawn = kim.records().filter((r) => r.table === "deals").map((r) => r.id).sort(); });
    await sam.store("deals").set("b", { name: "Acme Ltd", "~:joined": ["a"] }); await sam.store("deals").remove("a"); await settle(); off();
    expect(drawn).toContain("b"); expect(drawn).not.toContain("a");
    for (const t of [sam, kim]) expect(t.comments("deals", "b").map((c) => c.text)).toEqual(["On the old one", "On the new one"]);
    expect(kim.comments().map((c) => c.id)).toEqual(["b", "b"]);
    // Somebody was still writing about the one that went: it is said about the one that stayed.
    await kim.comment("deals", "a", "Still writing"); await settle();
    expect(lines(sam, "b").at(-1)).toBe("Kim: Still writing");
    await sam.store("deals").set("a", { name: "Acme" }); await sam.store("deals").set("b", { name: "Acme Ltd" }); await settle();
    expect([lines(sam, "a"), lines(sam, "b")]).toEqual([["Kim: On the old one"], ["me: On the new one", "Kim: Still writing"]]);
  });

  it("does not come back with the same records after an app from before comments deleted the shared ones", async () => {
    const o = office(), boss = await o.person("bo", "admin", { mine: { deals: [{ id: "a", value: { name: "Acme" } }] } }).open();
    await boss.share({ copy: true }); await settle();
    await boss.comment("deals", "a", "Do not call them"); await settle();
    await boss.stop({}); await settle();
    // What that app does: it empties the tables it knows, says the records are gone, and leaves the comments.
    o.room("t-deals")?.drop();
    const control = o.room("sharing")!, was = control.entries.sharing as { value: Record<string, unknown>; seq: number };
    control.entries.sharing = { ...was, value: { ...was.value, on: false, gone: true } } as never;
    expect(Object.keys(o.room("comments")?.entries ?? {})).toHaveLength(1);
    await boss.share({ copy: true }); await settle();
    expect(await rowsOf(boss)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
    expect(lines(boss)).toEqual([]);
  });

  it("nothing empty, too long, by a viewer, or while offline", async () => {
    const { o, sam, kim } = await both("viewer");
    await sam.comment("deals", "a", "Look"); await settle();
    expect(lines(kim)).toEqual(["Sam: Look"]);
    await expect(kim.comment("deals", "a", "Hi")).rejects.toThrow(/look at these records/);
    await expect(sam.comment("deals", "a", "  ")).rejects.toThrow("Write your comment first.");
    await expect(sam.comment("deals", "a", "x".repeat(1001))).rejects.toThrow(/1,000 letters, and this one has 1,001/);
    o.state.up = false;
    // The connection goes at that very moment: it waits, and says so. From then on it is known.
    await sam.comment("deals", "a", "Just now"); await settle();
    expect(sam.comments().at(-1)).toMatchObject({ text: "Just now", mine: true, waiting: true });
    await expect(sam.comment("deals", "a", "Later")).rejects.toThrow(/offline/i);
    o.state.up = true;
    expect(JSON.stringify(o.room("comments")?.entries)).not.toContain("Later");
  });

  it("what is not a comment is not shown, and a Portal without that room leaves the records alone", async () => {
    const { o, sam } = await both();
    for (const [i, v] of [null, { t: "deals", r: "a" }, { t: "deals", r: "a", text: 4 }, { t: "deals", r: "a", text: "   " }, { t: "nowhere", r: "a", text: "Lost" }].entries()) o.room("comments")?.set(`x${i}`, v);
    await sam.comment("deals", "a", "Fine"); await settle();
    expect(sam.comments().map((c) => c.text)).toEqual(["Fine"]);
  });

  it("is deleted with the shared records, and leaves the device when sharing stops", async () => {
    const { o, sam, kim, kimP } = await both();
    await sam.comment("deals", "a", "Private to Design"); await settle();
    expect(JSON.stringify([...kimP.kv.store])).toContain("Private to Design");
    await sam.stop({}); await settle();
    expect(kim.state()).toMatchObject({ using: "mine", talk: false });
    expect(kim.comments()).toEqual([]);
    expect(JSON.stringify([...kimP.kv.store])).not.toContain("Private to Design");
    // Kept with the records, until an admin deletes them.
    const boss = await o.person("bo", "admin").open();
    await boss.deleteKept();
    expect(JSON.stringify(o.room("comments")?.entries)).not.toContain("Private to Design");
  });

  it("is new to the others until they have read it, and never to its writer", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms), o = office(), samP = o.person("sam"), kimP = o.person("kim");
      const sam = await samP.open(), kim = await kimP.open();
      await sam.share({ copy: false }); await sam.store("deals").set("a", { name: "Acme", createdAt: 1 }); await pass(10);
      await kim.join(); await pass(5000);
      await sam.comment("deals", "a", "Can you call them, @Kim?"); await pass(10);
      // One clock for every room, as on a real Portal.
      expect(kim.news()).toMatchObject([{ table: "deals", id: "a", by: "Sam", added: false, value: { name: "Acme" }, said: { text: "Can you call them, @Kim?" } }]);
      expect([kim.state().news, sam.state().news]).toEqual([1, 0]);
      kim.close();
      const again = await kimP.open(); await pass(5000);
      expect(again.state().news).toBe(1);
      await again.readNews();
      expect(again.state().news).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("going through the records together", () => {
  const entry = (at: number) => ({ v: 1, name: "Deals", table: "deals", ids: ["a", "b"], at, lead: { id: "sam", name: "Sam" }, began: 1, moved: 2, seen: [0], later: [] });
  const both = async () => {
    const o = office(), sam = await o.person("sam").open(), kim = await o.person("kim").open();
    await sam.share({ copy: false }); await sam.store("deals").set("a", { name: "Acme", createdAt: 1 }); await settle(); await kim.join(); await settle();
    return { o, sam, kim };
  };

  it("what one person moves everyone hears of, and the second of two at once is told", async () => {
    const { sam, kim } = await both(), heard = vi.fn();
    await kim.meets.list(); kim.meets.onChange(heard);
    await sam.meets.save("m-1", entry(0), 0); await settle();
    expect(heard).toHaveBeenCalled();
    expect((await kim.meets.list()).map((m) => [m.id, (m.value as { at: number }).at, m.mine])).toEqual([["m-1", 0, false]]);
    const [seen] = await kim.meets.list();
    await sam.meets.save("m-1", entry(1), (await sam.meets.list())[0]?.rev ?? 0);
    await expect(kim.meets.save("m-1", entry(0), seen?.rev ?? 0)).rejects.toThrow(/someone else/i);
  });

  it("says who is in it to the others, until they leave", async () => {
    const { sam, kim } = await both();
    await sam.meets.list(); await kim.meets.list();
    kim.meets.be("m-1");
    await vi.waitFor(() => expect(sam.meets.there("m-1")).toEqual([{ id: "kim", name: "Kim" }]));
    expect(sam.meets.there("m-2")).toEqual([]);
    kim.meets.be(null);
    await vi.waitFor(() => expect(sam.meets.there("m-1")).toEqual([]));
  });

  it("a decision is a comment on the record that says which meeting it came from, and goes like one", async () => {
    const { sam, kim } = await both();
    await sam.decide("deals", "a", "  Call them on Friday ", "m-1"); await settle();
    expect(kim.comments("deals", "a")).toMatchObject([{ text: "Call them on Friday", by: "Sam", meet: "m-1" }]);
    await sam.comment("deals", "a", "Done"); await settle();
    expect(kim.comments("deals", "a").map((c) => c.meet)).toEqual(["m-1", undefined]);
    await sam.recomment(sam.comments("deals", "a")[0]?.key ?? "", "Call them on Monday"); await settle();
    expect(kim.comments("deals", "a")[0]).toMatchObject({ text: "Call them on Monday", meet: "m-1", changed: true });
    await sam.uncomment(sam.comments("deals", "a")[0]?.key ?? ""); await settle();
    expect(kim.comments("deals", "a").map((c) => c.text)).toEqual(["Done"]);
  });

  it("goes with the shared records when they are deleted", async () => {
    const { o, sam } = await both();
    await sam.meets.save("m-1", entry(0), 0); await settle();
    await sam.stop({}); await settle();
    const boss = await o.person("bo", "admin").open();
    await boss.deleteKept();
    expect(JSON.stringify(o.room("meets")?.entries ?? {})).not.toContain("Deals");
  });
});

describe("what a new record can start from", () => {
  it("is the same for everyone, changes for all at once, and goes with the shared records", async () => {
    const o = office(), sam = await o.person("sam").open(), kim = await o.person("kim").open(), entry = (name: string) => ({ name, table: "deals", state: { set: { stage: "New" } } });
    await sam.share({ copy: false }); await settle(); await kim.join(); await settle();
    await sam.starts.save("t1", entry("Usual"), 0);
    await vi.waitFor(async () => expect((await kim.starts.list()).map((x) => [x.id, x.value, x.mine])).toEqual([["t1", expect.objectContaining(entry("Usual")), false]]));
    // Beside the views, not among them.
    expect(await kim.views.list()).toEqual([]);
    await sam.starts.save("t1", entry("Usual deal"), (await sam.starts.list())[0]?.rev ?? 0);
    await expect(kim.starts.save("t1", entry("Mine"), 1)).rejects.toThrow("Someone else changed this template first");
    await sam.stop({}); await settle();
    const boss = await o.person("bo", "admin").open();
    await boss.deleteKept();
    expect(JSON.stringify(o.room("starts")?.entries ?? {})).not.toContain("Usual");
  });
});

describe("opening the app", () => {
  it("does not wait for the Portal, and never shows private records as the shared ones", async () => {
    const o = office(), p = o.person("sam", "member", { mine: { deals: [{ id: "m", value: { name: "Private" } }] } }), first = await p.open();
    await first.share({ copy: false });
    await first.store("deals").set("a", { name: "Acme" });
    first.close();
    let answer = () => {};
    o.state.wait = new Promise<void>((r) => { answer = r; });
    const again = await openTeamRecords(p.host.host, { key: KEY, tables: ["deals"], mine: p.mine.store });
    expect(again.state()).toMatchObject({ using: "team", opening: true });
    expect(await rowsOf(again)).toEqual([]);
    // Added before they are here: it waits, and goes with them.
    const added = again.store("deals").set("x", { name: "Birch" });
    let heard = 0;
    again.store("deals").subscribe(() => { heard++; });
    answer();
    await again.opened;
    expect(heard).toBeGreaterThan(0);
    expect(again.state().opening).toBe(false);
    await added;
    expect(await rowsOf(again)).toMatchObject([{ id: "a", value: { name: "Acme" } }, { id: "x", value: { name: "Birch" } }]);
    expect(await p.mine.store("deals").load()).toMatchObject([{ id: "m" }]);
  });

  it("a person on their own records does not wait either", async () => {
    const o = office(), p = o.person("sam", "member", { mine: { deals: [{ id: "m", value: { name: "Private" } }] } });
    o.state.wait = new Promise<void>(() => {});
    const t = await openTeamRecords(p.host.host, { key: KEY, tables: ["deals"], mine: p.mine.store });
    await t.opened;
    expect(await rowsOf(t)).toHaveLength(1);
  });
});

describe("turning it off", () => {
  const started = async () => {
    const o = office(), samP = o.person("sam", "member", { mine: { deals: [{ id: "m", value: { name: "Sam's own" } }] } }), sam = await samP.open();
    await sam.share({ copy: false });
    await sam.store("deals").set("a", { name: "Acme" });
    const kimP = o.person("kim"), kim = await kimP.open();
    await kim.join();
    return { o, sam, samP, kim, kimP };
  };

  it("the person who shared can stop it; everyone is back on their own records", async () => {
    const { o, sam, kim, kimP } = await started();
    expect(sam.state().canStop).toBe(true);
    expect(kim.state().canStop).toBe(false);
    await expect(kim.stop({})).rejects.toThrow();
    await sam.stop({});
    await settle();
    for (const t of [sam, kim]) expect(t.state()).toMatchObject({ shared: false, using: "mine" });
    // An app that is empty all at once says why, to everyone but the person who did it.
    expect(kim.state().notice).toBe("Sam stopped sharing these records, so you see your own again.");
    expect(sam.state().notice).toBeUndefined();
    expect(await rowsOf(kim)).toEqual([]);
    expect(kimP.kv.keys("collab/v1/t/").filter((k) => /\/e\//.test(k) && k.includes("t-deals"))).toEqual([]);
    expect(o.room("t-deals")?.entries.a.value).toEqual({ name: "Acme" });
    // Turning it on again brings them back, and asks everyone again.
    await sam.share({ copy: false });
    await settle();
    expect(kim.state()).toMatchObject({ shared: true, using: "mine", undecided: true });
    expect(kim.state().notice).toBeUndefined();
    expect(await rowsOf(sam)).toMatchObject([{ id: "a", value: { name: "Acme" } }]);
  });

  it("what someone added offline while another stopped sharing is with their own records, and a change to someone else's is given back", async () => {
    const { o, sam, kim, kimP } = await started();
    const lost: unknown[] = [];
    kim.onLost((...l) => lost.push(l));
    await settle();
    o.state.up = false;
    await kim.store("deals").set("k1", { name: "From the train", addedById: "kim" });
    await kim.store("deals").set("a", { name: "Acme, by Kim", addedById: "sam" });
    await settle();
    o.state.up = true;
    await sam.stop({});
    kimP.host.hostEmit("portal.resync", { orgId: "org_1" });
    await tick(900);
    expect(kim.state()).toMatchObject({ using: "mine", notice: "Sam stopped sharing these records, so you see your own again. What you added and nobody got is with them." });
    expect(await rowsOf(kim)).toMatchObject([{ id: "k1", value: { name: "From the train" } }]);
    expect(lost).toMatchObject([["deals", "a", { name: "Acme, by Kim" }, "Sam stopped sharing these records before your change was sent."]]);
  });

  it("can keep a copy of the shared records, the newer one where a record is there twice", async () => {
    const { sam, samP } = await started();
    await sam.store("deals").set("m", { name: "The team's" });
    await sam.stop({ keepCopy: true });
    expect(samP.mine.rows("deals")).toMatchObject([{ id: "m", value: { name: "The team's" } }, { id: "a", value: { name: "Acme" } }]);
  });

  it("two records that the team made one stay one, in the copy and when they are shared again", async () => {
    const o = office(), samP = o.person("sam", "member", { mine: { deals: [{ id: "a", value: { name: "Acme" } }, { id: "b", value: { name: "ACME" } }] } }), sam = await samP.open();
    await sam.share({ copy: true });
    await sam.many("deals", [{ id: "a", value: { name: "Acme", "~:joined": ["b"] }, base: { name: "Acme" } }, { id: "b", value: null, base: { name: "ACME" } }], () => {});
    // On this device they are still two: what was there before is only touched with a copy.
    await sam.stop({});
    await sam.share({ copy: true });
    expect((await rowsOf(sam)).map((r) => r.id)).toEqual(["a"]);
    await sam.stop({ keepCopy: true });
    expect(samP.mine.rows("deals")).toMatchObject([{ id: "a", value: { name: "Acme", "~:joined": ["b"] } }]);
  });

  it("sharing stays on when the copy could not be saved", async () => {
    const { o, sam, samP } = await started();
    samP.mine.broken = true;
    await expect(sam.stop({ keepCopy: true })).rejects.toThrow(/copy could not be saved/);
    expect(o.room("sharing")?.entries.sharing.value.on).toBe(true);
    expect(sam.state()).toMatchObject({ shared: true, using: "team" });
  });

  it("what was shared before can be deleted after stopping, also when deleting failed the first time", async () => {
    const o = office(), ada = o.person("ada", "admin"), a = await ada.open(), kim = await o.person("kim").open();
    await a.share({ copy: false }); await a.store("deals").set("a", { name: "Acme" });
    const ask = ada.host.host.request as NonNullable<typeof ada.host.host.request>;
    ada.host.host.request = (async (method: string, path: string, body?: unknown) => { if (method === "DELETE") throw new MiniApiError("network_error", "gone"); return ask(method, path, body); }) as typeof ask;
    await expect(a.stop({ remove: true })).rejects.toThrow(/could not be deleted/);
    ada.host.host.request = ask;
    expect(a.state()).toMatchObject({ shared: false, kept: true, canDelete: true });
    await settle();
    await expect(kim.deleteKept()).rejects.toThrow("Only an owner or admin can delete the shared records.");
    await a.deleteKept();
    expect(o.room("t-deals")?.entries).toEqual({});
    expect(a.state().kept).toBe(false);
    await settle();
    expect(kim.state().kept).toBe(false);
  });

  it("only an owner or admin can delete the shared records", async () => {
    const { o, sam } = await started();
    expect(sam.state().canDelete).toBe(false);
    await expect(sam.stop({ remove: true })).rejects.toThrow();
    expect(sam.state().shared).toBe(true);
    const boss = await o.person("bo", "admin").open();
    expect(boss.state()).toMatchObject({ canStop: true, canDelete: true });
    await boss.stop({ remove: true });
    await settle();
    expect(o.room("t-deals")?.entries).toEqual({});
    expect(sam.state()).toMatchObject({ shared: false, using: "mine" });
  });
});

describe("what this device says is in use, for the app's actions while it is closed", () => {
  const mark = (p: { kv: ReturnType<typeof fakeKv> }) => p.kv.get("team/v1/in-use");
  it("names the shared copy while a person uses it, and nothing otherwise", async () => {
    const o = office(), sam = o.person("sam"), kim = o.person("kim");
    const s = await sam.open(), k = await kim.open();
    expect(await mark(sam)).toBeUndefined();
    await s.share({ copy: false });
    expect(await mark(sam)).toEqual({ at: `collab/v1/t/w:acc_1/org_1/ws_1/${KEY}.t-` });
    await settle();
    expect(await mark(kim)).toBeUndefined();
    await k.join();
    expect(await mark(kim)).toEqual({ at: `collab/v1/t/w:acc_1/org_1/ws_1/${KEY}.t-` });
    await k.leave();
    expect(await mark(kim)).toBeUndefined();
    await k.join(); await s.stop({}); await settle();
    expect(await mark(sam)).toBeUndefined();
    expect(await mark(kim)).toBeUndefined();
  });
  it("is taken away when the app opens with no team", async () => {
    const kv = fakeKv("ws_1");
    await kv.set("team/v1/in-use", { at: `collab/v1/t/w:acc_1/org_1/ws_1/${KEY}.t-` });
    const h = fakeCollabHost(personalScope("ws_1"), { kv });
    const t = await openTeamRecords(h.host, { key: KEY, tables: ["deals"], mine: privateStores().store });
    await t.checked;
    expect(await kv.get("team/v1/in-use")).toBeUndefined();
  });
});

it("moving to another workspace closes the shared records of the one before", async () => {
  const o = office(), p = o.person("sam"), t = await p.open();
  await t.share({ copy: false });
  p.host.setScope(personalScope("ws_1"));
  await settle();
  expect(t.state()).toMatchObject({ available: false, using: "mine" });
  expect(await rowsOf(t)).toEqual([]);
});

it("refuses a table or key name the Portal would not take", async () => {
  const p = office().person("sam");
  await expect(openTeamRecords(p.host.host, { key: "No Good", tables: ["deals"], mine: p.mine.store })).rejects.toThrow();
  await expect(openTeamRecords(p.host.host, { key: KEY, tables: ["Bad Name"], mine: p.mine.store })).rejects.toThrow();
});

describe("who can do what", () => {
  const LOOK = "You can look at these records but not change them.", OWN = "You can add records here and change the ones you added, not other people's.";
  async function shop() {
    const o = office();
    o.state.levels = { runs: ["boss"] };
    const ana = o.person("ana"), ben = o.person("ben");
    const a = await ana.open();
    await a.share({ copy: false });
    const b = await ben.open();
    await b.join(); await settle();
    await a.store("deals").set("a1", { name: "Ana's", addedById: "ana" });
    await b.store("deals").set("b1", { name: "Ben's", addedById: "ben" });
    await settle();
    return { o, ana, ben, a, b };
  }

  it("until somebody says so everybody changes everything, and who shared manages", async () => {
    const { a, b } = await shop();
    expect([a.state().can, a.state().canSetRoles, b.state().can, b.state().canSetRoles, b.state().canStop]).toEqual(["manage", true, "edit", false, false]);
    expect([b.roles(), b.may("edit", "deals", "a1"), b.may("add", "deals"), b.may("manage")]).toEqual([null, true, true, false]);
    await expect(b.setRole({ can: "view" })).rejects.toThrow("Only the people who manage this app");
  });

  it("an older Portal holds nobody to levels, so none are offered", async () => {
    const o = office(), a = await o.person("ana").open();
    await a.share({ copy: false });
    expect(a.state()).toMatchObject({ can: "manage", canSetRoles: false });
    await expect(a.setRole({ can: "view" })).rejects.toThrow("Portal has to be updated");
  });

  it("who adds changes their own records, and hears why not the others, before and after sending", async () => {
    const { o, a, b } = await shop();
    let drawn = 0;
    b.store("deals").subscribe(() => { drawn++; });
    await a.setRole({ can: "add" }); await settle();
    expect(a.roles()).toMatchObject({ all: "add", owner: { id: "ana", name: "Ana" }, people: {} });
    expect([b.state().can, b.state().readOnly, drawn > 0]).toEqual(["add", false, true]);
    expect([b.may("add", "deals"), b.may("edit", "deals", "b1"), b.may("edit", "deals", "a1"), b.may("remove", "deals", "a1"), b.may("edit", "deals")]).toEqual([true, true, false, false, false]);
    await b.store("deals").set("b1", { name: "Ben's, changed", addedById: "ben" });
    await b.store("deals").set("b2", { name: "New", addedById: "ben" });
    await expect(b.store("deals").set("a1", { name: "Mine now", addedById: "ana" })).rejects.toThrow(OWN);
    await expect(b.store("deals").remove("a1")).rejects.toThrow(OWN);
    await expect(b.now("deals", "a1", null)).rejects.toThrow(OWN);
    await expect(b.many("deals", [{ id: "b3", value: { n: 1 } }, { id: "a1", value: null }], () => {})).rejects.toThrow(OWN);
    // The Portal knew before this device did.
    o.state.refuse = (room) => (room.includes(".t-") ? { code: "not_yours" } : null);
    await expect(b.store("deals").set("b2", { name: "Again", addedById: "ben" })).rejects.toThrow(OWN);
    o.state.refuse = null;
    expect((await rowsOf(a)).map((r) => [r.id, r.value.name])).toEqual([["a1", "Ana's"], ["b1", "Ben's, changed"], ["b2", "New"]]);
  });

  it("one person's level goes before everybody's, and is taken back again", async () => {
    const { a, b } = await shop();
    await a.setRole({ can: "view", person: { id: "ben", name: "Ben" } }); await settle();
    expect(a.roles()).toMatchObject({ all: "edit", people: { ben: { can: "view", name: "Ben" } } });
    expect([b.state().can, b.state().readOnly, b.may("add", "deals")]).toEqual(["view", true, false]);
    await expect(b.store("deals").set("b9", { name: "x" })).rejects.toThrow(LOOK);
    await a.setRole({ can: null, person: { id: "ben", name: "Ben" } }); await settle();
    expect([b.state().can, b.state().readOnly]).toEqual(["edit", false]);
    await b.store("deals").set("b9", { name: "x" });
    await expect(a.setRole({ can: "view", person: { id: "ana", name: "Ana" } })).rejects.toThrow("You look after this app");
    // Who may manage says it as well, and still not who looks after the app.
    await a.setRole({ can: "manage", person: { id: "ben", name: "Ben" } }); await settle();
    expect(b.state()).toMatchObject({ can: "manage", canSetRoles: true, canStop: true });
    await b.setRole({ can: "view" }); await settle();
    expect(b.roles()?.owner.id).toBe("ana");
    await expect(b.setRole({ can: "view", person: { id: "ana", name: "Ana" } })).rejects.toThrow("Ana looks after this app");
  });

  it("Mini lets go of the records' names when somebody no longer sees them, when sharing stops and when what was kept is deleted", async () => {
    const { o, ana, ben, a } = await shop(), gone = (p: typeof ana) => p.host.postsOf("shared.gone").map((m) => m.payload);
    await a.setRole({ can: "view" }); await settle();
    expect(gone(ana)).toEqual([]);
    await a.setRole({ can: "none", person: { id: "ben", name: "Ben" } }); await settle();
    expect(gone(ana)).toEqual([{ under: "record:" }]);
    // From then on Mini has no names: a second person changes nothing.
    await a.setRole({ can: "none" }); await settle();
    expect(gone(ana)).toHaveLength(1);
    await a.stop({}); await settle();
    expect(gone(ana)).toHaveLength(2);
    const bossP = o.person("boss", "admin"), boss = await bossP.open();
    await boss.deleteKept();
    expect([gone(bossP), gone(ben)]).toEqual([[{ under: "record:" }], []]);
  });

  it("without access the records leave the device, and come back with it", async () => {
    const { ben, a, b } = await shop();
    const kept = () => [...ben.kv.store.keys()].filter((k) => k.includes(`${KEY}.t-deals/e/`)).length;
    expect(kept()).toBeGreaterThan(0);
    await a.setRole({ can: "none", person: { id: "ben", name: "Ben" } }); await settle(); await settle();
    expect(b.state()).toMatchObject({ using: "mine", barred: true, undecided: false, removed: false, shared: true });
    expect([await rowsOf(b), kept()]).toEqual([[], 0]);
    await expect(b.join()).rejects.toThrow("not with you");
    expect(a.people().map((p) => p.name)).toEqual(["Ana"]);
    await a.setRole({ can: "view", person: { id: "ben", name: "Ben" } }); await settle(); await settle();
    expect(b.state()).toMatchObject({ using: "team", barred: false, can: "view" });
    expect((await rowsOf(b)).map((r) => r.id)).toEqual(["a1", "b1"]);
  });

  it.each([["add", OWN], ["view", "You can look at these records but not change them."]] as const)("a change made offline that is not theirs any more is told, with the words and how far they go now: %s", async (can, says) => {
    const { o, ben, a, b } = await shop();
    const lost: unknown[] = [];
    b.onLost((_t, id, value, why) => lost.push([id, value.name, why]));
    o.state.up = false;
    await b.store("deals").set("a1", { name: "Ben was here", addedById: "ana" });
    o.state.up = true;
    // The Portal refuses it before this device has heard how far Ben goes by now.
    let say = () => {};
    o.state.slowly = { who: "ben", until: new Promise((r) => { say = r; }) };
    await a.setRole({ can });
    ben.host.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(ben.sent("t-deals")).toBeGreaterThan(0), { timeout: 5000 });
    await settle();
    o.state.slowly = null; say();
    await vi.waitFor(() => expect(lost).toEqual([["a1", "Ben was here", `${says} What you changed while offline was not saved.`]]), { timeout: 5000 });
  });

  it.each(["before", "after"])("a change that waits when the records are taken from somebody is told with its words, and goes out when they are back: sent %s this device knows", async (order) => {
    const { o, ben, a, b } = await shop();
    const lost: unknown[] = [];
    b.onLost((_t, id, value, why) => lost.push([id, value.name, why]));
    o.state.up = false;
    await b.store("deals").set("b2", { name: "From the train", addedById: "ben" });
    await settle();
    let say = () => {};
    if (order === "before") o.state.slowly = { who: "ben", until: new Promise((r) => { say = r; }) };
    o.state.up = true;
    await a.setRole({ can: "none", person: { id: "ben", name: "Ben" } });
    ben.host.hostEmit("portal.resync", { orgId: "org_1" });
    if (order === "before") {
      await vi.waitFor(() => expect(ben.sent("t-deals")).toBeGreaterThan(0), { timeout: 5000 });
      await settle();
      expect(lost).toEqual([]);
      o.state.slowly = null; say();
    }
    await vi.waitFor(() => expect(lost).toEqual([["b2", "From the train", expect.stringContaining("your change was not sent")]]), { timeout: 5000 });
    expect([b.state().barred, await rowsOf(b), o.room("t-deals")?.entries.b2]).toEqual([true, [], undefined]);
    await a.setRole({ can: "edit", person: { id: "ben", name: "Ben" } });
    await vi.waitFor(() => expect(o.room("t-deals")?.entries.b2?.value).toMatchObject({ name: "From the train" }), { timeout: 5000 });
    expect((await rowsOf(b)).map((r) => r.id)).toEqual(["a1", "b1", "b2"]);
  });

  it("somebody taken out of the workspace is told by Mini's window, with their own words and not a teammate's", async () => {
    const { o, ben, a, b } = await shop();
    const lost = vi.fn();
    b.onLost(lost);
    o.state.up = false;
    await b.store("deals").set("b2", { name: "From the train", addedById: "ben" });
    await b.store("deals").set("a1", { name: "Ana's", addedById: "ana", stage: "Won" });
    await settle();
    o.state.up = true; o.state.removed.add("ben");
    ben.host.hostEmit("portal.resync", { orgId: "org_1" });
    await vi.waitFor(() => expect(b.state().removed).toBe(true), { timeout: 5000 });
    expect(ben.host.posts.filter((p) => p.type === "toast")).toEqual([{ type: "toast", payload: { tone: "error", text: expect.stringContaining("your change was not sent"), copy: "From the train" } }]);
    expect([lost.mock.calls.length, await rowsOf(b), (await rowsOf(a)).map((r) => r.id)]).toEqual([0, [], ["a1", "b1"]]);
  });

  it("who can do what may be said before anybody sees a record, and goes with the records", async () => {
    const o = office();
    o.state.levels = { runs: ["boss"] };
    const a = await o.person("ana").open(), b = await o.person("ben").open(), boss = await o.person("boss", "owner").open();
    await a.setRole({ can: "view" });
    await a.share({ copy: false }); await settle();
    await b.join();
    expect(b.state()).toMatchObject({ can: "view", readOnly: true });
    await a.stop({}); await settle();
    // Off, but what was said stands: sharing again is not Ben's.
    expect(b.state()).toMatchObject({ canShare: false, canSetRoles: false });
    await expect(b.share({ copy: false })).rejects.toThrow("Only the people who manage this app");
    await boss.deleteKept(); await settle();
    expect(b.state().canShare).toBe(true);
    expect(o.room("sharing")?.entries.roles?.tomb).toBe(true);
  });
});

describe("a team in more than one time zone", () => {
  const was = process.env.TZ, at = (zone: string) => { process.env.TZ = zone; };
  afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  it("sees one moment, each on their own clock, and both can change the record at once", async () => {
    at("Asia/Kolkata");
    const o = office(), ravi = o.person("ravi"), tom = o.person("tom");
    const r = await ravi.open();
    await r.share({ copy: false }); await settle();
    await r.store("deals").set("a", { name: "Sign in fails", start: "2026-12-29T02:30" }); await settle();
    expect(o.room("t-deals")?.entries.a?.value).toEqual({ name: "Sign in fails", start: "2026-12-29T02:30", "~at:start": "2026-12-29T02:30+05:30" });
    at("Europe/London");
    const t = await tom.open();
    await t.join(); await settle();
    const seen = (await rowsOf(t))[0]?.value ?? {};
    expect(seen).toEqual({ name: "Sign in fails", start: "2026-12-28T21:00" });
    // Tom changes the name while Ravi moves the start: nobody is asked anything.
    await t.store("deals").set("a", { ...seen, name: "Sign in fails for some" }, seen); await settle();
    at("Asia/Kolkata");
    await r.store("deals").set("a", { name: "Sign in fails", start: "2026-12-29T02:00" }, { name: "Sign in fails", start: "2026-12-29T02:30" }); await settle();
    expect((await rowsOf(r))[0]?.value).toEqual({ name: "Sign in fails for some", start: "2026-12-29T02:00" });
    expect([t.clashes(), r.clashes()]).toEqual([[], []]);
    // Tom's Mini heard of it while this test was in India, so he opens the app again.
    at("Europe/London");
    const later = await tom.open(); await settle();
    expect((await rowsOf(later))[0]?.value).toEqual({ name: "Sign in fails for some", start: "2026-12-28T20:30" });
    await later.now("deals", "a", { name: "Again", start: "2026-12-28T20:30" }); await settle();
    expect(o.room("t-deals")?.entries.a?.value).toEqual({ name: "Again", start: "2026-12-29T02:00", "~at:start": "2026-12-29T02:00+05:30" });
  });
});

describe("what a record was before", () => {
  it("can be read where the Portal keeps it, says who, and goes back without what a teammate changed meanwhile", async () => {
    const o = office();
    const sam = await o.person("sam").open(), kim = await o.person("kim").open();
    await sam.share({ copy: false }); await settle(); await kim.join();
    // A Portal from before it kept any says nothing, and the app offers none.
    expect(kim.state()).toMatchObject({ using: "team", past: false });
    const asked: [string, string, string][] = [];
    o.state.past = (method, q, room) => {
      asked.push([method, room, [...q].filter(([k]) => !["account", "org"].includes(k)).map((x) => x.join("=")).join("&")]);
      return { days: 90, names: {}, changes: [{ id: "a", seq: 2, kind: "edit", by: "sam", began: 1, at: 2, before: { name: "Acme", stage: "New" }, after: { name: "Acme", stage: "Won" } }] };
    };
    await sam.store("deals").set("a", { name: "Acme", stage: "Won", createdAt: 1 });
    const lee = await o.person("lee").open(); await settle(); await lee.join(); await settle();
    expect(lee.state().past).toBe(true);
    const { changes } = await lee.past.read({ table: "deals", id: "a" });
    expect(changes[0]).toMatchObject({ by: { id: "sam", name: "Sam" }, mine: false, before: { stage: "New" } });
    expect(asked.at(-1)).toEqual(["GET", `${KEY}.t-deals`, "id=a"]);
    await lee.past.putBack("deals", [{ id: "a", value: { name: "Acme", stage: "New", createdAt: 1 }, base: { name: "Acme", stage: "Won", createdAt: 1 } }]);
    expect((await rowsOf(lee))[0]?.value).toMatchObject({ stage: "New" });
    // Told to the others as a change of Lee's, and not as news to Lee.
    await settle();
    expect(lee.news()).toEqual([]);
    expect((await rowsOf(sam))[0]?.value).toMatchObject({ stage: "New" });
    await lee.past.forget("deals", "a");
    expect(asked.at(-1)).toEqual(["DELETE", `${KEY}.t-deals`, "id=a"]);
    // A Mini from before that has no way to ask, whatever the Portal keeps.
    o.state.past = () => { throw new MiniApiError("not_found", "No such endpoint.", 404); };
    await expect(lee.past.read({ table: "deals", id: "a" })).rejects.toThrow("Update Mini to see what these records were before.");
    o.state.up = false; await lee.store("deals").set("b", { name: "Offline" }).catch(() => {}); await settle();
    await expect(lee.past.putBack("deals", [{ id: "a", value: { name: "x" }, base: null }])).rejects.toThrow();
  });
});
