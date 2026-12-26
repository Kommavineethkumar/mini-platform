// @vitest-environment happy-dom
// Saving a project's shape and starting another from it, with two real people on one Portal (tools/e2e/two-people.ts). Opt in with a
// binary, after `pnpm build`:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/savedSets.e2e.test.ts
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

import { keepSteps, readSteps } from "./firstStepsStore";
import { activeTeamScope } from "./itemDiscussions";
import { newSetId, readShape, removeSet, saveSet, savedSets } from "./savedSets";
import { lastDay, setFrom } from "./shapeOf";
import { makeStarter, takeBack } from "./starterMake";
import { STARTER_SETS, dayKey, planLists, planStarter } from "./starterSets";
import { resetStartersForTests } from "./starters";
import { apps, connection, contexts } from "./store";
import { resetShelfForTests } from "./teamShelf";
import { keepAsk, readAsk } from "./whoToAskStore";

const APPS = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.schedule", "dev.mini.canvas"];

it.skipIf(!process.env.MINI_E2E_BINARY)("a project's shape saved by one person starts the next project for another", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }], apps: APPS, project: "Atlas" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetShelfForTests(); resetStartersForTests();
      connection.value = "online";
      apps.value = APPS.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, views: [{ id: "main", title: id, slots: ["pane"] }] } })) as never;
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    // Atlas, as it ends up: a launch, with a note somebody wrote in.
    let scope = await be(asha);
    const date = dayKey(Date.now() + 40 * 864e5);
    const first = await makeStarter(scope, STARTER_SETS[0], "Atlas", planStarter(STARTER_SETS[0], { name: "Atlas", date, now: Date.now() }) ?? []);
    const brief = first.rooms.find((r) => r.kind === "note" && r.title === "Atlas launch brief")?.id ?? "";
    await keepSteps(scope, [{ id: "a", text: "Read the Atlas brief", item: { app: "dev.mini.notes", view: "main", key: brief, title: "Atlas launch brief" } }, { id: "b", text: "Say hello" }], null);
    await keepAsk(scope, [{ id: "x", topic: "Billing", note: "Invoices", who: { id: asha.id, name: "Asha" } }], null);
    const shape = await readShape(scope);
    expect(shape.items.filter((i) => i.kind === "task")).toHaveLength(8);
    expect(shape.items.filter((i) => i.kind === "note").map((i) => i.title)).toEqual(["Atlas launch brief", "Atlas launch day"]);
    expect(shape.items.filter((i) => i.kind === "event")).toHaveLength(3);
    expect(shape.items.filter((i) => i.kind === "column").map((i) => i.title)).toEqual(["Before", "On the day", "After"]);
    const set = setFrom(shape.items, { id: newSetId(), setName: "Like Atlas", name: "Atlas", date: lastDay(shape.items) ?? date });
    if (!set) throw new Error("no set");
    await saveSet(scope, set);

    // Ben starts Orion from it: the same shape under the new name.
    const ws = scope.workspaceId.split("/")[1];
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Orion" })) as { project: { id: string } };
    await asha.call("POST", `/portal/${asha.account}/projects/${project.id}/members`, { userId: ben.id, role: "member" });
    await ben.call("POST", `/accounts/${ben.account}/refresh`, {});
    const { active } = (await ben.call("GET", "/contexts")) as ContextsTree;
    await ben.call("PUT", "/contexts/active", { ...active, project: active.project?.replace(/[^/]+$/, project.id) });
    scope = await be(ben);
    expect(scope.label.project).toBe("Orion");
    const [saved] = await savedSets(scope);
    expect(saved).toMatchObject({ by: { id: asha.id, name: "Asha" }, set: { name: "Like Atlas", blurb: "8 tasks, 2 notes, 3 events, 3 columns, 2 first steps, 1 topic to ask about" } });
    expect(JSON.stringify(saved.value).replace('"byName":"Asha"', "")).not.toContain("Asha");
    const plan = planStarter(saved.set, { name: "Orion", date: dayKey(Date.now() + 90 * 864e5), now: Date.now() }) ?? [];
    const lists = planLists(saved.set, { name: "Orion" }, plan);
    const made = await makeStarter(scope, saved.set, "Orion", plan, { steps: lists.steps, topics: lists.topics.map((x) => ({ ...x, who: { id: ben.id, name: "Ben" } })) });
    expect(made.count).toBe(17);
    const orion = made.rooms.find((r) => r.kind === "note" && r.title === "Orion launch brief")?.id;
    expect((await readSteps(scope)).list).toMatchObject({ by: { id: ben.id }, steps: [{ text: "Read the Orion brief", item: { key: orion } }, { text: "Say hello" }] });
    expect(await readAsk(scope)).toMatchObject({ topics: [{ topic: "Billing", note: "Invoices", who: { id: ben.id, name: "Ben" } }] });
    const next = await readShape(scope);
    expect(next.items.map((i) => i.title)).toEqual(shape.items.map((i) => i.title.replace("Atlas", "Orion")));

    // Taken out again: nothing of it is left, the two lists included.
    expect(await takeBack(scope, made)).toMatchObject({ taken: 17, left: [], failed: [] });
    expect([(await readSteps(scope)).list, await readAsk(scope)]).toEqual([null, null]);

    // Someone who may only look sees the set and can neither save nor take one out.
    scope = await be(vic);
    const [seen] = await savedSets(scope);
    expect(seen.set.name).toBe("Like Atlas");
    await expect(saveSet(scope, { ...set, id: newSetId() })).rejects.toThrow(/look at the workspace Studio but not add to it/);
    await expect(removeSet(scope, seen)).rejects.toThrow(/not add to it/);

    scope = await be(ben);
    expect(await removeSet(scope, saved)).toBe(true);
    expect(await savedSets(scope)).toEqual([]);
  } finally { await t.end(); }
}, 120_000);
