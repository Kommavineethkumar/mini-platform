// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import { changesBody, tasksToTell, tellTasks } from "./lookTasks";
import { apps } from "./store";

const LINK = "mini://open?app=dev.mini.notes&item=plan&ws=ws_1&prj=prj_1";
const DANA = { id: "dana", name: "Dana" }, BEN = { id: "ben", name: "Ben" }, ME = { id: "me", name: "Me" };
const item = { appId: "dev.mini.notes", key: "plan", title: "Spring plan", scope: { kind: "project", key: "project:prj_1", account: "acct", orgId: "org_1", workspaceId: "acct/ws_1", projectId: "prj_1", self: { id: "me", name: "Me" } } } as unknown as DiscussedItem;
let tasks: { id: string; title: string; done: boolean }[] = [], comments: Record<string, unknown[]> = {}, refuse = "";
beforeEach(() => {
  tasks = [{ id: "t1", title: "Write it", done: false }, { id: "t2", title: "Old", done: true }]; comments = {}; refuse = "";
  apps.value = [{ id: "dev.mini.teamboard", enabled: true, manifest: { actions: [{ id: "teamboard.work.tasks.v1", sideEffect: "none" }] } }] as never;
  vi.spyOn(api, "invoke").mockImplementation((async () => ({ status: "ok", output: { tasks, total: tasks.length, done: 1 } })) as never);
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: { body: string }) => {
    const id = path.split("/")[1];
    if (method === "GET") return { task: { assignee: "user:ben", assigneeLabel: "Ben" }, comments: comments[id] ?? [] };
    if (refuse === id) throw new Error("no");
    comments[id] = [...(comments[id] ?? []), { id: `c${Date.now()}`, author: { id: "me", name: "Me" }, body: body?.body, createdAt: 50 }];
    return {};
  }) as never);
});

it("tells the open task an item is on that somebody asks for changes, once", async () => {
  const on = await tasksToTell(item, "Spring plan", 40);
  expect(on).toEqual([{ id: "t1", title: "Write it" }]);
  expect(await tellTasks(item, "Spring plan", on, 40, [DANA])).toEqual({ told: ["Ben"], left: [] });
  expect(comments.t1).toMatchObject([{ body: `@{ben} “Spring plan” needs changes, says Dana.\n${LINK}` }]);
  // A teammate who had it on screen too writes nothing more, and nobody is offered it again for this look.
  await tellTasks(item, "Spring plan", on, 40, [DANA]);
  expect(comments.t1).toHaveLength(1);
  expect(await tasksToTell(item, "Spring plan", 40)).toEqual([]);
  expect(await tasksToTell(item, "Spring plan", 60)).toHaveLength(1);
});

it("does not tell whoever has the task of their own answer, only of the others'", async () => {
  const on = [{ id: "t1", title: "Write it" }], says = async (...by: typeof DANA[]) => { comments = {}; const r = await tellTasks(item, "Spring plan", on, 40, by); return [r.told, (comments.t1[0] as { body: string }).body.split("\n")[0]]; };
  expect(await says(BEN)).toEqual([[], "“Spring plan” needs changes, says Ben."]);
  expect(await says(BEN, DANA)).toEqual([["Ben"], "@{ben} “Spring plan” needs changes, says Dana."]);
  // The writer asks for changes too: that is news for Ben, and their name stands on the comment.
  expect(await says(BEN, ME)).toEqual([["Ben"], "@{ben} “Spring plan” needs changes."]);
  expect(await says(ME, DANA)).toEqual([["Ben"], "@{ben} “Spring plan” needs changes, says Dana."]);
});

it("keeps a task it could not tell, and asks nothing where the Board is not there or the item cannot be on a task", async () => {
  refuse = "t1";
  expect(await tellTasks(item, "Spring plan", [{ id: "t1", title: "Write it" }], 40, [])).toMatchObject({ told: [], left: [{ id: "t1" }] });
  expect(await tasksToTell({ ...item, appId: "dev.mini.bills" } as DiscussedItem, "Spring plan", 40)).toEqual([]);
  apps.value = [];
  expect(await tasksToTell(item, "Spring plan", 40)).toEqual([]);
});

it("mentions nobody but whoever has the task, whatever the title and the names say", () => {
  expect(changesBody(item, "Plan for @ana\nand all", "ben", ["@zed"])).toBe(`@{ben} “Plan for @\u2060ana and all” needs changes, says @\u2060zed.\n${LINK}`);
  expect(changesBody(item, "Spring plan", undefined, [])).toBe(`“Spring plan” needs changes.\n${LINK}`);
});
