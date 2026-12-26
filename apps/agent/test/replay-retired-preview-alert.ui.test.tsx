// @vitest-environment happy-dom
// The read-only preview display only. No controller, files, store, action or permission surface.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { WorldAt, WorldCut, WorldStep } from "../src/core/replay-world";
import type { Conversation } from "../src/core/types";
import { ReplayWorld, type WorldSource } from "../src/ui/ReplayWorld";

function need<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

it("does not present an older turn's preview failure while the next turn loads", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const conv: Conversation = {
    id: "synthetic-replay", title: "Synthetic preview", items: [], history: [], createdAt: 1, updatedAt: 1, lastStatus: "done",
  };
  const runs = {};
  const steps: WorldStep[] = ["A", "B", "C"].map((name, index) => ({
    id: `local-${name}:read`, runId: `local-${name}`, stepId: "read", turn: index + 1, title: `Synthetic preview ${name}`,
    status: "ok", files: [], outside: false, simulated: false, app: "", undo: "read",
  }));
  const world = (turn: number): WorldAt => ({
    turn, total: steps.length, steps: steps.slice(0, turn), laterInTurn: [], files: [], apps: [], readOnly: [],
  });
  const oldError = "Synthetic second preview unavailable";
  let finish: (value: WorldAt) => void = () => {};
  const held = new Promise<WorldAt>((resolve) => { finish = resolve; });
  const replayWorld = vi.fn(async (_chat: Conversation, cut: WorldCut) => {
    if (cut.turn === 1) return world(1);
    if (cut.turn === 2) throw new Error(oldError);
    if (cut.turn === 3) return held;
    throw new Error("Unexpected cut in the synthetic preview fixture");
  });
  const source: WorldSource = { replayWorld };
  const net = vi.fn(async () => { throw new Error("Unexpected network from read-only Replay display"); });
  vi.stubGlobal("fetch", net);
  const draw = (turn: number) => act(() => { render(<ReplayWorld c={source} conv={conv} runs={runs} turn={turn} allSteps={steps} />, root); });
  const surface = () => need(root.querySelector(".ag-replay-world"), "Replay preview");
  const alert = () => root.querySelector('[role="alert"]')?.textContent ?? null;
  const title = () => root.querySelector("#ag-replay-world-h")?.textContent;
  const selection = () => need(root.querySelector('[role="slider"]'), "step slider").getAttribute("aria-valuetext");
  try {
    await draw(1);
    await vi.waitFor(() => expect(surface().getAttribute("aria-busy")).toBe("false"));
    const sameSurface = surface();
    expect(title()).toBe("The world after turn 1");
    expect(alert()).toBeNull();

    await draw(2);
    await vi.waitFor(() => expect(alert()).toBe(oldError));
    expect(selection()).toContain("Synthetic preview B");
    expect(surface().getAttribute("aria-busy")).toBe("false");

    await draw(3);
    await vi.waitFor(() => expect(replayWorld).toHaveBeenCalledTimes(3));
    expect(surface()).toBe(sameSurface);
    expect(selection()).toContain("Synthetic preview C");
    expect(surface().getAttribute("aria-busy")).toBe("true");
    expect(title()).toBe("The world after turn 1");
    const pendingAlert = alert();

    await act(async () => { finish(world(3)); await held; });
    await vi.waitFor(() => expect(title()).toBe("The world after turn 3"));
    expect(surface().getAttribute("aria-busy")).toBe("false");
    expect(alert()).toBeNull();
    expect(replayWorld.mock.calls.map(([, cut]) => cut)).toEqual([{ turn: 1 }, { turn: 2 }, { turn: 3 }]);
    expect(root.querySelector(".ag-replay-world-file, .ag-replay-apps, .ag-replay-world-disk")).toBeNull();
    expect(net).not.toHaveBeenCalled();
    expect(pendingAlert).toBeNull();
  } finally {
    await act(async () => { finish(world(3)); await held; render(null, root); });
    root.remove();
    vi.unstubAllGlobals();
  }
});
