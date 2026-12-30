// One person's own records, views and layout on two computers (docs/design/builder-own-devices.md).
import { afterEach, describe, expect, it } from "vitest";
import { makeKv, type Kv } from "../src/caps";
import { MiniApiError } from "../src/errors";
import { openOwnDevices, type OwnDevices, type OwnKept } from "../src/ownDevices";
import { ownHost } from "../src/ownDevicesHost";
import { createTestHost } from "../src/testing";
import { fakeCollabHost, fakePortal, personalScope, teamScope, tick } from "./harness";

const opened: OwnDevices[] = [];
afterEach(() => { for (const d of opened.splice(0)) d.close(); });

/** One Portal; each computer has its own storage, and the page in it writes there. */
function home() {
  const rooms = new Map<string, ReturnType<typeof fakePortal>>();
  const state = { up: true, old: false, full: false };
  const hosts: { host: ReturnType<typeof fakeCollabHost>; who: string }[] = [];
  let n = 0;
  function computer(who = "kim", o: { without?: string[]; personal?: boolean } = {}) {
    const memory = createTestHost({ kvWithout: o.without ?? [] }), watchers: ((keys: string[] | null) => void)[] = [];
    const cap = async (c: string, op: string, args: any) => {
      const { expectedWorkspace: _, ...rest } = args ?? {};
      const plain = op.endsWith("Guarded") ? op.slice(0, -"Guarded".length) : op;
      const r: any = await memory.ctx.cap(c, plain, rest);
      const keys = plain === "set" || plain === "delete" ? [rest.key] : plain === "setMany" ? Object.keys(rest.entries) : plain === "compareExchange" && r.swapped ? [rest.key] : [];
      if (keys.length) queueMicrotask(() => { for (const fn of watchers) fn(keys); });
      return r;
    };
    const kv = makeKv({ cap } as never, { cacheTtlMs: 0 }) as Kv;
    const id = `${who}${++n}`;
    const scope = { ...teamScope("member"), self: { id: who, name: who } };
    const requests: string[] = [];
    const host = fakeCollabHost(o.personal ? personalScope() : scope, {
      kv: kv as never,
      async request(method, path, body: any) {
        requests.push(`${method} ${path}`);
        if (!state.up) throw new MiniApiError("network_error", "Down.");
        if (state.old) throw new MiniApiError("invalid_input", "A room belongs to a workspace or a project.", 400);
        const name = `${who}/${decodeURIComponent(path.split("?")[0]?.split("/")[6] ?? "")}`;
        expect(path).toContain("/collab/person/");
        let room = rooms.get(name);
        if (!room) { room = fakePortal(); rooms.set(name, room); }
        const say = (data: object) => { for (const h of hosts) if (h.who === who) h.host.hostEmit("portal.collab.ops", { target: { kind: "collab", id: `dev.test.app/${name.split("/")[1]}` }, data }); };
        if (method === "DELETE") { const had = room.head > 0; room.drop(); if (had) say({ deleted: true, head: 0 }); return { ok: true }; }
        if (state.full && method === "POST" && name.includes(".t-")) throw new MiniApiError("invalid_input", "This room is full.", 413, { entries: 2001 });
        const r = await room.request(method, path, body);
        if (method === "POST") say({ head: room.head, roomGeneration: room.roomGeneration, session: body.session });
        return r;
      },
    });
    hosts.push({ host, who });
    const kept: OwnKept = { records: "tb:", settings: "ls:", stays: ["app:widget"], lists: ["app:views:", "app:starts:"], counts: ["app:numbers"], watch: (fn) => { watchers.push(fn); } };
    const open = async () => { const d = openOwnDevices(ownHost(host.host), { key: "k3y9", tables: ["deals"], kept }); opened.push(d); await d.ready; return d; };
    let clock = 1000 * n;
    const put = (row: string, value: object) => kv.set(`tb:deals:${row}`, { id: row, createdAt: 1, ...value, updatedAt: ++clock });
    return {
      id, kv, host, open, put, requests, watchers,
      drop: (row: string) => kv.delete(`tb:deals:${row}`),
      rows: async () => Object.fromEntries((await kv.getPrefix!<any>("tb:deals:")).map((r) => { const { id: rid, updatedAt: _u, createdAt: _c, ...v } = r.value; expect(r.key).toBe(`tb:deals:${rid}`); return [rid, v]; })),
      setting: (k: string) => kv.get<string>(`ls:${k}`),
      set: (k: string, v: unknown) => kv.set(`ls:${k}`, typeof v === "string" ? v : JSON.stringify(v)),
    };
  }
  return { computer, rooms, state, told: () => JSON.stringify([...rooms.values()].map((r) => [r.entries, r.calls])) };
}
/** Longer than a change waits before it goes. */
const soon = async () => { await new Promise((r) => setTimeout(r, 1400)); await tick(20); };

describe("off until the person turns it on", () => {
  it("nothing leaves the computer before that, and nothing is there for it in a personal workspace or with an older Portal", async () => {
    const h = home(), a = h.computer();
    await a.put("a", { name: "Secret" });
    const d = await a.open();
    expect(d.state()).toMatchObject({ at: "off" });
    await a.put("b", { name: "Secret too" });
    await soon();
    expect(h.told()).not.toContain("Secret");

    const p = h.computer("kim", { personal: true }), mine = await p.open();
    expect(mine.state().at).toBe("none");
    expect(p.requests).toEqual([]);
    await expect(mine.start()).rejects.toThrow(/workspace/);

    h.state.old = true;
    expect((await h.computer().open()).state().at).toBe("none");
    h.state.old = false;
    // A Mini that cannot write only over what was read is not asked to.
    const without = await h.computer("kim", { without: ["compareExchange"] }).open();
    await expect(without.start().then(() => without.state())).resolves.toBeDefined();
  });
});

describe("two computers of one person", () => {
  async function both() {
    const h = home(), a = h.computer(), b = h.computer();
    await a.put("a", { name: "Acme", stage: "New" });
    await a.set("app:views:deals", [{ id: "v1", name: "Big ones", state: { min: 5 } }]);
    await a.set("app:view:deals", "board");
    await a.set("app:widget", "only here");
    const da = await a.open();
    await da.start();
    const db = await b.open();
    return { h, a, b, da, db };
  }

  it("records, saved views and layout are on the other one, and changes go both ways while both are open", async () => {
    const { a, b, da, db } = await both();
    expect([da.state().at, db.state().at]).toEqual(["on", "on"]);
    expect(await b.rows()).toEqual({ a: { name: "Acme", stage: "New" } });
    expect(JSON.parse((await b.setting("app:views:deals")) ?? "")).toMatchObject([{ id: "v1", name: "Big ones" }]);
    expect(await b.setting("app:view:deals")).toBe("board");
    expect(await b.setting("app:widget")).toBeUndefined();

    await b.put("a", { name: "Acme", stage: "Won" });
    await b.put("b", { name: "Bolt" });
    await soon();
    await tick(200);
    expect(await a.rows()).toEqual({ a: { name: "Acme", stage: "Won" }, b: { name: "Bolt" } });
    await a.drop("b");
    await soon();
    await tick(200);
    expect(await b.rows()).toEqual({ a: { name: "Acme", stage: "Won" } });
    expect(da.state()).toMatchObject({ clashes: 0 });
    // What came in is not sent back.
    const sent = a.requests.length;
    await soon();
    expect(a.requests.length).toBe(sent);
  });

  it("different fields changed apart are put together, the same one is asked about, and both can be chosen", async () => {
    const { h, a, b, da, db } = await both();
    h.state.up = false;
    await a.put("a", { name: "Acme Ltd", stage: "Won" });
    await b.put("a", { name: "Acme", stage: "Lost", value: 9 });
    await a.set("app:views:deals", [{ id: "v1", name: "Big ones", state: { min: 5 } }, { id: "v2", name: "Mine" }]);
    await a.set("app:starts:deals", [{ id: "t1", name: "New client" }]);
    await b.set("app:starts:deals", [{ id: "t2", name: "Renewal" }]);
    await b.set("app:views:deals", [{ id: "v1", name: "Large", state: { min: 5 } }, { id: "v3", name: "Late" }]);
    h.state.up = true;
    await da.sync();
    await db.sync();
    await da.sync();
    for (const c of [a, b]) {
      expect(await c.rows()).toEqual({ a: { name: "Acme Ltd", stage: "Won", value: 9 } });
      expect(JSON.parse((await c.setting("app:views:deals")) ?? "").map((v: any) => v.name).sort()).toEqual(["Large", "Late", "Mine"]);
      expect(JSON.parse((await c.setting("app:starts:deals")) ?? "").map((v: any) => v.name).sort()).toEqual(["New client", "Renewal"]);
    }
    expect(da.clashes()).toEqual([]);
    expect(db.clashes()).toMatchObject([{ table: "deals", id: "a", field: "stage", mine: "Lost", theirs: "Won", value: { name: "Acme Ltd" } }]);
    // The question is still there after the app was closed.
    db.close();
    const again = await b.open();
    expect(again.state().clashes).toBe(1);
    await again.settle(again.clashes()[0]!.key, "mine");
    await da.sync();
    expect(await a.rows()).toEqual({ a: { name: "Acme Ltd", stage: "Lost", value: 9 } });
    expect(again.clashes()).toEqual([]);
  });

  it("numbers that both gave while apart are no question, and the count goes on from the higher one", async () => {
    const h = home(), a = h.computer(), b = h.computer();
    await a.put("r1", { name: "One", "~:no": "INV-0001" }); await a.set("app:numbers", { deals: { "INV-": 1 } });
    const da = await a.open(); await da.start();
    const db = await b.open(); await soon();
    h.state.up = false;
    await a.put("r2", { name: "Here", "~:no": "INV-0002" }); await a.set("app:numbers", { deals: { "INV-": 2 } });
    await b.put("r3", { name: "There", "~:no": "INV-0002" }); await b.put("r4", { name: "There too", "~:no": "INV-0003" }); await b.set("app:numbers", { deals: { "INV-": 3, "2027/": 1 } });
    await soon();
    h.state.up = true;
    await da.sync(); await db.sync(); await da.sync(); await soon();
    for (const c of [a, b]) expect(JSON.parse(String(await c.setting("app:numbers")))).toEqual({ deals: { "INV-": 3, "2027/": 1 } });
    // Each page saw two alike and gave the later one the next, as far as it knew.
    h.state.up = false;
    await a.put("r3", { name: "There", "~:no": "INV-0004" }); await b.put("r3", { name: "There", "~:no": "INV-0005" });
    await soon();
    h.state.up = true;
    await da.sync(); await db.sync(); await da.sync(); await soon();
    expect((await a.rows()).r3).toEqual((await b.rows()).r3);
    expect([da.clashes(), db.clashes()]).toEqual([[], []]);
  }, 20_000);
  it("a record removed on one and changed on the other stays, and that is said", async () => {
    const { a, b, da, db } = await both();
    await a.put("c", { name: "C" });
    await da.sync(); await db.sync();
    await a.drop("a"); await b.put("a", { name: "Acme", stage: "Won" });
    await b.drop("c"); await a.put("c", { name: "C2" });
    await da.sync(); await db.sync(); await da.sync();
    expect(await a.rows()).toEqual(await b.rows());
    expect(await a.rows()).toEqual({ a: { name: "Acme", stage: "Won" }, c: { name: "C2" } });
    expect(db.state().notice).toMatch(/removed on your other computer. It is kept/);
    expect(db.state().notice).toMatch(/so it is back/);
  });

  it("what the page saves in the same moment is not written over", async () => {
    const { a, b, da, db } = await both();
    await b.put("a", { name: "Acme", stage: "Won" });
    await db.sync();
    const real = a.kv.compareExchange!.bind(a.kv);
    let once = true;
    a.kv.compareExchange = async (k, was, next, ws) => { if (once && k === "tb:deals:a") { once = false; await a.put("a", { name: "Typed just now", stage: "New" }); } return real(k, was, next, ws); };
    await da.sync(); await db.sync();
    expect(await a.rows()).toEqual({ a: { name: "Typed just now", stage: "Won" } });
    expect(await b.rows()).toEqual(await a.rows());
  });

  it("a computer with records of its own is asked first, and nobody else is told anything", async () => {
    const { h, b } = await both(), c = h.computer(), other = h.computer("lee");
    await c.put("z", { name: "Zed" });
    const dc = await c.open();
    expect(dc.state().at).toBe("asked");
    expect(await c.rows()).toEqual({ z: { name: "Zed" } });
    await dc.leave();
    expect(dc.state().at).toBe("off");
    expect((await c.open()).state().at).toBe("off");
    await dc.start();
    await tick(300);
    expect(await c.rows()).toEqual({ a: { name: "Acme", stage: "New" }, z: { name: "Zed" } });
    expect(await b.rows()).toEqual(await c.rows());
    const lee = await other.open();
    expect(lee.state().at).toBe("off");
    expect(await other.rows()).toEqual({});
  });

  it("stopping for all deletes the copy; each computer keeps what it has", async () => {
    const { h, a, b, da, db } = await both();
    await da.stop();
    await tick(100);
    expect([...h.rooms.values()].every((r) => Object.keys(r.entries).length === 0)).toBe(true);
    expect(db.state()).toMatchObject({ at: "off", notice: expect.stringMatching(/What is here stays here/) });
    expect(await b.rows()).toEqual(await a.rows());
    await b.put("n", { name: "New" });
    await soon();
    expect(h.told()).not.toContain('"New","seq"');
    expect(await a.rows()).toEqual({ a: { name: "Acme", stage: "New" } });
    // On again later: what was removed meanwhile does not come back by itself from the old copy.
    await a.drop("a");
    await da.start();
    expect(await a.rows()).toEqual({});
  });

  it("a room that came back from a backup, or was lost, takes nothing away here", async () => {
    const { h, a, b, da, db } = await both();
    const room = [...h.rooms].find(([n]) => n.endsWith("t-deals"))![1];
    const early = room.backup();
    await a.put("later", { name: "Later" });
    await da.sync(); await db.sync();
    room.restore(early);
    await da.sync(); await db.sync();
    expect(Object.keys(await a.rows()).sort()).toEqual(["a", "later"]);
    room.drop();
    await da.sync(); await db.sync();
    expect(Object.keys(await a.rows()).sort()).toEqual(["a", "later"]);
    expect(await b.rows()).toEqual(await a.rows());
  });

  it("offline it says so and goes on later; what does not fit is said, and nothing is half on", async () => {
    const { h, a, da } = await both();
    h.state.up = false;
    await a.put("o", { name: "Offline" });
    await soon();
    expect(da.state()).toMatchObject({ at: "on", offline: true });
    da.close();
    const later = await a.open();
    expect(later.state()).toMatchObject({ at: "on", offline: true });
    h.state.up = true;
    await later.sync();
    expect(later.state().offline).toBe(false);
    expect(h.told()).toContain("Offline");

    const f = home(), c = f.computer();
    await c.put("a", { name: "A" });
    const dc = await c.open();
    f.state.full = true;
    await expect(dc.start()).rejects.toThrow(/more in it than can be kept/);
    expect(dc.state().at).toBe("off");
    f.state.full = false;
    await c.put("big", { text: "x".repeat(70_000) });
    await dc.start();
    expect(dc.state()).toMatchObject({ at: "on", large: 1 });
  });
});
