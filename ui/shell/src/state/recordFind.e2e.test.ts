// @vitest-environment happy-dom
// Finding a made app's shared records in the launcher, as four people on one Portal (tools/e2e/two-people.ts): each finds what the app's
// records are open to them for, also after somebody is left out, let back in, or the app stops sharing.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/recordFind.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ActionInfo, ContextsTree } from "@mini/types";
import { team, until } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  // Nobody here has the app itself, so nobody has records of their own in it.
  return { ...m, req, api: { ...m.api, invoke: async () => ({ status: "ok", output: { items: [], total: 0 } }) } };
});

import { teamRoomPath } from "./coreRooms";
import { recordsPlace } from "./madeRecords";
import { forgetFound, madeApps, searchRecords, type Found } from "./recordFindLive";
import { contexts, eventTaps } from "./store";

const DESK = "local.desk", KEY = "desk1desk1";
const ACTION = {
  id: `${DESK}.requests.list.v1`, appId: DESK, appName: "Request desk", sideEffect: "none",
  input: { type: "object", properties: {} },
  output: {
    type: "object", properties: { items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, what: { type: "string" }, createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } },
    "x-record": { table: "requests", one: "request", many: "requests", title: "what", fields: { what: "text" }, team: KEY },
  },
} as unknown as ActionInfo;

it.skipIf(!process.env.MINI_E2E_BINARY)("each of four people finds the shared records that are open to them, and no others", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }, { name: "Gil", role: "guest" }], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), all = [asha, ben, t.of("Vic"), t.of("Gil")], by = { id: asha.id, name: "Asha" };
    const made = madeApps([{ appId: DESK, view: "main" }], [ACTION]);
    expect(made).toHaveLength(1);
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; forgetFound();
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = recordsPlace(undefined);
      if (!scope) throw new Error("no team");
      return scope;
    };
    /** What a person's launcher has once everything was read, and says if anything could not be. */
    const finds = async (p: typeof asha) => {
      const scope = await be(p);
      let got: Found | undefined;
      const search = searchRecords(made, scope, undefined, p.id, (f) => { got = f; });
      const f = await until("the records", () => (got?.settled ? got : null));
      search.stop();
      return [...f.rows.map((r) => r.item.title).sort(), ...f.failed];
    };
    const room = await be(asha), n = { op: 0 };
    const put = async (name: string, id: string, value: unknown) => {
      const path = teamRoomPath(room, DESK, `${KEY}.${name}`, "/ops");
      const answer = (await asha.call("POST", (path ?? "").replace(/^\/api\/v1/, ""), { session: "desk", ops: [{ opId: `op-desk-${String(++n.op).padStart(8, "0")}`, op: "set", id, value }] })) as { invalid?: unknown[] };
      expect(answer.invalid ?? []).toEqual([]);
    };
    const request = (id: string, what: string) => put("t-requests", id, { id, what, createdAt: 1, updatedAt: 1 });

    // What is in the room is nobody's to find before the app shares.
    await request("r1", "Broken printer");
    for (const p of all) expect([p.name, await finds(p)]).toEqual([p.name, []]);
    await put("sharing", "sharing", { on: true, by, at: Date.now() });
    await request("r2", "New chair");
    for (const p of all) expect([p.name, await finds(p)]).toEqual([p.name, ["Broken printer", "New chair"]]);

    // Ben is left out of the app while his launcher is open: what it had is gone, and nothing says that there was anything.
    await put("sharing", "roles", { all: "edit", owner: by, by, at: Date.now() });
    const his = await be(ben);
    let got: Found | undefined;
    const open = searchRecords(made, his, undefined, "open", (f) => { got = f; });
    await until("his records", () => got?.rows.length === 2);
    await put("sharing", `role-${ben.id}`, { can: "none", by, at: Date.now() });
    const { workspaceId } = his;
    for (const heard of [...eventTaps]) heard({ type: "portal.collab.ops", account: his.account, orgId: his.orgId, scope: { kind: "workspace", workspaceId, projectId: null }, target: { kind: "collab", id: `${DESK}/${KEY}.sharing` } } as never);
    await until("nothing for him", () => got?.settled && got.rows.length === 0);
    expect(got?.failed).toEqual([]);
    open.stop();
    expect([await finds(ben), await finds(all[2])]).toEqual([[], ["Broken printer", "New chair"]]);
    await put("sharing", `role-${ben.id}`, { can: "view", by, at: Date.now() });
    expect(await finds(ben)).toEqual(["Broken printer", "New chair"]);

    // The app stops sharing: nobody finds what is left in its rooms.
    await put("sharing", "sharing", { on: false, by, at: Date.now() });
    for (const p of all) expect([p.name, await finds(p)]).toEqual([p.name, []]);
  } finally { forgetFound(); await t.end(); }
}, 120_000);
