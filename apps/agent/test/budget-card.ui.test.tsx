// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetQuestion } from "../src/core/types";
import { BudgetCard } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";

const root = document.body.appendChild(document.createElement("div"));
const cleanup: (() => void)[] = [];
afterEach(() => {
  act(() => render(null, root));
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});

function fixture() {
  const invoke = vi.fn(async () => { throw new Error("No tools in this fixture"); });
  const complete = vi.fn(async () => { throw new Error("No provider in this fixture"); });
  const context = { workspace: "fixture-workspace" };
  const settings = { tokenBudget: 100 };
  const c = new Controller({
    context, settings, invoke, capStream: complete, on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  } as never, { context, settings, token: "fixture", hostUrl: "http://invalid",
    app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "fixture", slot: "pane" }, theme: "light",
  } as never);
  cleanup.push(() => c.dispose());
  const show = () => act(() => render(<BudgetCard c={c} s={c.state} />, root));
  const active = (runId: string, conversationId = runId) =>
    c.set({ session: { runId, conversationId, running: true, queue: [] } });
  function hold(question: BudgetQuestion) {
    const abort = new AbortController();
    cleanup.push(() => abort.abort());
    // Exercise the normal Controller-provided callback directly, with no run or stream.
    const { askBudget } = (c as unknown as { platform: { askBudget?: (q: BudgetQuestion, signal?: AbortSignal) => Promise<"continue" | "stop"> } }).platform;
    if (!askBudget) throw new Error("The controller gave the platform no budget callback");
    const result = askBudget(question, abort.signal);
    const settled = vi.fn<(answer: "continue" | "stop") => void>();
    void result.then(settled);
    return { abort, result, settled };
  }
  const noExecution = () => { expect(invoke).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled(); };
  return { c, active, hold, show, noExecution };
}

const challenge = (runId: string): BudgetQuestion => ({ runId, used: 120, limit: 100 });
const button = (name: string) => {
  const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  if (!found) throw new Error(`Missing ${name} button`);
  return found;
};

describe("Agent budget card", () => {
  it("shows the exact challenge only in the session that owns the run", async () => {
    const f = fixture();
    f.active("run-b", "chat-b");
    const a = f.hold(challenge("run-a"));
    f.show();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect(a.settled).not.toHaveBeenCalled();

    f.active("run-a", "chat-a");
    f.show();
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("This run has used 120 tokens");
    await act(async () => button("Stop").click());
    await expect(a.result).resolves.toBe("stop");
    expect(a.settled).toHaveBeenCalledExactlyOnceWith("stop");
    f.noExecution();
  });

  it("blocks the still-painted Continue and Stop after moving to another session", async () => {
    const f = fixture();
    const q = challenge("run-a");
    f.active(q.runId, "chat-a");
    const a = f.hold(q);
    f.show();
    const before = button("Continue"), stop = button("Stop");
    await act(async () => { f.active("run-b", "chat-b"); before.click(); stop.click(); });
    expect(a.settled).not.toHaveBeenCalled();
    expect(f.c.state.budgetAsks).toEqual([q]);
    f.show();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();

    f.active("run-a", "chat-a");
    f.show();
    await act(async () => button("Continue").click());
    await expect(a.result).resolves.toBe("continue");
    expect(a.settled).toHaveBeenCalledExactlyOnceWith("continue");
    f.noExecution();
  });

  it.each(["another run", "a second challenge on the same run"] as const)(
    "does not answer %s from an earlier budget card", async replacement => {
      const f = fixture();
      f.active("run-a", "chat-a");
      const a = f.hold(challenge("run-a"));
      f.show();
      const staleContinue = button("Continue"), staleStop = button("Stop");
      const runId = replacement === "another run" ? "run-b" : "run-a";
      let b!: ReturnType<typeof f.hold>;
      const q = challenge(runId);
      await act(async () => {
        a.abort.abort();
        f.active(runId, runId === "run-b" ? "chat-b" : "chat-a");
        b = f.hold(q);
        staleContinue.click();
        staleStop.click();
      });
      await expect(a.result).resolves.toBe("stop");
      expect(b.settled).not.toHaveBeenCalled();
      expect(f.c.state.budgetAsks).toEqual([q]);

      f.show();
      const fresh = button("Continue"), stop = button("Stop");
      await act(async () => { fresh.click(); stop.click(); });
      await expect(b.result).resolves.toBe("continue");
      expect(b.settled).toHaveBeenCalledExactlyOnceWith("continue");
      f.noExecution();
    },
  );

  it("keeps each chat's question when two runs reach their budget, whichever is answered or stopped first", async () => {
    const f = fixture();
    const a = f.hold(challenge("run-a")), b = f.hold({ ...challenge("run-b"), used: 300 }), d = f.hold({ ...challenge("run-d"), used: 400 });
    d.abort.abort();
    await expect(d.result).resolves.toBe("stop");

    f.active("run-a", "chat-a");
    f.show();
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("This run has used 120 tokens");
    await act(async () => button("Continue").click());
    await expect(a.result).resolves.toBe("continue");
    expect(b.settled).not.toHaveBeenCalled();
    f.show();
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();

    f.active("run-b", "chat-b");
    f.show();
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("This run has used 300 tokens");
    await act(async () => button("Stop").click());
    await expect(b.result).resolves.toBe("stop");
    f.noExecution();
  });

  it.each([
    [{ used: 1.018, limit: 1, money: { raised: 2, about: true as const } }, "This run has cost about $1.02", "Your limit is $1.00. Continue up to $2.00, or stop here and keep what it found."],
    [{ used: 0.4, limit: 1, money: { raised: 2 } }, "This run has cost $0.40", "The next step could go over your $1.00 limit. Continue up to $2.00, or stop here and keep what it found."],
    [{ used: 0, limit: 0.05, money: { raised: 0.3 } }, "This run has cost almost nothing", "The next step could go over your $0.05 limit. Continue up to $0.30, or stop here and keep what it found."],
  ])("says what a run at its spending limit cost and what Continue allows", async (q, lead, more) => {
    const f = fixture();
    f.active("run-a", "chat-a");
    const a = f.hold({ runId: "run-a", ...q });
    f.show();
    const card = root.querySelector('[role="alertdialog"]');
    expect(card?.getAttribute("aria-label")).toBe("Spending limit reached");
    expect(card?.querySelector(".q")?.textContent).toBe(lead);
    expect(card?.querySelector(".sub")?.textContent).toBe(more);
    await act(async () => button("Continue").click());
    await expect(a.result).resolves.toBe("continue");
  });
});
