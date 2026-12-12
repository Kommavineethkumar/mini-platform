// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Conversation } from "../src/core/types";
import { BranchCompare } from "../src/ui/BranchCompare";
import type { Controller } from "../src/ui/controller";
import type { BranchCompare as Comparison, CompareChoice } from "../src/ui/run/compare";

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
