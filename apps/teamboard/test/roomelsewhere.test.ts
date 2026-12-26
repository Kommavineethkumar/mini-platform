import { describe, expect, it, vi } from "vitest";
import type { MyTask } from "../src/core";
import { elsewhereOf, readElsewhere, whereOf } from "../src/roomElsewhere";
import { openElsewhere } from "../src/openElsewhere";

const h = vi.hoisted(() => ({ openView: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { ui: h } }));

const row = (id: string, who: string | null, o: Partial<MyTask> = {}): MyTask => ({
  id, title: id, order: 0, boardId: "b2", workspaceId: "ws_1", projectId: "prj_2", column: "x", columnName: "Doing", done: false, notes: "", assignee: who ? `user:${who}` : null, assigneeLabel: who,
  due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
  scope: { workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_2", name: "Website" } }, ...o,
}) as MyTask;
const people = [{ id: "ana" }, { id: "zoe" }];
const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const live = () => true;

describe("readElsewhere", () => {
  it("asks once when everything fits in one answer, and leaves out what is no task", async () => {
    const orgTasks = vi.fn(async () => [row("a", "ana"), { id: 7 } as unknown as MyTask]);
    const got = await readElsewhere({ orgTasks }, people, live);
    expect(got?.rows.map((t) => t.id)).toEqual(["a"]);
    expect(orgTasks.mock.calls).toEqual([[{ limit: 500 }]]);
  });
  it("asks person by person in a big organisation, and names whoever it could not ask about", async () => {
    const orgTasks = vi.fn(async (f: { assignee?: string } = {}) => {
      if (!f.assignee) return Array.from({ length: 500 }, (_, n) => row(`n${n}`, "zoe"));
      if (f.assignee === "user:zoe") throw new Error("offline");
      return [row("a", "ana")];
    });
    const got = await readElsewhere({ orgTasks }, people, live);
    expect(got?.rows.map((t) => t.id)).toEqual(["a"]); // not the first answer's part of Zoe's
    expect([...(got?.missed ?? [])]).toEqual(["zoe"]);
  });
  it("says nothing at all when the reader may not list the organisation's tasks", async () => {
    expect(await readElsewhere({ orgTasks: async () => { throw Object.assign(new Error("no"), { code: "forbidden" }); } }, people, live)).toBeNull();
    expect(await readElsewhere({ orgTasks: async () => ({}) as MyTask[] }, people, live)).toBeNull();
  });
});

it("keeps the open tasks of this board's people on other boards, nearest date first", () => {
  const rows = [row("later", "ana", { due: "2026-03-09" }), row("soon", "ana", { due: "2026-03-02" }), row("none", "ana"), row("done", "ana", { done: true }),
    row("here", "ana", { projectId: "prj_1" }), row("linked", "zoe"), row("stranger", "lee"), row("nobody", null)];
  const e = elsewhereOf({ rows, missed: new Set() }, people, [{ id: "linked" }], ctx);
  expect([...e.by].map(([who, list]) => [who, list.map((t) => t.id)])).toEqual([["ana", ["soon", "later", "none"]], ["zoe", []]]);
  expect(whereOf(row("a", "ana"))).toBe("Website · Doing");
  expect(whereOf(row("a", "ana", { scope: { workspace: { id: "w", name: "Team" }, project: null } }))).toBe("Team · Doing");
});

it("opens a task beside this board with its own board, and says so when it has none", () => {
  expect(openElsewhere(ctx, row("a", "ana"))).toBe(true);
  expect(h.openView).toHaveBeenCalledWith({ view: "main", params: { task: "a" }, context: { account: "acct", org: "org_1", workspace: "acct/ws_1", project: "prj_2" }, beside: true });
  expect(openElsewhere(ctx, row("a", "ana", { scope: { workspace: { id: "", name: "" }, project: null } }))).toBe(false);
  expect(h.toastError).toHaveBeenCalledOnce();
});
