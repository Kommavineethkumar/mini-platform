// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Conversation, Run, Step } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";

vi.mock("../src/ui/controller", () => { throw new Error("Do not initialize a real controller"); });
vi.mock("@mini/sdk", () => { throw new Error("Do not initialize the real SDK"); });
vi.mock("../src/ui/Composer", () => {
  const unused = () => { throw new Error("Composer actions are outside this fixture"); };
  return {
    Composer: () => <textarea id="ag-input" aria-label="Fixture composer" defaultValue="Fixture draft" />,
    BudgetCard: unused, ContextMeter: unused, Queue: unused, ensembleText: unused, mentionItems: unused, unknownSlash: unused,
    ENSEMBLE_INFO: {}, IMODE_INFO: {},
  };
});

const root = document.createElement("div");
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

it.each(["ask", "outside", "new chat"] as const)("keeps keyboard focus on passive Panel Ask retirement (%s)", async (owner) => {
  expect(window.parent).toBe(window);
  document.body.append(root);
  const ask: Step = {
    id: "fixture-ask", kind: "tool", virtual: "ask", status: "waiting", startedAt: 1000,
    title: "Which list?", request: "fixture-request", ask: { prompt: "Which list?" },
  };
  const waiting: Run = {
    id: "fixture-run", conversationId: "fixture-chat", title: "Fixture run", prompt: "Fixture prompt",
    status: "waiting", startedAt: 1000, mode: "read", research: false, maxSteps: 1, steps: [ask],
    segments: [{ type: "step", stepId: ask.id }], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
  };
  const conv: Conversation = {
    id: waiting.conversationId, title: "Fixture chat", createdAt: 1, updatedAt: 1, history: [],
    items: [{ kind: "user", id: "fixture-turn", text: waiting.prompt, at: 1 }, { kind: "run", id: "fixture-link", runId: waiting.id, at: 1 }],
    lastRunId: waiting.id, lastStatus: "waiting",
  };
  const noAction = vi.fn(() => { throw new Error("No actions in the passive focus fixture"); });
  const post = vi.spyOn(window, "postMessage").mockImplementation(noAction);
  const listeners = new Set<() => void>();
  const mini = {
    context: { workspace: "fixture" },
    on: (event: string) => { if (event !== "context") throw Error("Unexpected SDK subscription"); return () => {}; },
    ui: { openView: noAction, close: noAction }, invoke: noAction, cap: noAction, capStream: noAction,
    kv: { get: noAction, set: noAction, delete: noAction },
  };
  const state = {
    ready: false, conv, convs: [], models: [], modelsLoaded: false, memory: { open: false },
    session: { running: false }, sessions: {}, runs: { [waiting.id]: waiting },
  } as unknown as UiState;
  const fake = {
    state, mini, loadRun: noAction, open: noAction, newChat: noAction,
    subscribe: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  await act(() => render(<Panel c={fake as unknown as Controller} />, root));
  const required = <T extends Element,>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (!found) throw new Error(`Fixture has no ${selector}`);
    return found;
  };
  const askControl = required<HTMLButtonElement>(".pn-handoff[data-handoff=ask] .ask-card button");
  const outside = required<HTMLButtonElement>('.ag-head button[aria-label="More"]');
  const input = required<HTMLTextAreaElement>("#ag-input");
  expect(askControl.textContent?.trim()).toBe("Answer");
  expect(input.isConnected && !input.disabled).toBe(true);
  askControl.focus();
  expect(document.activeElement).toBe(askControl);
  if (owner === "outside") outside.focus();
  expect(document.activeElement).toBe(owner === "outside" ? outside : askControl);

  await act(() => {
    const settled: Run = { ...waiting, status: "done", endedAt: 3000, steps: [{ ...ask, status: "ok", endedAt: 2000, summary: "First list" }] };
    fake.state = owner === "new chat" ? {
      ...state,
      conv: { ...conv, id: "replacement-chat", items: [], lastRunId: undefined },
      runs: { [waiting.id]: settled },
    } : { ...state, runs: { [waiting.id]: settled } };
    for (const cb of listeners) cb();
  });
  expect(fake.state.conv?.id).toBe(owner === "new chat" ? "replacement-chat" : conv.id);
  expect(askControl.isConnected).toBe(false);
  expect(root.querySelector(".pn-handoff")).toBeNull();
  if (owner === "new chat") {
    expect(root.querySelector(".ask-answered")).toBeNull();
    expect(required("#ag-input")).not.toBe(input);
  } else {
    expect(required(".ask-answered").textContent).toBe("You answered: First list");
    expect(required("#ag-input")).toBe(input);
  }
  expect(input.value).toBe("Fixture draft");
  expect(post).not.toHaveBeenCalled();
  expect(noAction).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(owner === "outside" ? outside : owner === "new chat" ? document.body : input);
});
