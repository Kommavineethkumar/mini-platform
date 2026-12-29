// The reports a team shares on an app's records (src/teamReports.ts): one room of its own, held to the app's levels.
import { describe, expect, it, vi } from "vitest";
import type { CollabRole, CollabScope } from "@mini/types";
import { MiniApiError } from "../src/errors";
import { openTeamRecords, type RecordStore } from "../src/teamRecords";
import { fakeCollabHost, fakeKv, fakePortal, teamScope, tick } from "./harness";

const KEY = "k3y9";
const settle = () => tick(30);
const report = (title: string) => ({ title, span: "all", parts: [{ table: "deals", look: "figure" }] });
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
  return { person, state, asked, entries: () => rooms.get(`${KEY}.reports`)?.entries ?? {} };
}
const two = async (role: CollabRole = "member", first: CollabRole = "member") => {
  const o = office(), ana = await o.person("ana", first), ben = await o.person("ben", role);
  await ana.team.share({ copy: false });
  await settle();
  await ben.team.join();
  await settle();
  return { o, ana: ana.team, ben: ben.team, benHost: ben.host };
};
const titles = async (t: { reports: { list(): Promise<{ value: unknown }[]> } }) => (await t.reports.list()).map((r) => (r.value as { title: string }).title);

describe("reports a team shares", () => {
  it("are asked for only once somebody opens them, and not while the records are private", async () => {
    const o = office(), ana = await o.person("ana");
    await expect(ana.team.reports.list()).rejects.toThrow();
    expect(ana.team.reports.may()).toBe(false);
    await ana.team.share({ copy: false });
    await settle();
    expect(o.asked.some((a) => a.includes(".reports"))).toBe(false);
    expect(await ana.team.reports.list()).toEqual([]);
    expect(o.asked).toContain(`ana GET ${KEY}.reports`);
  });

  it("one person makes one, the others see it at once, and whose it is stays when somebody else changes it", async () => {
    const { ana, ben } = await two();
    const heard = vi.fn();
    await ben.reports.list();
    ben.reports.onChange(heard);
    await ana.reports.save("r1", report("Week"), 0);
    await settle();
    expect(heard).toHaveBeenCalled();
    const [r] = await ben.reports.list();
    expect(r).toMatchObject({ id: "r1", value: report("Week"), by: "Ana", mine: false });
    await ben.reports.save("r1", report("Month"), r?.rev);
    await settle();
    expect(await ana.reports.list()).toMatchObject([{ id: "r1", value: report("Month"), by: "Ana", mine: true }]);
    await ben.reports.remove("r1", (await ben.reports.list())[0]?.rev);
    await settle();
    expect(await titles(ana)).toEqual([]);
  });

  it("does not write over a change it has not seen, and says so", async () => {
    const { ana, ben } = await two();
    await ana.reports.save("r1", report("Week"), 0);
    await settle();
    const rev = (await ben.reports.list())[0]?.rev;
    await ana.reports.save("r1", report("By Ana"), (await ana.reports.list())[0]?.rev);
    await settle();
    await expect(ben.reports.save("r1", report("By Ben"), rev)).rejects.toThrow("Someone else changed this report first");
    await expect(ben.reports.remove("r1", rev)).rejects.toThrow("Someone else changed this report first");
    expect(await titles(ben)).toEqual(["By Ana"]);
  });

  it("lets someone who may only look read them and change none", async () => {
    const { o, ana, ben } = await two("viewer");
    await ana.reports.save("r1", report("Week"), 0);
    await settle();
    expect(await titles(ben)).toEqual(["Week"]);
    expect([ben.reports.may(), ben.reports.may("r1")]).toEqual([false, false]);
    await expect(ben.reports.save("r2", report("Mine"), 0)).rejects.toThrow("not change it");
    await expect(ben.reports.remove("r1")).rejects.toThrow("not change it");
    expect(Object.keys(o.entries())).toEqual(["r1"]);
  });

  it("says which one is on its way when the Portal goes away, and changes nothing more until it is back", async () => {
    const { o, ana } = await two();
    await ana.reports.save("r1", report("Week"), 0);
    o.state.up = false;
    await ana.reports.save("r2", report("On its way"), 0);
    expect((await ana.reports.list()).map((r) => [r.id, r.waiting])).toEqual([["r1", undefined], ["r2", true]]);
    await expect(ana.reports.save("r3", report("Later"), 0)).rejects.toThrow();
    expect(Object.keys(o.entries())).toEqual(["r1"]);
  });

  it("has a limit, in size and in number", async () => {
    const { ana } = await two();
    await expect(ana.reports.save("big", { ...report("Big"), more: "x".repeat(20_000) }, 0)).rejects.toThrow("too large");
    for (let i = 0; i < 40; i++) await ana.reports.save(`r${i}`, report(`No ${i}`), 0);
    await expect(ana.reports.save("r40", report("One more"), 0)).rejects.toThrow("room for 40");
    const first = (await ana.reports.list()).find((r) => r.id === "r0");
    await ana.reports.save("r0", report("Changed"), first?.rev);
  });

  it("goes when the shared records are deleted", async () => {
    const { o, ana, ben } = await two("member", "admin");
    await ana.reports.save("r1", report("Week"), 0);
    await settle();
    await ana.stop({ remove: true });
    await settle();
    expect(Object.keys(o.entries())).toEqual([]);
    await expect(ben.reports.list()).rejects.toThrow();
  });
});
