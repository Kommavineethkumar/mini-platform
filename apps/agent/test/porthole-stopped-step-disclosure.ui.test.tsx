// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import { PortholeCard } from "../src/ui/Porthole";

function need<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error(`Missing ${label}`);
  return value;
}

it("does not mark a stopped archived Porthole step as done in the fallback disclosure", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const denied = vi.fn((): never => { throw new Error("A passive archived disclosure must not invoke, stop or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(denied);
  const props = { mini: { settings: { labsPorthole: true }, invoke: denied }, stop: denied };
  const c = props as unknown as Parameters<typeof PortholeCard>[0]["c"];
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  const now = 1_000_000;
  vi.setSystemTime(now);

  const run: Run = {
    id: "fixture-archive", conversationId: "fixture-chat", title: "Fictional run history", prompt: "",
    status: "stopped", startedAt: now - 2_000, endedAt: now - 500,
    maxSteps: 2, mode: "ask", research: false, segments: [], grantsUsed: [], sources: [],
    tokens: { inputTokens: 0, outputTokens: 0 }, origin: "ui",
    steps: [
      { id: "first", kind: "tool", title: "Fictional completed row", status: "ok", startedAt: now - 1_900, endedAt: now - 1_100 },
      { id: "second", kind: "tool", title: "Fictional interrupted row", status: "stopped", startedAt: now - 1_000, endedAt: now - 500 },
    ],
  };
  const s = {
    conv: { id: run.conversationId, lastRunId: run.id },
    session: { running: false, queue: [] }, runs: { [run.id]: run }, actions: [],
  } as unknown as Parameters<typeof PortholeCard>[0]["s"];

  try {
    await act(() => { render(<PortholeCard c={c} s={s} />, root); });
    expect(root.querySelector(".ph-card")?.getAttribute("aria-label")).toBe("Run: Fictional run history");
    expect(root.querySelector(".ph-status")?.textContent).toBe("You stopped it");
    expect(root.querySelector(".ph-body")).toBeNull();
    expect(root.querySelector(".ph-stop")).toBeNull();
    const disclosure = need(root.querySelector<HTMLButtonElement>("button.ph-title"), "Porthole disclosure");
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    await act(() => { disclosure.click(); });
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    const plan = need(root.querySelector<HTMLOListElement>('ol.ph-plan[aria-label="Steps so far"]'), "Steps so far fallback");
    const rows = [...plan.querySelectorAll<HTMLLIElement>("li")];
    expect(rows.map((row) => row.querySelector(".ph-t")?.textContent)).toEqual(["Fictional completed row", "Fictional interrupted row"]);
    const complete = need(rows[0], "completed step");
    const stopped = need(rows[1], "stopped step");
    expect(complete.getAttribute("data-state")).toBe("done");
    expect(complete.querySelector(".visually-hidden")?.textContent).toBe("done");
    expect(root.querySelector(".ph-stop")).toBeNull();
    expect(root.querySelector("img, iframe")).toBeNull();
    expect(denied).not.toHaveBeenCalled();

    const stoppedState = stopped.getAttribute("data-state");
    const stoppedWords = stopped.querySelector(".visually-hidden")?.textContent;
    await act(() => { render(null, root); });
    expect(vi.getTimerCount()).toBe(0);
    expect(stoppedState, "Opening an archived stopped run must not mark its interrupted step complete").toBe("stopped");
    expect(stoppedWords).toBe("stopped");
  } finally {
    await act(() => { render(null, root); });
    vi.clearAllTimers();
    vi.useRealTimers();
    root.remove();
    fetch.mockRestore();
  }
});
