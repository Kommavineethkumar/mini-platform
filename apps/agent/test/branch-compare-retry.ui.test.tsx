// @vitest-environment happy-dom
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { BranchCompare } from "../src/ui/BranchCompare";
import type { Controller } from "../src/ui/controller";
import { compareChoices, loadBranchCompare, type BranchCompare as Comparison, type CompareChoice } from "../src/ui/run/compare";

it("never substitutes a same-titled fork when the selected comparison disappears", async () => {
  const root = document.createElement("div");
  const conv = { id: "conv", activeBranchId: "original" } as Conversation;
  // The production Chat pane recomputes these choices whenever its saved chats change.
  const exact = { id: "one", title: "Research fork", forkOf: { conversationId: "conv", title: "Original" } };
  const decoy = { ...exact, id: "two" };
  const result = (key: string) => ({
    key,
    left: { label: "Original", items: [] },
    right: { label: key === "chat:one" ? "Exact saved thread" : "Other saved thread", items: [] },
    split: { left: [], right: [], shared: 0 },
    runs: {},
  } satisfies Comparison);
  let finish!: (data: Comparison) => void;
  const held = new Promise<Comparison>(resolve => { finish = resolve; });
  const loadBranchCompare = vi.fn((key: string) => key === "chat:one" ? held : Promise.resolve(result(key)));
  const c = { loadBranchCompare } as unknown as Controller;
  const draw = (forks: Array<typeof exact>) => act(() => render(<BranchCompare c={c} conv={conv}
    choices={compareChoices(conv, forks)} initial="chat:one" onBack={() => {}} />, root));
  try {
    await draw([exact, decoy]);
    expect(loadBranchCompare.mock.calls).toEqual([["chat:one"]]);
    await draw([decoy]);
    expect(loadBranchCompare.mock.calls).toEqual([["chat:one"]]);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("The selected branch or fork is no longer available");
    await act(() => { finish(result("chat:one")); });
    expect(root.querySelector('[aria-label="Exact saved thread"], [aria-label="Other saved thread"]')).toBeNull();
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Compare with"]');
    if (!select) throw new Error("No way to choose the remaining fork");
    await act(() => { select.value = "chat:two"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Other saved thread"]')).not.toBeNull());
    expect(loadBranchCompare.mock.calls).toEqual([["chat:one"], ["chat:two"]]);
  } finally {
    finish(result("chat:one"));
    await act(() => render(null, root));
  }
});

it("rechecks the exact same fork when the current transcript advances, ignoring an older read", async () => {
  const root = document.createElement("div");
  const before = { id: "conv", activeBranchId: "original", items: [] } as unknown as Conversation;
  const added = { kind: "user", id: "new", text: "New saved message", at: 1 } as const;
  const after = { ...before, items: [added] };
  const choices: CompareChoice[] = [{ key: "fork", label: "Exact fork", detail: "Selected fork" }];
  const result = (conv: Conversation, label: string) => ({
    key: "fork", left: { label, items: conv.items }, right: { label: "Exact fork", items: [] },
    split: { left: conv.items, right: [], shared: 0 }, runs: {},
  } satisfies Comparison);
  let finish!: (data: Comparison) => void;
  const first = new Promise<Comparison>(resolve => { finish = resolve; });
  const load = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(result(after, "Current saved thread"));
  const c = { loadBranchCompare: load } as unknown as Controller;
  const draw = (conv: Conversation) => act(() => render(<BranchCompare c={c} conv={conv} choices={choices} initial="fork" onBack={() => {}} />, root));
  try {
    await draw(before);
    expect(load.mock.calls).toEqual([["fork"]]);
    await draw(after);
    expect(load.mock.calls).toEqual([["fork"], ["fork"]]);
    await vi.waitFor(() => expect(root.textContent).toContain(added.text));
    await act(async () => { finish(result(before, "Earlier saved thread")); await first; });
    expect(root.textContent).not.toContain("Earlier saved thread");
    expect(root.textContent).toContain(added.text);
    expect(root.textContent).toContain("Exact fork");
  } finally { finish(result(before, "Earlier saved thread")); await act(() => render(null, root)); }
});

it.each(["saved fork", "source chat"] as const)("rechecks the exact right-hand thread when its saved summary advances: %s", async side => {
  const root = document.createElement("div");
  const conv: Conversation = { id: "left", title: "Left", createdAt: 1, updatedAt: 2, activeBranchId: "original", items: [], history: [],
    ...(side === "source chat" ? { forkOf: { conversationId: "right", title: "Same title", at: 1 } } : {}) };
  const exact = { id: "right", title: "Same title", updatedAt: 10, lastRunId: "right-running", lastStatus: "running" as const,
    ...(side === "saved fork" ? { forkOf: { conversationId: "left", title: "Left" } } : {}) };
  const decoy = { ...exact, id: "decoy", forkOf: { conversationId: "left", title: "Left" } };
  const item = { kind: "note", id: "new-right", text: "New saved message from the other thread", at: 20 } as const;
  const result = (right: { label: string; items: Comparison["split"]["right"] }): Comparison => ({
    key: "chat:right", left: { label: "Left", items: [] }, right,
    split: { left: [], right: right.items, shared: 0 }, runs: {},
  });
  const earlier = result({ label: "Earlier right-hand thread", items: [] });
  const latest = result({ label: "Current right-hand thread", items: [item] });
  let finish!: (data: Comparison) => void;
  const held = new Promise<Comparison>(resolve => { finish = resolve; });
  const load = vi.fn().mockReturnValueOnce(held).mockResolvedValueOnce(latest);
  const c = { loadBranchCompare: load } as unknown as Controller;
  const draw = (forks: Parameters<typeof compareChoices>[1]) => act(() => render(
    <BranchCompare c={c} conv={conv} choices={compareChoices(conv, forks)} initial="chat:right" onBack={() => {}} />, root));
  try {
    await draw([exact, decoy]);
    expect(load.mock.calls).toEqual([["chat:right"]]);

    const newerDecoy = { ...decoy, updatedAt: 20 };
    await draw([{ ...exact }, newerDecoy]);
    expect(load.mock.calls).toEqual([["chat:right"]]);

    const updated = side === "saved fork" ? { ...exact, updatedAt: 20 }
      : { ...exact, lastStatus: "done" as const };
    await draw([updated, newerDecoy]);
    expect(load.mock.calls).toEqual([["chat:right"], ["chat:right"]]);
    await vi.waitFor(() => expect(root.textContent).toContain(item.text));
    await act(async () => { finish(earlier); await held; });
    expect(root.textContent).not.toContain(earlier.right.label);
    expect(root.textContent).toContain(latest.right.label);

    await draw([{ ...updated }, { ...newerDecoy, updatedAt: 21 }]);
    expect(load.mock.calls).toEqual([["chat:right"], ["chat:right"]]);
    expect(root.querySelector<HTMLSelectElement>('select[aria-label="Compare with"]')?.value).toBe("chat:right");
  } finally { finish(earlier); await act(() => render(null, root)); }
});

it("can retry reading the same selected comparison after a transient failure", async () => {
  const root = document.createElement("div");
  const choices: CompareChoice[] = [{ key: "fork", label: "Selected fork", detail: "Forked from this chat" }, { key: "other", label: "Other fork", detail: "Forked from this chat" }];
  const conv = { id: "conv", activeBranchId: "original" } as Conversation;
  const loadBranchCompare = vi.fn().mockRejectedValueOnce(new Error("Temporary failure")).mockResolvedValueOnce({
    key: "fork",
    left: { label: "Original thread", items: [] },
    right: { label: "Selected fork", items: [] },
    split: { left: [], right: [], shared: 0 },
    runs: {},
  } satisfies Comparison);
  const c = { loadBranchCompare } as unknown as Controller;
  try {
    await act(async () => { render(<BranchCompare c={c} conv={conv} choices={choices} initial="fork" onBack={() => {}} />, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    const retry = [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Try again");
    if (!retry) throw new Error("Missing branch comparison retry button");
    await act(async () => { retry.click(); });
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Selected fork"]')).not.toBeNull());
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(loadBranchCompare.mock.calls).toEqual([["fork"], ["fork"]]);
  } finally {
    render(null, root);
  }
});

it.each([
  { button: "Try again", focusRetry: true },
  { button: "Retry comparison", focusRetry: true },
  { button: "Try again", focusRetry: false },
])("keeps comparison focus predictable on $button with source focus=$focusRetry", async ({ button, focusRetry }) => {
  const root = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Other control";
  const choices: CompareChoice[] = [{ key: "fork", label: "Selected fork", detail: "Forked from this chat" }, { key: "other", label: "Other fork", detail: "Forked from this chat" }];
  const conv = { id: "conv", activeBranchId: "original" } as Conversation;
  const answer = { kind: "run", id: "reply", runId: "saved-answer", at: 1 } as const;
  const comparison: Comparison = {
    key: "fork", left: { label: "Original thread", items: [answer] }, right: { label: "Selected fork", items: [] },
    split: { left: [answer], right: [], shared: 0 }, runs: {},
  };
  const initial = button === "Try again" ? { error: "The comparison could not be read." }
    : { ...comparison, unavailableRuns: new Set([answer.runId]) };
  let release!: (result: Comparison) => void;
  const held = new Promise<Comparison>((resolve) => { release = resolve; });
  const loadBranchCompare = vi.fn().mockResolvedValueOnce(initial).mockReturnValueOnce(held);
  const c = { loadBranchCompare } as unknown as Controller;
  try {
    await act(() => { render(<BranchCompare c={c} conv={conv} choices={choices} initial="fork" onBack={() => {}} />, root); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    const title = root.querySelector<HTMLElement>(".ag-compare-head h2");
    const retry = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === button);
    if (!title || !retry) throw new Error("Missing the comparison title or retry button");
    const initialFocus = focusRetry ? retry : outside;
    initialFocus.focus();
    expect(document.activeElement).toBe(initialFocus);
    await act(() => { retry.click(); retry.click(); });
    expect(loadBranchCompare.mock.calls).toEqual([["fork"], ["fork"]]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Reading both threads…");
    expect(retry.isConnected).toBe(false);
    expect(document.activeElement).toBe(focusRetry ? title : outside);
    if (focusRetry) expect(title.getAttribute("tabindex")).toBe("-1");
    outside.focus();
    await act(async () => { release(comparison); await held; });
    expect(root.querySelector('[aria-label="Selected fork"]')).not.toBeNull();
    expect(document.activeElement).toBe(outside);
  } finally {
    release(comparison);
    await act(() => render(null, root));
    root.remove();
    outside.remove();
  }
});

it("opens the branch comparison without settling an overdue child job", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const source: Conversation = { id: "fixture-source", title: "Source chat", createdAt: 1, updatedAt: 2,
    items: [{ id: "fixture-reply", kind: "run", runId: "fixture-run", at: 2 }], history: [] };
  const fork: Conversation = { id: "fixture-fork", title: "Fork", createdAt: 3, updatedAt: 3,
    items: [], history: [], forkOf: { conversationId: source.id, title: source.title, at: 3 } };
  const finished: Run = { id: "fixture-run", conversationId: source.id, startedAt: 1, endedAt: 2,
    title: "Read project brief", prompt: "Read the brief", status: "done", mode: "read", research: false,
    maxSteps: 3, steps: [], segments: [{ type: "text", text: "The brief is ready." }],
    tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
    childJobs: [{ id: "fixture-child", parentRunId: "fixture-run", runId: "local-child",
      ownerDeadlineAt: 2, state: "running", startedAt: 1, delivered: false }] };
  await store.saveConversation(source);
  await kv.set(K.run(finished.id), finished);
  const before = structuredClone(kv.data);
  const compare = vi.fn((key: string) => loadBranchCompare(store, fork, [source], key));
  const c = { loadBranchCompare: compare } as unknown as Controller;
  const swap = vi.spyOn(kv, "compareExchange");
  try {
    await act(() => render(<BranchCompare c={c} conv={fork} choices={compareChoices(fork, [source])} onBack={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("The brief is ready."));
    expect(compare).toHaveBeenCalledExactlyOnceWith("chat:fixture-source");
    expect(swap).not.toHaveBeenCalled();
    expect(kv.data).toEqual(before);

    // The normal recovery read, outside comparison, still settles the expired job.
    expect((await store.getRun(finished.id))?.childJobs).toMatchObject([{ state: "stopped", endedAt: 2 }]);
    expect(swap).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["temporary outage", "access denied"] as const)("handles a saved answer read with %s without another action", async issue => {
  const root = document.body.appendChild(document.createElement("div"));
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const source: Conversation = { id: "source", title: "Release brief", createdAt: 1, updatedAt: 2, history: [],
    items: [
      { id: "source-reply", kind: "run", runId: "source-answer", at: 2 },
      { id: "missing-reply", kind: "run", runId: "missing-answer", at: 3 },
    ] };
  const fork: Conversation = { id: "fork", title: "My working draft", createdAt: 3, updatedAt: 3, history: [],
    items: [{ id: "working-reply", kind: "run", runId: "working-answer", at: 3 }],
    forkOf: { conversationId: source.id, title: source.title, at: 3 } };
  const run = (id: string, conversationId: string, text: string): Run => ({
    id, conversationId, title: "Saved work", prompt: "Review notes", startedAt: 1, endedAt: 2,
    status: "done", mode: "read", research: false, maxSteps: 3, steps: [], segments: [{ type: "text", text }],
    tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  await store.saveConversation(source);
  await kv.set(K.run("source-answer"), run("source-answer", source.id, "Recovered source answer"));
  await kv.set(K.run("working-answer"), run("working-answer", fork.id, "Readable working answer"));
  const before = structuredClone(kv.data);
  const swap = vi.spyOn(kv, "compareExchange");
  const original = store.getRun.bind(store);
  let blocked = true;
  const getRun = vi.spyOn(store, "getRun").mockImplementation(async (id, options) => {
    if (blocked && id === "source-answer") throw issue === "temporary outage"
      ? new MiniApiError("network_error", "The fixture lost its read reply.")
      : new MiniApiError("forbidden", "The fixture denied access.", 403);
    return original(id, options);
  });
  const compare = vi.fn((key: string) => loadBranchCompare(store, fork, [source], key));
  const c = { loadBranchCompare: compare } as unknown as Controller;
  try {
    await act(() => render(<BranchCompare c={c} conv={fork} choices={compareChoices(fork, [source])} onBack={() => {}} />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(getRun.mock.calls.map(([id]) => id).sort()).toEqual(["missing-answer", "source-answer", "working-answer"]);
    if (issue === "access denied") {
      expect(root.textContent).toContain("Mini couldn’t read the comparison.");
      expect(root.querySelector(".ag-cmp-cols")).toBeNull();
      expect(root.textContent).not.toContain("Readable working answer");
    } else {
      const left = root.querySelector('[aria-label="My working draft"]');
      const right = root.querySelector('[aria-label="Release brief"]');
      expect(left?.textContent ?? "", "the readable branch stays visible").toContain("Readable working answer");
      expect(right?.textContent).toContain("This saved answer could not be read.");
      expect(right?.textContent).toContain("This answer is no longer kept.");
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("The comparison is incomplete.");
      const retry = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retry comparison");
      if (!retry) throw Error("Missing comparison retry");
      blocked = false;
      await act(async () => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(root.textContent).toContain("Recovered source answer"));
      expect(root.textContent).toContain("Readable working answer");
      expect(root.textContent).toContain("This answer is no longer kept.");
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(compare.mock.calls).toEqual([["chat:source"], ["chat:source"]]);
      expect(getRun).toHaveBeenCalledTimes(6);
    }
    expect(getRun.mock.calls.every(([, options]) => options?.readOnly === true)).toBe(true);
    expect(swap).not.toHaveBeenCalled();
    expect(kv.data).toEqual(before);
  } finally { await act(() => render(null, root)); root.remove(); }
});
