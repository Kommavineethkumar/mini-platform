// @vitest-environment happy-dom
// Goals, with two real people on one Portal (tools/e2e/two-people.ts): one adds a goal linked to the board, the other sees how far it is
// and moves it on by finishing a task. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/goals.e2e.test.ts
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

import { farOf, farWords } from "./goals";
import { dropGoal, keepGoal, lookGoals, markReached, readGoals, resetGoalsForTests, shownGoals, undoGoal } from "./goalsStore";
import { activeTeamScope } from "./itemDiscussions";
import { apps, connection, contexts } from "./store";

it.skipIf(!process.env.MINI_E2E_BINARY)("one adds a goal linked to the board, the other sees how far it is and moves it on", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vera", role: "viewer" }], apps: ["dev.mini.teamboard"] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vera = t.of("Vera");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetGoalsForTests();
      connection.value = "online"; apps.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    const says = () => shownGoals.value?.goals.map((g) => `${g.goal.title}: ${farWords(g.far)}`);

    let scope = await be(asha);
    const at = `/portal/${asha.account}/workspaces/${scope.workspaceId?.split("/")[1]}`;
    const make = async (title: string) => ((await asha.call("POST", `${at}/tasks`, { title })) as { task: { id: string } }).task.id;
    const tasks = [await make("Write the copy"), await make("Take the pictures")];
    const { board } = (await asha.call("GET", `${at}/board`)) as { board: { columns: { id: string }[] } };
    await lookGoals();
    expect(shownGoals.value).toBeNull();
    const added = await keepGoal(scope, { title: "Open the beta", day: "2027-01-22", tasks, milestones: [], shelf: [] }, null);
    await lookGoals(true);
    expect(says()).toEqual(["Open the beta: None of 2 done yet"]);

    // Ben finishes one task. Nobody types in how far the goal is.
    scope = await be(ben);
    await lookGoals();
    expect(says()).toEqual(["Open the beta: None of 2 done yet"]);
    await ben.call("PATCH", `/portal/${ben.account}/tasks/${tasks[0]}`, { column: board.columns.at(-1)?.id });
    await lookGoals(true);
    expect(says()).toEqual(["Open the beta: 1 of 2 done"]);
    // He changes its words from what he read; Asha, who still has the first one, does not write over him.
    const stale = (await readGoals(scope)).open[0];
    await keepGoal(scope, { ...stale, title: "Open the beta to everyone" }, stale);
    scope = await be(asha);
    await expect(keepGoal(scope, { ...stale, title: "Mine" }, stale)).rejects.toThrow(/A teammate changed this goal/);
    await undoGoal(scope, added);
    let now = await readGoals(scope);
    expect(now.open.map((g) => g.title)).toEqual(["Open the beta to everyone"]);

    // Reached, back again, taken out, back again.
    await undoGoal(scope, await markReached(scope, now.open[0], true));
    now = await readGoals(scope);
    expect([now.open.length, now.reached.length]).toEqual([1, 0]);
    await undoGoal(scope, await dropGoal(scope, now.open[0]));
    now = await readGoals(scope);
    expect(farOf(now.open[0], now.work)).toMatchObject({ done: 1, total: 2 });

    // Somebody who may only look sees the same, and cannot change it.
    scope = await be(vera);
    await lookGoals();
    expect(says()).toEqual(["Open the beta to everyone: 1 of 2 done"]);
    await expect(markReached(scope, (await readGoals(scope)).open[0], true)).rejects.toThrow(/not change it/);
  } finally { await t.end(); }
}, 120_000);
