// @vitest-environment happy-dom
import { applyMotion } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { TimelinePane } from "../src/ui/TimelinePane";
import { TurnRail } from "../src/ui/TurnRail";
import type { Controller, UiState } from "../src/ui/controller";

it("does not open review for a permission request that replaced the displayed one before repaint", async () => {
  const root = document.createElement("div");
  const state = (request: string, status = "waiting") => ({
    conv: { id: "chat", lastRunId: "run", items: [{ kind: "run", id: "row", runId: "run", at: 1 }] },
    runs: { run: { id: "run", conversationId: "chat", status, title: "Fixture run", startedAt: 1,
      steps: [{ id: "step", kind: "tool", title: "Fixture step", status: "waiting", startedAt: 1, request }],
    } },
  });
  const c = {
    state: state("first"),
    waitingRequest: () => c.state.runs.run.steps[0],
    reviewWaitingRequest: vi.fn(),
  };
  const show = () => act(() => { render(<TimelinePane c={c as unknown as Controller} s={c.state as unknown as UiState} />, root); });
  const review = () => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Review");
    if (!button) throw new Error("Missing timeline Review button");
    return button;
  };
  try {
    await show();
    c.state = state("replacement");
    await act(() => review().click());
    expect(c.reviewWaitingRequest).not.toHaveBeenCalled();
    c.state = state("first", "interrupted");
    await act(() => review().click());
    expect(c.reviewWaitingRequest).not.toHaveBeenCalled();
    c.state = state("replacement");
    await show();
    await act(() => review().click());
    expect(c.reviewWaitingRequest).toHaveBeenCalledTimes(1);
  } finally {
    render(null, root);
  }
});

it.each([
  ["system", true, "auto"],
  ["reduced", false, "auto"],
  ["off", false, "auto"],
  ["full", true, "smooth"],
] as const)("honors %s motion preference when jumping to an Agent message", async (preference, systemReduced, behavior) => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = document.body.appendChild(document.createElement("div"));
  row.dataset.item = "motion-fixture-1";
  const target = row.appendChild(document.createElement("p"));
  const scroll = vi.fn();
  target.scrollIntoView = scroll;
  const items = [
    { kind: "user", id: "motion-fixture-1", text: "Previous fixture message", at: 1 },
    { kind: "user", id: "motion-fixture-2", text: "Later fixture message", at: 2 },
  ] as const;
  const state = { conv: { id: "motion-fixture", items }, runs: {} } as unknown as UiState;
  const c = { state } as unknown as Controller;
  const html = document.documentElement;
  const savedMotion = html.getAttribute("data-motion");
  const savedOff = html.getAttribute("data-motion-off");
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" && systemReduced }));
  try {
    applyMotion(preference);
    await act(() => render(<><TurnRail items={items} /><TimelinePane c={c} s={state} /></>, root));
    const timeline = [...root.querySelectorAll<HTMLButtonElement>(".ag-timeline-body")].find(button => button.textContent === items[0].text);
    const rail = root.querySelector<HTMLButtonElement>('.ag-turnrail button[aria-label="Message 1: Previous fixture message"]');
    if (!timeline || !rail) throw Error("Expected both Agent message jump controls");
    await act(() => timeline.click());
    await act(() => rail.click());
    expect(scroll.mock.calls).toEqual([[{ block: "center", behavior }], [{ block: "center", behavior }]]);
    expect(target.classList.contains("ag-flash")).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
    row.remove();
    if (savedMotion === null) html.removeAttribute("data-motion"); else html.setAttribute("data-motion", savedMotion);
    if (savedOff === null) html.removeAttribute("data-motion-off"); else html.setAttribute("data-motion-off", savedOff);
    vi.unstubAllGlobals();
  }
});
