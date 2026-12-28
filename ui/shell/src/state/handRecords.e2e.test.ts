// @vitest-environment happy-dom
// Records of an app the team made, when the person who had them leaves the workspace: with real people on one Portal
// (tools/e2e/two-people.ts), who may do different things in the app. Only the app itself is made up: what it says of its records is
// appRecordsFixture.ts, and its rooms are the Portal's.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/handRecords.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";
import { made } from "./appRecordsFixture";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null, meanwhile: null as null | (() => Promise<unknown>) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    if (method === "POST" && path.includes("t-repairs/ops")) { const go = as.meanwhile; as.meanwhile = null; await go?.(); }
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});
const DESK = "local.repairs";
vi.mock("./takeStore", () => ({ appsIn: async () => [{ id: DESK, enabled: true, manifest: { id: DESK, name: "Repair desk", version: "1.0.0", actions: made() } }] }));

import { resetAppRecordsForTests } from "./appRecords";
import { readTeamRoom, teamRoomPath } from "./coreRooms";
import { canTakeOn } from "./handRecordsLogic";
import { workOf } from "./handWork";
import { canTakeBack, handWork, readLeft, readLeftIn, readWork, recordsOf, undoHand, type Work } from "./handWorkDo";
import { handed, lookHanded, resetHandForTests } from "./handWorkStore";
import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts, toasts } from "./store";
import { resetAskForTests } from "./whoToAskStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("what somebody who left had in the team's apps is seen by who may change it, given to one who can go on with it, and put back", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal", "Dee", { name: "Gia", role: "guest" }], apps: [] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal"), dee = t.of("Dee");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; resetAskForTests(); resetHandForTests(); resetAppRecordsForTests(); connection.value = "online"; apps.value = []; toasts.value = [];
      const tree = (await p.call("GET", "/contexts")) as ContextsTree;
      contexts.value = { ...tree, active: { ...tree.active, project: undefined } } as ContextsTree;
      const scope = activeTeamScope.value;
      if (scope?.kind !== "workspace") throw new Error("no team workspace");
      return scope;
    };
    let scope = await be(asha);
    const write = (p: typeof asha, room: string, ops: object[]) => p.call("POST", (teamRoomPath(scope, DESK, room, "/ops") ?? "").replace(/^\/api\/v1/, "").replaceAll(asha.account, p.account), { session: "s1", ops }) as Promise<{ rejected: unknown[] }>;
    const set = (id: string, value: unknown) => ({ op: "set", id, value });
    // Asha looks after the app. Dee may look, everybody else may change it.
    await write(asha, "k3y1.sharing", [set("sharing", { on: true }), set("roles", { all: "edit", owner: { id: asha.id, name: "Asha" } }), set(`role-${dee.id}`, { can: "view", name: "Dee" }), set(`p-${asha.id}`, { name: "Asha" })]);
    for (const p of [ben, cal]) await write(p, "k3y1.sharing", [set(`p-${p.id}`, { name: p === ben ? "Ben" : "Cal" })]);
    await write(cal, "k3y1.t-repairs", [
      set("lamp", { name: "Lamp", takenBy: "Cal", status: "Doing", repeat: "Every week", note: "Kept", seen: "2027-01-05T10:00", "~at:seen": "2027-01-05T10:00+05:30" }), set("door", { name: "Door", takenBy: "Ben and Cal", status: "New" }),
      set("done", { name: "Old", takenBy: "Cal", status: "Done" }), set("ben", { name: "Bens", takenBy: "Ben", status: "New" }),
    ]);
    expect(await readLeft(scope)).toEqual([]);

    await t.admin("DELETE", `/orgs/${t.org}/members/${cal.id}`);
    const calHad = (w: Work) => workOf(cal.id, { board: w.board, talks: w.talks ?? [], topics: w.ask?.topics ?? [], records: recordsOf(w, w.gone.find((g) => g.id === cal.id) ?? { id: cal.id }, scope.self?.id ?? "") }, (d) => d);
    // Whoever may only look at the records is offered none of them.
    scope = await be(dee);
    expect([(await readWork(scope)).gone, await readLeft(scope)]).toEqual([[], []]);
    scope = await be(asha);
    const left = await readLeft(scope), work = await readWork(scope), pieces = calHad(work);
    expect(left).toMatchObject([{ id: cal.id, name: "Cal", n: 2 }]);
    expect(await readLeftIn(scope, DESK)).toMatchObject([{ id: cal.id, n: 2 }]);
    expect(pieces.map((p) => [p.title, p.sub])).toEqual([["Door", "Repair"], ["Lamp", "Repair"]]);
    const of = pieces[0].kind === "record" ? pieces[0].record.of : null;
    expect(of && work.people.map((p) => [p.name, canTakeOn(of, p)])).toEqual([["Ben", true], ["Dee", false], ["Operator", true]]);

    // Ben changes the door in the same moment: that change stays, and the name goes over it.
    const doorNow = async () => (await readTeamRoom(scope, DESK, "k3y1.t-repairs")).find((e) => e.id === "door")?.value;
    as.meanwhile = () => write(ben, "k3y1.t-repairs", [set("door", { name: "Door", takenBy: "Ben and Cal", status: "Doing" })]);
    const gave = await handWork(scope, work.gone[0], { id: ben.id, name: "Ben" }, pieces, "The lamp first.", undefined, work);
    expect(gave).toMatchObject({ stayed: [], records: [{ id: "door" }, { id: "lamp" }] });
    expect(await doorNow()).toEqual({ name: "Door", takenBy: "Ben", status: "Doing" });
    expect((await readTeamRoom(scope, DESK, "k3y1.t-repairs")).find((e) => e.id === "lamp")?.value).toEqual({ name: "Lamp", takenBy: "Ben", status: "Doing", repeat: "Every week", note: "Kept", seen: "2027-01-05T10:00", "~at:seen": "2027-01-05T10:00+05:30" });
    expect(await readLeft(scope)).toEqual([]);
    scope = await be(ben);
    await lookHanded();
    expect(handed.value?.overs).toMatchObject([{ of: "Cal", by: { name: "Asha" }, words: "The lamp first.", records: [{ app: DESK, n: 2 }] }]);

    // Asha puts them back: Cal is gone, and still the records say who had them.
    scope = await be(asha);
    expect(canTakeBack(scope, gave)).toBe("records");
    await undoHand(scope, gave);
    expect(toasts.value.at(-1)?.text).toBe("The 2 records name Cal again");
    expect(await doorNow()).toMatchObject({ takenBy: "Ben and Cal", status: "Doing" });
    expect(await readLeft(scope)).toMatchObject([{ id: cal.id, n: 2 }]);
    scope = await be(ben);
    await lookHanded();
    expect(handed.value).toBeNull();

    // What was finished stays Cal's.
    expect((await readTeamRoom(scope, DESK, "k3y1.t-repairs")).find((e) => e.id === "done")?.value).toMatchObject({ takenBy: "Cal" });
  } finally { await t.end(); }
}, 180_000);
