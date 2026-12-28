// @vitest-environment happy-dom
// Handing work over, with real people on one Portal (tools/e2e/two-people.ts): tasks, a discussion and a topic go from one to the
// other, who finds them with a note; the way back; a task that changed hands a moment before; and what somebody who left still has.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/handWork.e2e.test.ts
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

import { countOf, countWords, workOf } from "./handWork";
import { canTakeBack, handWork, readLeft, readWork, undoHand } from "./handWorkDo";
import { momentTaps } from "./sharedItems";
import { gotOver, handed, lookHanded, resetHandForTests } from "./handWorkStore";
import { activeTeamScope } from "./itemDiscussions";
import { handItem, newClientId } from "./itemThread";
import { apps, connection, contexts, toasts } from "./store";
import { keepAsk, resetAskForTests } from "./whoToAskStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("one hands everything over, the other finds it; back again; and what somebody who left still has is taken on", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal"), who = (p: typeof asha, name: string) => ({ id: p.id, name });
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; resetAskForTests(); resetHandForTests(); connection.value = "online"; apps.value = []; toasts.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    for (const p of [ben, cal]) await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: p.id, role: "member" });
    for (const p of [asha, ben, cal]) {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    }
    const make = async (title: string, to: string, due?: string) => ((await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/tasks`, { title, assignee: `user:${to}`, ...(due ? { dueDate: due } : {}) })) as { task: { id: string } }).task.id;
    const plan = await make("Write the plan", asha.id), demo = await make("Book the demo", asha.id), venue = await make("Find a venue", cal.id);
    const mine = (w: Awaited<ReturnType<typeof readWork>>, id: string) => workOf(id, { board: w.board, talks: w.talks ?? [], topics: w.ask?.topics ?? [] }, (d) => d);

    // Ben hands her a discussion; she and Cal look after a topic each.
    scope = await be(ben);
    const poster = { appId: "dev.mini.canvas", key: "board-2", title: "Poster" };
    await handItem({ appId: "dev.mini.canvas", key: "board-1", title: "Launch map", scope }, who(asha, "Asha"), newClientId());
    await handItem({ ...poster, scope }, who(asha, "Asha"), newClientId());
    scope = await be(asha);
    await keepAsk(scope, [{ id: "a", topic: "Billing", who: who(asha, "Asha") }, { id: "b", topic: "Access", who: who(cal, "Cal") }], null);

    // All of it to Ben. A task and a discussion that went to Cal while the dialog was open stay with Cal, and are named.
    let work = await readWork(scope);
    expect(work.people.map((p) => p.name)).toEqual(["Ben", "Cal"]);
    expect(work.gone).toEqual([]);
    const pieces = mine(work, asha.id);
    expect(countWords(countOf(pieces))).toBe("2 tasks, 2 discussions and 1 topic");
    await cal.call("PATCH", `/portal/${cal.account}/tasks/${demo}`, { assignee: `user:${cal.id}` });
    scope = await be(ben);
    await handItem({ ...poster, scope }, who(cal, "Cal"), newClientId());
    scope = await be(asha);
    const heard: unknown[] = [], tap = (i: { key: string }, m: unknown) => { heard.push([i.key, m]); };
    momentTaps.add(tap);
    const gave = await handWork(scope, who(asha, "Asha"), who(ben, "Ben"), pieces, "The plan is half done.\nAsk Cal about the demo.");
    momentTaps.delete(tap);
    // A team's rules hear of what was handed over one by one.
    expect(heard).toEqual([["board-1", { m: "handed", to: { id: ben.id, name: "Ben" } }]]);
    expect(gave.stayed).toEqual([{ title: "Book the demo", why: "moved" }, { title: "Poster", why: "moved" }]);
    expect(gave).toMatchObject({ tasks: [{ id: plan }], topics: { titles: ["Billing"] }, told: { was: null } });

    // Ben finds it on Home, and it is really with him.
    scope = await be(ben);
    await lookHanded();
    expect(handed.value?.overs).toMatchObject([{ by: { id: asha.id, name: "Asha" }, words: "The plan is half done.\nAsk Cal about the demo.", tasks: [{ id: plan, title: "Write the plan" }], talks: [{ app: "dev.mini.canvas", key: "board-1", title: "Launch map" }], topics: [{ id: "a", title: "Billing" }] }]);
    expect(mine(await readWork(scope), ben.id).map((p) => p.title)).toEqual(["Write the plan", "Launch map", "Billing"]);

    // She takes it back: hers again, the discussion as Ben had handed it, and nothing on his Home.
    scope = await be(asha);
    expect(canTakeBack(scope, gave)).toBe("all");
    await undoHand(scope, gave);
    expect(toasts.value.at(-1)?.text).toBe("It is all yours again");
    work = await readWork(scope);
    expect(mine(work, asha.id).map((p) => [p.title, p.sub])).toEqual([["Write the plan", "No due date"], ["Launch map", "A discussion, from Ben"], ["Billing", "In the list of who to ask"]]);
    scope = await be(ben);
    await lookHanded();
    expect(handed.value).toBeNull();

    // In two goes, it is one thing on Ben's Home. Seen, it is gone for good, and the work stays his.
    scope = await be(asha);
    await handWork(scope, who(asha, "Asha"), who(ben, "Ben"), mine(work, asha.id).slice(0, 1), "First");
    await handWork(scope, who(asha, "Asha"), who(ben, "Ben"), mine(await readWork(scope), asha.id).slice(0, 1), "Second");
    scope = await be(ben);
    await lookHanded();
    const over = handed.value?.overs[0];
    if (!over) throw new Error("nothing handed");
    expect(over).toMatchObject({ words: "First\n\nSecond", tasks: [{ id: plan }], talks: [{ key: "board-1" }] });
    expect(await gotOver(scope, over)).toBe(true);
    expect(handed.value).toBeNull();
    await lookHanded(true);
    expect(handed.value).toBeNull();

    // Cal leaves. What Cal had is listed under that name, and Ben gets it from Asha.
    await t.admin("DELETE", `/orgs/${t.org}/members/${cal.id}`);
    scope = await be(asha);
    work = await readWork(scope);
    expect(work.gone).toEqual([{ id: cal.id, name: "Cal", names: ["Cal"], n: 3 }]);
    expect(work.people.map((p) => p.name)).toEqual(["Ben"]);
    expect(await readLeft(scope)).toEqual(work.gone);
    const left = await handWork(scope, work.gone[0], who(ben, "Ben"), mine(work, cal.id), "");
    expect(left).toMatchObject({ stayed: [], tasks: [{ id: demo }, { id: venue }] });
    expect(canTakeBack(scope, left)).toBeNull();
    expect([(await readWork(scope)).gone, await readLeft(scope)]).toEqual([[], []]);
    scope = await be(ben);
    await lookHanded();
    expect(handed.value?.overs).toMatchObject([{ of: "Cal", by: { name: "Asha" }, words: "", topics: [{ title: "Access" }] }]);
  } finally { await t.end(); }
}, 180_000);
