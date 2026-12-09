// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PlanCard } from "../src/ui/PlanReviewCards";

it("takes only the first decision when normal and full-auto approvals arrive before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const approve = vi.fn();
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} onApprovePlan={approve} />, root));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
    const normal = buttons.find((b) => b.textContent?.includes("Approve & Execute"));
    const full = buttons.find((b) => b.textContent?.includes("Approve (Full auto)"));
    if (!normal || !full) throw new Error("Expected both approval choices");
    await act(() => { normal.click(); full.click(); });
    expect(approve.mock.calls).toEqual([[undefined]]);
    expect(root.textContent).not.toContain("without asking");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
