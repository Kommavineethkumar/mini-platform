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
    await snapshot(client, context, "board", "Release · v1", { ready: true });
    expect(request).toHaveBeenCalledWith("POST", "orgs/org_1/snapshots", { kind: "board", title: "Release · v1", body: { ready: true }, share: { workspaceId: "ws_1", projectId: "p_1" } });
  });
});
