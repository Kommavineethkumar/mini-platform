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

it.each(["initial read", "after checking a receipt", "before changing project"] as const)(
  "can retry an unavailable progress send status %s without sending", async scenario => {
    const root = document.createElement("div");
    let contextChange!: () => void, finishRetry!: (pending: boolean) => void;
    const failedStatus = new Error("Fixture status temporarily unreadable");
    const pending = vi.fn<() => Promise<boolean>>();
    const afterReceipt = scenario === "after checking a receipt";
    if (afterReceipt) pending.mockResolvedValueOnce(true);
    pending.mockRejectedValueOnce(failedStatus)
      .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }))
      .mockResolvedValue(false);
    const checkAgentProgressSend = vi.fn().mockRejectedValue(new Error("Fixture receipt temporarily unavailable"));
    const sendAgentProgress = vi.fn();
    const c = {
      canPreviewTaskGraphProgress: () => true,
      mini: { on: (_event: string, callback: () => void) => { contextChange = callback; return () => {}; } },
      hasPendingAgentProgressSend: pending, checkAgentProgressSend, sendAgentProgress,
    } as unknown as Controller;
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
    try {
      await act(() => render(<GraphProgressSenderReview c={c} />, root));
      if (afterReceipt) {
        const check = await vi.waitFor(() => {
          const found = button("Check sent progress");
          if (!found) throw new Error("Missing receipt check");
          return found;
        });
        await act(() => check.click());
      }
      await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
      const retry = button("Retry send status");
      expect(retry).toBeDefined();
      await act(() => { retry?.click(); retry?.click(); });
      expect(pending).toHaveBeenCalledTimes(afterReceipt ? 3 : 2);
      expect(button("Checking send status…")?.disabled).toBe(true);
      if (scenario === "before changing project") {
        await act(async () => contextChange());
        expect(pending).toHaveBeenCalledTimes(3);
      }
      await act(async () => { finishRetry(true); await Promise.resolve(); });
      await vi.waitFor(() => expect(!!button("Check sent progress")).toBe(scenario !== "before changing project"));
      expect(button("Retry send status")).toBeUndefined();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(checkAgentProgressSend).toHaveBeenCalledTimes(afterReceipt ? 1 : 0);
      expect(sendAgentProgress).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
    }
  },
);
