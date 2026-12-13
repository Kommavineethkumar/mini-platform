// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { TimelinePane } from "../src/ui/TimelinePane";
import type { Controller, UiState } from "../src/ui/controller";

it("does not open review for a permission request that replaced the displayed one before repaint", async () => {
  const root = document.createElement("div");
  const state = (request: string, status = "waiting") => ({
    conv: { id: "chat", lastRunId: "run", items: [{ kind: "run", id: "row", runId: "run", at: 1 }] },
    runs: { run: { id: "run", conversationId: "chat", status, title: "Fixture run", startedAt: 1,
      steps: [{ id: "step", kind: "tool", title: "Fixture step", status: "waiting", startedAt: 1, request }],
    } },
  });
  const c = {
    state: state("first"),
    waitingRequest: () => c.state.runs.run.steps[0],
    reviewWaitingRequest: vi.fn(),
  };
  const show = () => act(() => { render(<TimelinePane c={c as unknown as Controller} s={c.state as unknown as UiState} />, root); });
  const review = () => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Review");
    if (!button) throw new Error("Missing timeline Review button");
    return button;
  };
  try {
    await show();
    c.state = state("replacement");
    await act(() => review().click());
    expect(c.reviewWaitingRequest).not.toHaveBeenCalled();
    c.state = state("first", "interrupted");
    await act(() => review().click());
    expect(c.reviewWaitingRequest).not.toHaveBeenCalled();
    c.state = state("replacement");
    await show();
    await act(() => review().click());
    expect(c.reviewWaitingRequest).toHaveBeenCalledTimes(1);
  } finally {
    render(null, root);
  }
});
