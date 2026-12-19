// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { SessionState } from "../src/core/session";
import type { Run } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { NowStrip } from "../src/ui/Shades";

it("does not announce an old Shades failure while the next run is starting", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const unexpected = vi.fn((): never => { throw new Error("A passive Shades fixture must not use an action or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(unexpected);
  const c = { mini: { settings: { labsShades: true }, invoke: unexpected }, retryRun: unexpected, send: unexpected } as unknown as Controller;
  const first: Run = {
    id: "fictional-first", conversationId: "fictional-chat", title: "Fictional first run", prompt: "",
    status: "error", startedAt: 1, endedAt: 2, maxSteps: 1, mode: "ask", research: false,
    steps: [], segments: [], grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, origin: "ui",
  };
  const { endedAt: _end, ...base } = first;
  const current: Run = { ...base, id: "fictional-next", title: "Fictional next run", status: "running", startedAt: Date.now() };
  const draw = (session: SessionState, loaded?: Run) => act(() => {
    const ids = loaded ? [first.id, loaded.id] : [first.id];
    const s = {
      session,
      conv: { id: first.conversationId, items: ids.map((runId) => ({ kind: "run", runId })) },
      runs: { [first.id]: first, ...(loaded ? { [loaded.id]: loaded } : {}) },
      actions: [],
    } as unknown as UiState;
    render(<NowStrip c={c} s={s} />, root);
  });
  const hasOldFailure = () => root.querySelector(".ag-shade-now.ended")?.textContent?.includes("The run failed") === true;
  const hasRetry = () => [...root.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Send again");

  try {
    await draw({ running: false, queue: [] });
    expect(hasOldFailure()).toBe(true);
    expect(hasRetry()).toBe(false);

    await draw({ running: true, waiting: true, queue: [] });
    const beforeId = hasOldFailure();
    expect(hasRetry()).toBe(false);

    await draw({ running: true, runId: current.id, waiting: true, queue: [] });
    const withoutRecord = hasOldFailure();
    expect(hasRetry()).toBe(false);

    await draw({ running: true, runId: current.id, queue: [] }, current);
    expect(root.querySelector(".ag-shade-t")?.textContent).toBe("Thinking");
    expect(hasOldFailure()).toBe(false);

    // Terminal metadata for the current run can arrive before the session's running flag clears.
    await draw({ running: true, runId: current.id, queue: [] }, { ...current, status: "error", error: "Fictional current failure" });
    expect(root.querySelector(".ag-shade-now.ended")?.getAttribute("aria-label")).toBe("The run failed: Fictional current failure");
    expect(hasRetry()).toBe(false);
    expect(unexpected).not.toHaveBeenCalled();

    expect({ beforeId, withoutRecord }).toEqual({ beforeId: false, withoutRecord: false });
  } finally {
    await act(() => render(null, root));
    root.remove();
    fetch.mockRestore();
  }
});
