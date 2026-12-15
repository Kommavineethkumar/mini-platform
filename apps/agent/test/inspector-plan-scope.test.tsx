// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Conversation } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

function conversation(id: string, planId: string, title: string): Conversation {
  return { id, title, createdAt: 1, updatedAt: 1, history: [], items: [], activePlan: { id: planId, title, status: "draft", summary: "", steps: [], createdAt: 1 } };
}

it.each(["plain words", "composed words"] as const)("does not carry unsent Inspector revisions across plans or chats (%s)", async mode => {
  const root = document.createElement("div");
  document.body.append(root);
  const revisePlan = vi.fn(async () => true);
  const c = { mini: { context: {} }, todoItems: () => [], canPreviewTaskGraphProgress: () => false, effectiveRunMode: (_conv: Conversation, mode = "ask") => mode, revisePlan } as unknown as Controller;
  const draw = (conv: Conversation) => act(() => {
    const s = { inspectorOpen: true, inspectorTab: "plan", conv, session: { running: false }, runs: {} } as UiState;
    render(<Inspector c={c} s={s} />, root);
  });
  const choose = (label: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>(".plan-card button")].find((b) => b.textContent?.includes(label));
    if (!button) throw new Error(`Missing plan button: ${label}`);
    button.click();
  };
  const feedback = () => root.querySelector<HTMLInputElement>(".plan-revise input");
  const type = (text: string) => {
    const input = feedback();
    if (!input) throw new Error("Expected a revision input");
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    const original = conversation("first", "shared-id", "First plan");
    await draw(original);
    await act(() => choose("Revise"));
    await act(() => type("Original unsent feedback"));
    await draw({ ...original, updatedAt: 2 });
    expect(feedback()?.value).toBe("Original unsent feedback");
    await draw(conversation("second", "shared-id", "Another chat"));
    expect(feedback()).toBeNull();
    await act(() => choose("Revise"));
    expect(feedback()?.value).toBe("");
    await act(() => type("Second unsent feedback"));
    const replacement = conversation("second", "replacement", "Replacement plan");
    await draw(replacement);
    expect(feedback()).toBeNull();
    await act(() => choose("Revise"));
    expect(feedback()?.value).toBe("");
    const words = mode === "plain words" ? "Review this replacement" : "計画を修正してください";
    if (mode === "plain words") await act(() => type(words));
    else {
      const input = must(feedback(), "feedback field");
      await act(() => {
        input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        input.value = "けい";
        must(input.form, "feedback form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(revisePlan).not.toHaveBeenCalled();
      await act(() => {
        input.value = words;
        input.dispatchEvent(new Event("compositionend", { bubbles: true }));
      });
      expect(input.value).toBe(words);
    }
    await act(() => choose("Send feedback"));
    expect(revisePlan.mock.calls).toEqual([["second", replacement.activePlan, words]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
