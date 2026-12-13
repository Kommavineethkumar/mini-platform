// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { BranchCompare } from "../src/ui/BranchCompare";
import type { Controller } from "../src/ui/controller";
import { compareChoices, loadBranchCompare, type BranchCompare as Comparison, type CompareChoice } from "../src/ui/run/compare";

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
