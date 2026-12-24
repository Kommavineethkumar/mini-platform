import { describe, expect, it, vi } from "vitest";
import { makeDraft, post, snapshot, updates, type Client } from "../src/service";
import type { Context } from "../src/core";
const context: Context = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/p_1" };
describe("portal requests", () => {
  it("drafts from the active board using the signed-in user's tasks", async () => {
    const request = vi.fn(async () => ({ board: { columns: [{ id: "open" }, { id: "shipped" }] }, tasks: [{ id: "1", title: "Shipped", column: "shipped", updatedAt: Date.now() }, { id: "2", title: "Shipped long ago", column: "shipped", updatedAt: 1 }] }));
    const client = { request, invoke: async () => { throw new Error("not installed"); } } as unknown as Client;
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
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "done" }] }, tasks: [{ id: "1", title: "T", column: "done", updatedAt: Date.now() }] };
      if (action === "agent.runs.list.v1") throw new Error("not installed");
      if (action === "focus.digest.list.v1") return { digests: "oops" };
      return { notes: [{ id: "n", text: "Note" }] };
    });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" });
    expect(g.state).toEqual({ board: "ok", agent: "unavailable", focus: "unavailable", notes: "ok" });
    expect(g.items.map(i => i.source).sort()).toEqual(["board", "notes"]);
  });
});

describe("local check-in history", () => {
  const ctx = { workspace: "local:one" };
  const key = "checkin:local:local%3Aone::updates";
  const submit = (history: Client["history"]) => post({ history } as Client, ctx, { done: "Shipped", next: "", blockers: "", health: "on_track" });

  it("rejects damaged local entries before the feed renders them", async () => {
    const client = { get: vi.fn().mockResolvedValue([null]) } as unknown as Client;
    await expect(updates(client, ctx)).rejects.toThrow("history is invalid");
  });

  it.each([0, 200])("compares a present history of %i posts and caps it at 200", async count => {
    const previous = Array.from({ length: count }, (_, i) => ({ id: String(i), body: "Earlier", createdAt: i, health: "on_track" }));
    const history = vi.fn().mockResolvedValueOnce({ values: { [key]: previous } }).mockResolvedValueOnce({ swapped: true });
    const update = await submit(history);
    expect(history).toHaveBeenCalledWith("getMany", { keys: [key], expectedWorkspace: ctx.workspace });
    expect(history).toHaveBeenCalledWith("compareExchange", {
      key, expectedWorkspace: ctx.workspace, expected: { present: true, value: previous },
      replacement: { present: true, value: [update, ...previous.slice(0, 199)] },
    });
  });

  it("leaves unreadable history alone, including present null and damaged entries", async () => {
    for (const response of [null, {}, { values: [] }, { values: { [key]: null } }, { values: { [key]: [{}] } }]) {
      const history = vi.fn().mockResolvedValue(response);
      await expect(submit(history)).rejects.toThrow("history");
      expect(history).toHaveBeenCalledTimes(1);
    }
  });

  it("stops after repeated conflicts, reading a new snapshot for every attempt", async () => {
    const history = vi.fn(async (op: string) => op === "getMany" ? { values: {} } : { swapped: false });
    await expect(submit(history)).rejects.toThrow("changed while posting");
    expect(history.mock.calls.map(([op]) => op)).toEqual(Array(5).fill(["getMany", "compareExchange"]).flat());
  });

  it("never repeats an uncertain write even when its confirmation is lost after applying it", async () => {
    const writes: unknown[] = [];
    const history = vi.fn(async (op: string, args: Record<string, unknown>) => {
      if (op === "getMany") return { values: {} };
      writes.push(args.replacement);
      throw Error("Disconnected");
    });
    await expect(submit(history)).rejects.toThrow("Could not confirm");
    expect(writes).toHaveLength(1);
    for (const reply of [null, {}, { swapped: 1 }]) {
      const malformed = vi.fn().mockResolvedValueOnce({ values: {} }).mockResolvedValueOnce(reply);
      await expect(submit(malformed)).rejects.toThrow("Could not confirm");
      expect(malformed).toHaveBeenCalledTimes(2);
    }
  });
});
