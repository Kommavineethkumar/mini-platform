// @vitest-environment happy-dom
// Passive display only, with an inert clock and poisoned callbacks.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import { ENDED_KEEP_MS, PortholeCard } from "../src/ui/Porthole";

const root = document.createElement("div");
document.body.append(root);
const start = 1_000_000;
const blocked = () => { throw new Error("Unexpected host action"); };
const invoke = vi.fn(blocked), stop = vi.fn(blocked);
const c = { mini: { settings: { labsPorthole: true }, invoke }, stop };
const run = (o: Partial<Run>): Run => ({
  id: "fixture-run", conversationId: "chat", title: "Fictional task",
  prompt: "", status: "done", startedAt: start - 2_000, endedAt: start,
  steps: [], segments: [], grantsUsed: [], sources: [], tokens: {},
  origin: "ui", maxSteps: 1, mode: "ask", research: false, ...o,
} as unknown as Run);
const show = async (r?: Run) => {
  const running = r?.status === "running";
  const state = {
    conv: { id: "chat", ...(!running && r ? { lastRunId: r.id } : {}) },
    session: { running, runId: running ? r?.id : undefined, queue: [] },
    runs: r ? { [r.id]: r } : {}, actions: [],
  };
  await act(() => { render(<PortholeCard c={c as never} s={state as never} fallback={<span>Idle fixture</span>} />, root); });
};
beforeEach(() => {
  vi.useFakeTimers({ now: start, toFake: ["Date", "setInterval", "clearInterval"] });
  invoke.mockClear();
  stop.mockClear();
});
afterEach(async () => {
  await act(() => render(null, root));
  vi.useRealTimers();
  expect(invoke).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it("does not resurrect an expired archive when returning after idle", async () => {
  await show();
  expect(root.textContent).toBe("Idle fixture");
  vi.setSystemTime(start + ENDED_KEEP_MS + 1);
  await show(run({}));
  expect(root.querySelector(".ph-card")).toBeNull();
  expect(root.textContent).toBe("Idle fixture");
});

it("still shows a recent archive after idle and retires it at a later tick", async () => {
  await show();
  vi.setSystemTime(start + ENDED_KEEP_MS + 1);
  await show(run({ endedAt: Date.now() - ENDED_KEEP_MS + 5_000 }));
  expect(root.querySelector(".ph-status")?.textContent).toBe("Done");
  expect(root.querySelector(".ph-body")).toBeNull();
  await act(() => { vi.advanceTimersByTime(30_000); });
  expect(root.querySelector(".ph-card")).toBeNull();
  expect(root.textContent).toBe("Idle fixture");
});

it("uses the live run's actual elapsed time on the first paint after idle", async () => {
  await show();
  vi.setSystemTime(start + 60_000);
  await show(run({ status: "running", endedAt: undefined, startedAt: Date.now() - 6_500 }));
  expect(root.querySelector(".ph-time")?.textContent).toBe("6s");
  await act(() => { vi.advanceTimersByTime(1_000); });
  expect(root.querySelector(".ph-time")?.textContent).toBe("7s");
});
