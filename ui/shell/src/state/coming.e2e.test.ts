// @vitest-environment happy-dom
// Someone is coming, with real people on one Portal (tools/e2e/two-people.ts): Asha gets a first day ready for Cal, who is not in the
// workspace yet, Cal joins, finds it and takes the task, and Asha is told. Opt in with a binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/coming.e2e.test.ts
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

import { coming, dropComing, keepComing, keyFor, lookComing, readComing, resetComingForTests, undoComing } from "./comingStore";
import { joined, lookWhoJoined, readFirstDay, resetFirstDayForTests } from "./firstDayStore";
import { activeTeamScope } from "./itemDiscussions";
import { lookIfNew, newHere, resetNewHereForTests, takeThing } from "./newHereStore";
import { resetStartersForTests } from "./starters";
import { apps, connection, contexts, layout, toasts } from "./store";
import { resetShelfForTests } from "./teamShelf";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule"];

it.skipIf(!process.env.MINI_E2E_BINARY)("a first day that is ready before somebody joins is on their Home when they do", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Cal", elsewhere: true }], apps: APPS });
  try {
    const asha = t.of("Asha"), cal = t.of("Cal"), kept: Record<string, Record<string, string>> = {};
    let was = "";
    // Each has a computer of their own, so what one remembers is not there for the other.
    const be = async (p: typeof asha) => {
      if (was) kept[was] = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k) ?? ""]));
      was = p.id; as.call = p.call as Call; localStorage.clear();
      for (const [k, v] of Object.entries(kept[p.id] ?? {})) localStorage.setItem(k, v);
      resetShelfForTests(); resetStartersForTests(); resetNewHereForTests(); resetFirstDayForTests(); resetComingForTests();
      connection.value = "online"; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1] ?? "";
    await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/tasks`, { title: "Write the plan" });
    await lookWhoJoined();

    // Asha is no admin of the organisation, so nobody is listed as invited, and an address does as well.
    let read = await readComing(scope);
    // Here are Asha, Ben and whoever made the workspace.
    expect([read.waiting, read.invited, read.tasks.shown.map((x) => x.title), read.here.size]).toEqual([[], [], ["Write the plan"], 3]);
    const who = { key: await keyFor(scope, "cal@e2e.test"), name: "Cal" }, task = read.tasks.shown[0];
    const k = await keepComing(scope, who, { words: "Start with the plan", task });
    await undoComing(scope, k);
    expect((await readComing(scope)).waiting).toEqual([]);
    await keepComing(scope, who, { words: "Start with the plan", task });
    read = await readComing(scope);
    expect(read.waiting).toMatchObject([{ name: "Cal", by: { id: asha.id, name: "Asha" }, words: "Start with the plan", task: { id: task.id } }]);
    expect((await readFirstDay(scope)).kept.get(task.id)).toBe("Cal");
    // Ben sees that it is ready, and by whom.
    expect((await readComing(await be(t.of("Ben")))).waiting).toMatchObject([{ name: "Cal", by: { name: "Asha" } }]);
    // For somebody else who is not coming after all: it goes, and it can be put back.
    const eve = await be(asha), never = { key: await keyFor(eve, "eve@e2e.test"), name: "Eve" };
    await keepComing(eve, never, { words: "Hi", task: null });
    const found = (await readComing(eve)).waiting.find((c) => c.name === "Eve");
    if (!found) throw new Error("not kept");
    const gone = await dropComing(eve, found);
    expect((await readComing(eve)).waiting.map((c) => c.name)).toEqual(["Cal"]);
    await undoComing(eve, gone);
    expect((await readComing(eve)).waiting.map((c) => c.name).sort()).toEqual(["Cal", "Eve"]);

    // Cal joins.
    await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/members`, { userId: cal.id, role: "member" });
    await cal.call("POST", `/accounts/${cal.account}/refresh`, {});
    const { active } = (await cal.call("GET", "/contexts")) as ContextsTree;
    await cal.call("PUT", "/contexts/active", { ...active, account: cal.account, org: t.org, workspace: `${cal.account}/${ws}` });
    await be(cal);
    await lookIfNew();
    expect(newHere.value?.words).toMatchObject([{ by: "Asha", words: "Start with the plan" }]);
    const first = newHere.value?.first;
    expect(first).toMatchObject({ kind: "task", title: "Write the plan", sub: "Kept for you by Asha", take: true });
    if (first) takeThing(first);
    await vi.waitFor(() => expect(toasts.value.map((x) => x.text)).toContain("“Write the plan” is yours"), 5000);

    // Asha is told, and it is no longer waiting.
    scope = await be(asha);
    await lookWhoJoined();
    expect(joined.value).toMatchObject({ who: [{ userId: cal.id }], ahead: [{ to: cal.id, words: "Start with the plan" }] });
    expect((await readComing(scope)).waiting.map((c) => c.name)).toEqual(["Eve"]);

    // Somebody who may invite people is told whom they invited here, until something is ready.
    await t.admin("PATCH", `/orgs/${t.org}/members/${asha.id}`, { role: "admin" });
    scope = await be(asha);
    await asha.call("POST", `/portal/${asha.account}/orgs/${t.org}/invites`, { email: "Dee@e2e.test", role: "member", workspaceIds: [ws] });
    await lookComing(true);
    expect(coming.value?.who.map((i) => i.mail)).toEqual(["dee@e2e.test"]);
    await keepComing(scope, { key: await keyFor(scope, "dee@e2e.test"), name: "Dee" }, { words: "Hi", task: null });
    await lookComing(true);
    expect(coming.value).toBeNull();
  } finally { await t.end(); }
}, 120_000);
