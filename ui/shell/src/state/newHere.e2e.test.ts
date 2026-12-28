// @vitest-environment happy-dom
// The welcome for someone new, with two real people on one Portal (tools/e2e/two-people.ts): what the Portal and the rooms really
// answer. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/newHere.e2e.test.ts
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
import { gotIt, lookIfNew, newHere, resetNewHereForTests } from "./newHereStore";
import { lookOnNow, placeOnNow, resetOnNowForTests, teamOnNow } from "./onNowStore";
import { makeStarter } from "./starterMake";
import { STARTER_SETS, dayKey, planStarter } from "./starterSets";
import { resetStartersForTests } from "./starters";
import { apps, connection, contexts } from "./store";
import { resetActivityForTests } from "./teamActivity";
import { resetShelfForTests } from "./teamShelf";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule", "dev.mini.canvas"];

it.skipIf(!process.env.MINI_E2E_BINARY)("someone who just joined is told who is here, how it started and what to do first; whoever made the place is not", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Gia", role: "guest" }], apps: APPS, project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetShelfForTests(); resetStartersForTests(); resetNewHereForTests(); resetOnNowForTests(); resetActivityForTests();
      connection.value = "online";
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };

    // Asha makes a project of her own and adds Ben. She is not welcomed to it.
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: ben.id, role: "member" });
    for (const p of [asha, ben]) {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    }
    scope = await be(asha);
    expect(scope.label.project).toBe("Atlas");
    await lookIfNew();
    expect(newHere.value).toBeNull();
    const tasksOf = async (p: typeof asha) => ((await p.call("GET", `/portal/${p.account}/projects/${project.id}/board`)) as { tasks: { id: string; title: string }[] }).tasks;
    const plan = planStarter(STARTER_SETS[0], { name: "Atlas", date: dayKey(Date.now() + 40 * 864e5), now: Date.now() }) ?? [];
    await makeStarter(scope, STARTER_SETS[0], "Atlas", plan);

    // Ben: nothing on the board is his yet, so the brief on the shelf comes first and then a task nobody has.
    scope = await be(ben);
    await lookIfNew();
    const seen = newHere.value;
    expect(seen?.people).toMatchObject({ shown: [{ id: asha.id, name: "Asha" }], more: 0 });
    expect(seen?.started).toMatchObject({ name: "A launch", by: { name: "Asha" } });
    expect(seen?.things.map((x) => [x.kind, x.title])).toEqual([["shelf", "Atlas launch brief"], ["task", "Agree what is in and what is not"]]);
    expect(seen?.first?.kind).toBe("shelf");

    // What they are on is said from the board and from what they changed, in the project and in the workspace round it.
    const doing = (await tasksOf(ben))[2];
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${doing.id}`, { assignee: `user:${asha.id}` });
    await asha.call("POST", `/portal/${asha.account}/tasks/${doing.id}/move`, { column: "doing" });
    await lookOnNow(true);
    expect(placeOnNow.value.get(asha.id)?.[0]).toMatchObject({ how: "on", title: doing.title, project: project.id });
    expect(newHere.value?.people.shown[0].on).toBe(`Working on “${doing.title}”`);

    // Asha gives him one: it leads the next time he looks.
    const tasks = await tasksOf(ben);
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${tasks[1].id}`, { assignee: `user:${ben.id}` });
    await be(ben);
    await lookIfNew();
    expect(newHere.value?.first).toMatchObject({ kind: "task", title: tasks[1].title });
    expect(newHere.value?.first?.sub).toMatch(/^Yours, due /);

    gotIt();
    await lookIfNew();
    expect(newHere.value).toBeNull();

    // Gia is a guest: the Portal lets a guest read all of it, and there is no task to take, because a guest may not.
    scope = await be(t.of("Gia"));
    expect(scope.capabilities.canWrite).toBe(false);
    await lookIfNew();
    expect(newHere.value).toMatchObject({ guest: true, scope: { key: scope.key } });
    expect(newHere.value?.people.shown.map((p) => p.name)).toContain("Asha");
    expect(newHere.value?.things.filter((x) => x.kind === "task")).toEqual([]);
    // What people are on is what the Portal lists for her: every one of them is on a board that opens for her too.
    await lookOnNow(true);
    const gia = t.of("Gia"), all = [...teamOnNow.value.values()].flat();
    expect(all.map((w) => w.title)).toContain(doing.title);
    for (const w of all) expect(await gia.call("GET", `/portal/${gia.account}/tasks/${w.itemKey.slice(5)}`)).toMatchObject({ task: { title: w.title } });
  } finally { await t.end(); }
}, 120_000);
