// @vitest-environment happy-dom
// A sub-agent that waits on the person (src/ui/childRequests.ts): the request is the child's, shown in the parent's chat
// and side panel with the same card, answered by the child's own request id; the parent then reads "Waiting for you".
// Also the sub-agent cards' state words and times, the engine's "Status: finished." lead, and the approval badge's source.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { requestSource } from "../src/ui/AskCard";
import { botStanding } from "../src/ui/bot";
import { answeredLine, childAskLine, childRequest, childRequests, heldStep, shownRunStatus, stepHeldOnPerson, withoutHeldStep } from "../src/ui/childRequests";
import { Controller } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";
import { READ_ONLY_CHILD } from "../src/core/subagents";
import { READ_ONLY_NOTE, RunBody, StepRow, childLine, fanoutChildState } from "../src/ui/parts";
import type { FamilyView } from "../src/ui/agents/family";

const NOW = Date.now();
/** Holds the clock at NOW, so a time counted from it reads the same on a slow machine. */
const atNow = () => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); };

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`Expected a ${what}, found none`);
  return v;
}

const step = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action: "notes.create.v1", title: `Step ${id}`, status: "ok", startedAt: NOW - 5000, endedAt: NOW - 4000, ...o });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: "Ask a helper to file a reminder for me.", status: "done", startedAt: NOW - 9000, endedAt: NOW - 1000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** A run its owner reported on just now: the proof that it is being driven. */
const beat = (at = NOW): Run["resume"] => ({ heartbeatAt: at } as Run["resume"]);
const going = (id: string, o: Partial<Run> = {}): Run => run(id, { status: "running", endedAt: undefined, resume: beat(), ...o });
const view = (runs: Run[], convs: FamilyView["convs"] = []): FamilyView => ({ sessions: {}, runs: Object.fromEntries(runs.map((r) => [r.id, r])), convs });

/** The approval the child waits on: a tool step of its own run with the host's request id. */
const approval = (o: Partial<Step> = {}) => step("cw", { title: "Create a note", status: "waiting", endedAt: undefined, request: "req_child", risk: "write_local", ...o });
const question = (o: Partial<Step> = {}) => step("cq", { title: "Which folder", action: "agent.ask_user.v1", virtual: "ask", status: "waiting", endedAt: undefined, request: "req_q", ask: { prompt: "Which folder should I use?", choices: [{ id: "a", label: "Work" }] }, ...o });
const delegate = (o: Partial<Step> = {}) => step("d1", { title: "Worker · File exactly one note", action: "agent.delegate.v1", virtual: "delegate", subRunId: "child", subRole: "worker", status: "running", endedAt: undefined, input: { task: "File exactly one note" }, ...o });
const child = (o: Partial<Run> = {}) => run("child", { parentRunId: "parent", status: "waiting", endedAt: undefined, steps: [approval()], ...o });
const parent = (o: Partial<Run> = {}) => going("parent", { steps: [delegate()], segments: [{ type: "step", stepId: "d1" }], ...o });

describe("childRequests: what a run's sub-agents hold on the person", () => {
  it("finds a delegate's waiting approval, names who asks, and the parent's step it came through", () => {
    const p = parent();
    const reqs = childRequests(view([p, child()]), p, NOW);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ name: "Worker", viaStepId: "d1" });
    expect(reqs[0]?.run.id).toBe("child");
    expect(reqs[0]?.step.request).toBe("req_child");
    expect(childAskLine(must(reqs[0]))).toBe("Worker needs your approval");
  });

  it("finds a question as well as a request, and says which it is", () => {
    const p = parent();
    const req = must(childRequest(view([p, child({ steps: [question()] })]), p, NOW));
    expect(req.step.virtual).toBe("ask");
    expect(childAskLine(req)).toBe("Worker has a question for you");
  });

  it("finds a grandchild's request under a child that waits on it", () => {
    const p = parent();
    const mid = going("child", { parentRunId: "parent", resume: undefined, steps: [delegate({ id: "d2", subRunId: "grand", subRole: "explore" })] });
    const grand = run("grand", { parentRunId: "child", status: "waiting", endedAt: undefined, steps: [approval({ id: "gw", request: "req_grand" })] });
    const reqs = childRequests(view([p, mid, grand]), p, NOW);
    expect(reqs.map((r) => [r.run.id, r.step.id, r.name, r.viaStepId])).toEqual([["grand", "gw", "Explore", "d1"]]);
    // The parent waits on the person through two levels.
    expect(shownRunStatus(view([p, mid, grand]), p, NOW)).toBe("waiting");
  });

  it("finds a parallel child's request; a child still queued for a slot is not asking anything", () => {
    const fan = step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
      { id: "t1", subRunId: "child", task: "File a note", role: "worker", status: "running", startedAt: NOW - 3000 },
      { id: "t2", subRunId: "queued", task: "Wait", status: "waiting", startedAt: NOW - 3000 },
    ] });
    const p = going("parent", { steps: [fan] });
    const reqs = childRequests(view([p, child(), run("queued", { status: "waiting", endedAt: undefined, steps: [] })]), p, NOW);
    expect(reqs.map((r) => [r.run.id, r.viaStepId])).toEqual([["child", "f1"]]);
  });

  it("offers nothing from a dead run: a parent nobody drives, a child that ended, or a request that expired", () => {
    // The parent's record says running, but its owner last reported a day ago and no chat of this view runs it.
    const dead = parent({ resume: beat(NOW - 24 * 3600_000) });
    expect(childRequests(view([dead, child()]), dead, NOW)).toEqual([]);
    expect(shownRunStatus(view([dead, child()]), dead, NOW)).toBe("running");
    const p = parent();
    expect(childRequests(view([p, child({ status: "stopped", endedAt: NOW })]), p, NOW)).toEqual([]);
    expect(childRequests(view([p, child({ steps: [approval({ requestExpiresAt: NOW - 1 })] })]), p, NOW)).toEqual([]);
    // A delegate step that already closed ends its piece, whatever the child's record still says.
    const closed = parent({ steps: [delegate({ status: "ok", endedAt: NOW - 10 })] });
    expect(childRequests(view([closed, child()]), closed, NOW)).toEqual([]);
    // Nor a child this view has not loaded.
    expect(childRequests(view([p]), p, NOW)).toEqual([]);
    expect(childRequests(view([]), undefined, NOW)).toEqual([]);
  });

  it("is cycle-safe: a run that names itself as its own child ends the walk", () => {
    const loop = going("parent", { steps: [delegate({ subRunId: "parent" })] });
    expect(childRequests(view([loop]), loop, NOW)).toEqual([]);
  });

  it("heldStep: only a waiting run's waiting step with a request or a question", () => {
    expect(heldStep(child(), NOW)?.id).toBe("cw");
    expect(heldStep(child({ status: "running" }), NOW)).toBeUndefined();
    expect(heldStep(child({ steps: [approval({ request: undefined })] }), NOW)).toBeUndefined();
    expect(heldStep(child({ steps: [question({ request: undefined })] }), NOW)?.id).toBe("cq");
  });
});

describe("shownRunStatus: the one place a run's status is read for the pill, the foot and the list", () => {
  it("waits for you while the run only waits on a sub-agent held on the person", () => {
    const p = parent();
    expect(shownRunStatus(view([p, child()]), p, NOW)).toBe("waiting");
    expect(shownRunStatus(view([p, child({ status: "running", steps: [step("x", { status: "running", endedAt: undefined })] })]), p, NOW)).toBe("running");
  });

  it("keeps its own status when it also does something of its own, or is not going", () => {
    const busy = parent({ steps: [delegate(), step("own", { status: "running", endedAt: undefined })] });
    expect(shownRunStatus(view([busy, child()]), busy, NOW)).toBe("running");
    for (const status of ["waiting", "done", "error", "stopped"] as const) expect(shownRunStatus(view([child()]), run("x", { status }), NOW)).toBe(status);
    expect(shownRunStatus(view([]), undefined, NOW)).toBeUndefined();
  });

  it("a bot whose sub-agent needs the person reads needs-you", () => {
    const p = parent({ conversationId: "bot_1" });
    const s = { ...view([p, child()]), sessions: {} };
    expect(botStanding(s, { id: "bot_1", lastStatus: "running", lastRunId: "parent" }, NOW)).toEqual({ state: "needs-you", why: "approval" });
    const q = { ...view([p, child({ steps: [question()] })]), sessions: {} };
    expect(botStanding(q, { id: "bot_1", lastStatus: "running", lastRunId: "parent" }, NOW)).toEqual({ state: "needs-you", why: "answer" });
    // Without the child's request it is at work on its sub-task.
    expect(botStanding({ ...view([p, child({ status: "running", steps: [] })]), sessions: {} }, { id: "bot_1", lastStatus: "running", lastRunId: "parent" }, NOW).state).toBe("working");
  });
});

describe("sub-agent words", () => {
  it("a parallel child's state in the Agents list's words", () => {
    expect(fanoutChildState({ status: "running" }, undefined)).toEqual({ state: "running", queued: false });
    expect(fanoutChildState({ status: "running" }, { status: "waiting", steps: [approval()] })).toEqual({ state: "waiting", queued: false });
    expect(fanoutChildState({ status: "waiting" }, undefined)).toEqual({ state: "waiting", queued: true });
    expect(fanoutChildState({ status: "error" }, undefined).state).toBe("failed");
  });

  it("leaves the engine's \"Status: finished.\" lead out of a sub-agent's line", () => {
    expect(childLine("1 step · Status: finished. Filed it.")).toBe("1 step · Filed it.");
    expect(childLine("Status: finished. It created 1 note. **Filed** the note.")).toBe("It created 1 note. Filed the note.");
    expect(childLine("Status: stopped early (max_steps). The work below may be incomplete.")).toBe("Stopped early (max_steps). The work below may be incomplete.");
  });

  it("the approval badge names who asks: the sub-agent, the bot in its own chat, else the agent", () => {
    expect(requestSource(undefined, "Worker")).toBe("Worker");
    expect(requestSource({ state: { conv: { bot: true, title: " Atlas " } } } as never)).toBe("Atlas");
    expect(requestSource({ state: { conv: { title: "Notes" } } } as never)).toBe("Agent");
    expect(requestSource({ state: { conv: { bot: true, title: "Atlas" } } } as never, "Worker")).toBe("Worker");
  });
});

// ---------------------------------------------------------------- drawn

type Listener = (v: unknown) => void;

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const one = <T extends Element = HTMLElement>(sel: string, within: ParentNode = root) => must(within.querySelector<T>(sel), sel);
const maybe = (sel: string, within: ParentNode = root) => within.querySelector(sel);
const all = (sel: string, within: ParentNode = root) => [...within.querySelectorAll(sel)];
const press = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const reviewOf = (within: ParentNode) => must(all("button", within).find((b) => b.textContent?.trim() === "Review to allow or deny"), "Review button");

describe("a step whose sub-agent is held on the person", () => {
  it("stepHeldOnPerson: a going delegate whose child waits on a request, a parallel step with a child that asks", () => {
    const runs = { child: child() };
    expect(stepHeldOnPerson(delegate(), runs, NOW)).toBe(true);
    // A child that works, a step that ended, or a child not loaded: not held.
    expect(stepHeldOnPerson(delegate(), { child: child({ status: "running", steps: [step("x", { status: "running", endedAt: undefined })] }) }, NOW)).toBe(false);
    expect(stepHeldOnPerson(delegate({ status: "ok" }), runs, NOW)).toBe(false);
    expect(stepHeldOnPerson(delegate(), {}, NOW)).toBe(false);
    expect(stepHeldOnPerson(delegate(), undefined, NOW)).toBe(false);
    // A request that expired holds nothing.
    expect(stepHeldOnPerson(delegate(), { child: child({ steps: [approval({ requestExpiresAt: NOW - 1 })] }) }, NOW)).toBe(false);
    const fan = (status: "running" | "waiting") => step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
      { id: "t1", subRunId: "child", task: "File a note", role: "worker", status, startedAt: NOW - 3000 },
    ] });
    expect(stepHeldOnPerson(fan("running"), runs, NOW)).toBe(true);
    // A child still queued for a slot is not asking anything.
    expect(stepHeldOnPerson(fan("waiting"), runs, NOW)).toBe(false);
  });

  it("the delegate's row has no spinner and waits; with the request card right under it, the word is said once, by the card", async () => {
    const { c } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child() } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const row = one('.steps button.step[data-step-id="d1"]');
    expect(row.classList.contains("waiting")).toBe(true);
    expect(row.hasAttribute("data-held")).toBe(true);
    expect(row.querySelector(".mini-spin")).toBeNull();
    // The card under the block heads itself "Worker needs your approval": the row keeps its dot, not a second word.
    expect(one(".child-ask-lead").textContent).toBe("Worker needs your approval");
    expect(row.querySelector(".step-held")).toBeNull();
    expect(row.querySelector(".run-clock")).toBeNull();
    // The head keeps the dot and the time; its word is read aloud, not drawn.
    const head = one(".sub-card .sub-head");
    expect(one(".sub-state", head).classList.contains("visually-hidden")).toBe(true);
    expect(head.textContent).toContain("Waiting for you");
    expect(one(".run-clock", head).textContent).not.toBe("");
    expect(head.querySelector(".mini-spin")).toBeNull();
  });

  it("a held row with no card under it (a trace, a list of its own) still says Waiting for you", async () => {
    const { c } = await setup();
    await act(() => c.set({ runs: { ...c.state.runs, parent: parent(), child: child() } }));
    await act(() => render(<StepRow step={delegate()} c={c} runId="parent" />, root));
    expect(one('button.step[data-step-id="d1"] .step-held').textContent).toBe("Waiting for you");
    expect(one(".sub-card .sub-state").classList.contains("visually-hidden")).toBe(false);
  });

  it("a delegate whose child works keeps its spinner and its time", async () => {
    atNow();
    const { c } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child({ status: "running", startedAt: NOW - 4000, steps: [step("x", { status: "running", endedAt: undefined })] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const row = one('.steps button.step[data-step-id="d1"]');
    expect(row.classList.contains("running")).toBe(true);
    expect(row.querySelector(".mini-spin")).not.toBeNull();
    expect(row.querySelector(".step-held")).toBeNull();
    // The row keeps no clock of its own: the sub-agent's head counts from the child's own start, as the Agents list counts it.
    expect(row.querySelector(".run-clock")).toBeNull();
    expect(one(".sub-card .sub-head .run-clock").textContent).toBe("4s");
  });

  it("a parallel step with a child that asks: no spinner on the row, and the child's face and word wait for you", async () => {
    const { c } = await setup();
    const fan = step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
      { id: "t1", subRunId: "child", task: "File a note", role: "worker", status: "running", startedAt: NOW - 3000 },
    ] });
    const p = going("parent", { steps: [fan], segments: [{ type: "step", stepId: "f1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child() } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const row = one('.steps button.step[data-step-id="f1"]');
    expect(row.querySelector(".mini-spin")).toBeNull();
    // Its card is right under the block: the row drops the word, the child keeps its face's dot and says it aloud only.
    expect(row.querySelector(".step-held")).toBeNull();
    expect(one(".fan-status").textContent).toBe("Waiting for you");
    expect(one(".fan-status").classList.contains("visually-hidden")).toBe(true);
    expect(one(".fan-head").querySelector(".mini-spin")).toBeNull();
  });
});

describe("a sub-agent's request in the full chat", () => {
  it("draws the child's card under its step, names who asks, says Waiting for you, and reviews the child's request", async () => {
    const { c, views } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child() } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const card = one(".child-ask");
    expect(card.getAttribute("data-child-run")).toBe("child");
    expect(card.getAttribute("aria-label")).toBe("Worker needs your approval");
    expect(one(".child-ask-lead", card).textContent).toBe("Worker needs your approval");
    // The same card as a run's own request, its badge naming the sub-agent, not "Agent · Agent".
    expect(one(".mini-approval-badge", card).textContent).toBe("Agent · Worker");
    // It sits right after the steps block holding the delegate step.
    expect(one(".steps").nextElementSibling).toBe(card);
    // The foot neither works ("Working…" with a spinner) nor repeats "Waiting for you": the card above is the status.
    expect(maybe(".run-working")).toBeNull();
    expect(maybe(".run-waiting")).toBeNull();
    // Review opens the child's own request (in the shell, its review dialog; here, Requests).
    await press(reviewOf(card));
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_child" } });
  });

  it("answers a sub-agent's question with the question card", async () => {
    const { c } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child({ steps: [question()] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    expect(one(".child-ask-lead").textContent).toBe("Worker has a question for you");
    expect(one(".child-ask .ask-card").textContent).toContain("Which folder should I use?");
  });

  it("shows nothing extra once the child moved on, and the foot works again", async () => {
    const { c } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child({ status: "running", steps: [step("x", { status: "running", endedAt: undefined })] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    expect(maybe(".child-ask")).toBeNull();
    expect(maybe(".run-waiting")).toBeNull();
    expect(one(".run-working").textContent).toContain("Working…");
  });

  it("names a sub-agent's state and time in the Agents list's words", async () => {
    atNow();
    const { c } = await setup();
    const p = parent();
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: child({ startedAt: NOW - 9000 }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const head = one(".sub-card .sub-head");
    expect(head.textContent).toContain("Waiting for you");
    expect(one(".run-clock", head).textContent).toBe("9s");
    expect(head.textContent).not.toMatch(/0:0\d/);
  });


  it("separates a parallel worker's current question from work and queued slots in the heading", async () => {
    const { c, mini, views } = await setup();
    const invoke = vi.spyOn(mini, "invoke");
    const load = vi.spyOn(c, "loadRun");
    const fan = step("f1", { action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
      { id: "first", subRunId: "child", task: "Identify the relevant Notes folder", status: "running", startedAt: NOW - 3000 },
      { id: "second", subRunId: "other", task: "Identify the relevant Notes folder", status: "running", startedAt: NOW - 3000 },
      { id: "queued", subRunId: "", task: "Check spelling", status: "waiting", startedAt: NOW - 3000 },
    ] });
    const p = parent({ steps: [fan], segments: [{ type: "step", stepId: fan.id }] });
    // Ordinary questions have a request ID once posted; their run records do not require an expiry field.
    const asking = child({ parentStepId: fan.id, steps: [question()] });
    const other = going("other", { parentRunId: p.id, parentStepId: fan.id });
    const show = (sibling: Run) => act(() => {
      c.set({ runs: { parent: p, child: asking, other: sibling } });
      render(<RunBody run={p} c={c} />, root);
    });
    const summary = (text: string) => {
      expect(one(".fan-card").getAttribute("aria-label")).toBe(`Parallel sub-agents: ${text}`);
      expect(one(".fan-top .num").textContent).toBe(text);
    };
    await show(other);
    summary("1 working · 1 waiting for your answer · 1 queued");
    expect(one(".child-ask .ask-card").textContent).toContain("Which folder should I use?");
    await show({ ...other, status: "done", endedAt: NOW });
    summary("1 waiting for your answer · 1 queued · 1 done");
    expect(one(".child-ask .ask-card").textContent).toContain("Which folder should I use?");
    expect(load).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(views).toEqual([]);
  });

  it.each(["wrong parent", "wrong step", "expired", "not posted", "stale parent", "missing record"] as const)(
    "does not infer a live parallel question when its evidence is %s", async fault => {
      const { c, mini, views } = await setup();
      const invoke = vi.spyOn(mini, "invoke");
      const load = vi.spyOn(c, "loadRun");
      const fan = step("f1", { action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
        { id: "first", subRunId: "child", task: "Identify the relevant Notes folder", status: "running", startedAt: NOW - 3000 },
      ] });
      const p = parent({ steps: [fan], segments: [{ type: "step", stepId: fan.id }],
        ...(fault === "stale parent" ? { resume: beat(NOW - 24 * 60 * 60 * 1000) } : {}),
      });
      const pending = question({
        ...(fault === "expired" ? { requestExpiresAt: NOW - 1000 } : {}),
        ...(fault === "not posted" ? { request: undefined } : {}),
      });
      const asking = child({ parentRunId: fault === "wrong parent" ? "not-this-run" : p.id,
        parentStepId: fault === "wrong step" ? "not-this-step" : fan.id, steps: [pending],
      });
      await act(() => {
        c.set({ runs: { parent: p, ...(fault === "missing record" ? {} : { child: asking }) } });
        render(<RunBody run={p} c={c} />, root);
      });
      expect(one(".fan-card").getAttribute("aria-label")).toBe("Parallel sub-agents: 1 unconfirmed");
      expect(one(".fan-top .num").textContent).toBe("1 unconfirmed");
      // Missing sub-agent cards retain only their pre-existing attempt to load a run; the heading introduces none.
      expect(load).toHaveBeenCalledTimes(fault === "missing record" ? 1 : 0);
      expect(invoke).not.toHaveBeenCalled();
      expect(views).toEqual([]);
    },
  );

  it("a fan-out child says Working, not Running, and Queued before it begins", async () => {
    const { c } = await setup();
    const fan = step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "running", endedAt: undefined, children: [
      { id: "t1", subRunId: "k1", task: "Look up A", status: "running", startedAt: NOW - 65_000 },
      { id: "t2", subRunId: "k2", task: "Look up B", status: "waiting", startedAt: NOW - 1000 },
      { id: "t3", subRunId: "k3", task: "Look up C", status: "done", startedAt: NOW - 5000, endedAt: NOW - 4600, summary: "Status: finished. **C** is fine." },
    ] });
    const p = going("parent", { steps: [fan], segments: [{ type: "step", stepId: "f1" }] });
    const k = (id: string, o: Partial<Run> = {}) => run(id, { parentRunId: "parent", ...o });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, k1: k("k1", { status: "running", endedAt: undefined }), k2: k("k2", { status: "waiting", endedAt: undefined }), k3: k("k3") } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const words = all(".fan-status").map((x) => x.textContent);
    expect(words).toEqual(["Working", "Queued", "Done"]);
    const metas = all(".fan-meta").map((x) => x.querySelector(".run-clock")?.textContent ?? "");
    expect(metas[0]).toMatch(/^1m 0\ds$/);
    // A queued child shows no time; one that ended inside a second took "under 1s".
    expect(metas[1]).toBe("");
    expect(metas[2]).toBe("under 1s");
    expect(one(".fan-child.done .fan-report").textContent).toBe("C is fine.");
  });
});

// The side panel
const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: NOW - 10_000 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: NOW - 9000 });
const history: ModelMessage[] = [{ role: "user", content: "Ask a helper" }];
const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Reminders", createdAt: 1, updatedAt: 5, items: [user("m1", "Ask a helper to file a reminder for me."), runItem("i1", "parent")], history, lastRunId: "parent", lastStatus: "running", ...o });

describe("a sub-agent's request in the side panel", () => {
  it("is the handoff card: the agent needs you, the sub-agent named, the child's card, and Waiting for you", async () => {
    const { c, views } = await setup();
    await c.store.saveRun(parent());
    await c.store.saveRun(child());
    await c.store.saveConversation(chat(), { raw: true });
    await act(async () => { c.set({ convs: await c.store.listConversations() }); await c.open("conv_1"); });
    await act(async () => { await c.loadRun("child"); });
    await act(() => render(<Panel c={c} />, root));
    const card = one(".pn-handoff");
    expect(card.getAttribute("data-child-run")).toBe("child");
    expect(one("h3", card).textContent).toBe("The agent needs you");
    expect(one(".pn-handoff-s", card).textContent).toBe("Worker needs your approval before it can go on. The task is paused until you answer.");
    expect(one(".mini-approval-badge", card).textContent).toBe("Agent · Worker");
    expect(one(".pn-act-t").textContent).toBe("Waiting for you");
    expect(one(".pn-act").hasAttribute("data-waiting")).toBe(true);
    await press(reviewOf(card));
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_child" } });
  });
});

describe("the lead line before a sub-agent's handoff card in the side panel", () => {
  it("shows what the run wrote before it handed the work off, between Waiting for you and the card", async () => {
    const { c } = await setup();
    const p = parent({ segments: [{ type: "text", text: "A helper will file it." }, { type: "step", stepId: "d1" }] });
    await c.store.saveRun(p);
    await c.store.saveRun(child());
    await c.store.saveConversation(chat(), { raw: true });
    await act(async () => { c.set({ convs: await c.store.listConversations() }); await c.open("conv_1"); });
    await act(async () => { await c.loadRun("child"); });
    await act(() => render(<Panel c={c} />, root));
    const block = one(".pn-run");
    const order = [...block.children].map((el) => (el.classList.contains("pn-reply") ? `reply:${el.textContent}` : el.className.split(" ")[0]));
    expect(order).toEqual(["pn-act", "reply:A helper will file it.", "pn-handoff"]);
    expect(one(".pn-act-t").textContent).toBe("Waiting for you");
    // Said once: the run is not writing, so no live copy of the same words streams beside it.
    expect(all(".pn-reply").map((x) => x.textContent)).toEqual(["A helper will file it."]);
    expect(all(".pn-reply[data-live]")).toHaveLength(0);
  });
});

describe("a sub-agent's row and its card, and the run's own request", () => {
  it("reads the row as the task alone, with the report as one muted line in the card once it is done", async () => {
    const { c } = await setup();
    const d = delegate({ status: "ok", endedAt: NOW - 1000, summary: "1 step · **Filed** the note call the plumber." });
    const p = run("parent", { steps: [d], segments: [{ type: "step", stepId: "d1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: run("child", { parentRunId: "parent", steps: [step("x")] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const toggle = one<HTMLButtonElement>(".steps-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") await press(toggle);
    expect(one('button.step[data-step-id="d1"] .t').textContent).toBe("File exactly one note");
    expect(one('button.step[data-step-id="d1"]').textContent).not.toContain("1 step");
    const said = one(".sub-card .sub-said");
    expect(said.textContent).toBe("Filed the note call the plumber.");
    expect(said.previousElementSibling?.classList.contains("sub-head")).toBe(true);
  });

  it("reads the whole report when the step keeps it, and marks the engine's 80-character cut of the summary otherwise", async () => {
    const { c } = await setup();
    const report = "Status: finished.\n\nOne duplicate: **Release checklist** and **Release checklist (copy)** have the same first line.";
    // The engine's summary keeps 80 characters of the report, cut mid-word and unmarked.
    const cut = "1 step · One duplicate: **Release checklist** and **Release checklist (copy)** have the s";
    const kept = delegate({ status: "ok", endedAt: NOW - 1000, summary: cut, output: { report } });
    const p = run("parent", { steps: [kept], segments: [{ type: "step", stepId: "d1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: run("child", { parentRunId: "parent", steps: [step("x")] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const toggle = one<HTMLButtonElement>(".steps-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") await press(toggle);
    // One line the stylesheet ends with an ellipsis at the column's edge, not the engine's cut.
    expect(one(".sub-card .sub-said").textContent).toBe("One duplicate: Release checklist and Release checklist (copy) have the same first line.");
    // An older step without the report: the cut is marked on a whole word, never "… have the s".
    const old = { ...kept, output: undefined };
    await act(() => render(<RunBody run={{ ...p, steps: [old] }} c={c} />, root));
    const t2 = one<HTMLButtonElement>(".steps-toggle");
    if (t2.getAttribute("aria-expanded") !== "true") await press(t2);
    expect(one(".sub-card .sub-said").textContent).toBe("One duplicate: Release checklist and Release checklist (copy) have the…");
  });

  it("marks a parallel child's report the engine cut at 200 characters, and leaves a shorter one as it is", async () => {
    const { c } = await setup();
    const long = `${"word ".repeat(39)}cutof`;
    expect(long).toHaveLength(200);
    const fan = step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", children: [
      { id: "t1", subRunId: "sub_t1", task: "Look", role: "explore", status: "done", summary: long, startedAt: NOW - 3000, endedAt: NOW - 1000 },
      { id: "t2", subRunId: "sub_t2", task: "Look again", role: "explore", status: "done", summary: "All fine", startedAt: NOW - 3000, endedAt: NOW - 1000 },
    ] });
    const p = run("parent", { steps: [fan], segments: [{ type: "step", stepId: "f1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const toggle = one<HTMLButtonElement>(".steps-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") await press(toggle);
    expect(all(".fan-report").map((el) => el.textContent)).toEqual([`${"word ".repeat(38)}word…`, "All fine"]);
  });

  it("gives the run's own request the same one-line lead a sub-agent's has", async () => {
    const { c } = await setup();
    const own = approval({ id: "ow", request: "req_own" });
    const p = going("parent", { status: "waiting", steps: [own], segments: [{ type: "step", stepId: "ow" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const card = one(".own-ask");
    expect(card.getAttribute("aria-label")).toBe("The agent needs your approval");
    expect(one(".child-ask-lead", card).textContent).toBe("The agent needs your approval");
    expect(maybe(".child-ask")).toBeNull();
    // The card stands for its step: no "Wants to: Create a note" row above it, and a block of nothing has no head.
    expect(maybe('button.step[data-step-id="ow"]')).toBeNull();
    expect(maybe(".steps")).toBeNull();
    expect(root.textContent).not.toContain("Wants to:");
    expect(maybe(".run-waiting")).toBeNull();
  });

  it("hides the run's own held step from its block's steps and groups alike, and keeps the rest", async () => {
    const { c } = await setup();
    const list = step("l1", { action: "notes.list.v1", title: "List notes" });
    const own = approval({ id: "ow", request: "req_own" });
    const p = going("parent", { status: "waiting", steps: [list, own], segments: [{ type: "step", stepId: "l1" }, { type: "step", stepId: "ow" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    expect(one(".steps-sum").textContent).toBe("1 search");
    expect(one('button.step[data-step-id="l1"]').textContent).toContain("List notes");
    expect(maybe('button.step[data-step-id="ow"]')).toBeNull();
    expect(one(".steps").nextElementSibling?.classList.contains("own-ask")).toBe(true);
    // Answered, the step is back in its block (and the card is gone).
    const done = { ...p, status: "running" as const, steps: [list, { ...own, status: "running" as const }] };
    await act(() => c.set({ runs: { ...c.state.runs, parent: done } }));
    await act(() => render(<RunBody run={done} c={c} />, root));
    expect(maybe('button.step[data-step-id="ow"]')).not.toBeNull();
    expect(maybe(".own-ask")).toBeNull();
  });

  it("leaves the engine's note about a read-only sub-agent out of its report line", async () => {
    expect(READ_ONLY_NOTE).toBe(READ_ONLY_CHILD);
    const { c } = await setup();
    const report = `Status: finished.\n${READ_ONLY_CHILD}\n\nThere are three notes. Two are open.`;
    const d = delegate({ status: "ok", endedAt: NOW - 1000, subRole: "explore", output: { report }, summary: "1 step · There are three notes. Two are open." });
    const p = run("parent", { steps: [d], segments: [{ type: "step", stepId: "d1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: run("child", { parentRunId: "parent", steps: [step("x")] }) } }));
    await act(() => render(<RunBody run={p} c={c} />, root));
    const toggle = one<HTMLButtonElement>(".steps-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") await press(toggle);
    expect(one(".sub-card .sub-said").textContent).toBe("There are three notes. Two are open.");
  });
});

describe("what the person answered, as a line", () => {
  it("names the answer to a question, from the step's summary", () => {
    expect(answeredLine(question({ status: "ok", summary: "Work" }))).toBe("You answered: Work");
    expect(answeredLine(question({ status: "ok", summary: "1. Which folder?:\n  Work" }))).toBe("You answered: 1. Which folder?: Work");
    expect(answeredLine(question({ status: "denied", error: "You cancelled the question." }))).toBe("You cancelled: Which folder should I use?");
    // A hand-off (sign in, then Done) has nothing picked or written.
    expect(answeredLine(question({ status: "ok", summary: "Done", ask: { prompt: "Sign in to the shop", waitFor: { kind: "sign-in" } } }))).toBe("You marked it done");
  });

  it("names an allowed or declined request by its title, and says it was the person only when the record does", () => {
    expect(answeredLine(approval({ status: "ok", title: "Create a note · Notes", resolvedBy: "person" }))).toBe("You allowed: Create a note");
    expect(answeredLine(approval({ status: "running", resolvedBy: "person" }))).toBe("You allowed: Create a note");
    expect(answeredLine(approval({ status: "denied", error: "The person denied it.", resolvedBy: "person" }))).toBe("You declined: Create a note");
    expect(answeredLine(approval({ status: "denied", error: "The person denied it: not now", resolvedBy: "person" }))).toBe("You declined: Create a note");
  });

  it("names an organization admin when one decided", () => {
    expect(answeredLine(approval({ status: "ok", resolvedBy: "admin" }))).toBe("An admin allowed: Create a note");
    expect(answeredLine(approval({ status: "denied", error: "The person denied it.", resolvedBy: "admin" }))).toBe("An admin declined: Create a note");
  });

  it("names nobody as the decider when the record does not say who decided (steps recorded before it did)", () => {
    expect(answeredLine(approval({ status: "ok", title: "Create a note · Notes" }))).toBe("Approved: Create a note");
    expect(answeredLine(approval({ status: "running" }))).toBe("Approved: Create a note");
    expect(answeredLine(approval({ status: "denied", error: "The person denied it." }))).toBe("Request declined: Create a note");
    expect(answeredLine(approval({ status: "denied", error: "The person denied it: not now" }))).toBe("Request declined: Create a note");
  });

  it("says nothing it cannot read from the record", () => {
    expect(answeredLine(approval())).toBeUndefined();
    expect(answeredLine(question())).toBeUndefined();
    expect(answeredLine(approval({ status: "denied", error: "The request expired before anyone answered." }))).toMatch(/^No answer in time, so not done: /);
    expect(answeredLine(approval({ status: "error", error: "Failed" }))).toBeUndefined();
    expect(answeredLine(approval({ status: "stopped" }))).toBeUndefined();
    expect(answeredLine(question({ status: "error", error: "Nobody answered in time." }))).toMatch(/^No answer in time: /);
    // A step that never asked: no request on it.
    expect(answeredLine(step("x", { status: "ok" }))).toBeUndefined();
    expect(answeredLine(step("x", { status: "denied", error: "Not allowed by a rule." }))).toBeUndefined();
    expect(answeredLine(step("m", { kind: "model", status: "ok", request: "r" }))).toBeUndefined();
  });

  it("leaves out of a list the step a card is showing for", () => {
    const held = child();
    const steps = [step("a"), approval()];
    expect(withoutHeldStep(steps, { ...held, steps }, NOW).map((x) => x.id)).toEqual(["a"]);
    expect(withoutHeldStep(steps, run("done", { steps }), NOW).map((x) => x.id)).toEqual(["a", "cw"]);
    expect(withoutHeldStep(steps, undefined, NOW).map((x) => x.id)).toEqual(["a", "cw"]);
  });
});
