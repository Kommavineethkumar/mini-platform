// The saved views a team shares on an app's records (src/teamKept.ts): one room of its own, held to the app's levels.
import { describe, expect, it, vi } from "vitest";
import type { CollabRole, CollabScope } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { openTeamRecords, type RecordStore } from "../src/teamRecords";
import { fakeCollabHost, fakeKv, fakePortal, teamScope, tick } from "./harness";

const KEY = "k3y9";
const settle = () => tick(30);
const view = (name: string) => ({ name, table: "deals", state: { by: { stage: name }, sort: "-value" } });
const none: RecordStore = { load: async () => [], set: async () => {}, remove: async () => {}, subscribe: () => () => {}, readOnly: false };

function office() {
  const rooms = new Map<string, ReturnType<typeof fakePortal>>();
  const hosts: ReturnType<typeof fakeCollabHost>[] = [];
  const state = { up: true };
  const asked: string[] = [];
  const announce = (room: string, data: Record<string, unknown>) => { for (const h of hosts) h.hostEmit("portal.collab.ops", { orgId: "org_1", account: "acc_1", scope: { kind: "workspace", workspaceId: "ws_1" }, target: { kind: "collab", id: `dev.test.app/${room}` }, data }); };
  async function person(id: string, role: CollabRole = "member") {
    const scope: CollabScope = { ...teamScope(role), self: { id, name: id[0]?.toUpperCase() + id.slice(1) } };
    const host = fakeCollabHost(scope, {
      kv: fakeKv(scope.workspaceId),
      async request(method, path, body) {
        if (!state.up) throw new MiniApiError("network_error", "The portal cannot be reached.");
        const name = decodeURIComponent(path.split("?")[0]?.split("/")[6] ?? "");
        asked.push(`${id} ${method} ${name}`);
        const room = rooms.get(name) ?? fakePortal();
        rooms.set(name, room);
        if (method === "DELETE") { room.drop(); announce(name, { deleted: true, head: 0, roomGeneration: room.roomGeneration }); return { ok: true, deleted: true }; }
        room.who = id;
        room.clock = Math.max(...[...rooms.values()].map((r) => r.clock));
        const res = await room.request(method, path, body);
        if (method === "POST" && path.includes("/ops")) announce(name, { head: room.head, roomGeneration: room.roomGeneration, session: (body as { session?: string }).session });
        return res;
      },
    });
    hosts.push(host);
    const team = await openTeamRecords(host.host, { key: KEY, tables: ["deals"], mine: () => none });
    await team.checked;
    return { host, team };
  }
  return { person, state, asked, entries: () => rooms.get(`${KEY}.views`)?.entries ?? {} };
}
const two = async (role: CollabRole = "member") => {
  const o = office(), ana = await o.person("ana", "admin"), ben = await o.person("ben", role);
  await ana.team.share({ copy: false });
  await settle();
  await ben.team.join();
  await settle();
  return { o, ana: ana.team, ben: ben.team, benHost: ben.host };
};
const names = async (t: { views: { list(): Promise<{ value: unknown }[]> } }) => (await t.views.list()).map((r) => (r.value as { name: string }).name);

describe("saved views a team shares", () => {
  it("are asked for only once somebody opens them, and not while the records are private", async () => {
    const o = office(), ana = await o.person("ana");
    await expect(ana.team.views.list()).rejects.toThrow();
    expect(ana.team.views.may()).toBe(false);
    await ana.team.share({ copy: false });
    await settle();
    expect(o.asked.some((a) => a.includes(".views"))).toBe(false);
    expect(await ana.team.views.list()).toEqual([]);
    expect(o.asked).toContain(`ana GET ${KEY}.views`);
  });

  it("one person makes one, the others see it at once, and whose it is stays when somebody else changes it", async () => {
    const { ana, ben } = await two();
    const heard = vi.fn();
    await ben.views.list();
    ben.views.onChange(heard);
    await ana.views.save("r1", view("Week"), 0);
    await settle();
    expect(heard).toHaveBeenCalled();
    const [r] = await ben.views.list();
    expect(r).toMatchObject({ id: "r1", value: view("Week"), by: "Ana", mine: false });
    await ben.views.save("r1", view("Month"), r?.rev);
    await settle();
    expect(await ana.views.list()).toMatchObject([{ id: "r1", value: view("Month"), by: "Ana", mine: true }]);
    await ben.views.remove("r1", (await ben.views.list())[0]?.rev);
    await settle();
    expect(await names(ana)).toEqual([]);
  });

  it("does not write over a change it has not seen, and says so", async () => {
    const { ana, ben } = await two();
    await ana.views.save("r1", view("Week"), 0);
    await settle();
    const rev = (await ben.views.list())[0]?.rev;
    await ana.views.save("r1", view("By Ana"), (await ana.views.list())[0]?.rev);
    await settle();
    await expect(ben.views.save("r1", view("By Ben"), rev)).rejects.toThrow("Someone else changed this view first");
    await expect(ben.views.remove("r1", rev)).rejects.toThrow("Someone else changed this view first");
    expect(await names(ben)).toEqual(["By Ana"]);
  });

  it("lets someone who may only look read them and change none", async () => {
    const { o, ana, ben } = await two("viewer");
    await ana.views.save("r1", view("Week"), 0);
    await settle();
    expect(await names(ben)).toEqual(["Week"]);
    expect([ben.views.may(), ben.views.may("r1")]).toEqual([false, false]);
    await expect(ben.views.save("r2", view("Mine"), 0)).rejects.toThrow("not change it");
    await expect(ben.views.remove("r1")).rejects.toThrow("not change it");
    expect(Object.keys(o.entries())).toEqual(["r1"]);
  });

  it("refuses a change while the Portal is away rather than keep it for later", async () => {
    const { o, ana } = await two();
    await ana.views.save("r1", view("Week"), 0);
    o.state.up = false;
    await expect(ana.views.save("r2", view("Later"), 0)).rejects.toThrow();
    o.state.up = true;
    await settle();
    expect(Object.keys(o.entries())).toEqual(["r1"]);
  });

  it("has a limit, in size and in number", async () => {
    const { ana } = await two();
    await expect(ana.views.save("big", { ...view("Big"), more: "x".repeat(9_000) }, 0)).rejects.toThrow("holds too much");
    for (let i = 0; i < 60; i++) await ana.views.save(`r${i}`, view(`No ${i}`), 0);
    await expect(ana.views.save("r60", view("One more"), 0)).rejects.toThrow("room for 60");
    const first = (await ana.views.list()).find((r) => r.id === "r0");
    await ana.views.save("r0", view("Changed"), first?.rev);
  });

  it("goes when the shared records are deleted", async () => {
    const { o, ana, ben } = await two();
    await ana.views.save("r1", view("Week"), 0);
    await settle();
    await ana.stop({ remove: true });
    await settle();
    expect(Object.keys(o.entries())).toEqual([]);
    await expect(ben.views.list()).rejects.toThrow();
  });
});
