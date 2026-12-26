// `task.assigned` as the portal sends it (crates/mini-portal/src/tasks.rs `assigned`).
import { describe, expect, it } from "vitest";
import { notificationWords, parseTaskAssigned, type OrgNotification } from "@mini/types";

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

describe("an inbox row's words", () => {
  const base = { id: "n1", body: "Outline", title: "Outline", sender: "Rae", workspaceId: "ws_1", projectId: null, createdAt: 1, readAt: null };
  it("says who assigned what, and what bot work came to, naming the bot's owner", () => {
    const rows: [OrgNotification, string, string][] = [
      [{ ...base, kind: "task_assigned", taskId: "t1", assignee: "user:u1" }, "Rae", "assigned you"],
      [{ ...base, kind: "task_assigned", taskId: "t1", assignee: "bot:u1/b" }, "Rae", "assigned your bot"],
      [{ ...base, kind: "task_work", taskId: "t1", assignee: "bot:u2/b", state: "done" }, "Rae's bot", "finished"],
      [{ ...base, kind: "task_work", taskId: "t1", assignee: "bot:u2/b", state: "failed" }, "Rae's bot", "could not finish"],
      [{ ...base, kind: "task_work", taskId: "t1", assignee: "bot:u2/b", state: "waiting_owner" }, "Rae's bot", "is waiting for its owner on"],
      [{ ...base, kind: "task", taskId: "t1", commentId: "c1" }, "Rae", "mentioned you in"],
      [{ ...base, kind: "message", conversationId: "cv", messageId: "m1" }, "Rae", "mentioned you in"],
      [{ ...base, kind: "message", conversationId: "cv", messageId: "m1", why: "reply" }, "Rae", "replied to you in"],
      [{ ...base, kind: "message", conversationId: "cv", messageId: "m1", why: "direct" }, "Rae", "sent you"],
      [{ ...base, kind: "message", conversationId: "cv", messageId: "m1", why: "saved" }, "You", "asked to come back to Rae's message in"],
      [{ ...base, kind: "message", conversationId: "cv", messageId: "l1", why: "unsent" }, "Portal", "could not send your message to"],
    ];
    for (const [n, who, action] of rows) expect(notificationWords(n)).toEqual({ who, action });
  });
});
