// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { NEEDS_LIMIT, whatNeedsMe } from "./whatNeedsMe";
import { WhatNeedsMe } from "./sections/WhatNeedsMe";
import type { OrgTask } from "./types";

const ME = "u1";
const today = "2026-12-11";
const task = (id: string, due: string | null, o: Partial<OrgTask> = {}): OrgTask =>
  ({ id, workspaceId: "w1", projectId: "p1", title: `Task ${id}`, due, assignee: `user:${ME}`, ...o }) as OrgTask;
const note = (id: string, o: Partial<OrgNotification> & { kind: OrgNotification["kind"] }): OrgNotification =>
  ({ id, body: "body", title: "Atlas", sender: "Marcus Lee", workspaceId: "w1", projectId: null, createdAt: 1, readAt: null, ...o }) as OrgNotification;

describe("whatNeedsMe", () => {
  it("lists overdue and due-this-week tasks of mine, not later or someone else's", () => {
    const r = whatNeedsMe({ meId: ME, today, notifications: [], tasks: [
      task("late", "2026-12-09"), task("soon", "2026-12-12"), task("later", "2027-02-01"), task("none", null),
      task("theirs", "2026-12-10", { assignee: "user:u2" }), task("done", "2026-12-10", { done: true }),
    ] });
    expect(r.rows.map((x) => x.key)).toEqual(["t:late", "t:soon"]);
    expect(r.rows[0]).toMatchObject({ kind: "task", urgent: true, sub: "2 days overdue" });
    expect(r.rows[1]).toMatchObject({ urgent: false, sub: "Due tomorrow" });
  });

  it("puts approvals and overdue work first, then unread mentions newest first, then the rest", () => {
    const r = whatNeedsMe({ meId: ME, today, approvals: 4, tasks: [task("late", "2026-12-01"), task("soon", "2026-12-13")], notifications: [
      note("m1", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 10 }),
      note("m2", { kind: "task", taskId: "t9", commentId: "k", createdAt: 20 }),
      note("read", { kind: "message", conversationId: "c1", messageId: "x2", readAt: 5 }),
    ] });
    expect(r.rows.map((x) => x.key)).toEqual(["approvals", "t:late", "n:m2", "n:m1", "t:soon"]);
    expect(r.rows[0]).toMatchObject({ title: "4 approvals waiting", target: { to: "approvals" } });
    expect(r.rows[3]).toMatchObject({ kind: "mention", target: { to: "message", conversationId: "c1", messageId: "x1" } });
    expect(r.rows[2]).toMatchObject({ kind: "mention", target: { to: "board", task: "t9" } });
  });

  it("hides approvals from someone who may not open them, and when none wait", () => {
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [] }).total).toBe(0);
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [], approvals: 0 }).total).toBe(0);
  });

  it("lists a task an unread assignment points at once, as the task; a review request is marked", () => {
    const r = whatNeedsMe({ meId: ME, today, tasks: [task("a", "2026-12-11")], notifications: [
      note("as", { kind: "task_assigned", taskId: "a", assignee: `user:${ME}` }),
      note("rv", { kind: "review_requested", taskId: "b" }),
      note("nows", { kind: "review_requested", taskId: "c", workspaceId: null }),
    ] });
    expect(r.rows.map((x) => x.key)).toEqual(["n:rv", "t:a"]);
    expect(r.rows[0]).toMatchObject({ kind: "review", label: "Review", urgent: true });
  });

  it("shows at most the limit and counts the rest", () => {
    const tasks = Array.from({ length: NEEDS_LIMIT + 3 }, (_, i) => task(`t${i}`, "2026-12-10"));
    const r = whatNeedsMe({ meId: ME, today, tasks, notifications: [] });
    expect(r.rows).toHaveLength(NEEDS_LIMIT);
    expect(r.total).toBe(NEEDS_LIMIT + 3);
  });
});

describe("WhatNeedsMe", () => {
  const root = document.createElement("div");
  afterEach(() => { render(null, root); });

  it("says when nothing needs you", async () => {
    await act(async () => { render(h(WhatNeedsMe, { rows: [], total: 0, onOpen: () => {} }), root); });
    expect(root.textContent).toContain("Nothing needs you right now");
  });

  it("opens a row where it is dealt with and counts what is not shown", async () => {
    const open = vi.fn();
    const { rows } = whatNeedsMe({ meId: ME, today, approvals: 2, tasks: [], notifications: [] });
    await act(async () => { render(h(WhatNeedsMe, { rows, total: 9, onOpen: open }), root); });
    expect(root.textContent).toContain("What needs me · 9");
    expect(root.textContent).toContain("8 more below");
    await act(async () => { root.querySelector<HTMLButtonElement>("button")?.click(); });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ key: "approvals" }));
  });
});
