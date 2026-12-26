// @vitest-environment happy-dom
// Writing one line in an item's discussion while its sheet is closed (state/itemThread.ts `answerThread`).
import { discussionTitle } from "@mini/types/itemDiscussion";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HostError, api } from "../api/client";
import { changeEntry } from "./itemDiscussions";
import { answerThread, mark, thread } from "./itemThread";

vi.mock("./itemDiscussions", async (real) => ({ ...(await real<typeof import("./itemDiscussions")>()), changeEntry: vi.fn(async () => {}) }));

const scope = { account: "acc", organizationId: "org_1", workspaceId: "wsp_1", kind: "workspace", key: "ws", self: { id: "u_me", name: "Ana" }, capabilities: { canWrite: true } } as never;
const item = { appId: "dev.mini.canvas", key: "plan", title: "The plan", scope };
const channel = { id: "cnv_1", org: "org_1", kind: "channel", title: discussionTitle(item.appId, item.key), open: true, scope: { kind: "workspace", id: "wsp_1" }, members: ["user:u_me", "user:u_priya"], names: { "user:u_priya": "Priya" }, createdBy: "user:u_priya", createdAt: 1, head: 3, lastAt: 1, mine: [] };
const message = { id: "msg_1", conversation: "cnv_1", seq: 4, from: "user:u_me", at: 5, body: "On it.", mentions: [], hops: 0 };
const portal = vi.spyOn(api, "portal");
const posts = () => portal.mock.calls.filter((c) => c[1] === "POST").map((c) => [String(c[2]).replace(/^.*conversations/, "conversations"), c[3]]);

beforeEach(() => {
  thread.value = null;
  vi.mocked(changeEntry).mockClear();
  portal.mockReset().mockImplementation(async (_account, _method, path) => (String(path).endsWith("/messages") ? { message } : { conversation: channel }) as never);
});

describe("answerThread", () => {
  it("finds the channel by the item, never by an id a teammate's index gave, writes, and says so in the index", async () => {
    expect(await answerThread(item, "On it.", "phone-c1")).toBeNull();
    expect(posts()).toEqual([
      ["conversations", { kind: "channel", title: channel.title, open: true, scope: channel.scope }],
      ["conversations/cnv_1/messages", { body: "On it.", clientId: "phone-c1" }],
    ]);
    expect(changeEntry).toHaveBeenCalledWith(item, "cnv_1", { kind: "said", seq: 4, at: 5, by: { id: "u_me", name: "Ana" } });
    expect(thread.value).toBeNull();
  });
  it("says why when it may not write, or the Portal is away", async () => {
    portal.mockRejectedValueOnce(new HostError(403, { code: "forbidden", message: "no", detail: { code: "read_only" } } as never));
    expect(await answerThread(item, "On it.", "c2")).toBe("You can read this discussion but not write in it.");
    portal.mockRejectedValueOnce(new Error("Mini could not reach the Portal."));
    expect(await answerThread(item, "On it.", "c3")).toBe("Mini could not reach the Portal.");
  });
});

describe("mark", () => {
  it("says who is done and when, so that whoever handed it over can be told", async () => {
    const t = { item, conversation: "cnv_1" } as never;
    expect(await mark(t, "done")).toBeNull();
    expect(changeEntry).toHaveBeenLastCalledWith(item, "cnv_1", { kind: "done", at: expect.any(Number), by: { id: "u_me", name: "Ana" } });
    expect(await mark(t, "reopen")).toBeNull();
    expect(changeEntry).toHaveBeenLastCalledWith(item, "cnv_1", { kind: "reopen" });
  });
});
