// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { GraphProgressObservation } from "../src/core/task-graph";
import { GraphProgressPreview } from "../src/ui/GraphProgressPreview";
import type { Controller } from "../src/ui/controller";

it("can close a private progress preview while refreshing without showing the late result", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const c = {
    mini: { on: () => () => {} },
    canPreviewTaskGraphProgress: () => true,
    hasPendingAgentProgressSend: async () => false,
  };
  let finish!: (snapshot: GraphProgressObservation) => void;
  const inspect = vi.fn<() => Promise<GraphProgressObservation>>()
    .mockResolvedValueOnce({ status: "running", observedAt: 1 } as GraphProgressObservation)
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const button = (text: string) => {
    const found = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!found) throw new Error(`Missing progress button: ${text}`);
    return found;
  };
  try {
    await act(async () => { render(<GraphProgressPreview c={c as unknown as Controller} observe={inspect} />, root); });
    await act(async () => { button("Preview progress").click(); });
    await act(() => { button("Refresh preview").click(); });
    await act(() => { button("Close preview").focus(); button("Close preview").click(); });
    expect(root.querySelector('[aria-label="Private progress preview"]')).toBeNull();
    expect(button("Preview progress").disabled).toBe(false);
    expect(document.activeElement).toBe(button("Preview progress"));
    await act(async () => { finish({ status: "waiting-for-review", observedAt: 2 } as GraphProgressObservation); });
    expect(root.querySelector('[aria-label="Private progress preview"]')).toBeNull();
    expect(inspect).toHaveBeenCalledTimes(2);
  } finally {
    render(null, root);
    root.remove();
  }
});

it.each(["close button", "outside"] as const)("restores progress preview focus only from the %s", async (focused) => {
  const root = document.createElement("div");
  const outside = document.createElement("button");
  document.body.append(root, outside);
  const c = {
    mini: { on: () => () => {} },
    canPreviewTaskGraphProgress: () => true,
    hasPendingAgentProgressSend: async () => false,
    sendAgentProgress: vi.fn(), revokeAgentProgress: vi.fn(),
  };
  const inspect = vi.fn<() => Promise<GraphProgressObservation>>().mockResolvedValue({ status: "running", observedAt: 1 });
  const button = (text: string) => {
    const found = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!found) throw new Error(`Missing progress button: ${text}`);
    return found;
  };
  try {
    await act(() => render(<GraphProgressPreview c={c as unknown as Controller} observe={inspect} />, root));
    await act(async () => button("Preview progress").click());
    const close = button("Close preview");
    (focused === "close button" ? close : outside).focus();
    await act(() => close.click());
    expect(root.querySelector('[aria-label="Private progress preview"]')).toBeNull();
    expect(document.activeElement).toBe(focused === "close button" ? button("Preview progress") : outside);
    expect(c.sendAgentProgress).not.toHaveBeenCalled();
    expect(c.revokeAgentProgress).not.toHaveBeenCalled();
    expect(inspect).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
    outside.remove();
  }
});

it.each(["refresh", "close", "fail to refresh"] as const)(
  "keeps the exact confirmed progress instructions when you %s the private preview", async action => {
    const root = document.createElement("div");
    const listeners = new Set<() => void>();
    const receiptId = `agp_${"a".repeat(32)}`;
    let pending = true;
    const c = {
      mini: { context: { account: "fixture", org: "org", workspace: "fixture/work", project: "project" },
        on: (_name: string, fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); } },
      canPreviewTaskGraphProgress: () => true,
      hasPendingAgentProgressSend: async () => pending,
      checkAgentProgressSend: vi.fn(async () => { pending = false; return receiptId; }),
      sendAgentProgress: vi.fn(), revokeAgentProgress: vi.fn(),
    };
    let finish!: (snapshot: GraphProgressObservation) => void;
    const observe = vi.fn<() => Promise<GraphProgressObservation>>()
      .mockResolvedValueOnce({ status: "running", observedAt: 1 })
      .mockImplementationOnce(() => {
        if (action === "fail to refresh") return Promise.reject(new Error("Synthetic preview read failed"));
        return action === "refresh" ? new Promise(resolve => { finish = resolve; })
          : Promise.resolve({ status: "waiting-for-review", observedAt: 2 });
      });
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const click = async (label: string) => {
      const found = await vi.waitFor(() => {
        const el = button(label);
        if (!el || el.disabled) throw Error(`Missing active ${label}`);
        return el;
      });
      await act(() => found.click());
    };
    const receipt = () => root.querySelector('[aria-label="Saved progress handoff"]');
    const preview = () => root.querySelector('[aria-label="Private progress preview"]');
    try {
      await act(() => render(<GraphProgressPreview c={c as unknown as Controller} observe={observe} />, root));
      await click("Preview progress");
      await click("Check sent progress");
      await vi.waitFor(() => expect(receipt()?.textContent).toContain(receiptId));
      expect(receipt()?.textContent).toContain("Portal confirmed the exact saved progress.");
      if (action !== "fail to refresh") {
        expect(preview()?.textContent).not.toContain("Nothing was shared.");
        expect(preview()?.textContent).toContain("Previewing does not send a checkpoint.");
      }
      await click(action === "close" ? "Close preview" : "Refresh preview");
      expect(receipt()?.textContent ?? "", "changing a private preview must not discard a confirmed receipt").toContain(receiptId);
      expect(button("Copy checkpoint instructions")?.disabled).toBe(false);
      expect(button("Revoke checkpoint access")?.disabled).toBe(false);
      if (action === "refresh") {
        await act(async () => finish({ status: "waiting-for-review", observedAt: 2 }));
      } else if (action === "close") {
        expect(preview()).toBeNull();
        await click("Preview progress");
      }
      expect(receipt()?.textContent).toContain(receiptId);
      if (action === "fail to refresh") {
        await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Mini could not read the current plan status."));
        expect(preview()).toBeNull();
      } else {
        await vi.waitFor(() => expect(preview()?.textContent).toContain("Waiting for review"));
        expect(preview()?.querySelector("time")?.dateTime).toBe(new Date(2).toISOString());
        expect(preview()?.textContent).toContain("Previewing does not send a checkpoint.");
        await vi.waitFor(() => expect(button("Choose progress recipient")?.disabled).toBe(false));
      }
      expect(button("Send progress checkpoint")).toBeUndefined();
      expect(c.checkAgentProgressSend).toHaveBeenCalledTimes(1);
      expect(c.sendAgentProgress).not.toHaveBeenCalled();
      expect(c.revokeAgentProgress).not.toHaveBeenCalled();
      await act(() => { c.mini.context.project = "another"; for (const fn of listeners) fn(); });
      expect(receipt()).toBeNull();
      expect(preview()).toBeNull();
      expect(root.textContent).not.toContain(receiptId);
    } finally {
      finish?.({ status: "not-running", observedAt: 4 });
      await act(() => render(null, root));
    }
  },
);
