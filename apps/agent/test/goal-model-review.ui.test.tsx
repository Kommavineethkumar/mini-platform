// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Conversation, Goal } from "../src/core/types";
import type { Controller, GoalModelReview, UiState } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";

it("does not resume a goal with a canceled model review", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const goal: Goal = { id: "fixture-goal", objective: "Review fixture docs", successCriteria: [], status: "paused", createdAt: 1,
    updatedAt: 1, limits: { maxContinuations: 1 }, usage: { tokens: 0, ms: 0, continuations: 0 } };
  const conv: Conversation = { id: "fixture-chat", title: "Fixture", createdAt: 1, updatedAt: 1, history: [], items: [], goal };
  const newReview = (): GoalModelReview => ({ chatId: conv.id, goalId: goal.id, navigation: 1, scope: "fixture", from: "test::first",
    to: "test::second", fromLabel: "First fixture model", toLabel: "Second fixture model", limits: JSON.stringify(goal.limits) });
  const previewGoalModelChange = vi.fn(async () => newReview());
  const goalCommand = vi.fn(async () => true);
  const c = { mini: { context: { workspace: "local:fixture" } }, todoItems: () => [], canPreviewTaskGraphProgress: () => false,
    previewGoalModelChange, goalCommand } as unknown as Controller;
  const s = { inspectorOpen: true, inspectorTab: "plan", conv, session: { running: false }, runs: {} } as UiState;
  const button = (label: string) => {
    const found = [...document.querySelectorAll("button")].find(b => b.textContent === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };
  try {
    await act(() => render(<Inspector s={s} c={c} />, root));
    await act(async () => button("Review model change").click());
    const cancelled = button("Resume with reviewed model");
    await act(() => {
      button("Cancel").click();
      cancelled.click();
    });
    expect(goalCommand).not.toHaveBeenCalled();

    await act(async () => button("Review model change").click());
    const current = button("Resume with reviewed model");
    await act(async () => { current.click(); current.click(); });
    expect(goalCommand).toHaveBeenCalledExactlyOnceWith("resume", newReview());
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
