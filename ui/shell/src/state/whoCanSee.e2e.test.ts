// @vitest-environment happy-dom
// Who can see this, with real people on one Portal (tools/e2e/two-people.ts): what each one is told about everybody is held against
// what the Portal then lets that person do. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/whoCanSee.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree, OrgNotification } from "@mini/types";
import { team } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { writeCoreRoom } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import { connection, contexts, toasts } from "./store";
import { deedsFor, namesOf, whoCanLift, whoSees } from "./whoCanSee";
import { readAccessAsked } from "./accessAsked";
import { toItems } from "./inboxLogic";
import { askFor, doDeed, readLists } from "./whoCanSeeStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("says of an admin, a member, a viewer and a guest what the Portal then lets each of them do", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }, { name: "Gia", role: "guest" }], apps: [], project: "Launch" });
  try {
    const everyone = ["Asha", "Ben", "Vic", "Gia"] as const, told: Record<string, unknown> = {};
    for (const name of everyone) {
      const p = t.of(name);
      as.call = p.call as Call; connection.value = "online";
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope?.self) throw new Error(`${name} has no team`);
      const lists = await readLists(scope), seen = whoSees(lists, namesOf(scope), scope.self, scope.capabilities.canWrite), me = seen.people.find((x) => x.id === scope.self?.id);
      told[name] = Object.fromEntries(seen.people.filter((x) => everyone.some((n) => n === x.name)).map((x) => [x.name, `${x.reach}${x.guest ? ", guest" : ""}`]));

      // What they are told about themselves is what the Portal does when they try.
      const wrote = await writeCoreRoom(scope, "starters", `probe-${p.id}`, [{ op: "set", id: "probe", value: { by: name } } as never]).then((r) => !!r, () => false);
      expect([name, wrote]).toEqual([name, me?.reach === "change"]);

      // Whoever can only look is given somebody who really can change that; the message goes from a viewer, and never from a guest.
      if (me?.why) {
        const lift = whoCanLift(me.why, lists, me.id);
        expect(lift.length).toBeGreaterThan(0);
        expect(lift.map((x) => x.name)).not.toContain("Ben");
        if (name === "Vic") expect(lift[0]?.name).toBe("Asha"); else expect(lift.map((x) => x.name)).not.toContain("Asha");
        expect([name, await askFor(scope, lift[0].userId, "Could you let me change things here?")]).toEqual([name, name === "Vic" ? null : expect.any(String)]);
      }
    }
    const all = { Asha: "change", Ben: "change", Vic: "look", Gia: "look, guest" };
    expect(told).toEqual({ Asha: all, Ben: all, Vic: all, Gia: all });

    // Asha looks after the place: what the list offers her about each person is what the Portal then does, and it can be taken back.
    const be = async (name: string) => {
      const p = t.of(name);
      as.call = p.call as Call;
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      return activeTeamScope.value;
    };
    const asha = await be("Asha");
    if (!asha?.self) throw new Error("Asha has no team");
    const offers = async (id: string) => deedsFor(await readLists(asha), namesOf(asha), asha.self?.id ?? "", id);
    const vic = t.of("Vic").id;
    const kinds = Object.fromEntries(await Promise.all(["Ben", "Vic", "Gia", "Asha"].map(async (n) => [n, (await offers(t.of(n).id)).map((d) => `${d.kind} ${d.at}`)])));
    expect(kinds).toMatchObject({ Asha: [], Vic: expect.arrayContaining([expect.stringMatching(/^let /)]) });
    expect(kinds.Gia).not.toContain("join org");
    const lets = (await offers(vic)).find((d) => d.kind === "let");
    if (!lets) throw new Error("nothing to let Vic do");
    // What Vic asked above is in Asha's inbox, and is answered there with the same change; nobody else is offered anything.
    const org = asha.orgId?.split("/").pop() ?? "", inboxOf = async (name: string) => {
      const rows = (await t.of(name).call("GET", `/portal/${t.of(name).account}/orgs/${org}/notifications`)) as { notifications: OrgNotification[] };
      return toItems(t.of(name).account, org, "Acme", rows.notifications).filter((i) => i.note.kind === "message");
    };
    const row = (await inboxOf("Asha"))[0];
    expect(row?.note).toMatchObject({ kind: "message", why: "direct", body: "Could you let me change things here?" });
    expect((await readAccessAsked(row, asha.self?.id ?? ""))?.deed).toEqual(lets);
    await doDeed(asha, lets);
    expect((await be("Vic"))?.capabilities.canWrite).toBe(true);
    await be("Asha");
    expect(await readAccessAsked(row, asha.self?.id ?? "")).toBeNull();
    toasts.value.at(-1)?.onAction?.();
    await vi.waitFor(async () => expect((await offers(vic)).map((d) => d.kind)).toContain("let"));
    expect((await be("Vic"))?.capabilities.canWrite).toBe(false);
    // Gia sees the project through its workspace, so taking them out of it is offered only once they are in the project alone. Then it is
    // what it says, and they are back as they were when it is undone.
    const asked = await be("Asha"), gia = t.of("Gia").id, kindsOf = async (id: string) => (await offers(id)).map((d) => `${d.kind} ${d.at}`);
    expect(await kindsOf(gia)).toEqual([]);
    await t.admin("DELETE", `/workspaces/${asked?.workspaceId.split("/").pop()}/members/${gia}`);
    expect(await kindsOf(gia)).toEqual(["out project"]);
    await doDeed(asha, (await offers(gia))[0]);
    expect((await readLists(asha)).project?.map((m) => m.userId)).not.toContain(gia);
    toasts.value.at(-1)?.onAction?.();
    await vi.waitFor(async () => expect(await kindsOf(gia)).toEqual(["out project"]));
    // Ben manages nothing, so he is offered nothing, and the Portal would refuse him.
    const b = await be("Ben");
    if (!b?.self) throw new Error("Ben has no team");
    expect(deedsFor(await readLists(b), namesOf(b), b.self.id, vic)).toEqual([]);
    await doDeed(b, lets);
    expect(toasts.value.at(-1)?.text).not.toMatch(/can change things/);
    expect(toasts.value.at(-1)?.onAction).toBeUndefined();
    expect((await be("Vic"))?.capabilities.canWrite).toBe(false);
  } finally { await t.end(); }
}, 240_000);
