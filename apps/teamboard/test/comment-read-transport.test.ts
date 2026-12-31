import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFor, viewClient } from "../src/api";

const sdk = vi.hoisted(() => ({ request: vi.fn(), portal: { request: vi.fn() } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk }));

const ctx = { account: "acct_2", org: "org_1", workspace: "ws_1", project: "project_1" };
const route = "tasks/task_1/comments";

describe("Team Board comment read transport", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("reads the current account's exact task comments once without joining a cached read", async () => {
    const comments = [{ id: "comment_1", taskId: "task_1", author: { id: "sam", name: "Sam" },
      body: "Normal teammate note", via: null, createdAt: 1 }];
    sdk.request.mockResolvedValue({ comments });
    sdk.portal.request.mockResolvedValue({ comments });

    expect(await apiFor(ctx).comments("task_1")).toEqual(comments);
    expect(sdk.request).toHaveBeenCalledExactlyOnceWith("GET", `/api/v1/portal/acct_2/${route}`, undefined, { cache: "no-store" });
    expect(sdk.portal.request).not.toHaveBeenCalled();
  });

  it("keeps other reads and an explicit post on their existing transport", async () => {
    const client = viewClient(ctx.account);
    sdk.portal.request.mockResolvedValue({});
    await client.request("GET", "/tasks/task_1");
    await client.request("GET", `/${route}/comment_1`);
    await apiFor(ctx).addComment("task_1", "My reply", undefined, "comment_1");
    expect(sdk.request).not.toHaveBeenCalled();
    expect(sdk.portal.request.mock.calls).toEqual([
      ["acct_2", "GET", "tasks/task_1", undefined],
      ["acct_2", "GET", `${route}/comment_1`, undefined],
      ["acct_2", "POST", route, { clientId: expect.any(String), body: "My reply", via: undefined, parentId: "comment_1" }],
    ]);
  });
});
