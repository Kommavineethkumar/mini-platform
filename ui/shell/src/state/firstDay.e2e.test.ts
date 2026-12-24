// @vitest-environment happy-dom
// Someone joined, with two real people on one Portal (tools/e2e/two-people.ts): Asha is told that Ben joined, gives him a task and a
// hello, Ben finds both on his Home, and the way back leaves nothing. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/firstDay.e2e.test.ts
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

import { freeTasks } from "./firstDay";
import { NotDone, giveFirstDay, joined, lookWhoJoined, readFirstDay, resetFirstDayForTests, settled, takeBack } from "./firstDayStore";
import { helloEvent, helloTimes } from "./firstDayTimes";
import { activeTeamScope } from "./itemDiscussions";
import { gotIt, lookIfNew, newHere, resetNewHereForTests } from "./newHereStore";
import { resetStartersForTests } from "./starters";
import { apps, connection, contexts } from "./store";
import { WEEK_MS } from "./weekIn";
import { gotWeek, lookWeek, resetWeekForTests, weekIn } from "./weekInStore";
import { resetShelfForTests } from "./teamShelf";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule"];

it.skipIf(!process.env.MINI_E2E_BINARY)("a teammate who joined gets a first task and a hello, finds both on Home, and all of it can be taken back", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: APPS, project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), kept: Record<string, Record<string, string>> = {};
    let was = "";
    // Each has a computer of their own, so what one remembers is not there for the other.
    const be = async (p: typeof asha) => {
      if (was) kept[was] = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k) ?? ""]));
      was = p.id; as.call = p.call as Call; localStorage.clear();
      for (const [k, v] of Object.entries(kept[p.id] ?? {})) localStorage.setItem(k, v);
      resetShelfForTests(); resetStartersForTests(); resetNewHereForTests(); resetFirstDayForTests();
      connection.value = "online";
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    const goTo = async (p: typeof asha, project: string) => {
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      const { active } = (await p.call("GET", "/contexts")) as ContextsTree;
      await p.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project) });
    };

    // Asha has a project to herself with two tasks. The first look learns who is there and says nothing.
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    await goTo(asha, project.id);
    scope = await be(asha);
    for (const title of ["Write the plan", "Ask the venue"]) await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/tasks`, { title });
    await lookWhoJoined();
    expect(joined.value).toBeNull();

    // Ben joins.
    await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: ben.id, role: "member" });
    await goTo(ben, project.id);
    await be(ben);
    await lookIfNew();
    expect(newHere.value?.words).toEqual([]);
    gotIt();
    scope = await be(asha);
    await lookWhoJoined();
    expect(joined.value).toMatchObject({ who: [{ userId: ben.id, name: "Ben" }], free: 2 });

    const day = await readFirstDay(scope), to = joined.value?.who[0], free = freeTasks(day.board).shown, me = { id: asha.id, name: "Asha" };
    if (!to) throw new Error("nobody");
    const slot = helloTimes({ events: day.events, busy: day.busy, me, them: { id: to.userId, name: to.name }, now: Date.now() }).slots[0];
    const event = helloEvent({ me, them: { id: to.userId, name: to.name }, slot, words: "Ask me anything", live: false });
    const given = await giveFirstDay(scope, to, { task: free[0], event, words: "Ask me anything" });
    settled(scope, [to.userId]);
    expect(joined.value).toBeNull();
    // Somebody took the other one since it was read, so nothing of what was asked is done.
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${free[1].id}`, { assignee: `user:${asha.id}` });
    await expect(giveFirstDay(scope, to, { task: free[1], event })).rejects.toThrow(NotDone);
    await asha.call("PATCH", `/portal/${asha.account}/tasks/${free[1].id}`, { assignee: null });
    expect((await readFirstDay(scope)).events).toHaveLength(1);

    // Ben: what she left leads, though he has put the welcome away already.
    await be(ben);
    await lookIfNew();
    const seen = newHere.value;
    expect(seen?.words).toMatchObject([{ by: "Asha", words: "Ask me anything" }]);
    expect(seen?.first).toMatchObject({ kind: "task", title: free[0].title, sub: "From Asha" });
    expect(seen?.things.find((x) => x.kind === "hello")).toMatchObject({ eventId: given.event?.id, title: "Hello: Ben and Asha" });
    gotIt();
    await lookIfNew(true);
    expect(newHere.value).toBeNull();

    // A week later Asha hears where the task is, and Ben hears nothing. The Portal says when it was left.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + WEEK_MS + 60_000);
    await be(ben); resetWeekForTests(); await lookWeek();
    expect(weekIn.value).toBeNull();
    await be(asha); resetWeekForTests(); await lookWeek();
    expect(weekIn.value).toMatchObject({ to: { userId: ben.id, name: "Ben" }, facts: [`“${free[0].title}” is still open.`] });
    gotWeek(); await lookWeek(true);
    expect(weekIn.value).toBeNull();
    vi.restoreAllMocks();

    // And back: the task is free again, the event and the hello are gone.
    scope = await be(asha);
    expect(await takeBack(scope, given)).toEqual([]);
    const after = await readFirstDay(scope);
    expect([after.events.length, after.hellos.length, freeTasks(after.board).shown.length]).toEqual([0, 0, 2]);
  } finally { await t.end(); }
}, 120_000);
