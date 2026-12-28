// @vitest-environment happy-dom
// Covering for somebody, with real people on one Portal (tools/e2e/two-people.ts): Asha goes away and names Ben, who finds what is due
// in the workspace and in its projects, and writes something down; Cal reads who covers; Asha comes back and reads it. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/cover.e2e.test.ts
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

import { amBack, awayNow, backs, covering, goAway, gotBack, keepBack, lookCover, readCoverers, readMyDue, resetCoverForTests } from "./coverStore";
import { apps, connection, contexts, toasts } from "./store";
import { coverFor, coveringFor, myStatus, resetStatusForTests, statusHint, statusOf, statusScope, wireStatus } from "./teamStatus";
import { dayAfter, endOn } from "./teamStatusLogic";

it.skipIf(!process.env.MINI_E2E_BINARY)("one goes away, another covers and writes something down, and the first reads it when back", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal", { name: "Gus", role: "guest" }, { name: "Vic", role: "viewer" }], apps: [], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    const be = async (p: typeof asha) => {
      as.call = p.call as Call; localStorage.clear(); resetStatusForTests(); resetCoverForTests(); connection.value = "online"; apps.value = []; toasts.value = [];
      await p.call("POST", `/accounts/${p.account}/refresh`, {});
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      wireStatus();
      const scope = statusScope.value;
      if (!scope) throw new Error("no team");
      return scope;
    };
    let scope = await be(asha);
    const ws = scope.workspaceId?.split("/")[1] ?? "", now = Date.now(), day = dayAfter(now, 5), end = endOn(day, now);
    const { project } = (await asha.call("POST", `/portal/${asha.account}/workspaces/${ws}/projects`, { name: "Atlas" })) as { project: { id: string } };
    const make = (path: string, title: string, dueDate: string | null, who = asha.id) => asha.call("POST", `/portal/${asha.account}/${path}/tasks`, { title, assignee: `user:${who}`, ...(dueDate ? { due: dueDate } : {}) });
    await make(`workspaces/${ws}`, "Pay the venue", dayAfter(now, 2));
    await make(`projects/${project.id}`, "Send the agenda", dayAfter(now, 1));
    await make(`projects/${project.id}`, "The day I am back", day);
    await make(`workspaces/${ws}`, "Some time", null);
    await make(`workspaces/${ws}`, "Ben's own", dayAfter(now, 1), ben.id);

    // Before she goes she is told what falls into it, and chooses among those who can change things.
    expect((await readMyDue(scope, day)).map((d) => [d.title, d.project?.name ?? null])).toEqual([["Send the agenda", "Atlas"], ["Pay the venue", null]]);
    const people = await readCoverers(scope), her = people.find((p) => p.id === ben.id);
    expect(people.map((p) => p.name)).toEqual(expect.arrayContaining(["Ben", "Cal"]));
    // Neither may cover: a guest is called a member of the workspace, and is left out all the same.
    expect(people.map((p) => p.name)).not.toContain("Gus");
    expect(people.map((p) => p.name)).not.toContain("Vic");
    if (!her || !end) throw new Error("nobody to cover");
    expect(await goAway(scope, "On holiday", end, { ...her, note: "Ana may call.\nSay yes." })).toBeNull();
    expect(awayNow.value?.cover).toEqual({ id: ben.id, name: "Ben", note: "Ana may call.\nSay yes." });

    // Cal reads who covers wherever a person is chosen, and has nothing to do.
    scope = await be(cal);
    await vi.waitFor(() => expect(statusOf(asha.id)).toBeTruthy(), 10_000);
    expect(statusHint(scope, { id: asha.id, name: "Asha" })).toMatch(/^Asha says: On holiday, until .+\. Ben covers$/);
    expect([coverFor(scope, asha.id)?.id, coveringFor.value]).toEqual([ben.id, []]);

    // Ben finds it, with her tasks and not his, and writes something down, twice.
    await be(ben);
    await vi.waitFor(() => expect(coveringFor.value.map((a) => a.name)).toEqual(["Asha"]), 10_000);
    await lookCover();
    expect(covering.value.map((a) => a.due.map((d) => d.title))).toEqual([["Send the agenda", "Pay the venue"]]);
    await keepBack(asha.id, "Ana called.", covering.value[0].said);
    const stale = covering.value[0].said;
    await keepBack(asha.id, "Ana called.\nThe venue is paid.", stale);
    expect(covering.value[0].said?.words).toBe("Ana called.\nThe venue is paid.");
    await expect(keepBack(asha.id, "From another window", stale)).rejects.toThrow("changed in another window");

    // She is back a day early: nobody is covered any more, and what he wrote waits until she has it.
    await be(asha);
    await vi.waitFor(() => expect(awayNow.value).toBeTruthy(), 10_000);
    expect(await amBack()).toBe(true);
    expect(myStatus.value).toBeUndefined();
    await lookCover();
    const read = backs.value;
    expect(read?.backs.map((b) => [b.by.name, b.words])).toEqual([["Ben", "Ana called.\nThe venue is paid."]]);
    if (!read) throw new Error("nothing to read");
    expect(await gotBack(read.scope, read.backs[0])).toBe(true);
    expect(backs.value).toBeNull();
    await be(ben);
    await lookCover();
    expect([coveringFor.value, covering.value]).toEqual([[], []]);
  } finally { await t.end(); }
}, 180_000);
