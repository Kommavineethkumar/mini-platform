// @vitest-environment happy-dom
import { applyMotion } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { REVEAL_ITEM, TimelinePane } from "../src/ui/TimelinePane";
import { TurnRail } from "../src/ui/TurnRail";
import type { Controller, UiState } from "../src/ui/controller";

it("shows a recorded step error in Timeline without assuming how the review or action ended", async () => {
  const root = document.createElement("div");
  const steps = [
    { title: "Read the older brief", status: "error", error: "Fixture result unavailable." },
    { title: "Read the confirmed brief", status: "ok" },
    { title: "Read a declined brief", status: "denied" },
    { title: "Read a stopped brief", status: "stopped" },
    { title: "Read the next brief", status: "waiting" },
  ].map((step, i) => ({ ...step, kind: "tool", id: `step-${i}`, request: `review-${i}`, startedAt: i + 2 }));
  const s = {
    conv: { id: "chat", lastRunId: "run", items: [{ kind: "run", id: "row", runId: "run", at: 1 }] },
    runs: { run: { id: "run", conversationId: "chat", status: "waiting", title: "Review fixture briefs", startedAt: 1, steps } },
  } as unknown as UiState;
  const openView = vi.fn(), reviewWaitingRequest = vi.fn();
  const c = { state: s, mini: { ui: { openView } }, reviewWaitingRequest } as unknown as Controller;
  try {
    await act(() => render(<TimelinePane c={c} s={s} />, root));
    const labels = [...root.querySelectorAll(".ag-timeline-body .l")].map(node => node.textContent);
    expect(labels).toContain("Allowed: Read the confirmed brief");
    expect(labels).toContain("Not allowed: Read a declined brief");
    expect(labels).toContain("Stopped: Read a stopped brief");
    expect(labels).toContain("Needs your OK: Read the next brief");
    expect(root.querySelector('[role="status"]')?.textContent).toContain("1 step needs you");
    expect(openView).not.toHaveBeenCalled();
    expect(reviewWaitingRequest).not.toHaveBeenCalled();
    expect(labels.find(label => label?.endsWith("Read the older brief"))).toBe("Error recorded: Read the older brief");
    expect(root.textContent).not.toContain("Fixture result unavailable.");
  } finally {
    await act(() => render(null, root));
  }
});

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

it.each(["chat changes", "workspace changes", "run is removed"] as const)(
  "cannot jump from an old Timeline row when the %s before repaint",
  async (change) => {
    const root = document.createElement("div");
    const row = (chat: string, run: string) => ({
      conv: {
        id: chat,
        items: [{ kind: "run", id: `item-${run}`, runId: run, at: 1 }],
      },
      runs: {},
    });
    const openView = vi.fn();
    const reveal = vi.fn();
    document.addEventListener(REVEAL_ITEM, reveal);
    const c = {
      mini: { context: { workspace: "first" }, ui: { openView } },
      state: row("first-chat", "first-run"),
    };
    const show = () => act(() => render(<TimelinePane c={c as unknown as Controller} s={c.state as unknown as UiState} />, root));
    const button = () => {
      const row = root.querySelector<HTMLButtonElement>(".ag-timeline-body");
      if (!row) throw new Error("Expected a clickable Timeline row");
      return row;
    };
    try {
      await show();
      if (change === "workspace changes") c.mini.context.workspace = "second";
      else c.state = row(change === "chat changes" ? "second-chat" : "first-chat", "second-run");

      await act(() => button().click());
      expect([reveal.mock.calls.length, openView.mock.calls.length]).toEqual([0, 0]);

      c.state = row("current-chat", "current-run");
      await show();
      // An unrelated chat record refresh shouldn't retire the same, still-current run.
      c.state = row("current-chat", "current-run");
      await act(() => button().click());
      expect(reveal).toHaveBeenCalledTimes(1);
      expect(openView.mock.calls).toEqual([[{ view: "run", params: { runId: "current-run" }, slot: "pane" }]]);
    } finally {
      document.removeEventListener(REVEAL_ITEM, reveal);
      await act(() => render(null, root));
    }
  },
);
