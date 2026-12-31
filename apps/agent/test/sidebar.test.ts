import { describe, expect, it } from "vitest";
import { botStateLine } from "../src/core/bot-standing-words";
import { chatEntries, publishSidebar } from "../src/ui/sidebar";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

describe("sidebar entries", () => {
  it("publishes the already loaded chats immediately", () => {
    const sets: unknown[] = [];
    const mini = { sidebar: { set: async (entries: unknown) => { sets.push(entries); }, on: () => () => {} } };
    const c = { state: { convs: [{ id: "c", title: "Chat", updatedAt: 1 }] }, runningConversations: () => new Set(), subscribe: () => () => {} };
    const stop = publishSidebar(mini as never, c as never);
    expect(sets).toHaveLength(1);
    expect((sets[0] as { id: string }[])[0].id).toBe("c");
    stop();
  });
  it("names the chat a copy or fork came from as `forked`, only while that chat has a row, never itself", () => {
    const e = chatEntries([
      { id: "c1", title: "Trip plan", updatedAt: 10 },
      { id: "c2", title: "Copy of Trip plan", updatedAt: 20, forkOf: { conversationId: "c1", title: "Trip plan" } },
      { id: "c3", title: "Copy of Gone", updatedAt: 30, forkOf: { conversationId: "c_gone", title: "Gone" } },
      { id: "c4", title: "Copy of Archived", updatedAt: 40, forkOf: { conversationId: "c5", title: "Archived" } },
      { id: "c5", title: "Archived", updatedAt: 1, archived: true },
      { id: "c6", title: "Odd", updatedAt: 2, forkOf: { conversationId: "c6", title: "Odd" } },
    ] as never);
    expect(e.filter((x) => x.from).map((x) => [x.id, x.from])).toEqual([["c2", [{ rel: "forked", id: "c1" }]]]);
  });
  it("says a stopped bot stopped on its row, apart from unread, with the shared circuit words under it", () => {
    const e = chatEntries([
      { id: "stopped", title: "Stopped", updatedAt: 50, bot: true, botHealth: { circuitOpen: true, consecutiveFailures: 5 }, lastStatus: "failed" },
      { id: "fine", title: "Fine", updatedAt: 40, bot: true },
      { id: "closed", title: "Closed", updatedAt: 30, bot: true, botHealth: { circuitOpen: false, consecutiveFailures: 1 } },
      { id: "plain", title: "Plain chat", updatedAt: 20, botHealth: { circuitOpen: true, consecutiveFailures: 5 } },
    ] as never);
    const row = (id: string) => must(e.find((x) => x.id === id), id);
    expect(row("stopped").subtitle).toBe(botStateLine({ why: "circuit" }));
    expect(row("stopped").state).toMatchObject({ unread: false, badge: "Stopped" });
    for (const id of ["fine", "closed", "plain"]) { expect("subtitle" in row(id)).toBe(false); expect(row(id).state?.badge).toBeUndefined(); }
    // Asked to run once more by hand, it works: the row says that, not that it stopped.
    const again = chatEntries([{ id: "b", title: "Bot", updatedAt: 1, bot: true, botHealth: { circuitOpen: true, consecutiveFailures: 5 }, lastStatus: "running" }] as never);
    expect(must(again.find((x) => x.id === "b"), "b").state?.badge).toBeUndefined();
  });
  it("says a run failed out of sight until its chat is opened", () => {
    const chat = (over: object) => [{ id: "c", title: "Sort photos", updatedAt: 5, lastRunId: "r", lastStatus: "error", unread: true, ...over }] as never;
    const run = (over: object, open?: string) => chatEntries(chat(over), open).find((x) => x.kind === "run");
    expect(run({})).toMatchObject({ id: "run:r", title: "Didn't finish", parentId: "c", state: { agent: false, loading: false, unread: true } });
    expect(run({}, "c")).toBeUndefined();
    expect(run({ unread: false })).toBeUndefined();
    expect(run({ lastStatus: "done" })).toBeUndefined();
  });
  it("publishes chats newest first and nests a live run under its chat", () => {
    const e = chatEntries([
      { id: "c1", title: "Find flights", updatedAt: 10, lastRunId: "r1", lastStatus: "done" },
      { id: "c2", title: "Summarise PRs", updatedAt: 20, lastRunId: "r2", lastStatus: "running" },
      { id: "c3", title: "", updatedAt: 5, lastRunId: "r3", lastStatus: "waiting" },
    ] as never, "c1");
    expect(e.map((x) => [x.id, x.kind, x.title, x.parentId ?? null])).toEqual([
      ["c2", "chat", "Summarise PRs", null],
      ["run:r2", "run", "Working…", "c2"],
      ["c1", "chat", "Find flights", null],
      ["c3", "chat", "New chat", null],
      ["run:r3", "run", "Needs your approval", "c3"],
    ]);
    expect(e[0].state).toEqual({ active: false, agent: true, unread: false });
    expect(e[2].state?.active).toBe(true);
    expect(e[1].state).toEqual({ agent: true, loading: true });
    expect(e[4].state).toEqual({ agent: true, loading: false });
    // A run row names its chat, for lists that show it flat rather than nested.
    expect([e[1].subtitle, e[4].subtitle]).toEqual(["Summarise PRs", "New chat"]);
    expect(e[0].actions?.map((action) => action.id)).not.toContain("delete");
  });
  it("shows a persisted pause without a spinner after reconnect, without replacing approval or interrupted status", () => {
    const chat = { id: "c", title: "Chat", updatedAt: 1, lastRunId: "r" };
    const disk = { id: "r", conversationId: "c", status: "running", paused: true, origin: "ui", context: {}, steps: [{ kind: "tool", status: "running", title: "Reading the plan" }] };
    const row = (status: string, record = disk) => must(chatEntries(
      [{ ...chat, lastStatus: status }] as never,
      undefined, undefined, undefined, { r: record } as never,
    ).find((entry) => entry.kind === "run"), "run");
    expect(row("running")).toMatchObject({ title: "Paused", state: { loading: false } });
    expect(row("running", { ...disk, conversationId: "other" })).toMatchObject({ title: "Working…", state: { loading: true } });
    expect(row("waiting")).toMatchObject({ title: "Needs your approval", state: { loading: false } });
    // The chat's own status still says how the run began while the run waits for the person.
    expect(row("running", { ...disk, paused: undefined, status: "waiting" } as never)).toMatchObject({ title: "Needs your approval", state: { agent: true, loading: false } });
    expect(row("interrupted")).toMatchObject({ title: "Interrupted", state: { loading: false, unread: true } });
  });
  it("says that a chat needs you while the helper it waits on does, and stops saying so once that is answered", () => {
    const now = Date.now();
    const convs = [{ id: "c", title: "Chat", updatedAt: 1, lastRunId: "r", lastStatus: "running" }] as never;
    const own = { id: "r", conversationId: "c", status: "running", origin: "ui", startedAt: now, resume: { heartbeatAt: now }, steps: [{ id: "d", kind: "tool", virtual: "delegate", subRunId: "h", status: "running", title: "Helper", startedAt: now }] };
    const helper = { id: "h", conversationId: "c", parentRunId: "r", status: "waiting", startedAt: now, steps: [{ id: "w", kind: "tool", status: "waiting", request: "req", title: "Create a note", startedAt: now }] };
    const rows = (h: object) => chatEntries(convs, undefined, "c", undefined, { r: own, h } as never);
    expect(rows(helper)).toMatchObject([
      { id: "c", state: { agent: true, unread: true } },
      { id: "run:r", title: "Needs your approval", state: { agent: true, loading: false } },
    ]);
    const answered = rows({ ...helper, status: "running", steps: [{ ...helper.steps[0], status: "running" }] });
    expect(answered).toMatchObject([{ state: { unread: false } }, { state: { loading: true } }]);
    expect(answered[1]?.title).not.toBe("Needs your approval");
  });
  it("rejects stale shell delete actions without deleting the chat", async () => {
    let action: ((event: { id: string; action: string }) => Promise<unknown>) | undefined;
    let removed = false;
    const mini = { sidebar: { set: async () => {}, on: (name: string, handler: typeof action) => { if (name === "action") action = handler; return () => {}; } } };
    const c = { state: { convs: [] }, runningConversations: () => new Set(), subscribe: () => () => {}, remove: async () => { removed = true; } };
    const stop = publishSidebar(mini as never, c as never);
    expect(await action!({ id: "c", action: "delete" })).toEqual({ done: false });
    expect(removed).toBe(false);
    stop();
  });
  it("puts pinned chats first, leaves archived ones out and badges unread ones", () => {
    const e = chatEntries([
      { id: "a", title: "old pinned", updatedAt: 1, lastStatus: "done", pinned: true },
      { id: "b", title: "new", updatedAt: 50, lastStatus: "done", unread: true },
      { id: "c", title: "gone", updatedAt: 99, lastStatus: "done", archived: true },
      { id: "d", title: "open and unread", updatedAt: 40, lastStatus: "done", unread: true },
    ] as never, "d");
    expect(e.map((x) => x.id)).toEqual(["a", "b", "d"]);
    expect(must(must(e.find((x) => x.id === "a"), "entry a").actions, "actions of a")[0]).toEqual({ id: "unpin", label: "Unpin" });
    expect(must(must(e.find((x) => x.id === "b"), "entry b").actions, "actions of b")[0]).toEqual({ id: "pin", label: "Pin to top" });
    expect(e.find((x) => x.id === "b")!.state?.unread).toBe(true);
    expect(e.find((x) => x.id === "d")!.state?.unread).toBe(false);
  });
  it("marks every chat this view has a run in", () => {
    const e = chatEntries([{ id: "c1", title: "x", updatedAt: 1, lastRunId: "r1", lastStatus: "done" }, { id: "c2", title: "y", updatedAt: 2, lastRunId: "r2", lastStatus: "done" }] as never, undefined, new Set(["c1", "c2"]));
    expect(e.filter((x) => x.kind === "run").map((x) => x.id).sort()).toEqual(["run:r1", "run:r2"]);
  });
  it("marks the chat whose run this view is driving even before its summary says so", () => {
    const e = chatEntries([{ id: "c1", title: "x", updatedAt: 1, lastRunId: "r1", lastStatus: "done" }] as never, undefined, "c1");
    expect(e.map((x) => x.id)).toEqual(["c1", "run:r1"]);
  });
});
