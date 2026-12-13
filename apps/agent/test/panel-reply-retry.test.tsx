// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { PastTurn, type Turn } from "../src/ui/panel/Thread";

const run = (id: string, text: string): Run => ({
  id, conversationId: "stored-chat", title: id, prompt: "Summarize the project",
  status: "done", startedAt: 1_000, endedAt: 2_000, mode: "read", research: false, maxSteps: 1,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 0, outputTokens: 0 },
  grantsUsed: [], sources: [], origin: "ui",
});
const turn: Turn = { id: "earlier-turn", prompt: "Summarize the project", at: 1_000, runIds: ["available", "unread"], notes: [] };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);

it("recovers an unreadable saved reply without rerunning or hiding the readable reply", async () => {
  const readable = run("available", "The first reply is still here.");
  const recovered = run("unread", "The previously unreadable reply is back.");
  const state = { runs: { available: readable } } as unknown as UiState;
  let finish: ((run: Run) => void) | undefined;
  const loadRun = vi.fn<(id: string) => Promise<Run | undefined>>()
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(() => new Promise<Run>(resolve => { finish = resolve; }));
  const invoke = vi.fn();
  const c = { loadRun, mini: { invoke } } as unknown as Controller;
  const paint = () => render(<PastTurn c={c} s={state} turn={turn} conv={undefined} />, root);
  await act(paint);
  await act(() => root.querySelector<HTMLButtonElement>(".pn-past-row")!.click());
  await vi.waitFor(() => expect(loadRun).toHaveBeenCalledExactlyOnceWith("unread"));
  expect(root.textContent).toContain("The first reply is still here.");
  await vi.waitFor(() => expect(root.textContent).toContain("This saved reply could not be read."));
  const retry = button("Retry reading reply")!;
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(loadRun.mock.calls).toEqual([["unread"], ["unread"]]));
  expect(root.textContent).not.toContain("This saved reply could not be read.");
  await act(() => {
    state.runs.unread = recovered;
    finish!(recovered);
    paint();
  });
  expect(root.textContent).toContain("The previously unreadable reply is back.");
  expect(root.textContent).toContain("The first reply is still here.");
  expect(button("Retry reading reply")).toBeUndefined();
  expect(invoke).not.toHaveBeenCalled();
});
