// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { GraphProgressObservation } from "../src/core/task-graph";
import { GraphProgressSenderReview } from "../src/ui/GraphProgressSenderReview";
import type { Controller } from "../src/ui/controller";

it("requires a recipient review for a replacement progress snapshot before sending", async () => {
  const root = document.createElement("div");
  const recipient = { userId: "teammate", name: "Test teammate", email: "teammate@example.test", role: "member" };
  const reviewProgressRecipient = vi.fn(async () => {});
  const sendAgentProgress = vi.fn(async () => "fixture-receipt");
  const c = { canPreviewTaskGraphProgress: () => true, mini: { on: () => () => {} },
    hasPendingAgentProgressSend: async () => false, progressRecipients: async () => [recipient],
    reviewProgressRecipient, sendAgentProgress } as unknown as Controller;
  const first = { status: "running", observedAt: 1 } as const;
  const second = { status: "waiting-for-review", observedAt: 2 } as const;
  const paint = (snapshot: GraphProgressObservation) => render(<GraphProgressSenderReview c={c} snapshot={snapshot} />, root);
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const click = async (label: string) => {
    const b = await vi.waitFor(() => {
      const found = button(label);
      if (!found || found.disabled) throw new Error(`Missing or disabled: ${label}`);
      return found;
    });
    await act(async () => b.click());
  };
  const chooseAndReview = async () => {
    await click("Choose progress recipient");
    const pick = await vi.waitFor(() => {
      const el = root.querySelector("select");
      if (!el) throw new Error("Missing recipient");
      return el;
    });
    await act(() => {
      pick.value = recipient.userId;
      pick.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Review recipient");
    await vi.waitFor(() => expect(button("Send progress checkpoint")?.disabled).toBe(false));
  };
  try {
    await act(() => paint(first));
    await chooseAndReview();
    await act(async () => {
      paint(second);
      button("Send progress checkpoint")?.click();
    });
    expect(sendAgentProgress).not.toHaveBeenCalled();
    expect(reviewProgressRecipient.mock.calls).toEqual([[first, recipient]]);
    await chooseAndReview();
    await click("Send progress checkpoint");
    expect(reviewProgressRecipient.mock.calls).toEqual([[first, recipient], [second, recipient]]);
    expect(sendAgentProgress).toHaveBeenCalledExactlyOnceWith(second, recipient, expect.any(Function));
  } finally {
    await act(() => render(null, root));
  }
});
