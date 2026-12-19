// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Run, TodoItem } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { PortholeCard } from "../src/ui/Porthole";

it("describes a paused run without a checklist as paused rather than working", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const unexpected = vi.fn((): never => { throw new Error("This passive fixture must not call a host action"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(unexpected);
  const c = { mini: { settings: { labsPorthole: true }, invoke: unexpected }, stop: unexpected } as unknown as Controller;
  const run: Run = {
    id: "fixture-run", conversationId: "fixture-chat", title: "Fictional run", prompt: "",
    status: "running", startedAt: Date.now(), maxSteps: 1, mode: "ask", research: false,
    steps: [], segments: [], grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, origin: "ui",
  };
  const paint = (paused: boolean, todo?: TodoItem[]) => act(() => {
    const s = {
      conv: { id: run.conversationId },
      session: { running: true, runId: run.id, queue: [] },
      runs: { [run.id]: { ...run, paused, todo } },
      actions: [],
    } as unknown as UiState;
    render(<PortholeCard c={c} s={s} />, root);
  });
  const ring = () => {
    const node = root.querySelector<HTMLElement>('.ph-ring[role="img"]');
    if (!node) throw new Error("Missing Porthole status ring");
    return { name: node.getAttribute("aria-label"), spins: node.classList.contains("spin") };
  };

  try {
    await paint(false);
    const card = root.querySelector(".ph-card");
    expect(card?.getAttribute("aria-label")).toBe("Run: Fictional run");
    expect(ring()).toEqual({ name: "Working", spins: true });

    await paint(true);
    expect(root.querySelector(".ph-card")).toBe(card);
    expect(root.querySelector(".ph-status")?.textContent).toBe("Paused");
    expect(root.querySelector(".ph-dot")?.textContent).toBe("Paused");
    expect(root.querySelector(".ph-stop")).not.toBeNull();
    const paused = ring();

    await paint(false);
    expect(root.querySelector(".ph-card")).toBe(card);
    expect(ring()).toEqual({ name: "Working", spins: true });

    await paint(false, [{ text: "Fictional finished line", status: "done" }, { text: "Fictional pending line", status: "pending" }]);
    expect(ring()).toEqual({ name: "1 of 2 steps done", spins: false });
    expect(root.querySelector("img")).toBeNull();
    expect(unexpected).not.toHaveBeenCalled();

    expect(paused).toEqual({ name: "Paused", spins: false });
  } finally {
    await act(() => render(null, root));
    root.remove();
    fetch.mockRestore();
  }
});
