// @vitest-environment happy-dom
// Round two hundred and sixty: a sub-agent's progress line (core/subagents.ts `childProgressLine`: its last tool step's title
// and line, cut at 120 characters with no mark) and Replay's step lines (core/replay-world.ts `WorldStep`, titled by a step's
// title up to its first " · ") can hold a card or routing number the engine cut in two, whose first digits are no longer a
// number the shared rule finds. Where numbers are masked, those digits are hidden and the line closed with "…": the Agents
// list's row and a sub-agent opened in place, a parallel child's card and a crew member's line, and Replay's world view (its
// heading, its step buttons, Scrub the steps and the rewind's heading). The runs, the steps and what the engine stored are
// unchanged; a date or an order number cut the same way stays as written where the run says no number was cut.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorldAt, WorldStep } from "../src/core/replay-world";
import { childProgressLine } from "../src/core/subagents";
import type { Conversation, FanoutChild, Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { NumbersMasked, PROGRESS_CHARS, agentMasked, childMasked, progressCut, progressMasked, progressWhole, shownMasked, worldTitleMasked } from "../src/ui/numbersShown";
import { StepRow, StepsBlock } from "../src/ui/parts";
import { ReplayWorld } from "../src/ui/ReplayWorld";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every first part of a number the engine's cut left, none of which may be shown where numbers are masked. */
const CUT = ["4242 4242", "4242.4242", "02100002"];
function everything(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "aria-valuetext"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
}
const noneShown = (el: ParentNode, what: string) => {
  const all = everything(el);
  for (const part of CUT) expect(all, `${what}: ${part}`).not.toContain(part);
};

const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "browser.fill.v1", ...o } as Step);

const FORM = "Fill the payment form on the ferry booking site for the two of us on Saturday morning";
const CARD = "Typed the company card 4242 4242 4242 4242 into the card field";
const DOTTED = "Typed the company card 4242.4242.4242.4242 into the card field";
const ROUTING = "Wired the deposit for the cabin to the bank account at routing 021000021 today";
const ORDER = "Booked it as order 2026-12-10-4471-2209-5531 for the ferry and saved the receipt";
const WHOLE = "Typed card 4242 4242 4242 4242";

/** A sub-agent's run whose last tool step is titled `title` and says `summary`, as the engine reads it for the line. */
const subRun = (id: string, summary: string, title = FORM): Run => run(id, { status: "running", endedAt: undefined, steps: [tool("a1", { title: "Open the site" }), tool("a2", { title, summary })] });

describe("the engine's progress line", () => {
  it("is what progressWhole writes, cut at 120 characters, and that cut leaves digits the shared rule cannot find", () => {
    for (const said of [CARD, DOTTED, ROUTING, ORDER, WHOLE]) {
      const r = subRun("s", said);
      expect(childProgressLine(r)).toBe(must(progressWhole(r)).slice(0, PROGRESS_CHARS));
    }
    expect(progressWhole(run("s"))).toBeUndefined();
    expect(childProgressLine(run("s"))).toBe("Getting started");
    const line = childProgressLine(subRun("s", CARD));
    expect(line).toMatch(/card 4242 4242$/);
    expect(shownMasked(line)).toBe(line);
  });
});

describe("progressCut and progressMasked", () => {
  it("hide the digits a cut card or routing number left, read against the sub-agent's run, and close the line", () => {
    const card = subRun("s", CARD);
    expect(progressMasked(childProgressLine(card), card)).toBe(`${FORM} · Typed the company card •••• ••••…`);
    const dotted = subRun("s", DOTTED);
    expect(progressMasked(childProgressLine(dotted), dotted)).toBe(`${FORM} · Typed the company card ••••.••••…`);
    const routing = subRun("s", ROUTING, "Pay the cabin deposit by bank wire for the trip");
    const line = childProgressLine(routing);
    expect(line).toMatch(/routing 0210000$/);
    expect(progressMasked(line, routing)).toBe("Pay the cabin deposit by bank wire for the trip · Wired the deposit for the cabin to the bank account at routing •••••••…");
  });

  it("leave a date or an order number the run shows was not a card, a line not cut and a number left whole as before", () => {
    const order = subRun("s", ORDER);
    const line = childProgressLine(order);
    expect(line.length).toBe(PROGRESS_CHARS);
    expect(progressCut(line, order)).toBeUndefined();
    expect(progressMasked(line, order)).toBe(line);
    const short = subRun("s", "Typed the date 2026-12-10", "Fill the form");
    expect(progressMasked(childProgressLine(short), short)).toBe("Fill the form · Typed the date 2026-12-10");
    const whole = subRun("s", WHOLE, "Fill the form");
    expect(progressMasked(childProgressLine(whole), whole)).toBe("Fill the form · Typed card •••• 4242");
    expect(progressCut("Fill the form", whole)).toBeUndefined();
  });

  it("take a line as long as the cut as cut where the run is not loaded or has moved on", () => {
    const line = childProgressLine(subRun("s", CARD));
    expect(progressMasked(line)).toBe(`${FORM} · Typed the company card •••• ••••…`);
    const movedOn = run("s", { steps: [tool("b1", { title: "Read the receipt", summary: "Saved it" })] });
    expect(progressMasked(line, movedOn)).toBe(`${FORM} · Typed the company card •••• ••••…`);
    // Shorter than the cut, it was not cut; a run of digits glued to a letter is no number the rule finds.
    expect(progressMasked("Fill the form · Typed 4242 4242")).toBe("Fill the form · Typed 4242 4242");
    const glued = `${"x".repeat(PROGRESS_CHARS - 6)} v1.2.3`;
    expect(progressCut(glued)).toBeUndefined();
    expect(progressCut("y".repeat(PROGRESS_CHARS))).toBeUndefined();
  });

  it("never change the line or the run", () => {
    const r = subRun("s", CARD);
    const kept = structuredClone(r);
    const line = childProgressLine(r);
    progressMasked(line, r);
    expect(r).toEqual(kept);
    expect(childProgressLine(r)).toBe(line);
  });
});

describe("childMasked and agentMasked", () => {
  it("hide a parallel child's cut last action, read against its run; the child is unchanged", () => {
    const sub = subRun("sub_1", CARD);
    const child: FanoutChild = { id: "k1", subRunId: "sub_1", task: "Pay the ferry", status: "running", lastAction: childProgressLine(sub), startedAt: 1000 };
    const kept = structuredClone(child);
    expect(childMasked(child, sub).lastAction).toBe(`${FORM} · Typed the company card •••• ••••…`);
    expect(childMasked(child).lastAction).toBe(`${FORM} · Typed the company card •••• ••••…`);
    expect(child).toEqual(kept);
  });

  it("hide a going piece's cut line before it is made plain, and mask the rest as before", () => {
    const sub = subRun("sub_1", CARD, FORM.replace("payment", "`payment`"));
    const live = childProgressLine(sub);
    expect(live).toMatch(/card 4242 42$/);
    const node = { id: "a", name: "Explore", task: "Pay card 4242 4242 4242 4242", preview: "as listed", live, children: [] };
    const shown = agentMasked(node, sub);
    expect(shown.preview).toBe(`${FORM} · Typed the company card •••• ••…`);
    expect(shown.task).toBe("Pay card •••• 4242");
    expect(node.preview).toBe("as listed");
    // A piece with no live line, or one with no number cut, is masked as before.
    expect(agentMasked({ task: "t", preview: "Paid card 4242 4242 4242 4242" }).preview).toBe("Paid card •••• 4242");
    expect(agentMasked({ task: "t", preview: "Fill the form", live: "Fill the form" }, sub).preview).toBe("Fill the form");
  });
});

// ---------------------------------------------------------------- where a person sees it

function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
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
    activity: { list: async (): Promise<unknown[]> => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const all = (sel: string, within: ParentNode = root) => [...within.querySelectorAll<HTMLElement>(sel)];

describe("the Agents list", () => {
  /** A running chat whose run started a sub-agent at work, whose line the engine cut through a card number. */
  async function setup() {
    const c = new Controller(stub() as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const conv = must(c.state.conv, "chat").id;
    const sub = subRun("sub_pay", CARD);
    const r1 = run("r1", {
      conversationId: conv, status: "running", endedAt: undefined, startedAt: Date.now() - 60_000, resume: { heartbeatAt: Date.now() } as Run["resume"],
      steps: [tool("st_pay", { title: "Sub-agent · Pay the ferry", status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub_pay", subRole: "explore", input: { task: "Pay the ferry" }, summary: childProgressLine(sub) } as Partial<Step>)],
    });
    await c.store.saveRun(r1);
    await c.store.saveRun({ ...sub, conversationId: "sub_conv", parentRunId: "r1", parentStepId: "st_pay", rootConversationId: conv });
    await act(async () => { await c.loadRun("r1"); await c.loadRun("sub_pay"); c.set({ conv: { ...must(c.state.conv), lastRunId: "r1" } }); });
    return { c, r1: structuredClone(r1) };
  }
  async function list(c: Controller, masked: boolean) {
    const Host = () => {
      const s = useCtl(c);
      return <NumbersMasked.Provider value={masked}><AgentsPanel c={c} s={s} run={s.runs.r1} /></NumbersMasked.Provider>;
    };
    await act(() => render(<Host />, root));
    await settle();
  }

  it("shows a going sub-agent's cut line with no digits of the number, and leaves the run unchanged", async () => {
    const { c, r1 } = await setup();
    await list(c, true);
    expect(all(".ag-agent-l2").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
    noneShown(root, "the list");
    expect(c.state.runs.r1?.steps).toEqual(r1.steps);
  });

  it("shows it as written where numbers are not masked", async () => {
    const { c } = await setup();
    await list(c, false);
    expect(all(".ag-agent-l2").map((el) => el.textContent)).toEqual([childProgressLine(subRun("s", CARD))]);
  });
});

describe("a parallel child's card and a crew member's line", () => {
  const sub = subRun("sub_k1", CARD);
  const kids = (): FanoutChild[] => [{ id: "k1", subRunId: "sub_k1", task: "Pay the ferry", status: "running", lastAction: childProgressLine(sub), startedAt: 1000 }];
  const fan = (o: Partial<Step> = {}): Step => ({
    id: "f1", kind: "tool", action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 1 task",
    status: "running", startedAt: 1000, children: kids(), input: { tasks: ["Pay the ferry"] }, ...o,
  });
  const lead = (step: Step) => run("r1", { status: "running", endedAt: undefined, steps: [step], segments: [{ type: "step", stepId: step.id }] });

  it("hide the cut digits in the thread's child card; the step is unchanged", async () => {
    const step = fan();
    const c = { state: { runs: { sub_k1: sub } }, mini: { ui: { openView() {} }, settings: {} } } as never;
    await act(() => render(<StepsBlock steps={[step]} run={lead(step)} c={c} />, root));
    expect(all(".fan-report").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
    noneShown(root, "the child card");
    expect(step).toEqual(fan());
  });

  it("hide them on a crew member's line (Labs: Crew)", async () => {
    const c = new Controller({ ...stub(), settings: { labsCrew: true } } as never, init);
    controllers.push(c);
    await c.load();
    const step = fan();
    c.set({ runs: { r1: lead(step), sub_k1: sub } });
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, root));
    expect(all(".crew-mline").map((el) => el.textContent)).toEqual([`${FORM} · Typed the company card •••• ••••…`]);
    noneShown(must(root.querySelector(".crew"), "crew"), "the crew");
    expect(step).toEqual(fan());
  });
});

// ---------------------------------------------------------------- Replay

/** The agent's question as the engine titles it (core/loop.ts: "Asked you: " and the prompt cut at eighty characters). */
const asked = (prompt: string) => `Asked you: ${prompt.length > 80 ? `${prompt.slice(0, 79)}…` : prompt}`;
const PROMPT = "Should I pay for the ferry on Saturday morning with the company card 4242 4242 4242 4242 or wait?";
const PARALLEL = "Book the ferry for the two of us on Saturday, paying by card 4242 4242 4242 4242 and send me the receipt";

describe("worldTitleMasked", () => {
  const askStep = tool("q1", { action: "agent.ask.v1", virtual: "ask", title: asked(PROMPT), ask: { prompt: PROMPT } } as Partial<Step>);
  const childStep = tool("c1", { action: "agent.delegate.v1", virtual: "delegate", title: PARALLEL.slice(0, 70), input: { task: PARALLEL } } as Partial<Step>);
  const runs = { r1: run("r1", { steps: [askStep, childStep, tool("p1", { title: "Pay card 4242 4242 4242 4242" })] }) };
  const ws = (stepId: string, title: string) => ({ runId: "r1", stepId, title });

  it("hides the digits the engine's cut left in a question or a sub-agent's task, read against the step its run keeps", () => {
    expect(asked(PROMPT)).toMatch(/card 4242 4242 …$/);
    expect(worldTitleMasked(ws("q1", asked(PROMPT)), runs)).toBe("Asked you: Should I pay for the ferry on Saturday morning with the company card •••• ••••…");
    expect(worldTitleMasked(ws("c1", PARALLEL.slice(0, 70)), runs)).toBe("Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
  });

  it("masks any other title as before, and a step whose run is not loaded", () => {
    expect(worldTitleMasked(ws("p1", "Pay card 4242 4242 4242 4242"), runs)).toBe("Pay card •••• 4242");
    expect(worldTitleMasked(ws("q1", "Sub-agent"), runs)).toBe("Sub-agent");
    expect(worldTitleMasked({ runId: "gone", stepId: "q1", title: "Pay card 4242 4242 4242 4242" }, runs)).toBe("Pay card •••• 4242");
    expect(worldTitleMasked(ws("q1", asked(PROMPT)), undefined)).toBe(shownMasked(asked(PROMPT)));
    expect(worldTitleMasked(ws("q1", asked(PROMPT)), { r1: { steps: "none" } })).toBe(shownMasked(asked(PROMPT)));
  });
});

describe("Replay's world view", () => {
  it("names a step whose title the engine cut through a card number with none of its digits, and the step is unchanged", async () => {
    const askStep = tool("q1", { action: "agent.ask.v1", virtual: "ask", title: asked(PROMPT), ask: { prompt: PROMPT } } as Partial<Step>);
    const runs = { r1: run("r1", { steps: [askStep] }) };
    const step = { id: "r1:q1", runId: "r1", stepId: "q1", turn: 1, title: asked(PROMPT), status: "ok", files: ["notes/ferry.md"], outside: false, simulated: false, app: "agent", undo: "back" } as WorldStep;
    const world: WorldAt = { turn: 1, total: 1, step, steps: [step], laterInTurn: [], files: [], apps: [], readOnly: [] };
    const before = structuredClone(world);
    const checked: string[] = [];
    const c = {
      replayWorld: async () => world,
      replayToStepCheck: async (_conv: Conversation, id: string) => { checked.push(id); return { ok: false, reason: "Nothing after this step changed a file." }; },
      replayToStep: async () => ({ ok: false, reason: "no" }), replayUndoToStep: async () => ({}),
    };
    const conv = { id: "conv_1", items: [], checkpoints: [] } as unknown as Conversation;
    await act(() => render(<ReplayWorld c={c as never} conv={conv} runs={runs} turn={1} allSteps={[step]} />, root));
    await settle();
    const shown = "Asked you: Should I pay for the ferry on Saturday morning with the company card •••• ••••…";
    expect(must(root.querySelector("#ag-replay-world-h")).textContent).toBe(`The world after “${shown}” in turn 1`);
    expect(all(".ag-replay-world-step").map((b) => b.textContent)).toEqual([`1${shown} · changed notes/ferry.md`]);
    // Scrub the steps clips a title for its slider; it clips the masked one (checked with the rest below).
    expect(must(root.querySelector('.ag-replay-steps-scrub [role="slider"]')).getAttribute("aria-valuetext")).toMatch(/^Step 1 of 1, turn 1: “Asked you: /);
    await act(async () => { must(all("button").find((b) => b.textContent === "Rewind files to here…"), "Rewind files to here").click(); await Promise.resolve(); });
    await settle();
    expect(checked).toEqual(["r1:q1"]);
    expect(must(root.querySelector("#ag-replay-tostep-h")).textContent).toBe(`Rewind files to right after “${shown}”`);
    noneShown(root, "Replay");
    expect(world).toEqual(before);
    expect(runs.r1.steps[0]).toEqual(askStep);
  });
});
