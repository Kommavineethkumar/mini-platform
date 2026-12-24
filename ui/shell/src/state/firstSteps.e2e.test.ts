// @vitest-environment happy-dom
// A team's first steps, with two real people on one Portal (tools/e2e/two-people.ts): one writes the list, the other finds it when
// they are welcomed and ticks, and the first one sees how far they are. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/firstSteps.e2e.test.ts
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

import { lookedAt, missedHere, tellMissing } from "./stepsMissingStore";
import { countDone } from "./firstSteps";
import { keepSteps, lookSteps, mySteps, putAway, readSteps, resetStepsForTests, tick, undoSteps, welcomeSteps } from "./firstStepsStore";
import { activeTeamScope } from "./itemDiscussions";
import { gotIt, lookIfNew, newHere, resetNewHereForTests } from "./newHereStore";
import { apps, connection, contexts } from "./store";
import { resetShelfForTests } from "./teamShelf";

it.skipIf(!process.env.MINI_E2E_BINARY)("one writes the steps, the other finds them on their first day and ticks, and the first one sees how far they are", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: ["dev.mini.notes"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const be = async (p: typeof asha, fresh = true) => {
      as.call = p.call as Call; if (fresh) localStorage.clear(); resetShelfForTests(); resetNewHereForTests(); resetStepsForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    const home = async () => { await lookIfNew(); await lookSteps(); welcomeSteps(); };

    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: ben.id, role: "member" });
    for (const p of [asha, ben]) {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    }

    // Asha writes three steps. They are not on her own Home.
    scope = await be(asha);
    expect(scope.label.project).toBe("Atlas");
    const steps = [{ id: "a", text: "Read the brief", item: { app: "dev.mini.notes", key: "n1", title: "Atlas brief" } }, { id: "b", text: "Say hello to Asha" }, { id: "c", text: "Pick a task" }];
    await keepSteps(scope, steps, null);
    await home();
    expect(mySteps.value).toBeNull();
    // A second window that still thinks there is none does not write over them.
    await expect(keepSteps(scope, [{ id: "x", text: "Other" }], null)).rejects.toThrow(/A teammate changed this list/);

    // Ben is new: he finds them, with who wrote them as the Portal knows it, and ticks two and takes one off again.
    scope = await be(ben);
    await home();
    expect(newHere.value).not.toBeNull();
    expect(mySteps.value).toMatchObject({ n: 0, list: { steps, by: { id: asha.id, name: "Asha" } } });
    void tick("a", true); void tick("b", true); await tick("b", false);
    // Something was missing in them: he tells her, and it is not on his own Home.
    await tellMissing(scope, "Where the logo files are"); await (await tellMissing(scope, "A slip"))();
    await lookSteps(true);
    expect(missedHere.value).toBeNull();
    gotIt();
    await be(ben, false);
    await home();
    expect(mySteps.value).toMatchObject({ n: 1, done: ["a"] });

    // Asha sees how far he is, and changes the words of one step: his tick stays.
    scope = await be(asha);
    const seen = await readSteps(scope);
    await lookSteps(true);
    expect(missedHere.value?.all).toMatchObject([{ who: { id: ben.id, name: "Ben" }, text: "Where the logo files are" }]);
    await lookedAt(scope, seen.missing.map((m) => m.id)); await lookSteps(true);
    expect(missedHere.value).toBeNull();
    expect(seen.progress).toMatchObject([{ who: { id: ben.id, name: "Ben" }, done: ["a"] }]);
    const kept = await keepSteps(scope, [{ ...steps[0], text: "Read the brief twice" }, steps[1]], seen.list);
    let now = await readSteps(scope);
    expect(countDone(now.list?.steps ?? [], now.progress[0].done)).toBe(1);
    await undoSteps(scope, kept);
    now = await readSteps(scope);
    expect(now.list?.steps).toEqual(steps);
    // The whole list taken away comes back too.
    await undoSteps(scope, await keepSteps(scope, [], now.list));
    now = await readSteps(scope);
    expect(now.list?.steps).toEqual(steps);

    // Ben finds his tick on another computer too, and puts the list away.
    await be(ben);
    await home();
    expect(mySteps.value?.n).toBe(1);
    putAway();
    expect(mySteps.value).toBeNull();
  } finally { await t.end(); }
}, 120_000);
