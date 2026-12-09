import { describe, expect, it, vi } from "vitest";
import { makeDraft, post, snapshot, type Client } from "../src/service";
import type { Context } from "../src/core";
const context: Context = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/p_1" };
describe("portal requests", () => {
  it("drafts from the active board using the signed-in user's tasks", async () => {
    const request = vi.fn(async () => ({ board: { columns: [{ id: "open" }, { id: "shipped" }] }, tasks: [{ id: "1", title: "Shipped", column: "shipped" }] }));
    const client = { request } as unknown as Client;
    expect(await makeDraft(client, context)).toMatchObject({ done: "- Shipped", suggestedHealth: "on_track" });
    expect(request).toHaveBeenCalledWith("GET", "projects/p_1/board?assignee=me");
  });
  it("posts a formatted project update and shares a scoped snapshot", async () => {
    const request = vi.fn(async () => ({ update: { id: "u" } }));
    const client = { request } as unknown as Client;
    await post(client, context, { done: "Shipped", next: "Review", blockers: "", health: "at_risk" });
    expect(request).toHaveBeenCalledWith("POST", "projects/p_1/updates", { health: "at_risk", body: "## Completed\nShipped\n\n## Up next\nReview\n\n## Blockers\nNone", syncProjectHealth: false });
    await snapshot(client, context, "report", "Release · v1", "Ready for release");
    expect(request).toHaveBeenCalledWith("POST", "orgs/org_1/snapshots", { kind: "report", title: "Release · v1", content: "Ready for release", visibility: "org", workspaceId: "ws_1", projectId: "p_1" });
  });
  it("refuses to share without the reviewed workspace and project identifiers", async () => {
    const request = vi.fn();
    const client = { request } as unknown as Client;
    await expect(snapshot(client, { ...context, workspace: "acct/" }, "note", "Check-in", "Fixture")).rejects.toThrow("Choose a workspace or project");
    await expect(snapshot(client, { ...context, project: "acct/" }, "note", "Check-in", "Fixture")).rejects.toThrow("Choose a workspace or project");
    expect(request).not.toHaveBeenCalled();
  });
});

import { gather } from "../src/service";
describe("gather", () => {
  it("isolates a throwing source and a malformed one", async () => {
    const invoke = vi.fn(async (action: string) => {
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "done" }] }, tasks: [{ id: "1", title: "T", column: "done" }] };
      if (action === "agent.runs.list.v1") throw new Error("not installed");
      if (action === "focus.digest.list.v1") return { digests: "oops" };
      return { notes: [{ id: "n", text: "Note" }] };
    });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" });
    expect(g.state).toEqual({ board: "ok", agent: "unavailable", focus: "unavailable", notes: "ok" });
    expect(g.items.map(i => i.source).sort()).toEqual(["board", "notes"]);
  });
});
