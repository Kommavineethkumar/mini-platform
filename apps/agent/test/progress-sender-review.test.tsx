// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { GraphProgressObservation } from "../src/core/task-graph";
import { GraphProgressSenderReview } from "../src/ui/GraphProgressSenderReview";
import type { Controller } from "../src/ui/controller";
import type { KvStore } from "../src/core/types";
import { progressSendJournal } from "../src/ui/graphProgressSend";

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

it.each(["receipt", "ended"] as const)("names the exact pending progress check: %s", async kind => {
  const root = document.createElement("div");
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const receipt = vi.fn(async () => { await held; return "saved-exact-receipt"; });
  const terminal = vi.fn(async () => { await held; return "expired"; });
  const send = vi.fn(), confirmed = vi.fn();
  const c = { canPreviewTaskGraphProgress: () => true, mini: { on: () => () => {} },
    hasPendingAgentProgressSend: async () => true, checkAgentProgressSend: receipt,
    checkAgentProgressTerminal: terminal, sendAgentProgress: send } as unknown as Controller;
  const find = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const button = kind === "receipt" ? "Check sent progress" : "Check if progress share ended";
  const status = kind === "receipt" ? "Checking the saved progress receipt…" : "Checking whether the progress share ended…";
  try {
    await act(() => render(<GraphProgressSenderReview c={c} onReceipt={confirmed} />, root));
    await vi.waitFor(() => expect(find(button)?.disabled).toBe(false));
    await act(() => { find(button)?.click(); find(button)?.click(); });
    expect(root.textContent).toContain(status);
    expect(find("Check sent progress")?.disabled).toBe(true);
    expect(find("Check if progress share ended")?.disabled).toBe(true);
    expect(receipt).toHaveBeenCalledTimes(kind === "receipt" ? 1 : 0);
    expect(terminal).toHaveBeenCalledTimes(kind === "ended" ? 1 : 0);
    expect(send).not.toHaveBeenCalled();
    await act(async () => { finish(); await held; });
    expect(root.textContent).not.toContain(status);
    if (kind === "receipt") expect(confirmed).toHaveBeenCalledExactlyOnceWith("saved-exact-receipt");
    else expect(root.textContent).toContain("Portal confirmed the progress share was expired");
  } finally { finish(); await act(() => render(null, root)); }
});

it.each(["receipt", "ended"] as const)("retires the retained progress check on a project change: %s", async action => {
  const root = document.createElement("div");
  let changeContext!: () => void;
  let finishLocal!: (hasPending: boolean) => void;
  const held = new Promise<boolean>(resolve => { finishLocal = resolve; });
  const mini = {
    context: { account: "fixture", org: "fixture-org", workspace: "fixture-workspace", project: "prior" },
    on: (_event: string, cb: () => void) => { changeContext = cb; return () => {}; },
  };
  const hasPendingAgentProgressSend = vi.fn(async () => mini.context.project === "prior" ? true : held);
  const checkAgentProgressSend = vi.fn(async () => "receipt-" + mini.context.project);
  const checkAgentProgressTerminal = vi.fn(async () => "expired" as const);
  const sendAgentProgress = vi.fn(), confirmed = vi.fn();
  const c = { mini, canPreviewTaskGraphProgress: () => true, hasPendingAgentProgressSend,
    checkAgentProgressSend, checkAgentProgressTerminal, sendAgentProgress } as unknown as Controller;
  const label = action === "receipt" ? "Check sent progress" : "Check if progress share ended";
  const currentCheck = () => vi.waitFor(() => {
    const button = [...root.querySelectorAll("button")].find(node => node.textContent === label && !node.disabled);
    if (!button) throw new Error("Missing current check.");
    return button;
  });
  try {
    await act(() => render(<GraphProgressSenderReview c={c} onReceipt={confirmed} />, root));
    const retained = await currentCheck();
    await act(() => {
      mini.context.project = "current";
      changeContext();
      retained.click();
    });
    expect(checkAgentProgressSend).not.toHaveBeenCalled();
    expect(checkAgentProgressTerminal).not.toHaveBeenCalled();
    expect(confirmed).not.toHaveBeenCalled();
    expect(hasPendingAgentProgressSend).toHaveBeenCalledTimes(2);

    await act(async () => { finishLocal(true); await held; });
    const fresh = await currentCheck();
    await act(async () => { fresh.click(); fresh.click(); });
    expect(checkAgentProgressSend).toHaveBeenCalledTimes(action === "receipt" ? 1 : 0);
    expect(checkAgentProgressTerminal).toHaveBeenCalledTimes(action === "ended" ? 1 : 0);
    if (action === "receipt") expect(confirmed).toHaveBeenCalledExactlyOnceWith("receipt-current");
    else expect(root.textContent).toContain("Portal confirmed the progress share was expired.");
    expect(sendAgentProgress).not.toHaveBeenCalled();
    expect(hasPendingAgentProgressSend).toHaveBeenCalledTimes(2);
  } finally { finishLocal(false); await act(() => render(null, root)); }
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

it.each(["on deliberate retry", "after changing project", "on first read"] as const)(
  "shows local-empty progress recovery only %s when the retry still owns the project", async scenario => {
    const root = document.createElement("div");
    const status = () => root.querySelector('[role="status"]')?.textContent;
    const expected = "No pending progress check was found on this device. This doesn’t confirm delivery.";
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
    let changeContext!: () => void, finishRetry!: (value: boolean) => void;
    const pending = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
    const check = vi.fn(), terminal = vi.fn(), send = vi.fn(), recipients = vi.fn();
    const mini = { context: { account: "test", org: "test-org", workspace: "test-space", project: "current-project" },
      on: (_event: string, fn: () => void) => { changeContext = fn; return () => {}; } };
    const move = () => { mini.context.project = "different-project"; changeContext(); };
    if (scenario !== "on first read") {
      pending.mockRejectedValueOnce(new Error("Fixture local read unavailable"))
        .mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
    }
    const c = { canPreviewTaskGraphProgress: () => true, mini,
      hasPendingAgentProgressSend: pending, checkAgentProgressSend: check, checkAgentProgressTerminal: terminal,
      sendAgentProgress: send, progressRecipients: recipients } as unknown as Controller;
    try {
      await act(async () => { render(<GraphProgressSenderReview c={c} />, root); });
      if (scenario === "on first read") {
        expect(status()).toBeUndefined();
        expect(pending).toHaveBeenCalledTimes(1);
      } else {
        await vi.waitFor(() => expect(button("Retry send status")).toBeDefined());
        const retry = button("Retry send status");
        await act(() => { retry?.click(); retry?.click(); });
        expect(button("Checking send status…")?.disabled).toBe(true);
        expect(status()).toBeUndefined();
        if (scenario === "after changing project") await act(async () => { move(); });
        await act(async () => { finishRetry(false); });
        if (scenario === "on deliberate retry") {
          expect(status()).toBe(expected);
          expect(pending).toHaveBeenCalledTimes(2);
          await act(async () => { move(); });
        }
        expect(status()).toBeUndefined();
        expect(pending).toHaveBeenCalledTimes(3);
      }
      expect(button("Check sent progress")).toBeUndefined();
      expect(button("Check if progress share ended")).toBeUndefined();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      for (const action of [check, terminal, send, recipients]) expect(action).not.toHaveBeenCalled();
    } finally { await act(() => render(null, root)); }
  },
);

it.each(["empty", "populated"] as const)("retires an old %s progress recipient list while rechecking", async (previous) => {
  const root = document.createElement("div");
  const snapshot = { status: "running", observedAt: 1 } as const;
  const former = { userId: "old", name: "Old teammate", email: "old@example.test", role: "member" } as const;
  const replacement = { ...former, userId: "new", name: "New teammate" };
  let rejectReload!: (reason: Error) => void;
  const held = new Promise<never>((_resolve, reject) => { rejectReload = reject; });
  const progressRecipients = vi.fn().mockResolvedValueOnce(previous === "empty" ? [] : [former])
    .mockReturnValueOnce(held).mockResolvedValueOnce([replacement]);
  const reviewProgressRecipient = vi.fn(), sendAgentProgress = vi.fn();
  const c = { canPreviewTaskGraphProgress: () => true, mini: { on: () => () => {} },
    hasPendingAgentProgressSend: async () => false, progressRecipients, reviewProgressRecipient, sendAgentProgress } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  async function click(label: string) {
    const target = await vi.waitFor(() => {
      const found = button(label);
      if (!found || found.disabled) throw new Error(`Missing or disabled ${label}`);
      return found;
    });
    await act(() => target.click());
  }
  try {
    await act(() => render(<GraphProgressSenderReview c={c} snapshot={snapshot} />, root));
    await click("Choose progress recipient");
    if (previous === "empty") expect(root.textContent).toContain("No project teammates are available");
    else expect(root.querySelector("select")?.textContent).toContain(former.name);
    await click("Reload project teammates");
    expect(root.textContent).not.toContain("No project teammates are available");
    expect(root.querySelector("select")).toBeNull();
    expect(button("Checking project teammates…")?.disabled).toBe(true);
    await act(async () => { rejectReload(new Error("Fixture roster unavailable")); await held.catch(() => {}); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture roster unavailable"));
    expect(root.textContent).not.toContain("No project teammates are available");
    expect(root.querySelector("select")).toBeNull();
    expect(button("Review recipient")).toBeUndefined();
    await click("Choose progress recipient");
    await vi.waitFor(() => expect(root.querySelector("select")?.textContent).toContain(replacement.name));
    expect(root.querySelector("select")?.textContent).not.toContain(former.name);
    expect(progressRecipients.mock.calls).toEqual([[snapshot], [snapshot], [snapshot]]);
    expect(reviewProgressRecipient).not.toHaveBeenCalled();
    expect(sendAgentProgress).not.toHaveBeenCalled();
  } finally {
    held.catch(() => {});
    rejectReload(new Error("Fixture closed"));
    await act(() => render(null, root));
  }
});

const reservationScope = { account: "fixture", org: "org", workspace: "fixture/workspace", project: "project" };
const reservationSnapshot = { status: "waiting-for-review", observedAt: 100 } as const;
const reservationPeer = { userId: "fixture-peer", name: "Teammate", email: "peer@example.test", role: "member" };

function lostReservation(scenario: "own marker" | "other marker" | "changed scope") {
  const data = new Map<string, unknown>();
  let current = true, failed = false;
  const read = vi.fn(async (key: string) => data.get(key));
  const swap = vi.fn(async (key: string, expected: unknown, replacement: unknown) => {
    if (JSON.stringify(data.get(key)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) data.delete(key);
    else {
      const attempt = replacement as { requestKey: string; witness: string };
      data.set(key, structuredClone(attempt));
      if (!failed) {
        failed = true;
        if (scenario === "other marker") data.set(key, { ...attempt, witness: "0".repeat(64) });
        if (scenario === "changed scope") current = false;
        throw new Error("Fixture lost the local reservation acknowledgment.");
      }
    }
    return true;
  });
  const store: KvStore = { get: async <T,>(key: string) => (await read(key)) as T | undefined,
    set: async () => { throw Error("Unexpected ordinary write"); }, compareExchange: swap };
  const cap = vi.fn(async (name: string, op: string, input: { share: { toUserId: string; status: string; observedAt: number } }) => {
    expect([name, op]).toEqual(["portal.api", "shareAgentProgress"]);
    return { checkpoint: { ...input.share, id: `agp_${"a".repeat(32)}`, projectId: reservationScope.project, expiresAt: Date.now() + 60_000 } };
  });
  const mini = { cap, context: reservationScope, on: () => () => {} };
  const journal = (active = () => true) => progressSendJournal(mini as unknown as Parameters<typeof progressSendJournal>[0], store,
    reservationScope, () => current && active());
  return { data, mini, cap, read, swap, journal };
}

it("releases an exact pre-dispatch reservation after the local reply is lost and needs a fresh review", async () => {
  const f = lostReservation("own marker");
  const root = document.createElement("div");
  const recheck = vi.fn(async () => {});
  const c = { mini: f.mini, canPreviewTaskGraphProgress: () => true,
    hasPendingAgentProgressSend: () => f.journal().pending(), progressRecipients: async () => [reservationPeer],
    reviewProgressRecipient: async () => {},
    sendAgentProgress: (snapshot: GraphProgressObservation, recipient: typeof reservationPeer, active: () => boolean) =>
      f.journal(active).submit({ ...snapshot, toUserId: recipient.userId }, recheck),
  } as unknown as Controller;
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    const el = await vi.waitFor(() => {
      const found = button(label);
      if (!found || found.disabled) throw Error(`Missing or disabled: ${label}`);
      return found;
    });
    await act(() => el.click());
  };
  try {
    await act(() => render(<GraphProgressSenderReview c={c} snapshot={reservationSnapshot} />, root));
    await click("Choose progress recipient");
    const picker = root.querySelector("select");
    if (!picker) throw Error("Missing teammate picker");
    await act(() => { picker.value = reservationPeer.userId; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("Review recipient");
    const oldSend = button("Send progress checkpoint");
    await click("Send progress checkpoint");
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
    expect(f.data.size, "Only this unsent marker should have been cleared").toBe(0);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Nothing was sent.");
    expect(f.cap).not.toHaveBeenCalled();
    expect(recheck).not.toHaveBeenCalled();
    expect(f.swap).toHaveBeenCalledTimes(2);
    expect(f.swap.mock.calls[1]).toEqual([f.swap.mock.calls[0]?.[0], f.swap.mock.calls[0]?.[2], undefined]);
    expect(button("Check sent progress")).toBeUndefined();
    expect(button("Send progress checkpoint")).toBeUndefined();
    await act(() => oldSend?.click());
    expect(f.cap).not.toHaveBeenCalled();
    await click("Review recipient");
    await click("Send progress checkpoint");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed the exact saved progress."));
    expect(f.cap).toHaveBeenCalledTimes(1);
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(f.data.size).toBe(0);
  } finally { await act(() => render(null, root)); }
});

it.each(["other marker", "changed scope"] as const)("keeps the pre-dispatch reservation unchanged for %s", async scenario => {
  const f = lostReservation(scenario);
  const recheck = vi.fn(async () => {});
  await expect(f.journal().submit({ ...reservationSnapshot, toUserId: reservationPeer.userId }, recheck)).rejects.toThrow();
  expect(f.data.size).toBe(1);
  if (scenario === "other marker") {
    const [saved] = f.data.values();
    expect(saved).toEqual({ ...(f.swap.mock.calls[0]?.[2] as object), witness: "0".repeat(64) });
  } else expect(f.read).not.toHaveBeenCalled();
  expect(f.swap).toHaveBeenCalledTimes(1);
  expect(f.cap).not.toHaveBeenCalled();
  expect(recheck).not.toHaveBeenCalled();
});
