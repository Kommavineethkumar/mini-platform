// @vitest-environment happy-dom
// Comments (task sheet) and mentions (board) refetch on `portal.invalidate`: only for the `tasks` scope of this org, once per
// burst, and not while the frame is parked. Counts are host reads for a burst of 20 events.
import { request as http } from "node:http";
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardCollaboration, BoardMentions } from "../src/Collaboration";
import { TaskSheet } from "../src/TaskSheet";
import { TASK_REFRESH_MS, onTaskChanges } from "../src/taskRefresh";
import type { CollabRoom } from "@mini/sdk";
import type { BoardData, Comment, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const sdk = vi.hoisted(() => {
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  const active = new Set<(a: boolean) => void>();
  const state = { visible: true };
  const mini = {
    on: (type: string, cb: (e: unknown) => void) => { const set = handlers.get(type) ?? new Set(); handlers.set(type, set); set.add(cb); return () => { set.delete(cb); }; },
    onActive: (cb: (a: boolean) => void) => { active.add(cb); cb(state.visible); return () => { active.delete(cb); }; },
    get visible() { return state.visible; },
    portal: { request: vi.fn() },
    context: { account: "acct", org: "acct/org_1", project: "acct/p1", workspace: "acct/w1" },
    ui: { openView: vi.fn() },
  };
  const emit = (type: string, e: Record<string, unknown>) => { for (const cb of [...(handlers.get(type) ?? [])]) cb(e); };
  const setVisible = (v: boolean) => { state.visible = v; for (const cb of [...active]) cb(v); };
  return { mini, emit, setVisible, handlers, active };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "", column: "todo", order: 0,
  assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "p", name: "Priya" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data = (personal = false): BoardData => ({
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], ...(personal ? { personal: true } : {}) },
  can: { write: true, delete: false, columns: false }, tasks: [task], people: [],
});
const root = document.createElement("div");
document.body.append(root);

const invalidate = (scopes: string[] | undefined, orgId = "org_1") => sdk.emit("portal.invalidate", { account: "acct", orgId, ...(scopes ? { scopes } : {}) });
/** 20 events in 100 ms of fake time: 10 that change tasks, 6 that change members, 4 from another org. */
async function burst() {
  for (let i = 0; i < 20; i++) {
    if (i % 5 === 4) invalidate(["tasks"], "other_org");
    else if (i % 3 === 0) invalidate(["members"]);
    else invalidate(["tasks", "snapshots"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
}

beforeEach(() => { vi.useFakeTimers(); sdk.setVisible(true); });
afterEach(() => { render(null, root); vi.useRealTimers(); sdk.handlers.clear(); sdk.active.clear(); vi.clearAllMocks(); });

it("an open task of your own follows its status and day when they change elsewhere, and keeps what you were changing", async () => {
  const board = data(true);
  board.board.columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
  const api = boardApi({ request: (async () => ({ members: [], comments: [] })) as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
  const show = (t: Task) => act(async () => {
    render(<TaskSheet task={t} data={{ ...board, tasks: [t] }} meId="p" api={api} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
    await vi.advanceTimersByTimeAsync(10);
  });
  const status = () => must([...root.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "done")), "the status");
  await show(task);
  expect(status().value).toBe("todo");
  await show({ ...task, column: "done", due: "2026-12-05", updatedAt: 2 }); // ticked on the Dashboard
  expect(status().value).toBe("done");
  expect(must(root.querySelector<HTMLInputElement>('input[type="date"]')).value).toBe("2026-12-05");
  expect(must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")).disabled).toBe(true);
  await act(async () => { status().value = "doing"; status().dispatchEvent(new Event("change", { bubbles: true })); });
  await show({ ...task, column: "todo", due: "2026-12-05", updatedAt: 3 });
  expect(status().value).toBe("doing");
});

it("retries a private held bot report read without posting or declining the report", async () => {
  const held: Task = { ...task, work: { state: "waiting_owner", wait: "result" } };
  const api = boardApi({ request: (async () => ({ members: [], comments: [] })) as PortalClient["request"] },
    { account: "acct", org: "org_1", workspace: "w1" });
  const onPostReport = vi.fn(), onDeclineWork = vi.fn();
  const reviewed = { text: "Private recovered report", botTitle: "Scout", at: 1 };
  const read = vi.fn().mockRejectedValueOnce(new Error("Private read unavailable")).mockResolvedValueOnce(reviewed);
  await act(async () => {
    render(<TaskSheet task={held} data={{ ...data(true), tasks: [held] }} meId="p" api={api} today="2026-12-03" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}}
      heldReport={read} onPostReport={onPostReport} onDeclineWork={onDeclineWork} />, root);
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  expect(root.textContent).toContain("Mini could not load the private bot report.");
  expect(button("Post report")).toBeUndefined();
  expect(button("Turn down")).toBeUndefined();
  const retry = button("Retry reading report");
  expect(retry).toBeDefined();
  await act(async () => { retry?.click(); retry?.click(); await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(read.mock.calls).toEqual([[held], [held]]);
  expect(root.querySelector<HTMLTextAreaElement>("#ts-held")?.value).toBe(reviewed.text);
  expect(onPostReport).not.toHaveBeenCalled();
  expect(onDeclineWork).not.toHaveBeenCalled();
});

it("keeps edited private bot report text until leaving is deliberately confirmed", async () => {
  const held: Task = { ...task, work: { state: "waiting_owner", wait: "result" } };
  const api = boardApi({ request: (async () => ({ members: [], comments: [] })) as PortalClient["request"] },
    { account: "acct", org: "org_1", workspace: "w1" });
  const close = vi.fn(), post = vi.fn(), decline = vi.fn();
  const reviewed = { text: "Original private report", botTitle: "Scout", at: 1 };
  await act(async () => {
    render(<TaskSheet task={held} data={{ ...data(true), tasks: [held] }} meId="p" api={api} today="2026-12-03" agents={[]}
      onClose={close} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}}
      heldReport={async () => reviewed} onPostReport={post} onDeclineWork={decline} />, root);
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const field = must(root.querySelector<HTMLTextAreaElement>("#ts-held"));
  const button = (name: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === name || b.getAttribute("aria-label") === name));
  await act(() => {
    field.value = "My revised private report";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    button("Close").click();
    button("Post report").click();
    button("Turn down").click();
  });
  expect(close).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(decline).not.toHaveBeenCalled();
  expect(button("Discard")).toBeDefined();
  await act(() => button("Keep editing").click());
  expect(field.value).toBe("My revised private report");
  await act(() => button("Close").click());
  await act(() => button("Discard").click());
  expect(close).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
  expect(decline).not.toHaveBeenCalled();
});

it("posts the latest held bot report text from the personal Task Sheet", async () => {
  const held: Task = { ...task, work: { state: "waiting_owner", wait: "result" } };
  const api = boardApi({ request: (async () => ({ members: [], comments: [] })) as PortalClient["request"] },
    { account: "acct", org: "org_1", workspace: "w1" });
  const onPostReport = vi.fn();
  const onDeclineWork = vi.fn();
  const reviewed = { text: "Earlier bot report", botTitle: "Scout", at: 1 };
  await act(async () => {
    render(<TaskSheet task={held} data={{ ...data(true), tasks: [held] }} meId="p" api={api} today="2026-12-03" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}}
      heldReport={async () => reviewed} onPostReport={onPostReport} onDeclineWork={onDeclineWork} />, root);
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  const textarea = root.querySelector<HTMLTextAreaElement>("#ts-held");
  const post = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post report");
  if (!textarea || !post) throw new Error("Missing held report controls");
  await act(() => {
    textarea.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    textarea.value = "確認";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    post.click();
  });
  expect(onPostReport).not.toHaveBeenCalled();
  await act(() => {
    textarea.value = "確認しました。";
    textarea.dispatchEvent(new Event("compositionend", { bubbles: true }));
    post.click();
  });
  expect(onPostReport).toHaveBeenCalledExactlyOnceWith(held, "確認しました。", reviewed);
  const decline = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Turn down");
  if (!decline) throw new Error("Missing reviewed report action");
  await act(() => { decline.click(); });
  expect(onDeclineWork).toHaveBeenCalledExactlyOnceWith(held, reviewed);
});

describe("onTaskChanges", () => {
  it("is one refetch for a burst, for this org's tasks scope only", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    await burst();
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it("ignores other scopes and other orgs, and follows a resync or an event with no scope list", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    invalidate(["members", "catalog"]);
    invalidate(["tasks"], "other_org");
    sdk.emit("portal.invalidate", { account: "someone-else", orgId: "org_1", scopes: ["tasks"] });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).not.toHaveBeenCalled();
    sdk.emit("portal.resync", { account: "acct", orgId: "org_1" });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(1);
    invalidate(undefined);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it("holds events while the frame is parked and refetches once when it is shown", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    sdk.setVisible(false);
    for (let i = 0; i < 5; i++) invalidate(["tasks"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    sdk.setVisible(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops: no listener and no timer is left", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    invalidate(["tasks"]);
    stop();
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect([...sdk.handlers.values()].every((s) => s.size === 0)).toBe(true);
    expect(sdk.active.size).toBe(0);
  });
});

describe("task sheet comments", () => {
  const reads = (request: ReturnType<typeof vi.fn>) => request.mock.calls.filter((c) => c[0] === "GET" && String(c[1]).endsWith("/comments")).length;
  async function show(personal = false, handle?: (method: string, path: string, body?: unknown) => Promise<unknown>, onClose = () => {}, onCommented: (id: string) => void = () => {}) {
    const request = vi.fn(handle ?? (async (_method: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { members: [] } : {})));
    const api = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
    await act(async () => { render(<TaskSheet task={task} data={data(personal)} meId="p" api={api} today="2026-12-03" agents={[]}
      onClose={onClose} onSaved={() => {}} onCommented={onCommented} onDeleted={() => {}} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return request;
  }

  it("refetches once for a burst of 20 events, not once per event", async () => {
    const request = await show();
    expect(reads(request)).toBe(1);
    await burst();
    expect(reads(request)).toBe(2);
  });

  it("does not move an unsent reply to another teammate's comment", async () => {
    const first: Comment = { id: "first", taskId: task.id, author: task.createdBy, via: null, body: "First comment", createdAt: 10 };
    const other: Comment = { ...first, id: "other", body: "Other comment", createdAt: 20 };
    const body = "Reply intended for the first comment";
    const request = await show(false, async (method, path) => {
      if (method === "GET" && path.endsWith("/comments")) return { comments: [first, other] };
      if (method === "POST" && path.endsWith("/comments")) return { comment: { ...first, id: "reply", body, thread: { parentId: first.id, reactions: [] } } };
      return { members: [] };
    });
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter(b => b.textContent?.trim() === "Reply");
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    const post = must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]'));
    expect(buttons().map(b => b.getAttribute("aria-label"))).toEqual(Array(2).fill(`Reply to ${first.author.name}`));
    await act(async () => { must(buttons()[0]).click(); await vi.advanceTimersByTimeAsync(20); });
    expect(document.activeElement).toBe(input);
    const went = [...root.querySelectorAll('.sr-only[role="status"]')].find(e => e.previousElementSibling === root.querySelector(".cm-list + div, .cm-list ~ div"));
    await act(() => {
      input.value = body;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      must(buttons()[1]).click(); // May happen before the typed value has repainted.
    });
    expect(input.value).toBe(body);
    expect(went?.textContent).toBe("");
    await act(() => post.click());
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body, via: undefined, parentId: first.id }]]);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(went?.textContent).toBe("Reply posted");
  });

  const sharedTask: Task = { ...task, projectId: "p1" };
  const sharedData: BoardData = { ...data(), tasks: [sharedTask], people: [{ id: "p", name: "Priya", email: "", role: "member" }],
    board: { ...data().board, orgId: "org_1", projectId: "p1", project: { id: "p1", name: "Release" } } };
  const earlier: Comment = { id: "earlier", taskId: task.id, author: { id: "s", name: "Sam" }, via: null,
    body: `Earlier launch note for @{p} and @{unknown-id}. ${"x".repeat(160)}`, createdAt: 10 };
  const later: Comment = { ...earlier, id: "later", body: "Same author's newer note", createdAt: 20 };
  const input = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
  const replyStatus = () => [...root.querySelectorAll('[role="status"]')].find(e => e.textContent?.includes("Replying to a comment"));
  const typeReply = () => {
    const reply = must([...root.querySelectorAll<HTMLButtonElement>(".cm button")].find(b => b.textContent?.trim() === "Reply"));
    reply.click();
    input().value = "My unsent reply to the earlier note";
    input().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const refresh = async () => {
    invalidate(["tasks"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
  };
  const mountReply = (request: ReturnType<typeof vi.fn>) => {
    const api = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1", project: "p1" });
    return async (actor = "p") => {
      await act(async () => { render(<TaskSheet task={sharedTask} data={sharedData} meId={actor} api={api} today="2026-12-03" agents={[]}
        onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    };
  };

  it("does not still claim an empty thread while checking or retrying a teammate's first comment", async () => {
    type Results = { comments: Comment[] };
    let next = async (): Promise<Results> => ({ comments: [] });
    const request = vi.fn(async (_method: string, path: string) =>
      path.endsWith("/comments") ? next() : { members: [] });
    await mountReply(request)();
    const comments = () => root.querySelector(".comments")?.textContent;
    const draft = "  My unsent message  ";
    expect(comments()).toContain("No comments yet");
    await act(() => {
      input().value = draft;
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    let refuse!: (error: Error) => void;
    next = () => new Promise<Results>((_resolve, reject) => { refuse = reject; });
    await refresh();
    expect(reads(request)).toBe(2);
    expect.soft(comments()).not.toContain("No comments yet");
    expect.soft(comments()).toContain("Checking comments…");

    await act(async () => { refuse(new Error("The connection timed out.")); await vi.advanceTimersByTimeAsync(0); });
    expect(comments()).toContain("Could not load comments.");
    expect.soft(comments()).not.toContain("No comments yet");
    expect.soft(comments()).not.toContain("Showing the last loaded comments.");
    expect(input().value).toBe(draft);

    let finish!: (rows: Results) => void;
    next = () => new Promise<Results>(resolve => { finish = resolve; });
    const retry = [...root.querySelectorAll<HTMLButtonElement>(".comments button")]
      .find(button => button.textContent?.trim() === "Retry comments");
    expect(retry).toBeDefined();
    await act(async () => { retry?.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(reads(request)).toBe(3);
    expect.soft(comments()).not.toContain("No comments yet");
    expect.soft(comments()).toContain("Checking comments…");

    const teammate = { ...earlier, id: "first", body: "Sam's first comment on this task" };
    await act(async () => { finish({ comments: [teammate] }); await vi.advanceTimersByTimeAsync(0); });
    expect(root.querySelector(".cm-body")?.textContent).toBe(teammate.body);
    expect(comments()).not.toContain("No comments yet");
    expect(comments()).not.toContain("Checking comments…");
    expect(input().value).toBe(draft);
    expect(request.mock.calls.filter(([, path]) => path.endsWith("/comments")))
      .toEqual(Array.from({ length: 3 }, () => ["GET", "/tasks/t1/comments"]));
    expect(request.mock.calls.every(([method]) => method === "GET")).toBe(true);
  });

  it("waits for a newer accepted empty reply when a superseded empty comments read returns first", async () => {
    type Results = { comments: Comment[] };
    let next = async (): Promise<Results> => ({ comments: [] });
    const request = vi.fn(async (_method: string, path: string) =>
      path.endsWith("/comments") ? next() : { members: [] });
    await mountReply(request)();
    expect(root.textContent).toContain("No comments yet");
    let finishEarlier!: (rows: Results) => void;
    let finishCurrent!: (rows: Results) => void;
    next = () => new Promise<Results>(resolve => { finishEarlier = resolve; });
    await refresh();
    next = () => new Promise<Results>(resolve => { finishCurrent = resolve; });
    await refresh();
    await act(async () => { finishEarlier({ comments: [] }); await vi.advanceTimersByTimeAsync(0); });
    expect.soft(root.textContent).not.toContain("No comments yet");
    expect.soft(root.textContent).toContain("Checking comments…");
    await act(async () => { finishCurrent({ comments: [] }); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("No comments yet");
    expect(root.textContent).not.toContain("Checking comments…");
    expect(reads(request)).toBe(3);
    expect(request.mock.calls.every(([method]) => method === "GET")).toBe(true);
  });

  it.each([
    ["bot", "Scout"],
    ["human", "Sam"],
    ["unnamed bot", "Sam"],
    ["missing", "a comment"],
    ["ambiguous", "a comment"],
  ] as const)("attributes the exact saved reply parent: %s", async (kind, expected) => {
    const scout: Comment = {...earlier, id: "scout-report", body: "Scout's release report",
      from: "bot:s/scout", fromName: "Scout"};
    const otherBot: Comment = {...scout, id: "other-report", body: "Sparrow's separate report",
      from: "bot:s/sparrow", fromName: "Sparrow"};
    const human: Comment = {...earlier, id: "sams-comment", body: "Sam's own comment"};
    const unnamed: Comment = {...scout, id: "unnamed-report", fromName: null, body: "An unnamed bot's report"};
    const replies = {...later, id: "reply", author: {id: "p", name: "Priya"}, body: "My saved reply",
      thread: {parentId: kind === "human" ? human.id : kind === "unnamed bot" ? unnamed.id : "scout-report", reactions: []}};
    const parents = kind === "missing" ? []
      : kind === "ambiguous" ? [scout, {...scout, fromName: "Duplicate record"}] : [scout];
    const request = vi.fn(async (method: string, path: string) => {
      if (method !== "GET") throw new Error("A reply label cannot write");
      return path.endsWith("/comments") ? {comments: [otherBot, replies, human, unnamed, ...parents]} : {members: []};
    });
    await mountReply(request)();
    const reply = must([...root.querySelectorAll(".cm")].find(row => row.querySelector(".cm-body")?.textContent === replies.body));
    expect(reply.querySelector("small")?.textContent).toBe(`Reply to ${expected}`);
    expect(root.textContent).toContain("Sparrow");
    expect(reads(request)).toBe(1);
    expect(request.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
  });

  it("shows Sam's exact older parent beside Priya's unsent reply without another read or write", async () => {
    let next = async (): Promise<{ comments: Comment[] }> => ({ comments: [earlier, later] });
    const request = vi.fn(async (method: string, path: string) => {
      if (method === "GET" && path.endsWith("/comments")) return next();
      if (method === "POST" && path.endsWith("/comments")) return { comment: { ...earlier, id: "sent" } };
      return { members: [] };
    });
    await mountReply(request)();
    await act(typeReply);
    const exact = () => {
      expect(replyStatus()?.textContent).toContain("Sam · “Earlier launch note for @Priya and @teammate.");
      expect(replyStatus()?.textContent).not.toContain("Same author's newer note");
      expect(replyStatus()?.textContent).not.toContain("unknown-id");
      expect(replyStatus()?.textContent).not.toContain("x".repeat(140));
    };
    exact();
    expect(reads(request)).toBe(1);

    let settle!: (value: { comments: Comment[] }) => void;
    next = () => new Promise(resolve => { settle = resolve; });
    await refresh();
    expect(replyStatus()?.textContent).toContain("Parent context isn’t confirmed.");
    expect(replyStatus()?.textContent).not.toContain("Earlier launch note");
    await act(async () => { settle({ comments: [later, { ...later, id: "third" }, earlier] }); await vi.advanceTimersByTimeAsync(0); });
    expect(root.querySelector(".cm .cm-body")?.textContent).toBe(later.body);
    exact();

    next = async () => { throw new Error("Could not confirm the current list"); };
    await refresh();
    expect(replyStatus()?.textContent).toContain("Parent context isn’t confirmed.");
    expect(replyStatus()?.textContent).not.toContain("Earlier launch note");
    for (const rows of [[later], [earlier, { ...earlier, body: "Duplicate" }], [{ ...earlier, taskId: "another-task" }]]) {
      next = async () => ({ comments: rows });
      await refresh();
      expect(replyStatus()?.textContent).toContain("Parent context isn’t confirmed.");
      expect(replyStatus()?.textContent).not.toContain("Earlier launch note");
      expect(input().value).toBe("My unsent reply to the earlier note");
    }
    expect(reads(request)).toBe(6);
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([]);
    await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]')).click());
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([
      ["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: "My unsent reply to the earlier note", via: undefined, parentId: "earlier" }],
    ]);
  });

  it.each(["Post", "Enter"] as const)("does not let Reply cancellation race an old %s action", async action => {
    const request = vi.fn(async (method: string, path: string, body?: { body: string; parentId?: string }) => {
      if (method === "GET" && path.endsWith("/comments")) return { comments: [earlier, later] };
      if (method === "POST" && path.endsWith("/comments")) return { comment: {
        ...earlier, id: "sent", author: { id: "p", name: "Priya" }, body: body?.body,
        ...(body?.parentId ? { thread: { parentId: body.parentId, reactions: [] } } : {}),
      } };
      return { members: [] };
    });
    const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b =>
      b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    const writes = () => request.mock.calls.filter(([method]) => method === "POST");
    await mountReply(request)();
    await act(typeReply);
    expect(replyStatus()?.textContent).toContain("Earlier launch note");
    const before = input().value;
    const post = must(button("Post comment"));
    await act(() => {
      must(button("Cancel reply")).click();
      if (action === "Post") post.click();
      else input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(writes()).toEqual([]);
    expect(replyStatus()).toBeUndefined();
    expect(input().value).toBe(before);
    expect(reads(request)).toBe(1);

    if (action === "Enter") {
      // The person can still choose the exact old thread after the composer shows the cancellation.
      await act(() => must(button("Reply")).click());
      expect(replyStatus()?.textContent).toContain("Earlier launch note");
    }
    await act(async () => { must(button("Post comment")).click(); await vi.advanceTimersByTimeAsync(0); });
    expect(writes()).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String),       body: before, via: undefined, ...(action === "Enter" ? { parentId: earlier.id } : {}),
    }]]);
    expect(input().value).toBe("");
    expect(reads(request)).toBe(1);
  });

  it("omits the parent excerpt when an in-flight read belongs to the previous actor", async () => {
    let next = async (): Promise<{ comments: Comment[] }> => ({ comments: [earlier, later] });
    const request = vi.fn(async (_method: string, path: string) => path.endsWith("/comments") ? next() : { members: [] });
    const mount = mountReply(request);
    await mount();
    await act(typeReply);
    expect(replyStatus()?.textContent).toContain("Earlier launch note");
    let settle!: (value: { comments: Comment[] }) => void;
    next = () => new Promise(resolve => { settle = resolve; });
    await refresh();
    await mount("another-actor");
    await act(async () => { settle({ comments: [earlier, later] }); await vi.advanceTimersByTimeAsync(0); });
    expect(replyStatus()?.textContent).toContain("Parent context isn’t confirmed.");
    expect(replyStatus()?.textContent).not.toContain("Earlier launch note");
    expect(input().value).toBe("My unsent reply to the earlier note");
    expect(reads(request)).toBe(2);
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([]);
  });

  it("keeps a reply and its parent when closing during a pending post that is refused", async () => {
    const original: Comment = { id: "root", taskId: task.id, author: task.createdBy, via: null, body: "Teammate's comment", createdAt: 10 };
    const body = "Keep this reply if posting fails";
    const close = vi.fn();
    let refuse!: (reason: Error) => void;
    const request = await show(false, async (method, path) => {
      if (method === "GET" && path.endsWith("/comments")) return { comments: [original] };
      if (method === "POST" && path.endsWith("/comments")) return new Promise((_resolve, reject) => { refuse = reject; });
      return { members: [] };
    }, close);
    const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b =>
      b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    await act(() => button("Reply")?.click());
    await act(() => {
      input.value = body;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { button("Post comment")?.click(); button("Close")?.click(); });
    expect(close).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Posting comment…");
    await act(async () => { refuse(new Error("Portal refused the reply")); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("Portal refused the reply");
    expect(input.value).toBe(body);
    expect(root.textContent).toContain("Replying to a comment");
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body, via: undefined, parentId: original.id }]]);
    await act(() => button("Close")?.click());
    expect(button("Keep editing")).toBeDefined();
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps a comment, a title and notes that were being written when their writer may only read from then on", async () => {
    const api = boardApi({ request: (async () => ({ comments: [], members: [] })) as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
    const as = (write: boolean) => act(async () => {
      render(<TaskSheet task={task} data={{ ...data(), can: { write, delete: false, columns: false } }} meId="p" api={api} today="2026-12-03" agents={[]}
        onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
      await vi.advanceTimersByTimeAsync(20);
    });
    const field = (label: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`), post = () => root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]');
    const write = (el: HTMLInputElement | HTMLTextAreaElement | null, words: string) => act(() => { const box = must(el); box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await as(true);
    await write(field("Write a comment"), "The date moved to Friday");
    await write(root.querySelector<HTMLTextAreaElement>("#ts-notes"), "Call the printer first");
    await write(field("Task title"), "Print twenty badges");
    await as(false);
    expect(field("Task title")?.value, "as everybody else sees it").toBe(task.title);
    expect(root.textContent).toContain("this title was not saved: “Print twenty badges”");
    expect(field("Write a comment")?.value).toBe("The date moved to Friday"); expect(post()?.disabled).toBe(true);
    expect(root.textContent).toContain("You can only read this board now, so your comment can’t be posted. Copy your words if you still need them.");
    expect(root.querySelector<HTMLTextAreaElement>("#ts-notes")?.value).toBe(task.notes);
    expect(field("Your notes, not saved")?.value).toBe("Call the printer first");
    await as(true);
    expect(field("Task title")?.value).toBe("Print twenty badges"); expect(root.textContent).not.toContain("this title was not saved");
    expect(root.querySelector<HTMLTextAreaElement>("#ts-notes")?.value).toBe("Call the printer first"); expect(field("Your notes, not saved")).toBeNull(); expect(post()?.disabled).toBe(false);
  });

  it("lets a teammate keep an unsent reply when closing its task sheet", async () => {
    const original: Comment = { id: "root", taskId: task.id, author: task.createdBy, via: null, body: "Teammate's comment", createdAt: 10 };
    const reply = "Unsent response to the teammate";
    const close = vi.fn();
    const request = await show(false, async (method, path) => {
      if (method === "GET" && path.endsWith("/comments")) return { comments: [original] };
      if (method === "POST" && path.endsWith("/comments")) return { comment: { ...original, id: "reply", body: reply } };
      return { members: [] };
    }, close);
    const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b =>
      b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]');
    if (!input || !button("Reply") || !button("Close")) throw new Error("Missing reply and close controls");
    await act(() => {
      button("Reply")?.click();
      input.value = reply;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      button("Close")?.click();
      button("Post comment")?.click();
    });
    expect(close).not.toHaveBeenCalled();
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([]);
    await act(() => button("Keep editing")?.click());
    expect(input.value).toBe(reply);
    expect(root.textContent).toContain("Replying to a comment");
    await act(() => button("Post comment")?.click());
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: reply, via: undefined, parentId: original.id }]]);
  });

  it("renders the committed reply only once when refresh wins the race against the post response", async () => {
    const original: Comment = { id: "root", taskId: task.id, author: task.createdBy, via: null, body: "Original comment", createdAt: 10 };
    const sent: Comment = { ...original, id: "reply", body: "One reply", createdAt: 20, thread: { parentId: original.id, reactions: [] } };
    const fresh = { ...sent, thread: { ...sent.thread!, reactions: [{ emoji: "👍", userId: "another" }] } };
    let shared = [original];
    let finish!: (result: { comment: Comment }) => void;
    const delayed = new Promise<{ comment: Comment }>(resolve => { finish = resolve; });
    const request = await show(false, async (method, path) => {
      if (method === "GET" && path.endsWith("/comments")) return { comments: shared };
      if (method === "POST" && path.endsWith("/comments")) { shared = [original, fresh]; return delayed; }
      return { members: [] };
    });
    const named = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text));
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]')!;
    await act(() => { input.value = "Earlier draft"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => {
      named("Reply").click();
      input.value = sent.body;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: sent.body, via: undefined, parentId: original.id }]]);
    expect(named("Reply").disabled).toBe(true);
    expect(named("Cancel reply").disabled).toBe(true);
    await burst();
    expect([...root.querySelectorAll(".cm-body")].map(el => el.textContent)).toEqual([original.body, sent.body]);
    await act(async () => { finish({ comment: sent }); await vi.advanceTimersByTimeAsync(0); });
    expect([...root.querySelectorAll(".cm-body")].map(el => el.textContent)).toEqual([original.body, sent.body]);
    expect(root.querySelectorAll('.cm')[1]?.querySelector('[aria-label="React 👍"]')?.textContent).toContain("1");
  });

  it.each([
    { keyCode: 0, isComposing: true, repeat: false, prevented: false },
    { keyCode: 229, isComposing: false, repeat: false, prevented: false },
    { keyCode: 0, isComposing: false, repeat: true, prevented: true },
  ])("posts only on a fresh comment Enter (IME=$isComposing, keyCode=$keyCode, repeat=$repeat)", async ({ keyCode, isComposing, repeat, prevented }) => {
    const post: Comment = { id: "comment", taskId: task.id, author: task.createdBy, via: null, body: "確認しました", createdAt: 1 };
    const request = await show(false, async (method, path) => path.endsWith("/comments")
      ? method === "POST" ? { comment: post } : { comments: [] } : { members: [] });
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    await act(() => { input.focus(); input.value = post.body; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing, repeat });
    Object.defineProperty(enter, "keyCode", { value: keyCode });
    await act(() => { input.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(prevented);
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([]);
    expect(input.value).toBe(post.body);
    expect(document.activeElement).toBe(input);

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(request.mock.calls.filter(c => c[0] === "POST")).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: post.body, via: undefined, parentId: undefined }]]);
    expect(root.querySelector(".cm-body")?.textContent).toBe(post.body);
  });

  it.each(["missing id", "different body", "unconfirmed reply target", "confirmed"] as const)(
    "keeps the exact shared reply draft unless the response confirms it (%s)", async outcome => {
      const original: Comment = { id: "root", taskId: task.id, author: task.createdBy, via: null, body: "Pinned teammate comment", createdAt: 10 };
      const raw = "  Exact reply to the teammate  ";
      const posted: Comment = { ...original, id: "saved-reply", body: raw.trim(), createdAt: 20,
        thread: { parentId: original.id, reactions: [] } };
      const receipt = outcome === "missing id" ? { ...posted, id: "" }
        : outcome === "different body" ? { ...posted, body: "Earlier reply text" }
        : outcome === "unconfirmed reply target" ? { ...posted, thread: undefined } : posted;
      const confirmed = vi.fn();
      const request = await show(false, async (method, path) => !path.endsWith("/comments") ? { members: [] }
        : method === "POST" ? { comment: receipt } : { comments: [original] }, undefined, confirmed);
      const button = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === text));
      const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
      await act(() => {
        button("Reply").click();
        input.value = raw;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]')).click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(request.mock.calls.filter(([method]) => method === "POST"))
        .toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: raw.trim(), parentId: original.id, via: undefined }]]);
      expect(reads(request)).toBe(1);
      const bodies = [...root.querySelectorAll(".cm-body")].map(row => row.textContent);
      if (outcome === "confirmed") {
        expect(input.value).toBe("");
        expect(confirmed).toHaveBeenCalledExactlyOnceWith(task.id);
        expect(root.querySelector("#ts-reply-context")).toBeNull();
        expect(bodies).toEqual([original.body, posted.body]);
      } else {
        expect(input.value).toBe(raw);
        expect(confirmed).not.toHaveBeenCalled();
        expect(root.querySelector("#ts-reply-context")).not.toBeNull();
        expect(bodies).toEqual([original.body]);
        expect(root.textContent).toContain("Check the comments before posting again.");
      }
    },
  );

  it("clears the earlier comment refusal after a successful retry", async () => {
    const post: Comment = { id: "comment", taskId: task.id, author: task.createdBy, via: null, body: "One reviewed fixture comment", createdAt: 1 };
    let writes = 0;
    const request = await show(false, async (method, path) => {
      if (!path.endsWith("/comments")) return { members: [] };
      if (method !== "POST") return { comments: [] };
      if (++writes === 1) throw new Error("Fixture temporarily refused the comment");
      return { comment: post };
    });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]');
    if (!input) throw new Error("Expected task comment input");
    const submit = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await act(() => { input.value = post.body; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { submit(); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("Fixture temporarily refused the comment");
    expect(input.value).toBe(post.body);
    await act(async () => { submit(); await vi.advanceTimersByTimeAsync(0); });
    expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(2);
    expect(root.querySelector(".cm-body")?.textContent).toBe(post.body);
    expect(input.value).toBe("");
    expect(root.textContent).not.toContain("Fixture temporarily refused the comment");
  });

  it("does not edit a composing shared comment from a teammate mention control", async () => {
    const teammate = { id: "fixture-peer", name: "Fixture teammate", email: "peer@fixture.test", role: "member" };
    const before = "Release: ";
    const finished = "Release: 確認をお願いします";
    const body = `${finished} @{${teammate.id}}`;
    const comment: Comment = { id: "comment", taskId: task.id, author: task.createdBy, via: null, body, createdAt: 1 };
    const request = vi.fn(async (method: string, path: string) => path.endsWith("/comments")
      ? method === "POST" ? { comment } : { comments: [] } : { members: [] });
    const api = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
    await act(async () => {
      render(<TaskSheet task={task} data={{ ...data(), people: [teammate] }} meId="p" api={api} today="2026-12-03" agents={[]}
        onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root);
      await vi.advanceTimersByTimeAsync(0);
    });
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    const mention = must(root.querySelector<HTMLSelectElement>('select[aria-label="Mention teammate"]'));
    const post = must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]'));
    const choose = () => { mention.value = teammate.id; mention.dispatchEvent(new Event("change", { bubbles: true })); };
    const writes = () => request.mock.calls.filter(c => c[0] === "POST");
    await act(() => { input.value = before; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(mention.disabled).toBe(false);

    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      choose(); // The original enabled selector can still dispatch before repaint.
      post.click();
    });
    expect(input.value).toBe(before);
    expect(mention.disabled).toBe(true);
    expect(writes()).toEqual([]);

    await act(() => { input.value = finished; input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    expect(mention.disabled).toBe(false);
    await act(() => choose());
    expect(input.value).toBe(`${finished} @${teammate.name} `); // their name in the box, their id in what is sent
    expect(writes()).toEqual([]);
    await act(async () => { post.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(writes()).toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body, via: undefined }]]);
    expect(root.querySelector(".cm-body")?.textContent).toBe(`${finished} @${teammate.name}`);
  });

  it.each(["while posting", "away and back", "after receipt before reveal", "stayed"] as const)(
    "preserves deliberate Task Sheet scroll on a confirmed reply: %s", async movement => {
      const original: Comment = {id: "root", taskId: task.id, author: {id: "t", name: "Teammate"}, via: null,
        body: "Earlier discussion", createdAt: 10};
      const reply: Comment = {...original, id: "confirmed", author: task.createdBy, body: "My exact reply",
        createdAt: 20, thread: {parentId: original.id, reactions: []}};
      let finish!: (result: {comment: Comment}) => void;
      const delayed = new Promise<{comment: Comment}>(resolve => { finish = resolve; });
      const onCommented = vi.fn();
      const request = await show(false, async (method, path) => path.endsWith("/comments")
        ? method === "POST" ? delayed : {comments: [original]} : {members: []}, undefined, onCommented);
      const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
      const title = must(root.querySelector<HTMLInputElement>('[aria-label="Task title"]'));
      const viewport = must(root.querySelector<HTMLElement>(".mini-sheet > .db"));
      const tail = must(root.querySelector<HTMLDivElement>(".comments > div:not([class])"));
      const move = (top: number) => {
        viewport.scrollTop = top;
        viewport.dispatchEvent(new Event("scroll"));
      };
      const reveal = vi.spyOn(tail, "scrollIntoView").mockImplementation(() => { viewport.scrollTop = 900; });

      await act(() => {
        move(260);
        must([...root.querySelectorAll<HTMLButtonElement>(".cm button")].find(b => b.textContent?.trim() === "Reply")).click();
        input.value = reply.body;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]')).click());
      expect(root.textContent).toContain("Posting comment…");
      if (movement === "while posting" || movement === "away and back") {
        await act(() => { title.focus(); move(80); });
        if (movement === "away and back") await act(() => move(260));
      }
      await act(async () => { finish({ comment: reply }); await vi.advanceTimersByTimeAsync(0); });
      expect(onCommented).toHaveBeenCalledExactlyOnceWith(task.id);
      expect(root.querySelectorAll(".cm-body")).toHaveLength(2);
      expect(root.textContent).toContain(reply.body);
      expect(input.value).toBe("");
      expect(reveal).not.toHaveBeenCalled(); // Receipt handled; the scheduled frame has not run.
      if (movement === "after receipt before reveal") await act(() => { title.focus(); move(80); });
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });

      if (movement === "stayed") {
        expect(reveal).toHaveBeenCalledExactlyOnceWith({block: "nearest"});
        expect(viewport.scrollTop).toBe(900);
      } else {
        expect(reveal).not.toHaveBeenCalled();
        expect(viewport.scrollTop).toBe(movement === "away and back" ? 260 : 80);
        expect(document.activeElement).toBe(title);
      }
      expect(request.mock.calls.filter(([method]) => method === "POST"))
        .toEqual([["POST", "/tasks/t1/comments", { clientId: expect.any(String), body: reply.body, via: undefined, parentId: original.id}]]);
      expect(reads(request)).toBe(1);
    },
  );

  it("locks all comment composition while sending and refuses a duplicate Enter", async () => {
    const post: Comment = { id: "comment", taskId: task.id, author: task.createdBy, via: null, body: "One new comment", createdAt: 1 };
    let finish!: (result: { comment: Comment }) => void;
    const delayed = new Promise<{ comment: Comment }>(resolve => { finish = resolve; });
    const request = await show(false, async (method, path) => path.endsWith("/comments")
      ? method === "POST" ? delayed : { comments: [] } : { members: [] });
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    await act(() => { input.value = post.body; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(1);
    const mention = must(root.querySelector<HTMLSelectElement>('[aria-label="Mention teammate"]'));
    expect(mention.disabled).toBe(true);
    await act(async () => { finish({ comment: post }); await vi.advanceTimersByTimeAsync(0); });
    expect(root.querySelector(".cm-body")?.textContent).toBe(post.body);
    expect(input.value).toBe("");
    expect(mention.disabled).toBe(false);
  });

  it.each(["old list", "old error"] as const)("does not let a stale %s replace newer comments", async (outcome) => {
    const original: Comment = { id:"root", taskId:task.id, author:task.createdBy, via:null, body:"First comment", createdAt:10 };
    const reply: Comment = { ...original, id:"next", body:"New teammate reply", createdAt:20 };
    let finish!: (r: { comments: Comment[] }) => void;
    let fail!: (err: Error) => void;
    const earlier = new Promise<{ comments: Comment[] }>((resolve, reject) => { finish = resolve; fail = reject; });
    let gets = 0;
    const request = await show(false, async (method, path) => {
      if (method !== "GET" || !path.endsWith("/comments")) return { members:[] };
      return ++gets === 1 ? { comments:[original] } : gets === 2 ? earlier : { comments:[original, reply] };
    });
    await burst();
    await burst();
    expect(reads(request)).toBe(3);
    expect(root.textContent).toContain(reply.body);
    await act(async () => {
      if (outcome === "old error") fail(new Error("Old connection timed out."));
      else finish({ comments:[original] });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(root.textContent).toContain(reply.body);
    expect(root.textContent).not.toContain("Old connection timed out.");
  });

  it("keeps the last loaded comments when a refresh fails and retries with only a read", async () => {
    const original: Comment = { id:"root", taskId:task.id, author:task.createdBy, via:null, body:"First comment", createdAt:10 };
    let gets = 0;
    const request = await show(false, async (method, path) => {
      if (method !== "GET" || !path.endsWith("/comments")) return { members:[] };
      if (++gets === 2) throw new Error("Temporary connection issue.");
      return { comments:[original] };
    });
    await burst();
    expect(root.textContent).toContain(original.body);
    expect(root.textContent).not.toContain("No comments yet");
    const retry = must([...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Retry comments"));
    await act(async () => { retry.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain(original.body);
    expect(root.textContent).not.toContain("Could not load comments");
    expect(reads(request)).toBe(3);
    expect(request.mock.calls.every(c => c[0] === "GET")).toBe(true);
  });

  it("does not remove a confirmed comment when an older read finally returns", async () => {
    const original: Comment = { id:"root", taskId:task.id, author:task.createdBy, via:null, body:"Before send", createdAt:10 };
    const sent: Comment = { ...original, id:"sent", body:"My confirmed comment", createdAt:20 };
    const peer: Comment = { ...original, id:"peer", body:"New teammate comment", createdAt:30 };
    let finish!: (r: { comments: Comment[] }) => void;
    const earlier = new Promise<{ comments: Comment[] }>(resolve => { finish = resolve; });
    let gets = 0;
    const request = await show(false, async (method, path) => {
      if (!path.endsWith("/comments")) return { members:[] };
      if (method === "POST") return { comment:sent };
      return ++gets === 1 ? { comments:[original] } : gets === 2 ? earlier : { comments:[original, sent, peer] };
    });
    await burst();
    expect(reads(request)).toBe(2);
    const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]'));
    await act(() => { input.value = sent.body; input.dispatchEvent(new Event("input", { bubbles:true })); });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    const rows = () => [...root.querySelectorAll(".cm-body")].map(el => el.textContent);
    expect(rows()).toEqual([original.body, sent.body]);
    await act(async () => { finish({ comments:[original] }); await vi.advanceTimersByTimeAsync(0); });
    expect(rows()).toEqual([original.body, sent.body, peer.body]);
    expect(reads(request)).toBe(3);
    expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(1);
  });

  it("keeps a newer teammate reply when the reaction refresh finishes late", async () => {
    const original: Comment = { id:"root", taskId:task.id, author:task.createdBy, via:null, body:"React to this", createdAt:10 };
    const reacted: Comment = { ...original, thread:{ parentId:null, reactions:[{ emoji:"👍", userId:"p" }] } };
    const peer: Comment = { ...original, id:"peer", body:"Teammate replied during the refresh", createdAt:20 };
    let finish!: (r: { comments: Comment[] }) => void;
    const earlier = new Promise<{ comments: Comment[] }>(resolve => { finish = resolve; });
    const react = sdk.mini.portal.request.mockResolvedValue({});
    let gets = 0;
    const request = await show(false, async (method, path) => {
      if (method !== "GET" || !path.endsWith("/comments")) return { members:[] };
      return ++gets === 1 ? { comments:[original] } : gets === 2 ? earlier : { comments:[reacted, peer] };
    });
    await act(async () => {
      must(root.querySelector<HTMLButtonElement>('[aria-label="React 👍"]')).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(reads(request)).toBe(2);
    await burst();
    expect(root.textContent).toContain(peer.body);
    await act(async () => { finish({ comments:[reacted] }); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain(peer.body);
    expect(root.querySelector('[aria-label="React 👍"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(react.mock.calls).toEqual([["acct", "POST", "tasks/t1/comments/root/reactions", { emoji:"👍", on: true }]]);
    expect(reads(request)).toBe(3);
  });

  it("does not refetch on a personal board", async () => {
    const request = await show(true);
    await burst();
    expect(reads(request)).toBe(1);
  });
});

it("shows only this Board's exact scoped task events in its activity stream", async () => {
  const fixtureRoom = {
    scope: {
      kind: "project", key: "j:acct/org_1/w1/p1", account: "acct", orgId: "org_1", workspaceId: "w1", projectId: "p1",
      role: "member", label: { workspace: "Engineering", project: "Releases" },
      capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
    },
    readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => [], subscribe: () => () => {},
  } satisfies Pick<CollabRoom<unknown, unknown>, "scope" | "readOnly" | "status" | "entries" | "arrangement" | "presence" | "subscribe">;
  await act(() => render(<BoardCollaboration room={fixtureRoom} onOpen={vi.fn()} />, root));
  const event = { action: "task.updated", account: "acct", orgId: "org_1", workspaceId: "w1", projectId: "p1" };
  const emit = (title: string, scope: Record<string, unknown>) => sdk.emit("portal.event", {
    ...event, ...scope, detail: { title },
  });
  await act(() => {
    emit("Other project task", { projectId: "p2" });
    emit("Workspace-only task", { projectId: undefined });
    emit("Other account task", { account: "other" });
    emit("Other org task", { orgId: "org_2" });
    emit("Other workspace task", { workspaceId: "w2" });
    emit("Release task", {});
  });
  expect([...root.querySelectorAll(".collab-disclosure li")].map(row => row.textContent)).toEqual(["Release task: updated"]);
  // The list has a height of its own: it takes the keyboard so that it can be scrolled.
  expect(root.querySelector<HTMLElement>('.collab-disclosure ul[aria-label="Recent activity"]')?.tabIndex).toBe(0);
});

describe("board mentions", () => {
  it("distinguishes a message mention and shows where to open it without routing or acknowledging it", async () => {
    const item = { id: "m1", kind: "message", conversationId: "c1", messageId: "old-m1",
      sender: "Priya", body: "Please review this message", title: "Project discussion", readAt: null };
    const second = { ...item, id: "m2", messageId: "old-m2", body: "Another message mention" };
    const task = { id: "t1", kind: "task", taskId: "exact-task", commentId: "old-comment",
      sender: "Priya", body: "Separate task mention", readAt: 1 };
    sdk.mini.portal.request.mockResolvedValue({ notifications: [item, second, task] });
    const onOpen = vi.fn();
    await act(() => render(<BoardMentions account="acct" org="org_1" onOpen={onOpen} defaultOpen />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const hint = "To open a message mention, go to Home → Needs you in Portal and choose Open message.";
    expect(root.textContent?.split(hint)).toHaveLength(2);
    const rows = [...root.querySelectorAll("p")];
    const message = rows.find(row => row.textContent?.includes(item.body));
    expect(message?.textContent).toContain("Priya mentioned you in a message: Please review this message");
    expect(message?.textContent).toContain("Unread");
    expect(message?.querySelector("button, a")).toBeNull();
    expect(root.querySelectorAll("button")).toHaveLength(1);
    expect(sdk.mini.portal.request.mock.calls).toEqual([["acct", "GET", "orgs/org_1/notifications"]]);
    expect(onOpen).not.toHaveBeenCalled();
    const open = rows.find(row => row.textContent?.includes(task.body))?.querySelector("button");
    expect(open?.textContent).toBe("Open task");
    // Several of these stand in one list: each says which mention it is about.
    expect(document.getElementById(open?.getAttribute("aria-describedby") ?? "")?.textContent).toContain(task.body);
    await act(() => open?.click());
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(task.taskId, expect.any(Function));
    expect(sdk.mini.portal.request.mock.calls).toEqual([["acct", "GET", "orgs/org_1/notifications"]]);
  });

  it("does not claim no mentions on a failed first read and retries without writes", async () => {
    const item = { id: "m1", kind: "task", taskId: "t1", body: "Please review", actor: { id: "p", name: "Priya" } };
    sdk.mini.portal.request.mockRejectedValueOnce(new Error("Fixture read unavailable"))
      .mockResolvedValueOnce({ notifications: [item] });
    const onOpen = vi.fn();
    await act(() => render(<BoardMentions account="acct" org="org_1" onOpen={onOpen} />, root));
    const details = root.querySelector("details");
    if (!details) throw new Error("Expected mentions disclosure");
    await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("Fixture read unavailable");
    expect(root.textContent).not.toContain("No mentions yet.");
    const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry mentions");
    if (!retry) throw new Error("Expected Retry mentions");
    await act(async () => { retry.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain(item.body);
    expect(root.textContent).not.toContain("Needs you in Portal");
    expect(root.textContent).not.toContain("Fixture read unavailable");
    expect(sdk.mini.portal.request.mock.calls.map(call => call.slice(0, 3))).toEqual([
      ["acct", "GET", "orgs/org_1/notifications"], ["acct", "GET", "orgs/org_1/notifications"],
    ]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("keeps a confirmed mention read when an older inbox refresh arrives after it", async () => {
    const item = { id: "m1", kind: "task", taskId: "t1", body: "Please review", actor: { id: "p", name: "Priya" } };
    let delayed!: (value: unknown) => void;
    sdk.mini.portal.request.mockResolvedValueOnce({ notifications: [item] })
      .mockImplementationOnce(() => new Promise(resolve => { delayed = resolve; }))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ notifications: [{ ...item, readAt: 20 }] });
    const onOpen = vi.fn();
    await act(() => render(<BoardMentions account="acct" org="org_1" onOpen={onOpen} />, root));
    const details = root.querySelector("details") as HTMLDetailsElement;
    await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("Unread");

    await burst();
    expect(delayed).toBeTypeOf("function");
    await act(() => (root.querySelector("button") as HTMLButtonElement).click());
    expect(onOpen).toHaveBeenCalledWith("t1", expect.any(Function));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(sdk.mini.portal.request.mock.calls.map(c => c[1])).toEqual(["GET", "GET", "POST", "GET"]);
    expect(root.textContent).toContain("Please review");
    expect(root.textContent).not.toContain("Unread");

    await act(() => delayed({ notifications: [item] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(root.textContent).toContain("Please review");
    expect(root.textContent).not.toContain("Unread");
  });

  it("sends one read receipt for rapid repeated opens and none if the mention is already read", async () => {
    const item = { id: "m1", kind: "task", taskId: "t1", body: "Please review", actor: { id: "p", name: "Priya" } };
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    let marked = false;
    sdk.mini.portal.request.mockImplementation(async (_account, method) => {
      if (method === "POST") { await gate; marked = true; return {}; }
      return { notifications: [{ ...item, ...(marked ? { readAt: 20 } : {}) }] };
    });
    const onOpen = vi.fn();
    await act(() => render(<BoardMentions account="acct" org="org_1" onOpen={onOpen} />, root));
    const details = root.querySelector("details") as HTMLDetailsElement;
    await act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const mentionButton = () => {
      const button = root.querySelector("button");
      if (!button) throw new Error("Missing mention button");
      return button;
    };
    const trigger = mentionButton();
    const posts = () => sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST");
    try {
      await act(() => { trigger.click(); trigger.click(); });
      expect(posts()).toEqual([["acct", "POST", "orgs/org_1/notifications/m1/read", {}]]);
      await act(async () => { finish(); await gate; await vi.advanceTimersByTimeAsync(0); });
      expect(root.textContent).not.toContain("Unread");
      await act(() => mentionButton().click());
      expect(posts()).toHaveLength(1);
      expect(onOpen).toHaveBeenLastCalledWith("t1", expect.any(Function));
    } finally { finish(); }
  });

  it("refetches the inbox once for a burst of 20 events while it is open", async () => {
    sdk.mini.portal.request.mockResolvedValue({ notifications: [] });
    const reads = () => sdk.mini.portal.request.mock.calls.filter((c) => c[1] === "GET").length;
    await act(async () => { render(<BoardMentions account="acct" org="org_1" onOpen={() => {}} />, root); });
    expect(reads()).toBe(0); // closed: nothing is read and nothing is listened to
    expect(sdk.handlers.size).toBe(0);
    const details = root.querySelector("details") as HTMLDetailsElement;
    await act(async () => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(reads()).toBe(1);
    await burst();
    expect(reads()).toBe(2);
  });
});

it.skipIf(!process.env.MINI_P187_PORTAL)("keeps one reply on a real Portal when a teammate reacts before confirmation arrives", async () => {
  vi.useRealTimers();
  const { MINI_P187_PORTAL: base, MINI_P187_AUTHOR: author, MINI_P187_PEER: peer, MINI_P187_TASK: id,
    MINI_P187_PARENT: parent, MINI_P187_ORG: org } = process.env;
  const url = new URL(base ?? "");
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
    !author || !peer || !id || !parent || !org) throw new Error("Expected a disposable Portal and two fixture teammates.");
  const card = `/tasks/${encodeURIComponent(id)}`;
  const path = `${card}/comments`;
  const send = <T,>(token: string, method: string, route: string, body?: unknown) => new Promise<T>((resolve, reject) => {
    const conn = http(url.origin + url.pathname.replace(/\/$/, "") + route, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    }, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { raw += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        if ((res.statusCode ?? 500) >= 400) { reject(new Error(`Fixture request failed: ${res.statusCode}`)); return; }
        try { resolve(JSON.parse(raw)); } catch (error) { reject(error); }
      });
    });
    conn.setTimeout(3000, () => conn.destroy(new Error("Local Portal timed out")));
    conn.on("error", reject);
    conn.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const initial = (await send<{ task: Task }>(author, "GET", card)).task;
  let committed: Comment | undefined;
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn(async (method: string, route: string, body?: unknown) => {
    if (method === "GET" && route !== path) return { members: [] };
    if (route !== path || (method !== "GET" && method !== "POST")) throw new Error("Unexpected comment fixture request.");
    if (method === "GET") return send(author, method, route);
    const result = await send<{ comment: Comment }>(author, method, route, body);
    committed = result.comment;
    await gate;
    return result;
  });
  sdk.mini.context.org = `acct/${org}`;
  const api = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org, workspace: initial.workspaceId });
  const commented = vi.fn();
  const open = () => act(async () => {
    render(<TaskSheet task={initial} data={{ ...data(), tasks: [initial] }} meId={initial.createdBy.id} api={api}
      today="2026-12-08" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={commented} onDeleted={() => {}} />, root);
  });
  const rows = () => [...root.querySelectorAll(".cm-body")].map(el => el.textContent);
  const original = "Original teammate comment", reply = "One live reply";
  const assertThread = () => {
    expect(rows()).toEqual([original, reply]);
    expect(root.querySelectorAll(".cm")[1]?.querySelector('[aria-label="React 👍"]')?.textContent).toContain("1");
  };
  try {
    await open();
    await vi.waitFor(() => expect(rows()).toEqual([original]));
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Reply")!;
    await act(() => { button.click(); });
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Write a comment"]')!;
    await act(() => { input.value = reply; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => {
      for (let i = 0; i < 2; i++) input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await vi.waitFor(() => expect(committed?.thread?.parentId).toBe(parent));
    expect(commented).not.toHaveBeenCalled();
    expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(1);
    const before = (await send<{ comments: Comment[] }>(peer, "GET", path)).comments;
    expect(before).toHaveLength(2);
    expect(before[1]).toMatchObject({ id: committed!.id, author: initial.createdBy, thread: { parentId: parent } });
    await send(peer, "POST", `${path}/${encodeURIComponent(committed!.id)}/reactions`, { emoji: "👍" });
    invalidate(["tasks"], org);
    await vi.waitFor(assertThread, { timeout: 2500 });
    await act(async () => { release(); });
    await vi.waitFor(() => expect(commented).toHaveBeenCalledExactlyOnceWith(id));
    assertThread();

    await act(() => render(null, root));
    await open();
    await vi.waitFor(assertThread);
    const after = (await send<{ comments: Comment[] }>(peer, "GET", path)).comments;
    expect(after.map(c => c.id)).toEqual(before.map(c => c.id));
    expect(after[1]?.thread?.reactions.map(r => r.emoji)).toEqual(["👍"]);
    expect(request.mock.calls.filter(c => c[0] === "POST")).toHaveLength(1);
  } finally {
    release();
    sdk.mini.context.org = "acct/org_1";
  }
}, 12000);

it("does not open a task or mark its mention read after the disclosure closes before repaint", async () => {
  const item = { id: "m1", kind: "task", taskId: "t1", body: "Review the exact task", actor: { id: "p", name: "Priya" } };
  let marked = false;
  sdk.mini.portal.request.mockImplementation(async (_account, method) => {
    if (method === "POST") { marked = true; return {}; }
    return { notifications: [{ ...item, ...(marked ? { readAt: 20 } : {}) }] };
  });
  const navigated = vi.fn();
  let release!: () => void;
  let first = true;
  const onOpen = async (taskId: string, active: () => boolean) => {
    if (first) { first = false; await new Promise<void>(resolve => { release = resolve; }); }
    if (!active()) return false;
    navigated(taskId);
    return true;
  };
  await act(() => render(<BoardMentions account="acct" org="org_1" onOpen={onOpen} />, root));
  const details = root.querySelector("details")!;
  const toggle = (open: boolean) => { details.open = open; details.dispatchEvent(new Event("toggle")); };
  await act(() => toggle(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  await act(() => root.querySelector("button")!.click());
  await act(async () => {
    details.open = false;
    release();
    await Promise.resolve(); // The DOM closes before its native toggle event is delivered.
  });
  expect(navigated).not.toHaveBeenCalled();
  expect(marked).toBe(false);
  await act(() => toggle(false));
  await act(() => toggle(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(root.textContent).toContain("Unread");
  await act(async () => { root.querySelector("button")!.click(); await vi.advanceTimersByTimeAsync(0); });
  expect(navigated).toHaveBeenCalledExactlyOnceWith("t1");
  expect(sdk.mini.portal.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("resets activity and following on a replacement Board room without following an old queued event", async () => {
  type Room = Pick<CollabRoom<unknown, unknown>, "scope" | "readOnly" | "status" | "entries" | "arrangement" | "presence" | "subscribe">;
  const peer = { session: "reused-session", name: "Teammate", selection: ["first-task"], editing: null };
  const originalScope: Room["scope"] = {
    kind: "project", key: "j:acct/org_1/w1/p1", account: "acct", orgId: "org_1", workspaceId: "w1", projectId: "p1",
    role: "member", label: { workspace: "Engineering", project: "First" },
    capabilities: { canRead: true, canWrite: true, canArrange: false, isPersonal: false },
  };
  type Update = { peers: object[]; joined: object[]; left: object[] };
  const queued: ((event: Update) => void)[] = [];
  const makeRoom = (scope: Room["scope"], entry: typeof peer, listeners: typeof queued): Room => ({
    scope, readOnly: false, status: "live", entries: () => [], arrangement: () => ({}), presence: () => [entry] as never[],
    subscribe: ((type: string, callback: (event: Update) => void) => {
      if (type === "presence") listeners.push(callback);
      return () => {};
    }) as Room["subscribe"],
  });
  const a = makeRoom(originalScope, peer, queued);
  const nextPeer = { ...peer, selection: ["second-task"] };
  const replacement: typeof queued = [];
  const b = makeRoom({ ...originalScope, key: "j:acct/org_1/w1/p2", projectId: "p2" }, nextPeer, replacement);
  const onOpen = vi.fn();
  const show = (room: Room) => act(() => render(<BoardCollaboration room={room} onOpen={onOpen} />, root));
  const activity = (projectId: string, title: string) => sdk.emit("portal.event", {
    action: "task.updated", account: "acct", orgId: "org_1", workspaceId: "w1", projectId, detail: { title },
  });
  const follow = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Follow teammate"]'));
  await show(a);
  await act(() => {
    activity("p1", "Previous room only");
    follow().value = peer.session;
    follow().dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("first-task");
  expect(root.textContent).toContain("Previous room only");
  onOpen.mockClear();

  await show(b);
  expect(root.textContent).not.toContain("Previous room only");
  expect(follow().value).toBe("");
  await act(() => {
    for (const cb of queued) cb({ peers: [{ ...peer, selection: ["old-delayed"] }], joined: [], left: [] });
    for (const cb of replacement) cb({ peers: [nextPeer], joined: [], left: [] });
    activity("p2", "Only current room");
  });
  expect(onOpen).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Only current room");
});
