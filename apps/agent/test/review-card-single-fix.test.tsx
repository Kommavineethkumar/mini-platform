// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ReviewCard } from "../src/ui/PlanReviewCards";

it("requests each review finding's exact fix only once before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const fix = vi.fn(() => "accepted" as const);
  try {
    await act(() => render(<ReviewCard review={{ summary: "", verdict: "changes_requested", createdAt: 1, findings: [
      { id: "copy", severity: "warning", title: "Copy", body: "", fixPrompt: "Clarify the label." },
      { id: "spacing", severity: "suggestion", title: "Spacing", body: "", fixPrompt: "Align the margins." },
    ] }} onApplyFix={fix} />, root));
    const label = root.querySelector<HTMLButtonElement>('[aria-label="Ask for the fix: Copy"]');
    const space = root.querySelector<HTMLButtonElement>('[aria-label="Ask for the fix: Spacing"]');
    if (!label || !space) throw new Error("Expected both finding actions");
    await act(async () => { label.click(); label.click(); space.click(); space.click(); });
    expect(fix.mock.calls).toEqual([["Clarify the label."], ["Align the margins."]]);
    expect([...root.querySelectorAll(".review-finding button")].map(button => button.textContent?.trim())).toEqual(["Asked for the fix", "Asked for the fix"]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
