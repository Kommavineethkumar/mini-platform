// `task.assigned` as the portal sends it (crates/mini-portal/src/tasks.rs `assigned`).
import { describe, expect, it } from "vitest";
import { parseTaskAssigned } from "@mini/types";

describe("task.assigned", () => {
  it("reads the event data", () => {
    const data = { title: "Ship it", assignee: "bot:u1/triage", assigneeLabel: "Triage", owner: "u1", workspaceId: "ws_1", projectId: null };
    expect(parseTaskAssigned(data)).toEqual(data);
    expect(parseTaskAssigned({ ...data, assigneeLabel: undefined, projectId: "prj_1" })).toEqual({ ...data, assigneeLabel: null, projectId: "prj_1" });
  });
  it("refuses data without an address, a title, an owner or a workspace", () => {
    const ok = { title: "t", assignee: "user:u1", owner: "u1", workspaceId: "ws_1" };
    for (const bad of [null, "x", { ...ok, assignee: "u1" }, { ...ok, title: 1 }, { ...ok, owner: undefined }, { ...ok, workspaceId: null }]) {
      expect(parseTaskAssigned(bad)).toBeNull();
    }
  });
});
