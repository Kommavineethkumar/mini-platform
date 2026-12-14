// @vitest-environment happy-dom
// Round two hundred and sixty-three: the crew lead's own summary under the crew (Labs: Crew) is shown with a card or
// routing number masked, and a number the lead is still writing hidden until it is whole; and a parallel step's own line
// ("1 of 2 done · t1: …", core/loop.ts, cut at 120 characters with no mark), which reaches a person inside the progress line
// of a sub-agent that runs it (the Agents list's row, a parallel child's card, a crew member's line), is read whole through
// the runs the view holds, so a card or routing number that cut ran through no longer leaves its first digits. Copy
// summary, the runs, the steps and what the engine stored are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { childProgressLine } from "../src/core/subagents";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { plainLine } from "../src/ui/agents/family";
import { NumbersMasked, PROGRESS_CHARS, agentMasked, parallelCut, progressWhole, shownMasked, summaryMasked } from "../src/ui/numbersShown";
import { StepRow } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every first part of a number a cut may leave, none of which may be shown where numbers are masked. */
const CUT = ["4242 4242", "4242.4242", "02100002", "4242 4"];
function everything(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label"]) {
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
  id, conversationId: "conv_1", title: id, prompt: id, status: "running", startedAt: 1000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "browser.fill.v1", ...o } as Step);

/** A run at work whose last tool step is titled `title` and says `summary`. */
const leaf = (id: string, summary: string, title = "Fill the payment form"): Run => run(id, { steps: [tool("a1", { title: "Open the site" }), tool("a2", { title, summary })] });

/**
 * A parallel step at work, its line written as the engine writes it while a child moves (core/loop.ts `onProgress`:
 * `${done} of ${total} done · ${child.id}: ${child.lastAction}`, cut at 120 characters).
 */
function parallel(kids: FanoutChild[], moved: string): Step {
  const k = must(kids.find((x) => x.id === moved));
  return tool("p1", {
    title: `Parallel sub-agents · ${kids.length} tasks`, action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", status: "running", endedAt: undefined,
    children: kids, summary: `${kids.filter((x) => x.endedAt).length} of ${kids.length} done · ${k.id}: ${k.lastAction}`.slice(0, 120),
  });
}

const BEFORE = "Opened the booking page. ".repeat(6) + "Chose two seats, then typed the company card number";
/**
 * What the leaf sub-agent's last step says: `number` placed so it starts at character `at` of its progress line
 * ("Fill the payment form · " and this), and words after it.
 */
const saying = (number: string, at: number) => `${BEFORE.slice(-(at - 25))} ${number} into the card field and pressed Next`;
/** `line` with every digit after "card number " hidden and closed with "…", as a cut through the number shows it. */
const hiddenAfter = (line: string) => {
  const at = line.lastIndexOf("number ") + "number ".length;
  return `${line.slice(0, at)}${line.slice(at).replace(/\d/g, "•")}…`;
};
/** The parallel line's cut falls at character 102 of the child's last action, and that last action's own cut at 120. */
const STEP_CUT = 102;

/** A sub-agent ("mid") that split its work in two; its child t1 ("leaf") is filling a form and says `said`. */
function nested(said: string) {
  const g = leaf("leaf", said);
  const kids: FanoutChild[] = [
    { id: "t1", subRunId: "leaf", task: "Fill the payment form", status: "running", lastAction: childProgressLine(g), startedAt: 1000 },
    { id: "t2", subRunId: "", task: "Find the timetable", status: "waiting", startedAt: 1000 },
  ];
  const step = parallel(kids, "t1");
  const mid = run("mid", { steps: [tool("m1", { title: "Read the plan" }), step] });
  return { g, step, mid, runs: { leaf: g, mid } as Record<string, Run> };
}

describe("summaryMasked", () => {
  it("masks each card or routing number in the lead's summary, and while it is written hides a number not yet whole", () => {
    const said = "Paid **card 4242 4242 4242 4242** and wired routing 021000021.";
    expect(summaryMasked(said)).toBe("Paid **card •••• 4242** and wired routing •••••• 021.");
    expect(summaryMasked("Paid card 4242 4242 42", true)).toBe("Paid card •••• •••• ••");
    expect(summaryMasked("Paid card 4242 4242 42")).toBe("Paid card 4242 4242 42");
    expect(summaryMasked("Booked on 2026-12-10, order 1234 today.")).toBe("Booked on 2026-12-10, order 1234 today.");
    expect(summaryMasked("Booked on 2026-12-10, order 1234 today.", true)).toBe("Booked on 2026-12-10, order 1234 today.");
    const kept = "Card 4242 4242 4242 4242";
    summaryMasked(kept, true);
    expect(kept).toBe("Card 4242 4242 4242 4242");
  });
});

describe("parallelCut: a parallel step's own line", () => {
  it("hides what its cut left of a card number, read against the child's last action", () => {
    const { step } = nested(saying("4242 4242 4242 4242", 96));
    const said = must(step.summary);
    expect(said.length).toBe(PROGRESS_CHARS);
    expect(said).toMatch(/card number 4242 4\d*$/);
    expect(shownMasked(said)).toBe(said);
    expect(parallelCut(step)).toBe(hiddenAfter(said));
  });

  it("hides one cut by the child's last action too, read through the child's run or taken as cut without it", () => {
    const number = "4242 - 4242 - 4242 - 4242";
    const { step, runs } = nested(saying(number, 98));
    const said = must(step.summary);
    expect(said).toMatch(/card number 4242[ -]*$/);
    expect(must(step.children?.[0]?.lastAction)).toMatch(/4242 - 4242 - 4242 - 4?$/);
    expect(parallelCut(step, runs)).toBe(hiddenAfter(said).replace(/[ -]+…$/, "…"));
    expect(parallelCut(step)).toBe(hiddenAfter(said).replace(/[ -]+…$/, "…"));
  });

  it("leaves an order number the child's run shows was no card as written, a line not cut and a step with no line", () => {
    const { step, runs } = nested(saying("2026-12-10-4471-2209-5531-7781", 98));
    expect(must(step.summary)).toMatch(/number 2026[-\d]*$/);
    expect(parallelCut(step, runs)).toBeUndefined();
    // Without the child's run, a number running into the child's own cut is taken as cut.
    expect(parallelCut(step)).toBe(hiddenAfter(must(step.summary)));
    const g = leaf("leaf", "Typed card 4242 4242 4242 4242", "Fill");
    const short = parallel([{ id: "t1", subRunId: "leaf", task: "Fill", status: "running", lastAction: childProgressLine(g), startedAt: 1000 }], "t1");
    expect(must(short.summary).length).toBeLessThan(PROGRESS_CHARS);
    expect(parallelCut(short, { leaf: g })).toBeUndefined();
    expect(parallelCut(tool("x", { summary: "3 done" }))).toBeUndefined();
  });

  it("reads the same line inside a sub-agent's progress line, whose cuts are starts of what is read whole", () => {
    const { g, mid, runs } = nested(saying("4242 4242 4242 4242", 96));
    const whole = must(progressWhole(mid, runs));
    expect(whole).toBe(`Parallel sub-agents · 2 tasks · 0 of 2 done · t1: ${must(progressWhole(g))}`);
    expect(childProgressLine(mid)).toBe(whole.slice(0, PROGRESS_CHARS));
  });

  it("reaches an Agents list piece with no line of its own yet; nothing given is changed", () => {
    const { step, mid, runs } = nested(saying("4242 4242 4242 4242", 96));
    const kept = structuredClone(runs);
    const node = { task: "Pay the ferry", preview: plainLine(`${step.title}: ${step.summary}`) };
    const shown = must(agentMasked(node, mid, runs).preview);
    expect(shown).toBe(plainLine(`${step.title}: ${must(parallelCut(step, runs))}`));
    for (const part of CUT) expect(shown).not.toContain(part);
    // A preview that is not that step's line (a report, a failed reason) is masked as before.
    expect(agentMasked({ task: "t", preview: "Paid card 4242 4242 4242 4242" }, mid, runs).preview).toBe("Paid card •••• 4242");
    expect(node.preview).toBe(plainLine(`${step.title}: ${step.summary}`));
    expect(runs).toEqual(kept);
  });
});

// ---------------------------------------------------------------- where a person sees it

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings, on: () => () => {},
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
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
let copied: string[] = [];
const controllers: Controller[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const LEAD_SAID = "Paid the ferry with card 4242 4242 4242 4242 and wired the deposit to routing 021000021.";
const leadKids = (o: Partial<FanoutChild> = {}): FanoutChild[] => [{ id: "k1", subRunId: "", task: "Pay the ferry", status: "done", summary: "Paid.", startedAt: 1000, endedAt: 2000, ...o }];
const fan = (o: Partial<Step> = {}): Step => tool("f1", {
  action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 1 task", status: "ok", children: leadKids(), input: { tasks: ["Pay the ferry"] }, ...o,
});
const lead = (step: Step, text: string, o: Partial<Run> = {}): Run => run("r1", { status: "done", endedAt: 9000, steps: [step], segments: [{ type: "step", stepId: step.id }, { type: "text", text }], ...o });

async function crew(step: Step, runs: Record<string, Run>) {
  const c = new Controller(stub({ labsCrew: true }) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs });
  return c;
}

describe("the crew lead's summary (Labs: Crew)", () => {
  it("is shown masked where numbers are masked, and Copy summary copies it as written", async () => {
    const step = fan();
    const r1 = lead(step, LEAD_SAID);
    const kept = structuredClone(r1);
    const c = await crew(step, { r1 });
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, root));
    const body = must(root.querySelector(".crew-sbody"), "summary");
    expect(body.textContent).toContain("Paid the ferry with card •••• 4242 and wired the deposit to routing •••••• 021.");
    noneShown(must(root.querySelector(".crew"), "crew"), "the crew");
    expect(must(root.querySelector(".crew-sbody")).textContent).not.toContain("021000021");
    const copy = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Copy summary"), "Copy summary");
    await act(async () => { copy.click(); await Promise.resolve(); });
    expect(must(copied[0]).split("\n")[0]).toBe(LEAD_SAID);
    expect(c.state.runs.r1).toEqual(kept);
  });

  it("hides a number the lead is still writing, and shows it as written where numbers are not masked", async () => {
    const step = fan();
    const writing = lead(step, "Paid the ferry with card 4242 4242 42", { status: "running", endedAt: undefined });
    const c = await crew(step, { r1: writing });
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".crew-sbody")).textContent).toContain("Paid the ferry with card •••• •••• ••");
    noneShown(must(root.querySelector(".crew-sbody")), "the summary being written");
    await act(() => render(null, root));
    c.set({ runs: { r1: lead(step, LEAD_SAID) } });
    await act(() => render(<StepRow step={step} c={c} />, root));
    expect(must(root.querySelector(".crew-sbody")).textContent).toContain(LEAD_SAID);
  });
});


describe("the Agents list", () => {
  /** A running chat whose run split its work, and whose first sub-agent is at a parallel step of its own, not yet a line. */
  async function setup() {
    const c = new Controller(stub({}) as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const conv = must(c.state.conv, "chat").id;
    const { g, step, mid } = nested(saying("4242 4242 4242 4242", 96));
    const top = fan({ status: "running", endedAt: undefined, children: [{ id: "k1", subRunId: "mid", task: "Pay the ferry", status: "running", startedAt: Date.now() - 30_000 }] });
    const r1 = run("r1", { conversationId: conv, startedAt: Date.now() - 60_000, resume: { heartbeatAt: Date.now() } as Run["resume"], steps: [top], segments: [{ type: "step", stepId: top.id }] });
    await c.store.saveRun(r1);
    await c.store.saveRun({ ...mid, conversationId: "sub_conv", parentRunId: "r1", parentStepId: top.id, rootConversationId: conv });
    await c.store.saveRun({ ...g, conversationId: "sub_conv2", parentRunId: "mid", parentStepId: step.id, rootConversationId: conv });
    await act(async () => { await c.loadRun("r1"); await c.loadRun("mid"); await c.loadRun("leaf"); c.set({ conv: { ...must(c.state.conv), lastRunId: "r1" } }); });
    return { c, step, r1: structuredClone(r1) };
  }
  async function list(c: Controller, masked: boolean) {
    const Host = () => {
      const s = useCtl(c);
      return <NumbersMasked.Provider value={masked}><AgentsPanel c={c} s={s} run={s.runs.r1} /></NumbersMasked.Provider>;
    };
    await act(() => render(<Host />, root));
    for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }

  it("shows a piece at a parallel step with no digits its line's cut left, and leaves the runs unchanged", async () => {
    const { c, step, r1 } = await setup();
    await list(c, true);
    const lines = [...root.querySelectorAll<HTMLElement>(".ag-agent-l2")].map((el) => el.textContent ?? "");
    expect(lines).toContain(plainLine(`${step.title}: ${must(parallelCut(step))}`));
    noneShown(root, "the list");
    expect(c.state.runs.r1?.steps).toEqual(r1.steps);
    expect(c.state.runs.mid?.steps[1]).toEqual(step);
  });

  it("shows it as written where numbers are not masked", async () => {
    const { c, step } = await setup();
    await list(c, false);
    const lines = [...root.querySelectorAll<HTMLElement>(".ag-agent-l2")].map((el) => el.textContent ?? "");
    expect(lines).toContain(plainLine(`${step.title}: ${step.summary}`));
  });
});
