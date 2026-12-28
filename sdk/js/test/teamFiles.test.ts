// Files of an app's shared records (docs/design/builder-team-data.md, "Files"): they follow the record, teammates open them, and
// nothing leaves a device that nobody chose to share.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollabRole, CollabScope } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { barView } from "../src/teamBar";
import type { OwnFiles } from "../src/teamFiles";
import { openTeamRecords, type RecordRow, type RecordStore } from "../src/teamRecords";
import { fakeCollabHost, fakeKv, fakePortal, teamScope, tick } from "./harness";

const KEY = "k3y9", ROOM = (id: string) => `${KEY}.f-${id}`, LIST = `${KEY}.files`;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==", ID = "mb0photo01", OTHER = "mb0paper02";
const note = (id = ID, name = "receipt.png", type = "image/png") => ({ id, name, type, size: 16 });

function office() {
  const rooms = new Map<string, ReturnType<typeof fakePortal>>(), people: { id: string; host: ReturnType<typeof fakeCollabHost> }[] = [];
  const state = { up: true, removed: new Set<string>(), refuse: null as null | ((id: string, room: string) => MiniApiError | null), calls: [] as string[] };
  const announce = (room: string) => { for (const p of people) p.host.hostEmit("portal.collab.ops", { orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `dev.test.app/${room}` }, data: { head: rooms.get(room)?.head, roomGeneration: rooms.get(room)?.roomGeneration } }); };
  function person(id: string, role: CollabRole = "member", o: { mine?: RecordRow[]; files?: Record<string, string>; kv?: ReturnType<typeof fakeKv> } = {}) {
    const scope: CollabScope = { ...teamScope(role), self: { id, name: id[0]?.toUpperCase() + id.slice(1) } };
    const kv = o.kv ?? fakeKv(scope.workspaceId), rows = new Map((o.mine ?? []).map((r) => [r.id, r])), files = new Map(Object.entries(o.files ?? {}));
    const host = fakeCollabHost(scope, { kv, async request(method, path, body) {
      if (state.removed.has(id)) throw new MiniApiError("not_found", "Workspace not found.", 404);
      if (!state.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
      const name = decodeURIComponent(path.split("?")[0]?.split("/")[6] ?? ""), room = rooms.get(name) ?? fakePortal();
      if (method !== "GET") rooms.set(name, room);
      state.calls.push(`${id} ${method} ${name}`);
      const no = state.refuse?.(id, name);
      if (no && method !== "GET") throw no;
      if (method === "DELETE") { rooms.delete(name); announce(name); return { ok: true, deleted: true }; }
      room.who = id;
      room.clock = Date.now() + state.calls.length;
      const res = await room.request(method, path, body);
      if (method === "POST" && path.includes("/ops")) announce(name);
      return res;
    } });
    people.push({ id, host });
    const own: OwnFiles = { ids: async () => [...files.keys()], read: async (f) => files.get(f) ?? null, write: async (f, a) => void files.set(f, a) };
    const store: RecordStore = { load: async () => [...rows.values()], set: async (r, value) => void rows.set(r, { id: r, value, at: Date.now() }), remove: async (r) => void rows.delete(r), subscribe: () => () => {}, readOnly: false };
    const open = async () => { const t = await openTeamRecords(host.host, { key: KEY, tables: ["bills"], mine: () => store, files: { fields: { bills: ["photo"] }, own } }); await t.checked; await tick(20); return t; };
    return { host, files, rows, kv, open };
  }
  return { rooms, person, state, pieces: (id = ID) => Object.keys(rooms.get(ROOM(id))?.entries ?? {}).length };
}
const wait = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await tick(10); expect(ok()).toBe(true); };
afterEach(() => vi.useRealTimers());

describe("a file on a shared record", () => {
  it("follows the record to the workspace, and a teammate, a viewer and a guest open it", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { title: "Taxi", photo: note() });
    await wait(() => o.pieces() === 1 && !!o.rooms.get(LIST)?.entries[ID]);
    for (const [id, role] of [["kim", "member"], ["vi", "viewer"], ["gil", "guest"]] as const) {
      const k = await o.person(id, role).open();
      await k.join();
      await tick(20);
      expect((await k.store("bills").load())[0]?.value.photo).toEqual(note());
      expect(await k.files?.url(note())).toBe(PNG);
      k.close();
    }
    t.close();
  });

  it("a large one goes in parts and arrives as it was", async () => {
    const big = `data:application/pdf;base64,${"QUJD".repeat(300_000)}`;
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: big } }), t = await sam.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note(ID, "deed.pdf", "application/pdf") });
    await wait(() => o.pieces() === 20);
    for (const e of Object.values(o.rooms.get(ROOM(ID))?.entries ?? {})) expect(JSON.stringify(e.value).length).toBeLessThan(64 * 1024);
    const k = await o.person("kim").open();
    await k.join();
    expect(await k.files?.url(note(ID, "deed.pdf", "application/pdf"))).toBe(big);
  });

  it("a record that came before its file: the teammate who looks gets it when it arrives", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open(), k = await o.person("kim").open();
    await t.share({ copy: false });
    await tick(20);
    await k.join();
    let hold = true;
    o.state.refuse = (_id, room) => (hold && room === ROOM(ID) ? new MiniApiError("network_error", "slow") : null);
    await t.store("bills").set("a", { photo: note() });
    await tick(20);
    let got = "";
    void k.files?.url(note()).then((a) => { got = a; });
    await tick(50);
    expect(got).toBe("");
    hold = false;
    // The next thing that happens in the app sends it again.
    await t.store("bills").set("b", { title: "Bus" });
    await wait(() => got === PNG);
  });

  it("added while offline, it goes when the connection is back", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    o.state.up = false;
    void t.store("bills").set("a", { photo: note() }).catch(() => {});
    await tick(50);
    expect(o.pieces()).toBe(0);
    o.state.up = true;
    sam.host.hostEmit("hello", {});
    await wait(() => o.pieces() === 1);
  });

  it("is kept on the device of who looked at it, for when they are offline; one never looked at says so", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG, [OTHER]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await t.store("bills").set("b", { photo: note(OTHER) });
    await wait(() => o.pieces() === 1 && o.pieces(OTHER) === 1);
    const kim = o.person("kim"), k = await kim.open();
    await k.join();
    await k.files?.url(note());
    await tick(30);
    k.close();
    o.state.up = false;
    const again = await kim.open();
    expect(await again.files?.url(note())).toBe(PNG);
    await expect(again.files?.url(note(OTHER))).rejects.toThrow(/offline/);
  });
});

describe("nothing goes that nobody shared", () => {
  it("private records and their files stay on the device", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open();
    await t.store("bills").set("a", { photo: note() });
    await tick(50);
    expect(JSON.stringify([...o.rooms.values()].map((r) => r.entries))).not.toContain("iVBOR");
  });

  it("the records shared with a copy bring their files; shared without, the files stay", async () => {
    const mine = [{ id: "a", value: { photo: note() }, at: 5 }];
    const o = office(), t = await o.person("sam", "member", { mine, files: { [ID]: PNG } }).open();
    await t.share({ copy: true });
    await wait(() => o.pieces() === 1);
    const o2 = office(), u = await o2.person("sam", "member", { mine, files: { [ID]: PNG } }).open();
    await u.share({ copy: false });
    await tick(50);
    expect(o2.pieces()).toBe(0);
  });

  it("a file from before this version is offered, and goes only when its owner says so", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), first = await sam.open();
    await first.share({ copy: false });
    first.close();
    // An earlier version of the app wrote the record and kept the file here.
    o.rooms.get(`${KEY}.t-bills`)?.set("a", { title: "Old", photo: note() });
    const t = await sam.open();
    await wait(() => t.files?.held() === 1);
    expect(o.pieces()).toBe(0);
    const view = barView(t.state(), "none", 0, t);
    expect(view?.choices.map((c) => c.label)).toContain("Share 1 file");
    const ask = barView(t.state(), "files", 0, t);
    expect(ask?.text).toBe("Share 1 file with Design?");
    await ask?.choices.find((c) => c.primary)?.run?.();
    await wait(() => o.pieces() === 1);
    expect(t.files?.held()).toBe(0);
    t.close();
    // Said once: it is not asked again.
    const next = await sam.open();
    await tick(50);
    expect(next.files?.held()).toBe(0);
  });

  it("kept here when its owner says so, and a teammate is told", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), first = await sam.open();
    await first.share({ copy: false });
    first.close();
    const room = o.rooms.get(`${KEY}.t-bills`);
    if (room) room.clock = Date.now() - 60 * 60_000;
    room?.set("a", { photo: note() });
    const t = await sam.open();
    await wait(() => t.files?.held() === 1);
    await t.files?.keepHeld();
    t.close();
    const next = await sam.open();
    await tick(50);
    expect(next.files?.held()).toBe(0);
    expect(o.pieces()).toBe(0);
    const k = await o.person("kim").open();
    await k.join();
    await expect(k.files?.url(note())).rejects.toThrow(/not reached the team yet/);
  });

  it("refused by the Portal, it is said once and not tried for ever", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    o.state.refuse = (_id, room) => (room === LIST ? new MiniApiError("invalid_input", "This room is full", 413) : null);
    await t.store("bills").set("a", { photo: note() });
    await wait(() => !!t.state().notice);
    expect(t.state().notice).toMatch(/no more room for shared files/);
    const n = o.state.calls.length;
    await t.store("bills").set("b", { title: "Bus" });
    await tick(50);
    expect(o.state.calls.slice(n).filter((c) => c.includes(LIST))).toEqual([]);
  });
});

describe("when it ends", () => {
  it("stop and keep a copy brings teammates' files along", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG } }), t = await sam.open();
    const ann = o.person("ann", "admin"), a = await ann.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await wait(() => o.pieces() === 1);
    await tick(20);
    await a.join();
    await a.stop({ keepCopy: true });
    expect(ann.files.get(ID)).toBe(PNG);
    expect(ann.rows.get("a")?.value.photo).toEqual(note());
  });

  it("stop and delete takes the files off the Portal, and their copies off a teammate's device", async () => {
    const o = office(), sam = o.person("sam", "admin", { files: { [ID]: PNG } }), t = await sam.open(), kim = o.person("kim"), k = await kim.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await wait(() => o.pieces() === 1);
    await k.join();
    await k.files?.url(note());
    await wait(() => JSON.stringify([...kim.kv.store]).includes("iVBOR"));
    await t.stop({ remove: true });
    await tick(50);
    expect(o.rooms.has(ROOM(ID))).toBe(false);
    expect(o.rooms.has(LIST)).toBe(false);
    expect(JSON.stringify([...kim.kv.store])).not.toContain("iVBOR");
    // Sharing anew sends it again.
    await t.share({ copy: false });
    await t.store("bills").set("b", { photo: note() });
    await wait(() => o.pieces() === 1);
  });

  it("files left by an earlier Mini that deleted the records alone go when an admin has the app open, and not for a member", async () => {
    const o = office(), sam = o.person("sam", "admin", { files: { [ID]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await wait(() => o.pieces() === 1);
    t.close();
    const say = (value: unknown) => sam.host.host.request?.("POST", `/api/v1/collab/workspace/ws_1/${KEY}.sharing/ops`, { session: "older_mini", ops: [{ op: "set", id: "sharing", value }] });
    const was = o.rooms.get(`${KEY}.sharing`)?.entries.sharing?.value as object;
    await say({ ...was, on: false });
    o.rooms.delete(`${KEY}.t-bills`);
    await say({ ...was, on: false, gone: true });
    (await o.person("kim").open()).close();
    expect(o.pieces()).toBe(1);
    const back = await sam.open();
    await wait(() => !o.rooms.has(ROOM(ID)));
    expect(o.rooms.get(LIST)?.entries[ID]?.tomb).toBe(true);
    // Looked at once, and what is shared after it stays.
    const reads = () => o.state.calls.filter((c) => c.endsWith(LIST)).length, before = reads();
    sam.host.hostEmit("hello", {});
    await tick(20);
    expect(reads()).toBe(before);
    await back.share({ copy: false });
    await back.store("bills").set("b", { photo: note() });
    await wait(() => o.pieces() === 1);
    sam.host.hostEmit("hello", {});
    await tick(30);
    expect(o.pieces()).toBe(1);
    back.close();
  });

  it("someone removed from the workspace keeps no copies", async () => {
    const o = office(), sam = o.person("sam", "admin", { files: { [ID]: PNG } }), t = await sam.open(), kim = o.person("kim"), k = await kim.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await wait(() => o.pieces() === 1);
    await k.join();
    await k.files?.url(note());
    await tick(30);
    o.state.removed.add("kim");
    kim.host.hostEmit("hello", {});
    await wait(() => !JSON.stringify([...kim.kv.store]).includes("iVBOR"));
  });

  it("a file nobody names is marked, goes after a week, and stays when its record is put back meanwhile", async () => {
    const o = office(), sam = o.person("sam", "member", { files: { [ID]: PNG, [OTHER]: PNG } }), t = await sam.open();
    await t.share({ copy: false });
    await t.store("bills").set("a", { photo: note() });
    await t.store("bills").set("b", { photo: note(OTHER) });
    await wait(() => o.pieces() === 1 && o.pieces(OTHER) === 1);
    await t.store("bills").remove("a");
    await t.store("bills").remove("b");
    await tick(20);
    t.close();
    const day = 24 * 60 * 60_000, real = Date.now;
    const later = async (days: number, run: (k: Awaited<ReturnType<typeof sam.open>>) => Promise<void>) => {
      const now = vi.spyOn(Date, "now").mockImplementation(() => real() + days * day);
      const k = await sam.open();
      await tick(60);
      await run(k);
      k.close();
      now.mockRestore();
    };
    await later(2, async () => {});
    expect(o.rooms.get(LIST)?.entries[ID]?.value.gone).toBeGreaterThan(0);
    expect(o.pieces()).toBe(1);
    await later(3, async (k) => { await k.store("bills").set("b", { photo: note(OTHER) }); await tick(20); });
    await later(12, async () => {});
    expect(Object.values(o.rooms.get(ROOM(ID))?.entries ?? {}).every((e) => e.tomb)).toBe(true);
    expect(o.rooms.get(LIST)?.entries[ID]?.tomb).toBe(true);
    expect(o.rooms.get(LIST)?.entries[OTHER]?.value.gone).toBeUndefined();
    expect(Object.values(o.rooms.get(ROOM(OTHER))?.entries ?? {}).some((e) => !e.tomb)).toBe(true);
  });
});
