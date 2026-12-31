// @vitest-environment happy-dom
// Labs: Shades, round two: the box also says how the run ended (and offers to send it again), shows the crew out on a
// split, and puts a short question's choices right on its line, answered through the shell as from the card.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { Composer } from "../src/ui/parts";
import { AFTERWORD_MS } from "../src/ui/Shades";
import { allowedCount, crewLine, endLine, latestRunId } from "../src/ui/shadesModel";

const step = (o: Partial<Step> & { id: string }): Step => ({ kind: "tool", title: "Working", status: "ok", startedAt: 1_000, ...o } as Step);
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "t", prompt: "p", status: "running", startedAt: 500, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: {}, ...o } as unknown as Run);
const kid = (status: FanoutChild["status"], task = "Look"): FanoutChild => ({ id: `k${Math.random()}`, subRunId: "s", task, status, startedAt: 1 });

describe("how a run ended", () => {
  it("says a finished run's time, its steps and what you allowed, leaving out the model's own turns", () => {
    const r = run([step({ id: "m", kind: "model" }), step({ id: "1" }), step({ id: "2", request: "q1", status: "ok" }), step({ id: "3", request: "q2", status: "denied" }), step({ id: "4", request: "q3", virtual: "ask" })], { status: "done", reason: "end_turn", endedAt: 65_500 });
    expect(allowedCount(r)).toBe(1);
    expect(endLine(r)).toEqual({ kind: "done", runId: "r1", text: "Done in 1m 05s · 4 steps · you allowed 1" });
    expect(endLine(run([], { status: "done", reason: "end_turn" }))).toMatchObject({ text: "Done" });
  });

  it("says a failure, a stop and a cut-off run plainly, with a way to send it again", () => {
    expect(endLine(run([], { status: "error", error: "  Provider said\n 429  " }))).toEqual({ kind: "failed", runId: "r1", text: expect.stringMatching(/^The run failed: The AI service is getting too many requests from your account/), retry: true });
    expect(endLine(run([], { status: "error", error: "  Provider said\n no  " }))).toMatchObject({ text: "The run failed: Provider said no" });
    expect(endLine(run([], { status: "error" }))).toMatchObject({ text: "The run failed" });
    expect(endLine(run([], { status: "interrupted", prompt: " " }))).toMatchObject({ kind: "failed", retry: false });
    expect(endLine(run([], { status: "error", error: "x".repeat(400) }))?.text.length).toBeLessThan(200);
  });

  it("calls your own stop yours, and nothing else that ended a run", () => {
    const stopped = (o: Partial<Run>) => endLine(run([], { status: "stopped", origin: "ui", ...o }));
    expect(stopped({ reason: "stopped" })).toEqual({ kind: "stopped", runId: "r1", text: "You stopped the run", retry: true });
    expect(stopped({ reason: "stop_point" })).toMatchObject({ kind: "stopped", text: "You ended the run at your stop point" });
    // Limits, a stall and a refusal are not yours: they keep the warning and say why.
    expect(stopped({ reason: "max_steps", maxSteps: 25 })).toMatchObject({ kind: "failed", text: "Reached the step limit (25 steps)" });
    expect(stopped({ reason: "spend_limit" })).toMatchObject({ kind: "failed", text: "Stopped at the spending limit you set on its board" });
    for (const reason of ["budget", "cost_budget", "max_cost", "max_tokens", "max_minutes", "max_continuations", "stalled", "no_progress", "output_limit", "refusal", "cleared", "discarded", undefined])
      expect(stopped({ reason }), String(reason)).toMatchObject({ kind: "failed" });
    // A run with no view says the same when its time runs out, unless you pressed Stop on it here.
    const away = run([], { status: "stopped", origin: "worker", reason: "stopped" });
    expect(endLine(away)).toMatchObject({ kind: "failed", text: "The run was stopped before it finished" });
    expect(endLine(away, "r1")).toMatchObject({ kind: "stopped", text: "You stopped the run" });
  });

  it("names the limit a run stopped at, and says nothing while it goes or for a sub-agent's run", () => {
    expect(endLine(run([], { status: "done", reason: "max_steps", maxSteps: 25 }))).toEqual({ kind: "limit", runId: "r1", text: "Stopped at its limit of 25 steps" });
    expect(endLine(run([], { status: "done", reason: "max_tokens" }))).toMatchObject({ kind: "limit" });
    expect(endLine(run([]))).toBeUndefined();
    expect(endLine(run([], { status: "error", parentRunId: "p" }))).toBeUndefined();
    expect(endLine(undefined)).toBeUndefined();
  });

  it("finds the chat's latest run in its items", () => {
    expect(latestRunId([{ kind: "run", runId: "a" }, { kind: "user" }, { kind: "run", runId: "b" }, { kind: "user" }])).toBe("b");
    expect(latestRunId([{ kind: "user" }])).toBeUndefined();
    expect(latestRunId(undefined)).toBeUndefined();
  });
});

describe("the crew on the line", () => {
  it("counts the newest split's crew in words, a dot each in crew order", () => {
    const split = step({ id: "f", status: "running", children: [kid("running", "Read the docs"), kid("waiting"), kid("done"), kid("running")] });
    const line = crewLine(run([step({ id: "1" }), split]));
    expect(line).toMatchObject({ stepId: "f", text: "Helpers: 2 working, 1 waiting, 1 returned" });
    expect(line?.dots.map((d) => [d.index, d.phase])).toEqual([[0, "working"], [1, "queued"], [2, "returned"], [3, "working"]]);
    expect(line?.dots[0]?.task).toBe("Read the docs");
  });

  it("says nothing once the split is over, without a split, or once the run ended", () => {
    expect(crewLine(run([step({ id: "f", status: "ok", children: [kid("done")] })]))).toBeUndefined();
    expect(crewLine(run([step({ id: "1", status: "running" })]))).toBeUndefined();
    expect(crewLine(run([step({ id: "f", status: "running", children: [kid("running")] })], { status: "done" }))).toBeUndefined();
  });
});

// ---------------------------------------------------------------- in the composer

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(settings: Record<string, unknown>) {
  const calls: string[] = [];
  const opened: unknown[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, send: async () => true,
    setResearch: () => {}, setEnsemble: () => {}, stop: () => {},
    retryRun: async (id: string) => { calls.push(`retry:${id}`); return true; },
    mini: { settings, on: () => () => {}, ui: { openView: (spec: unknown) => opened.push(spec) } },
  };
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a", items: [{ kind: "user", id: "u" }, { kind: "run", id: "i", runId: "r1" }] }, session: { running: false, queue: [] }, runs: {}, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", ...o });
  return { c, state, calls, opened };
}
const show = async (c: unknown, s: unknown) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };
const running = (r: Run) => ({ session: { running: true, runId: r.id, queue: [] }, runs: { [r.id]: r } });
const ended = (r: Run) => ({ session: { running: false, queue: [] }, runs: { [r.id]: r } });

describe("Shades round two in the composer", () => {
  it("keeps a failed run on the line with Send again until you dismiss it", async () => {
    const { c, state, calls } = setup({ labsShades: true });
    await show(c, state(ended(run([], { status: "error", error: "The model did not answer" }))));
    const line = (root.querySelector(".ag-shade-now.ended") as HTMLElement);
    expect(line.textContent).toContain("The run failed: The model did not answer");
    await act(async () => { [...line.querySelectorAll("button")].find((b) => b.textContent === "Send again")?.click(); });
    expect(calls).toEqual(["retry:r1"]);
    await act(() => { (root.querySelector('.ag-shade-now.ended [aria-label="Dismiss"]') as HTMLButtonElement).click(); });
    expect(root.querySelector(".ag-shade-now")).toBeNull();
  });

  it("draws the warning sign for a run that ended by itself, and not for your own stop", async () => {
    const { c, state } = setup({ labsShades: true });
    const line = () => root.querySelector(".ag-shade-now.ended") as HTMLElement;
    await show(c, state(ended(run([], { status: "stopped", origin: "ui", reason: "stopped" }))));
    expect(line().textContent).toContain("You stopped the run");
    expect(line().innerHTML).not.toContain("--warn-ink");
    expect([...line().querySelectorAll("button")].map((b) => b.textContent)).toContain("Send again");
    render(null, root);
    await show(c, state(ended(run([], { status: "stopped", origin: "ui", reason: "stalled" }))));
    expect(line().textContent).toContain("Stopped because it was not making progress");
    expect(line().innerHTML).toContain("--warn-ink");
  });

  it("says how a run you watched went for a moment, and nothing for a chat opened after it finished", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const { c, state } = setup({ labsShades: true });
    const done = run([step({ id: "1" })], { status: "done", reason: "end_turn", endedAt: 5_500 });
    await show(c, state(ended(done)));
    expect(root.querySelector(".ag-shade-now")).toBeNull();
    render(null, root);
    await show(c, state(running(run([step({ id: "1", status: "running" })]))));
    await show(c, state(ended(done)));
    expect((root.querySelector(".ag-shade-now.done") as HTMLElement).textContent).toBe("Done in 5s · 1 step");
    await act(async () => { vi.advanceTimersByTime(AFTERWORD_MS + 10); });
    expect(root.querySelector(".ag-shade-now")).toBeNull();
  });

  it("shows the crew's dots in place of the working line when Crew is on too", async () => {
    const split = step({ id: "f", status: "running", children: [kid("running"), kid("done")] });
    const { c, state } = setup({ labsShades: true, labsCrew: true });
    await show(c, state(running(run([split]))));
    const line = (root.querySelector(".ag-shade-crew") as HTMLElement);
    expect(line.textContent).toContain("Helpers: 1 working, 1 returned");
    expect(line.querySelectorAll(".ag-shade-dots i").length).toBe(2);
    const off = setup({ labsShades: true });
    await show(off.c, off.state(running(run([split]))));
    expect(root.querySelector(".ag-shade-crew")).toBeNull();
  });

  it("keeps a replacement question answerable while the old answer settles", async () => {
    const { c, state } = setup({ labsShades: true });
    const parent = { postMessage: vi.fn<(message: { id: string; requestId: string }, origin: string) => void>() };
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    const question = (request: string, label: string) => step({
      id: "q", virtual: "ask", status: "waiting", request,
      ask: { prompt: label, choices: [{ id: label, label }] },
    });
    const draw = (request: string, label: string) => show(c, state(running(run([question(request, label)], { status: "waiting" }))));
    const choice = (label: string) => {
      const button = [...root.querySelectorAll<HTMLButtonElement>(".ag-shade-now button")].find((b) => b.textContent === label);
      if (!button) throw new Error(`Missing question choice: ${label}`);
      return button;
    };
    await draw("old", "Old choice");
    await act(() => choice("Old choice").click());
    const posted = parent.postMessage.mock.calls[0]?.[0];
    if (!posted) throw new Error("Expected the original answer to reach the shell");
    await draw("replacement", "New choice");
    const wasEnabled = !choice("New choice").disabled;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        source: parent as unknown as Window,
        data: { mini: 1, type: "question.answer.result", re: posted.id, ok: true },
      }));
    });
    expect(wasEnabled).toBe(true);
    expect(choice("New choice").disabled).toBe(false);
    expect(root.querySelector(".ag-shade-now")?.textContent).not.toContain("Answered.");
  });

  it("offers a short question's choices on the line, answered through the shell", async () => {
    const { c, state } = setup({ labsShades: true });
    const ask = step({ id: "q", virtual: "ask", status: "waiting", request: "rq", ask: { prompt: "Which branch?", choices: [{ id: "main", label: "main" }, { id: "dev", label: "dev" }] } });
    // Outside a Mini frame there is no shell to answer through, so only Answer (to the card) is offered.
    await show(c, state(running(run([ask], { status: "waiting" }))));
    expect([...root.querySelectorAll(".ag-shade-now button")].map((b) => b.textContent)).toEqual(["Answer"]);
    // In a frame: the choices sit on the line, and a press posts the answer to the shell.
    const parent = { postMessage: vi.fn() };
    vi.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    render(null, root);
    await show(c, state(running(run([ask], { status: "waiting" }))));
    const buttons = [...root.querySelectorAll(".ag-shade-now button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["main", "dev", "More"]);
    await act(async () => { (buttons[1] as HTMLButtonElement).click(); });
    expect(parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "question.answer", requestId: "rq", decision: "answer", choiceId: "dev", mini: 1 }), "*");
  });
});
