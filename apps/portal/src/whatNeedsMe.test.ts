// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { finishedBody, handoverBody, readyBody, remindBody } from "@mini/briefs/handover";
import { applyNeedFilter, isNeededTask, isWaiting, needCounts, needFilters, whatNeedsMe } from "./whatNeedsMe";
import { ApprovalsRow, NeedsEmpty, TaskRow } from "./sections/WhatNeedsMe";
import type { OrgTask } from "./types";

const ME = "u1";
const today = "2026-12-11";
const task = (id: string, due: string | null, o: Partial<OrgTask> = {}): OrgTask =>
  ({ id, workspaceId: "w1", projectId: "p1", title: `Task ${id}`, due, assignee: `user:${ME}`, ...o }) as OrgTask;
const note = (id: string, o: Partial<OrgNotification> & { kind: OrgNotification["kind"] }): OrgNotification =>
  ({ id, body: "body", title: "Atlas", sender: "Marcus Lee", workspaceId: "w1", projectId: null, createdAt: 1, readAt: null, ...o }) as OrgNotification;

const keys = (r: ReturnType<typeof whatNeedsMe>) => r.items.map((x) => x.key);

describe("whatNeedsMe", () => {
  it("lists overdue and due-this-week tasks of mine, not later or someone else's", () => {
    const r = whatNeedsMe({ meId: ME, today, notifications: [], tasks: [
      task("late", "2026-12-09"), task("soon", "2026-12-12"), task("later", "2027-02-01"), task("none", null),
      task("theirs", "2026-12-10", { assignee: "user:u2" }), task("done", "2026-12-10", { done: true }),
    ] });
    expect(keys(r)).toEqual(["t:late", "t:soon"]);
    expect(r.items[0]).toMatchObject({ type: "task", due: { overdue: true, text: "2 days overdue" } });
    expect(r.items[1]).toMatchObject({ due: { overdue: false, text: "Due tomorrow" } });
    expect(r.waiting).toBe(2);
  });

  it("puts approvals and overdue work first, then unread notices newest first, then work due this week, then what was read", () => {
    const r = whatNeedsMe({ meId: ME, today, approvals: 4, tasks: [task("late", "2026-12-01"), task("soon", "2026-12-13")], notifications: [
      note("m1", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 10 }),
      note("m2", { kind: "task", taskId: "t9", commentId: "k", createdAt: 20 }),
      note("read", { kind: "message", conversationId: "c1", messageId: "x2", readAt: 5 }),
    ] });
    expect(keys(r)).toEqual(["approvals", "t:late", "n:m2", "n:m1", "t:soon", "n:read"]);
    expect(r.items[0]).toMatchObject({ type: "approvals", count: 4 });
    expect(r.items[3]).toMatchObject({ type: "notice", kind: "mention", notice: { conversationId: "c1", messageId: "x1" } });
    // Four approvals are four things to decide, though they are one line.
    expect(r.waiting).toBe(8);
    expect(r.items.map(isWaiting)).toEqual([true, true, true, true, true, false]);
  });

  it("keeps a reminder of a saved message and one that was not sent as rows of their own, beside what others wrote there", () => {
    const at = { kind: "message" as const, conversationId: "c1", messageId: "x1" };
    const r = whatNeedsMe({ meId: ME, today, tasks: [], talks: [{ id: "c1", count: 2 } as never], notifications: [note("a", { ...at, createdAt: 3 }), note("b", { ...at, why: "saved", createdAt: 2 }), note("l", { ...at, messageId: "l", why: "unsent", createdAt: 1 })] });
    expect(r.items.filter((x) => x.type === "notice").map((x) => x.key)).toEqual(["n:a", "n:b", "n:l"]);
    expect(r.waiting).toBeGreaterThanOrEqual(3);
  });

  it("puts an unread review ahead of other unread notices", () => {
    const r = whatNeedsMe({ meId: ME, today, tasks: [], notifications: [
      note("m", { kind: "message", conversationId: "c", messageId: "x", createdAt: 50 }),
      note("rv", { kind: "review_requested", taskId: "b", createdAt: 2 }),
    ] });
    expect(keys(r)).toEqual(["n:rv", "n:m"]);
  });

  it("lists a document to review with the other reviews, and an overdue one with overdue work", () => {
    const doc = (id: string, day?: string) => ({ id, project: "p1", title: "Plan", why: "asked" as const, who: "Asha", at: 5, revision: 2, ...(day ? { day } : {}) });
    const r = whatNeedsMe({ meId: ME, today, tasks: [task("late", "2026-12-10")], docs: [doc("a"), doc("b", "2026-12-09")], notifications: [note("m", { kind: "message", conversationId: "c", messageId: "x", createdAt: 50 })] });
    expect(keys(r)).toEqual(["r:b:2", "t:late", "r:a:2", "n:m"]);
    expect(needCounts(r.items)).toMatchObject({ all: 4, review: 2 });
    expect(applyNeedFilter(r.items, "review").map((x) => x.key)).toEqual(["r:b:2", "r:a:2"]);
  });

  it("hides approvals from someone who may not open them, and when none wait", () => {
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [] }).items).toEqual([]);
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [], approvals: 0 }).items).toEqual([]);
  });

  it("makes one row of “Is this what you needed?” and the note on the same task, whichever came last", () => {
    const LINK = "mini://open?app=dev.mini.teamboard&item=task%3At1&ws=w1&prj=p1";
    const fitNotice = (id: string, createdAt: number, o: object = {}) => note(id, { kind: "message", title: "the task “A logo”", conversationId: "c", messageId: id, createdAt, body: `@{user:${ME}}: Finished: moved from Doing to Done. Is this what you needed?\n${LINK}`, ...o });
    const told = (id: string, createdAt: number, o: object = {}) => note(id, { kind: "task", taskId: "t1", commentId: `c-${id}`, body: finishedBody([ME], "Two images"), createdAt, ...o });
    const list = (...n: OrgNotification[]) => whatNeedsMe({ meId: ME, today, tasks: [], notifications: n }).items.map((x) => x.type === "notice" && [x.key, x.notice.id, x.also, x.fit]);
    const alone = list(fitNotice("m", 10)), key = alone[0] && alone[0][0];
    expect(alone).toEqual([[key, "m", [], { task: "t1", ask: "m" }]]);
    expect(list(fitNotice("m", 10), told("n", 11))).toEqual([[key, "n", ["m"], { task: "t1", ask: "m" }]]);
    expect(list(fitNotice("m", 11), told("n", 10))).toEqual([[key, "m", ["n"], { task: "t1", ask: "m" }]]);
    // What one of the two still waits for is not hidden by the other being read; a note of an earlier round stays as it was.
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [fitNotice("m", 10), told("n", 11, { readAt: 12 })] }).waiting).toBe(1);
    expect(list(fitNotice("m", 10), told("old", 5, { readAt: 6 }))).toHaveLength(2);
    expect(list(fitNotice("m", 10), told("n", 11, { taskId: "t2" }))).toHaveLength(2);
  });
  it("names who wrote in direct messages, and counts the rest of what is unread once", () => {
    const unread = (id: string, n: number) => ({ id, mine: [{ address: `user:${ME}` as const, readSeq: 0, unread: n }] });
    const talk = { id: "dm", with: "user:u2" as const, count: 3, head: 3, at: 4, name: "Priya", line: "Hello" };
    const r = whatNeedsMe({ meId: ME, today, tasks: [], notifications: [], talks: [talk], conversations: [unread("dm", 3), unread("team", 2)] });
    expect(r.items.map((x) => (x.type === "unread" ? x.unread : x.type === "talk" ? x.talk.count : null))).toEqual(expect.arrayContaining([3, { count: 2, conversations: 1, conversation: "team" }]));
    expect(r.items).toHaveLength(2);
  });

  describe("a reminder", () => {
    const list = (...notifications: OrgNotification[]) => whatNeedsMe({ meId: ME, today, tasks: [], notifications }).items;
    const said = (id: string, body: string, createdAt: number, o: Partial<OrgNotification> = {}) => note(id, { kind: "task", taskId: "t", commentId: id, body, createdAt, ...o } as never);

    it("is one row with the look it waits for, which says when it came and is read with it", () => {
      const r = list(said("ask", readyBody(ME, "The prices"), 10), said("old", remindBody(ME, "look"), 20), said("new", remindBody(ME, "look"), 30), note("other", { kind: "message", conversationId: "c", messageId: "x", createdAt: 25 }));
      expect(r.map((x) => x.key)).toEqual(["n:ask", "n:other"]);
      expect(r[0]).toMatchObject({ notice: { commentId: "ask", createdAt: 10 }, remindedAt: 30, also: ["new", "old"] });
    });
    it("joins the hand-over or the approval it is about", () => {
      const r = list(note("given", { kind: "task_assigned", taskId: "t", createdAt: 9 } as never), said("note", handoverBody(ME, {}), 10), said("r", remindBody(ME, "answer"), 20));
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ key: "n:given", also: ["note", "r"], remindedAt: 20 });
      expect(list(note("rv", { kind: "review_requested", taskId: "t", createdAt: 9 }), said("r", remindBody(ME, "decision"), 20))).toMatchObject([{ key: "n:rv", also: ["r"], remindedAt: 20 }]);
    });
    it("brings back an ask that was only read, and stays quiet once both were", () => {
      const read = said("ask", readyBody(ME), 10, { readAt: 11 });
      const back = list(read, said("r", remindBody(ME, "look"), 20));
      expect(back).toMatchObject([{ key: "n:ask", notice: { id: "ask", readAt: null }, also: ["r"], remindedAt: 20 }]);
      expect(back.map(isWaiting)).toEqual([true]);
      expect(list(read, said("r", remindBody(ME, "look"), 20, { readAt: 21 })).map(isWaiting)).toEqual([false]);
    });
    it("is a row of its own when what it is about is not here, once however often it came, and never joins another ask", () => {
      expect(list(said("r1", remindBody(ME, "look"), 20), said("r2", remindBody(ME, "look"), 30))).toMatchObject([{ key: "n:r2", also: ["r1"] }]);
      expect(list(said("ask", readyBody(ME), 40), said("r", remindBody(ME, "look"), 20))).toHaveLength(2); // asked anew after it
      expect(list(said("ask", readyBody(ME), 10, { taskId: "t2" } as never), said("r", remindBody(ME, "look"), 20))).toHaveLength(2);
      expect(list(said("ask", readyBody(ME), 10), said("r", remindBody(ME, "answer"), 20))).toHaveLength(2);
    });
  });

  it("lists a hand-over once: its note joins the assignment, and is marked read with it", () => {
    const body = "Handed over to @{u1}.\nWhere it stands: Half done";
    const both = [
      note("gave", { kind: "task", taskId: "a", commentId: "k1", body, createdAt: 6 }),
      note("as", { kind: "task_assigned", taskId: "a", assignee: `user:${ME}`, createdAt: 5 }),
      note("ask", { kind: "task", taskId: "a", commentId: "k2", body: "@{u1} is it blue?", createdAt: 7 }),
    ];
    const r = whatNeedsMe({ meId: ME, today, tasks: [], notifications: both });
    expect(keys(r)).toEqual(["n:ask", "n:as"]);
    expect(r.items[1]).toMatchObject({ also: ["gave"] });
    const read = both.map((n) => (n.id === "as" ? { ...n, readAt: 9 } : n));
    expect(keys(whatNeedsMe({ meId: ME, today, tasks: [], notifications: read }))).toEqual(["n:ask", "n:gave", "n:as"]);
  });

  it("lists a due task that a notice points at once: the notice, with the due date on it", () => {
    const r = whatNeedsMe({ meId: ME, today, tasks: [task("a", "2026-12-09"), task("z", "2026-12-12")], notifications: [
      note("as", { kind: "task_assigned", taskId: "a", assignee: `user:${ME}` }),
      note("rv", { kind: "review_requested", taskId: "b" }),
    ] });
    expect(keys(r)).toEqual(["n:as", "n:rv", "t:z"]);
    expect(r.items[0]).toMatchObject({ type: "notice", kind: "handoff", due: { overdue: true, text: "2 days overdue" } });
    expect(r.items[1]).not.toHaveProperty("due");
    expect(r.waiting).toBe(3);
  });

  it("joins a due task to one notice only (the review, then the hand-off), and lifts a read notice whose task is due", () => {
    const both = whatNeedsMe({ meId: ME, today, tasks: [task("a", "2026-12-12")], notifications: [
      note("as", { kind: "task_assigned", taskId: "a", assignee: `user:${ME}`, createdAt: 9 }),
      note("rv", { kind: "review_requested", taskId: "a", createdAt: 3 }),
    ] });
    expect(keys(both)).toEqual(["n:rv", "n:as"]);
    expect(both.items[0]).toHaveProperty("due");
    expect(both.items[1]).not.toHaveProperty("due");
    const read = whatNeedsMe({ meId: ME, today, tasks: [task("a", "2026-12-09")], notifications: [
      note("m", { kind: "message", conversationId: "c", messageId: "x", createdAt: 50 }),
      note("as", { kind: "task_assigned", taskId: "a", assignee: `user:${ME}`, readAt: 4 }),
    ] });
    expect(keys(read)).toEqual(["n:as", "n:m"]);
    expect(read.waiting).toBe(2);
  });

  it("lists the same mention or the same notice about one task once, and reads the unread copies with it", () => {
    const r = whatNeedsMe({ meId: ME, today, tasks: [], notifications: [
      note("m1", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 10 }),
      note("m1", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 10 }),
      note("m1b", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 12 }),
      note("m2", { kind: "message", conversationId: "c1", messageId: "x2", createdAt: 11 }),
      note("k1", { kind: "task", taskId: "t", commentId: "k", createdAt: 5 }),
      note("k2", { kind: "task", taskId: "t", commentId: "other", createdAt: 4 }),
      note("a1", { kind: "task_assigned", taskId: "t", assignee: `user:${ME}`, createdAt: 3, readAt: 9 }),
      note("a2", { kind: "task_assigned", taskId: "t", assignee: `user:${ME}`, createdAt: 2 }),
      note("p1", { kind: "assigned_plan_changes", taskId: "t", createdAt: 1 }),
      note("p2", { kind: "assigned_plan_changes", taskId: "t", createdAt: 1 }),
    ] });
    expect(keys(r)).toEqual(["n:p1", "n:p2", "n:m1b", "n:m2", "n:k1", "n:k2", "n:a2"]);
    expect(r.items.find((x) => x.key === "n:m1b")).toMatchObject({ also: ["m1"] });
    expect(r.items.find((x) => x.key === "n:a2")).toMatchObject({ also: [] });
  });

  it("adds one line for unread messages, without the conversations a mention already names", () => {
    const chat = (id: string, unread: number, who = ME) => ({ id, mine: [{ address: `user:${who}` as const, unread, readSeq: 0 }] }) as never;
    const r = whatNeedsMe({ meId: ME, today, tasks: [task("late", "2026-12-01")], conversations: [chat("c1", 4), chat("c2", 2), chat("c3", 1), chat("c4", 0), chat("c5", 9, "u2")],
      notifications: [note("m1", { kind: "message", conversationId: "c1", messageId: "x1", createdAt: 5 })] });
    expect(keys(r)).toEqual(["t:late", "n:m1", "unread"]);
    expect(r.waiting).toBe(4);
    expect(r.items.at(-1)).toMatchObject({ unread: { count: 3, conversations: 2 } });
    // With one conversation, the button goes straight to it. With nothing unread there is no line.
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [], conversations: [chat("c2", 2)] }).items).toEqual([{ type: "unread", key: "unread", unread: { count: 2, conversations: 1, conversation: "c2" } }]);
    expect(whatNeedsMe({ meId: ME, today, tasks: [], notifications: [], conversations: [chat("c4", 0)] }).items).toEqual([]);
  });

  it("offers chips only when there is more than one kind, counts what still waits, and filters", () => {
    const r = whatNeedsMe({ meId: ME, today, approvals: 1, tasks: [task("late", "2026-12-01")], notifications: [
      note("m1", { kind: "message", conversationId: "c1", messageId: "x1" }),
      note("m2", { kind: "message", conversationId: "c1", messageId: "x2", readAt: 3 }),
    ] });
    expect(needFilters(r.items)).toEqual(["all", "mention", "task"]);
    expect(needCounts(r.items)).toEqual({ all: 3, mention: 1, handoff: 0, review: 0, work: 0, talk: 0, task: 1 });
    expect(applyNeedFilter(r.items, "mention").map((x) => x.key)).toEqual(["n:m1", "n:m2"]);
    expect(applyNeedFilter(r.items, "task").map((x) => x.key)).toEqual(["t:late"]);
    expect(applyNeedFilter(r.items, "all")).toHaveLength(4);
    expect(needFilters(whatNeedsMe({ meId: ME, today, approvals: 2, tasks: [task("late", "2026-12-01")], notifications: [] }).items)).toEqual([]);
  });

  it("says which tasks Needs you lists, so Your work does not repeat them", () => {
    expect(isNeededTask(task("late", "2026-12-09"), ME, today)).toBe(true);
    expect(isNeededTask(task("soon", "2026-12-12"), ME, today)).toBe(true);
    expect(isNeededTask(task("later", "2027-02-01"), ME, today)).toBe(false);
    expect(isNeededTask(task("none", null), ME, today)).toBe(false);
    expect(isNeededTask(task("theirs", "2026-12-09", { assignee: "user:u2" }), ME, today)).toBe(false);
  });
});

describe("the rows of Needs you", () => {
  const root = document.createElement("div");
  afterEach(() => { render(null, root); });

  it("says when nothing needs you, and what will show up", async () => {
    await act(async () => { render(h(NeedsEmpty, {}), root); });
    expect(root.textContent).toContain("You are all caught up.");
  });

  it("counts approvals waiting and opens Approvals from its button", async () => {
    const open = vi.fn();
    await act(async () => { render(h("ul", null, h(ApprovalsRow, { count: 4, onOpen: open })), root); });
    expect(root.textContent).toContain("4 approvals are waiting");
    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent === "Open approvals");
    await act(async () => { btn?.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => { render(h("ul", null, h(ApprovalsRow, { count: 1 })), root); });
    expect(root.textContent).toContain("1 approval is waiting");
    expect(root.querySelector("button")).toBeNull();
  });

  it("shows a due task with its date and opens it", async () => {
    const open = vi.fn();
    const { items } = whatNeedsMe({ meId: ME, today, tasks: [task("late", "2026-12-09")], notifications: [] });
    const item = items[0];
    if (item?.type !== "task") throw new Error("expected a task row");
    await act(async () => { render(h("ul", null, h(TaskRow, { item, onOpen: open })), root); });
    expect(root.textContent).toContain("Task late");
    expect(root.querySelector("[data-overdue]")?.textContent).toBe("2 days overdue");
    await act(async () => { root.querySelector<HTMLButtonElement>("button")?.click(); });
    expect(open).toHaveBeenCalledTimes(1);
  });
});
