// @vitest-environment happy-dom
// Wrapping up a project, with two people on one Portal (tools/e2e/two-people.ts): one finishes it and moves what is open into the next
// project, the other finds the words and their task there; a task somebody changed a moment before stays; and the way back.
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/wrapUp.e2e.test.ts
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
import { apps, connection, contexts, toasts } from "./store";
import { openAgain, readWrap, undoWrap, wrapUp } from "./wrapUpDo";
import { finished, gotFinished, lookWrap, mayWrap, ready, resetWrapForTests } from "./wrapUpStore";

it.skipIf(!process.env.MINI_E2E_BINARY)("one finishes a project and moves what is open on; the other reads how it went and finds their task; and back again", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetWrapForTests(); connection.value = "online"; apps.value = []; toasts.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1], portal = (p: typeof asha, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body);
    const project = async (name: string) => {
      const { project: made } = (await portal(asha, "POST", `workspaces/${ws}/projects`, { name })) as { project: { id: string } };
      await portal(asha, "POST", `projects/${made.id}/members`, { userId: ben.id, role: "member" });
      return made.id;
    };
    const atlas = await project("Atlas"), beta = await project("Beta"), old = await project("Old");
    await portal(asha, "PATCH", `projects/${old}`, { status: "archived" });
    for (const p of [asha, ben]) {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, atlas) });
    }
    const board = async (id: string) => ((await portal(asha, "GET", `projects/${id}/board`)) as { board: { columns: { id: string }[] }; tasks: { id: string; title: string; notes: string; assignee: string | null; due: string | null; column: string }[] });
    const add = async (title: string, more: object = {}) => ((await portal(asha, "POST", `projects/${atlas}/tasks`, { title, ...more })) as { task: { id: string } }).task.id;
    const last = (await board(atlas)).board.columns.at(-1)?.id;
    for (const title of ["One", "Two", "Three"]) await portal(asha, "POST", `tasks/${await add(title)}/move`, { column: last });

    // All of it is finished: whoever looks after it hears that, and nobody else.
    scope = await be(ben);
    expect(mayWrap(scope)).toBe(false);
    await lookWrap();
    expect([ready.value, finished.value]).toEqual([null, null]);
    scope = await be(asha);
    expect(mayWrap(scope)).toBe(true);
    await lookWrap();
    expect(ready.value?.facts).toMatchObject({ done: 3, open: 0, closed: false });

    // Three more are open when it is wrapped up, and Ben changes one while the dialog is up.
    const plan = await add("Write the plan", { assignee: `user:${ben.id}`, due: "2027-01-04", notes: "Half done" }), venue = await add("Find a venue"), demo = await add("Book the demo", { assignee: `user:${asha.id}` });
    let w = await readWrap(scope, (d) => d);
    expect(w.loose.map((x) => [x.title, x.sub])).toEqual([["Write the plan", "Ben, due 2027-01-04"], ["Book the demo", "Asha"], ["Find a venue", "Nobody has this"]]);
    expect(w.places.map((p) => p.name)).toEqual([scope.label.workspace, "Beta", "Launch"]);
    await portal(ben, "PATCH", `tasks/${venue}`, { assignee: `user:${ben.id}` });
    const to = w.places[1], done = await wrapUp(scope, w.facts, "We made it.\nThank you, Ben.", { to, tasks: w.loose });
    expect(done).toMatchObject({ was: "active", carried: 2, stayed: ["Find a venue"], free: 0, unsaid: "" });

    // The new project has them with their words, their day and their person. The old ones say where they went.
    const inBeta = (await board(beta)).tasks;
    expect(inBeta.map((x) => [x.title, x.notes, x.assignee, x.due]).sort()).toEqual([["Book the demo", "From the project Atlas.", `user:${asha.id}`, null], ["Write the plan", "From the project Atlas.\n\nHalf done", `user:${ben.id}`, "2027-01-04"]]);
    const inAtlas = new Map((await board(atlas)).tasks.map((x) => [x.id, x]));
    expect(inAtlas.get(plan)).toMatchObject({ assignee: null, notes: "This goes on in the project Beta.\n\nHalf done" });
    expect(inAtlas.get(venue)).toMatchObject({ assignee: `user:${ben.id}`, notes: "" });

    // Ben finds it on his Home until he says "Got it".
    await be(ben);
    await lookWrap();
    expect(finished.value?.facts).toMatchObject({ status: "completed", said: { title: "Atlas is finished", body: "We made it.\nThank you, Ben.", by: "Asha" } });
    gotFinished();
    expect(finished.value).toBeNull();

    // Back again: Ben has said something about his task over there, so that one stays; the rest is as it was.
    const his = inBeta.find((x) => x.title === "Write the plan")?.id;
    await portal(ben, "POST", `tasks/${his}/comments`, { body: "On it" });
    scope = await be(asha);
    await undoWrap(scope, done);
    expect(JSON.stringify(toasts.value.at(-1))).toContain("Write the plan");
    expect((await board(beta)).tasks.map((x) => x.title)).toEqual(["Write the plan"]);
    expect((await board(atlas)).tasks.find((x) => x.id === demo)).toMatchObject({ assignee: `user:${asha.id}`, notes: "" });
    w = await readWrap(scope, (d) => d);
    expect(w.facts).toMatchObject({ status: "active", said: null });

    // Finished with nothing said and nothing moved, then opened again.
    await wrapUp(scope, w.facts, "", null);
    await lookWrap(true);
    expect(finished.value?.facts.status).toBe("completed");
    expect(await openAgain(scope)).toBe(true);
    expect(finished.value).toBeNull();
    // Somebody who only works in it is refused, and nothing has changed.
    const his2 = await be(ben), before = await readWrap(his2, (d) => d);
    await expect(wrapUp(his2, before.facts, "Mine", { to, tasks: before.loose })).rejects.toThrow();
    expect((await board(beta)).tasks).toHaveLength(1);

    // Ben looks after it too by now, and both have the dialog up. Asha is first: Ben hears that, and nothing is said or done twice.
    await portal(asha, "POST", `projects/${atlas}/members`, { userId: ben.id, role: "manager" });
    await ben.call("POST", `/accounts/${ben.account}/refresh`, {});
    const his3 = await be(ben), his4 = await readWrap(his3, (d) => d);
    scope = await be(asha);
    const hers = await wrapUp(scope, (await readWrap(scope, (d) => d)).facts, "Asha's words", null);
    await be(ben);
    await expect(wrapUp(his3, his4.facts, "Ben's words", { to, tasks: his4.loose })).rejects.toThrow("A teammate finished this project a moment ago");
    expect((await readWrap(his3, (d) => d)).facts).toMatchObject({ status: "completed", said: { body: "Asha's words" } });
    expect([hers.was, (await board(beta)).tasks.length]).toEqual(["active", 1]);
  } finally { await t.end(); }
}, 120_000);
