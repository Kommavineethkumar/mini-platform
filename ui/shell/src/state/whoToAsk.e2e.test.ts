// @vitest-environment happy-dom
// Who to ask, with real people on one Portal (tools/e2e/two-people.ts): one writes the list of a project, naming somebody who is only
// in its workspace too; the other reads it and changes it; and the first one's old copy does not write over that. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/whoToAsk.e2e.test.ts
import { expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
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

import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts } from "./store";
import { askable, asks, keepAsk, lookAsk, readAsk, resetAskForTests, undoAsk } from "./whoToAskStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("one names who looks after what, the other reads it and changes it, and an old copy does not write over that", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; resetAskForTests(); connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: ben.id, role: "member" });
    for (const p of [asha, ben]) {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    }

    // Asha can name Ben, who is in the project, and Cal, who is only in the workspace.
    scope = await be(asha);
    expect(scope.label.project).toBe("Atlas");
    const can = await askable(scope);
    expect(can.whole).toBe(true);
    expect(can.people.map((p) => p.name)).toEqual(expect.arrayContaining(["Asha", "Ben", "Cal"]));
    const topics = [{ id: "a", topic: "Billing", note: "Invoices", who: { id: ben.id, name: "Ben" } }, { id: "b", topic: "Access", who: { id: cal.id, name: "Cal" } }];
    await keepAsk(scope, topics, null);
    const hers = await readAsk(scope);

    // Ben finds them, with who wrote them as the Portal knows it, and adds one.
    scope = await be(ben);
    await lookAsk();
    expect(asks.value.map((x) => `${x.topic}: ${x.who.name}`)).toEqual(["Access: Cal", "Billing: Ben"]);
    const his = await readAsk(scope);
    expect(his).toMatchObject({ topics, by: { id: asha.id, name: "Asha" } });
    const kept = await keepAsk(scope, [...topics, { id: "c", topic: "Design", who: { id: asha.id, name: "Asha" } }], his);

    // Asha's window still holds the old list: saving from it is refused, and once she has read Ben's, it goes through.
    scope = await be(asha);
    await expect(keepAsk(scope, topics.slice(0, 1), hers)).rejects.toThrow(/A teammate changed this list/);
    const now = await readAsk(scope);
    expect(now).toMatchObject({ by: { id: ben.id }, topics: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    const again = await keepAsk(scope, topics.slice(0, 1), now);

    // Ben's Undo leaves what she wrote; hers puts his back.
    scope = await be(ben);
    await undoAsk(scope, kept);
    expect((await readAsk(scope))?.topics.length).toBe(1);
    scope = await be(asha);
    await undoAsk(scope, again);
    expect((await readAsk(scope))?.topics.length).toBe(3);
    // Without a topic there is no list, and Undo brings it back as well.
    await undoAsk(scope, await keepAsk(scope, [], await readAsk(scope)));
    expect((await readAsk(scope))?.topics.length).toBe(3);
  } finally { await t.end(); }
}, 120_000);
