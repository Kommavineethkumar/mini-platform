// @vitest-environment happy-dom
// Read-only Agent strip display. No Controller, Canvas link, board open, action, or real task.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { SessionState } from "../src/core/session";
import type { Conversation, Run } from "../src/core/types";
import { BoardStrip } from "../src/ui/BoardStrip";
import type { Controller, UiState } from "../src/ui/controller";

it("does not display the previous task board as current while a new task starts", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const conv: Conversation = {
    id: "synthetic-chat", title: "Synthetic board strip", items: [], history: [], createdAt: 1, updatedAt: 1,
    lastRunId: "synthetic-ended", lastStatus: "done",
  };
  const ended: Run = {
    id: "synthetic-ended", conversationId: conv.id, title: "Synthetic completed task", prompt: "",
    status: "done", startedAt: 1, endedAt: 2, model: "inert", maxSteps: 1, mode: "ask", research: false,
    tokens: { inputTokens: 0, outputTokens: 0 }, steps: [], segments: [], grantsUsed: [], sources: [], origin: "ui",
    liveBoard: {
      on: true, mode: "auto", frame: "synthetic-ended-frame",
      doc: { v: 1, task: "synthetic-ended", title: "Archived frame", status: "complete", steps: [] },
      edits: [], resolves: [], held: [], origin: {},
    },
  };
  // A current synthetic task exists in the third snapshot with no linked board or frame.
  const { liveBoard: _board, endedAt: _end, ...base } = ended;
  const current: Run = { ...base, id: "synthetic-new", title: "Synthetic current task", status: "running", startedAt: 3 };
  const unexpected = () => { throw new Error("Unexpected effect from passive board strip"); };
  const openBoard = vi.fn(unexpected);
  const askBoard = vi.fn(unexpected);
  const continueFromBoard = vi.fn(unexpected);
  const setBoardChoice = vi.fn(unexpected);
  const net = vi.fn(unexpected);
  const c = { mini: { settings: { labsLiveBoard: true, liveBoard: "auto" } }, openBoard, askBoard, continueFromBoard, setBoardChoice } as unknown as Controller;
  const draw = (session: SessionState, latest?: Run) => act(() => {
    const runs = { [ended.id]: ended, ...(latest ? { [latest.id]: latest } : {}) };
    const state = { conv, session, runs, contexts: [] } as unknown as UiState;
    render(<BoardStrip c={c} s={state} />, root);
  });
  const copy = () => root.querySelector(".bd-line")?.textContent ?? "";
  const button = (text: string) => [...root.querySelectorAll("button")].some((el) => el.textContent?.trim() === text);
  const oldBoardCue = () => ({
    readyCopy: copy().includes("This task's flow is on"),
    canContinue: button("Continue from this board"),
  });
  vi.stubGlobal("fetch", net);
  try {
    await draw({ running: false, queue: [] });
    expect(oldBoardCue()).toEqual({ readyCopy: true, canContinue: true });

    await draw({ running: true, waiting: true, queue: [] });
    const unassigned = oldBoardCue();

    await draw({ running: true, runId: current.id, queue: [] });
    const unloaded = oldBoardCue();

    await draw({ running: true, runId: current.id, queue: [] }, current);
    expect(copy()).toBe("This task is not on a board.");
    expect(button("Draw this on a board")).toBe(true);
    expect(button("Continue from this board")).toBe(false);
    expect(openBoard).not.toHaveBeenCalled();
    expect(askBoard).not.toHaveBeenCalled();
    expect(continueFromBoard).not.toHaveBeenCalled();
    expect(setBoardChoice).not.toHaveBeenCalled();
    expect(net).not.toHaveBeenCalled();
    expect([unassigned, unloaded]).toEqual([
      { readyCopy: false, canContinue: false }, { readyCopy: false, canContinue: false },
    ]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});
