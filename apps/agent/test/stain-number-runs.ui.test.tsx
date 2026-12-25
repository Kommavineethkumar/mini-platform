// @vitest-environment happy-dom
// Consolidated Agent Stain UI suite (agents, crew, fanout, halted, inspector, tasks) using stainCardHarness.
import type { WorldAt, WorldFile, WorldStep } from "../src/core/replay-world";
import { numbersMasked } from "../src/core/stain-number";
import { runSummary, titleFrom } from "../src/core/store";
import { childProgressLine } from "../src/core/subagents";
import type { Conversation, FanoutChild, Run, Step, StepDiff } from "../src/core/types";
import { ChangesPane } from "../src/ui/ChangesPane";
import { GoBackDialog } from "../src/ui/GoBack";
import { HaltedCard } from "../src/ui/HaltedCard";
import { Inspector } from "../src/ui/Inspector";
import { ReplayWorld } from "../src/ui/ReplayWorld";
import { RunView } from "../src/ui/RunView";
import { Tasks } from "../src/ui/Tasks";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { AgentsStrip } from "../src/ui/agents/AgentsStrip";
import { plainLine } from "../src/ui/agents/family";
import { useCtl } from "../src/ui/common";
import { Controller, type UiState } from "../src/ui/controller";
import { haltedSummary } from "../src/ui/halted";
import { NumbersMasked, PROGRESS_CHARS, RUN_ERROR_CHARS, agentMasked, childMasked, closedCutAt, cutNumberAt, linesMasked, parallelCut, progressWhole, runErrorShown, runTitleOwn, runTitleShown, shownMasked, stepTitleMasked, summaryMasked, titleMasked, valueMasked } from "../src/ui/numbersShown";
import { RunBody, StepRow, StepsBlock } from "../src/ui/parts";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStainCardEnv, must, makeStainStub, everythingIn as everything } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Stain · agents", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  const FULL = ["4242 4242", "4242-4242", "5555 5555", "021000021", "4111 1111", "4000 0566"];

  /** All a person can read or hear in `el`: its text and every title, accessible name and placeholder. */
  const noneShown = (el: ParentNode, what: string) => {
    const all = everything(el);
    for (const full of FULL) expect(all, `${what}: ${full}`).not.toContain(full);
  };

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

  const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
    id, conversationId, title: "Pay the ferry", prompt: "Pay the ferry", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
    steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "files.read.v1", ...o } as Step);

  const PAY = "Pay card 4242 4242 4242 4242 for the ferry";
  const REPORT = "Charged card 4242-4242-4242-4242; routing 021000021 used.";
  const PLAIN = "Order 1234, version 1.2.3 on 2026-12-10";

  const settle = async () => { for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  const all = (sel: string, within: ParentNode = env.root) => [...within.querySelectorAll<HTMLElement>(sel)];
  const click = async (el: Element | undefined) => { await act(async () => { must(el as HTMLElement, "button").click(); await Promise.resolve(); }); };

  /**
   * A running chat's run that started: a delegate given a task with a card number, which is done and reported one with a card
   * and a routing number; and a parallel step with one child going (its last action names a card), one failed (its reason names
   * one) and one waiting with an order number, a version and a date.
   */
  async function setup() {
    const c = new Controller(stub() as never, env.init);
    env.controllers.push(c);
    await c.load();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    const conv = must(c.state.conv, "chat").id;
    const steps: Step[] = [
      tool("st_pay", { title: "Pay the ferry", virtual: "delegate", subRunId: "sub_pay", subRole: "explore", input: { task: PAY } } as Partial<Step>),
      tool("fan", { title: "Parallel sub-agents · 3 tasks", status: "running", endedAt: undefined, virtual: "delegate", virtualKind: "fanout", children: [
        { id: "k1", subRunId: "", task: "Check card 5555 5555 5555 4444", role: "explore", status: "running", lastAction: "Fill card 4111 1111 1111 1111", startedAt: Date.now() - 3000 },
        { id: "k2", subRunId: "", task: "Refund card 4000 0566 5566 5556", role: "explore", status: "error", summary: "Declined: card 4000 0566 5566 5556", startedAt: 1000, endedAt: 2000 },
        { id: "k3", subRunId: "", task: PLAIN, role: "explore", status: "done", summary: "Done.", startedAt: 1000, endedAt: 2000 },
      ] } as Partial<Step>),
    ];
    const r1 = run("r1", conv, { status: "running", endedAt: undefined, startedAt: Date.now() - 60_000, resume: { heartbeatAt: Date.now() } as Run["resume"], steps });
    await c.store.saveRun(r1);
    await c.store.saveRun(run("sub_pay", "sub_conv", { parentRunId: "r1", parentStepId: "st_pay", rootConversationId: conv, title: "Pay card 4242 4242 4242 4242", segments: [{ type: "text", text: REPORT }] }));
    await act(async () => { await c.loadRun("r1"); c.set({ conv: { ...must(c.state.conv), lastRunId: "r1" } }); });
    return { c, r1: structuredClone(r1) };
  }

  describe("agentMasked", () => {
    it("masks a piece's task and line, keeps the rest, and leaves the piece unchanged", () => {
      const given = { id: "a", name: "Explore", task: PAY, preview: REPORT, children: [] };
      const kept = structuredClone(given);
      const shown = agentMasked(given);
      expect(shown.task).toBe("Pay card •••• 4242 for the ferry");
      expect(shown.preview).toBe("Charged card •••• 4242; routing •••••• 021 used.");
      expect({ ...shown, task: given.task, preview: given.preview }).toEqual(given);
      expect(given).toEqual(kept);
      const bare = agentMasked({ task: PLAIN });
      expect(bare).toEqual({ task: PLAIN });
      expect("preview" in bare).toBe(false);
    });
  });

  describe("the Agents list where numbers are masked", () => {
    async function list(c: Controller, masked: boolean) {
      const Host = () => {
        const s = useCtl(c);
        return <NumbersMasked.Provider value={masked}><AgentsPanel c={c} s={s} run={s.runs.r1} /></NumbersMasked.Provider>;
      };
      await act(() => render(<Host />, env.root));
      await settle();
    }

    it("masks each row's task and line, in its text and its title, and leaves the run unchanged", async () => {
      const { c, r1 } = await setup();
      await list(c, true);
      const lines = all(".ag-agent-l2").map((el) => el.textContent ?? "");
      expect(lines).toContain("Fill card •••• 1111");
      expect(lines).toContain("Declined: card •••• 5556");
      expect(lines).toContain(PLAIN);
      expect(all("button.ag-agent-open").map((b) => b.getAttribute("title"))).toContain("Pay card •••• 4242 for the ferry");
      noneShown(env.root, "the list");
      expect(c.state.runs.r1?.steps).toEqual(r1.steps);
      expect(c.state.runs.sub_pay?.segments).toEqual([{ type: "text", text: REPORT }]);
    });

    it("masks a sub-agent opened in place: its task, its report and a failed one's reason", async () => {
      const { c } = await setup();
      await list(c, true);
      await click(all("button.ag-agent-open").find((b) => b.getAttribute("title")?.startsWith("Pay card")));
      await settle();
      expect(all(".ag-agent-task").map((el) => el.textContent)).toEqual(["Pay card •••• 4242 for the ferry"]);
      expect(all(".ag-agent-reply").map((el) => el.textContent?.trim())).toEqual(["Charged card •••• 4242; routing •••••• 021 used."]);
      noneShown(env.root, "the opened sub-agent");
      await click(all("button").find((b) => b.textContent === "Back to all agents"));
      await click(all("button.ag-agent-open").find((b) => b.getAttribute("title")?.startsWith("Refund")));
      expect(all(".ag-agent-task").map((el) => el.textContent)).toEqual(["Refund card •••• 5556"]);
      expect(all('.ag-agent-note[data-tone="danger"]').map((el) => el.textContent)).toEqual(["Declined: card •••• 5556"]);
      noneShown(env.root, "the failed sub-agent");
    });

    it("shows them as written where numbers are not masked", async () => {
      const { c } = await setup();
      await list(c, false);
      expect(all(".ag-agent-l2").map((el) => el.textContent ?? "")).toContain("Fill card 4111 1111 1111 1111");
      expect(all("button.ag-agent-open").map((b) => b.getAttribute("title"))).toContain(PAY);
    });

    it("masks them in the Inspector's Agents tab", async () => {
      const { c } = await setup();
      const Host = () => { const s = useCtl(c); return <Inspector c={c} s={s} sheet />; };
      await act(async () => { c.toggleInspector(true, "agents"); });
      await act(() => render(<Host />, env.root));
      await settle();
      expect(all(".ag-agent-row").length).toBe(4);
      noneShown(must(env.root.querySelector(".ag-agents"), "the Agents tab"), "the Inspector's Agents tab");
    });
  });

  describe("the strip above the composer", () => {
    it("masks a going sub-agent's task in its chip's title, beside the thread", async () => {
      const { c } = await setup();
      const Host = () => { const s = useCtl(c); return <AgentsStrip c={c} s={s} run={s.runs.r1} />; };
      await act(() => render(<Host />, env.root));
      await settle();
      expect(all(".ag-strip-chip").map((b) => b.getAttribute("title"))).toEqual(["Check card •••• 4444"]);
      noneShown(env.root, "the strip");
    });
  });
});

describe("Stain · crew", () => {
  /** Every first part of a number a cut may leave, none of which may be shown where numbers are masked. */
  const CUT = ["4242 4242", "4242.4242", "02100002", "4242 4"];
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

  const BEFORE = `${"Opened the booking page. ".repeat(6)}Chose two seats, then typed the company card number`;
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

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });

  const LEAD_SAID = "Paid the ferry with card 4242 4242 4242 4242 and wired the deposit to routing 021000021.";
  const leadKids = (o: Partial<FanoutChild> = {}): FanoutChild[] => [{ id: "k1", subRunId: "", task: "Pay the ferry", status: "done", summary: "Paid.", startedAt: 1000, endedAt: 2000, ...o }];
  const fan = (o: Partial<Step> = {}): Step => tool("f1", {
    action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 1 task", status: "ok", children: leadKids(), input: { tasks: ["Pay the ferry"] }, ...o,
  });
  const lead = (step: Step, text: string, o: Partial<Run> = {}): Run => run("r1", { status: "done", endedAt: 9000, steps: [step], segments: [{ type: "step", stepId: step.id }, { type: "text", text }], ...o });

  async function crew(runs: Record<string, Run>) {
    const c = new Controller(stub({ labsCrew: true }) as never, env.init);
    env.controllers.push(c);
    await c.load();
    c.set({ runs });
    return c;
  }

  describe("the crew lead's summary (Labs: Crew)", () => {
    it("is shown masked where numbers are masked, and Copy summary copies it as written", async () => {
      const step = fan();
      const r1 = lead(step, LEAD_SAID);
      const kept = structuredClone(r1);
      const c = await crew({ r1 });
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, env.root));
      const body = must(env.root.querySelector(".crew-sbody"), "summary");
      expect(body.textContent).toContain("Paid the ferry with card •••• 4242 and wired the deposit to routing •••••• 021.");
      noneShown(must(env.root.querySelector(".crew"), "crew"), "the crew");
      expect(must(env.root.querySelector(".crew-sbody")).textContent).not.toContain("021000021");
      const copy = must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Copy summary"), "Copy summary");
      await act(async () => { copy.click(); await Promise.resolve(); });
      expect(must(copied[0]).split("\n")[0]).toBe(LEAD_SAID);
      expect(c.state.runs.r1).toEqual(kept);
    });

    it("hides a number the lead is still writing, and shows it as written where numbers are not masked", async () => {
      const step = fan();
      const writing = lead(step, "Paid the ferry with card 4242 4242 42", { status: "running", endedAt: undefined });
      const c = await crew({ r1: writing });
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".crew-sbody")).textContent).toContain("Paid the ferry with card •••• •••• ••");
      noneShown(must(env.root.querySelector(".crew-sbody")), "the summary being written");
      await act(() => render(null, env.root));
      c.set({ runs: { r1: lead(step, LEAD_SAID) } });
      await act(() => render(<StepRow step={step} c={c} />, env.root));
      expect(must(env.root.querySelector(".crew-sbody")).textContent).toContain(LEAD_SAID);
    });
  });

  describe("the Agents list", () => {
    /** A running chat whose run split its work, and whose first sub-agent is at a parallel step of its own, not yet a line. */
    async function setup() {
      const c = new Controller(stub({}) as never, env.init);
      env.controllers.push(c);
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
      await act(() => render(<Host />, env.root));
      for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    }

    it("shows a piece at a parallel step with no digits its line's cut left, and leaves the runs unchanged", async () => {
      const { c, step, r1 } = await setup();
      await list(c, true);
      const lines = [...env.root.querySelectorAll<HTMLElement>(".ag-agent-l2")].map((el) => el.textContent ?? "");
      expect(lines).toContain(plainLine(`${step.title}: ${must(parallelCut(step))}`));
      noneShown(env.root, "the list");
      expect(c.state.runs.r1?.steps).toEqual(r1.steps);
      expect(c.state.runs.mid?.steps[1]).toEqual(step);
    });

    it("shows it as written where numbers are not masked", async () => {
      const { c, step } = await setup();
      await list(c, false);
      const lines = [...env.root.querySelectorAll<HTMLElement>(".ag-agent-l2")].map((el) => el.textContent ?? "");
      expect(lines).toContain(plainLine(`${step.title}: ${step.summary}`));
    });
  });
});

describe("Stain · fanout", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111 1111", "4000 0566"];

  /** All a person can read or hear in `el`: its text and every title, accessible name and placeholder. */
  const noneShown = (el: ParentNode, what: string) => {
    const all = everything(el);
    for (const full of FULL) expect(all, `${what}: ${full}`).not.toContain(full);
  };

  const kids = (): FanoutChild[] => [
    { id: "k1", subRunId: "", task: "Pay card 4242 4242 4242 4242 for the ferry", model: "claude-sonnet", status: "done", summary: "Charged card 4242-4242-4242-4242; routing 021000021 used.", startedAt: 1_000, endedAt: 8_800 },
    { id: "k2", subRunId: "", task: "Check card 5555 5555 5555 4444", model: "claude-haiku", status: "running", lastAction: "Fill card 4111 1111 1111 1111", startedAt: 1_000 },
    { id: "k3", subRunId: "", task: "Refund card 4000 0566 5566 5556", status: "error", summary: "Declined: card 4000 0566 5566 5556", startedAt: 1_000, endedAt: 2_000 },
    { id: "k4", subRunId: "", task: "Order 1234, version 1.2.3 on 2026-12-10", status: "waiting", startedAt: 1_000 },
  ];
  const fanStep = (o: Partial<Step> = {}): Step => ({
    id: "f1", kind: "tool", action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 4 tasks",
    status: "running", startedAt: 1_000, children: kids(), input: { tasks: kids().map((k) => k.task) }, ...o,
  });
  const runOf = (steps: Step[]) => ({ id: "run_1", steps, status: "running", startedAt: 1, segments: [] }) as unknown as Run;

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });

  describe("childMasked", () => {
    it("masks a child's task, report and last action, and leaves the child unchanged", () => {
      const [done, running, , plain] = kids().map((k) => structuredClone(k));
      const a = childMasked(must(done));
      expect(a.task).toBe("Pay card •••• 4242 for the ferry");
      expect(a.summary).toBe("Charged card •••• 4242; routing •••••• 021 used.");
      expect("lastAction" in a).toBe(false);
      const b = childMasked(must(running));
      expect(b.lastAction).toBe("Fill card •••• 1111");
      expect("summary" in b).toBe(false);
      expect(childMasked(must(plain)).task).toBe("Order 1234, version 1.2.3 on 2026-12-10");
      expect([done, running, undefined, plain].filter(Boolean)).toEqual([kids()[0], kids()[1], kids()[3]]);
    });
  });

  describe("a fan-out's child cards", () => {
    const lite = { state: { runs: {} }, mini: { ui: { openView() {} }, settings: {} } } as never;

    it("show each child's task, report, last action and error masked in the thread; the step is unchanged", async () => {
      const step = fanStep();
      await act(() => render(<StepsBlock steps={[step]} run={runOf([step])} c={lite} />, env.root));
      const cards = [...env.root.querySelectorAll<HTMLElement>(".fan-child")];
      expect(cards).toHaveLength(4);
      expect(cards.map((k) => k.querySelector(".fan-task")?.textContent)).toEqual([
        "Pay card •••• 4242 for the ferry", "Check card •••• 4444", "Refund card •••• 5556", "Order 1234, version 1.2.3 on 2026-12-10",
      ]);
      expect(must(cards[0]).getAttribute("aria-label")).toContain("Pay card •••• 4242 for the ferry");
      expect(must(cards[0]?.querySelector(".fan-task")).getAttribute("title")).toBe("Pay card •••• 4242 for the ferry");
      expect(must(cards[0]?.querySelector(".fan-report")).textContent).toBe("Charged card •••• 4242; routing •••••• 021 used.");
      expect(must(cards[1]?.querySelector(".fan-report")).textContent).toBe("Fill card •••• 1111");
      expect(must(cards[2]?.querySelector(".fan-report.error")).textContent).toBe("Declined: card •••• 5556");
      noneShown(env.root, "fan-out");
      expect(step).toEqual(fanStep());
    });

    it("are masked in the Inspector's rows too, and as written in a step row drawn on its own", async () => {
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={fanStep()} c={lite} /></NumbersMasked.Provider>, env.root));
      noneShown(env.root, "masked row");
      await act(() => render(null, env.root));
      await act(() => render(<StepRow step={fanStep()} c={lite} />, env.root));
      expect(must(env.root.querySelector(".fan-task")).textContent).toBe("Pay card 4242 4242 4242 4242 for the ferry");
      expect(must(env.root.querySelector(".fan-report")).textContent).toContain("4242-4242-4242-4242");
    });
  });

  // ---------------------------------------------------------------- Labs: Crew

  const LEAD_SAID = "Paid card 4242 4242 4242 4242 as asked.";
  const leadRun = (step: Step): Run => ({
    id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay", status: "done", startedAt: 900, endedAt: 12_000, mode: "ask", research: false, maxSteps: 25, model: "claude-opus",
    steps: [step], segments: [{ type: "step", stepId: step.id }, { type: "text", text: LEAD_SAID }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });

  async function crew() {
    const c = new Controller(makeStainStub({ labsCrew: true }) as never, env.init);
    env.controllers.push(c);
    await c.load();
    const step = fanStep({ status: "ok", endedAt: 9_000 });
    c.set({ runs: { r1: leadRun(step) } });
    return { c, step };
  }

  describe("the crew (Labs: Crew)", () => {
    it("shows each sub-agent's task, report and last action masked in the plan, the cards and Copy summary; the lead's summary masked, copied as written", async () => {
      const { c, step } = await crew();
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, env.root));
      const card = must(env.root.querySelector<HTMLElement>(".crew"), "crew");
      expect([...card.querySelectorAll(".crew-plan li")].map((li) => li.textContent)).toEqual([
        "Pay card •••• 4242 for the ferry", "Check card •••• 4444", "Refund card •••• 5556", "Order 1234, version 1.2.3 on 2026-12-10",
      ]);
      const members = [...card.querySelectorAll<HTMLElement>(".crew-member")];
      expect(must(members[0]?.querySelector(".crew-mtitle")).textContent).toBe("Pay card •••• 4242 for the ferry");
      expect(must(members[0]?.querySelector(".crew-msnip")).textContent).toBe("Charged card •••• 4242; routing •••••• 021 used.");
      expect(must(members[1]?.querySelector(".crew-mline")).textContent).toBe("Fill card •••• 1111");
      expect(must(members[2]?.querySelector(".crew-msnip")).textContent).toBe("Declined: card •••• 5556");
      for (const m of members) await act(() => must(m.querySelector<HTMLButtonElement>(".crew-mmeta")).click());
      expect(must(members[0]?.querySelector(".crew-mdetail")).textContent).toContain("Pay card •••• 4242 for the ferry");
      // Round two hundred and sixty-three: the lead's summary is shown masked too (it was shown as written until then).
      const said = must(card.querySelector(".crew-sbody")).textContent ?? "";
      expect(said).toContain("Paid card •••• 4242 as asked.");
      noneShown(card, "crew");
      const copy = must([...card.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Copy summary"), "Copy summary");
      await act(async () => { copy.click(); await Promise.resolve(); });
      expect(copied).toHaveLength(1);
      const lines = must(copied[0]).split("\n");
      expect(lines[0]).toBe(LEAD_SAID);
      expect(lines).toContain("- Pay card •••• 4242 for the ferry: Charged card •••• 4242; routing •••••• 021 used.");
      for (const full of FULL) expect(lines.slice(1).join("\n")).not.toContain(full);
      expect(step).toEqual(fanStep({ status: "ok", endedAt: 9_000 }));
    });

    it("shows the crew as written where numbers are not masked", async () => {
      const { c, step } = await crew();
      await act(() => render(<StepRow step={step} c={c} />, env.root));
      expect(must(env.root.querySelector(".crew-plan li")).textContent).toBe("Pay card 4242 4242 4242 4242 for the ferry");
      expect(must(env.root.querySelector(".crew-msnip")).textContent).toContain("4242-4242-4242-4242");
    });
  });
});

describe("Stain · halted", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  const FULL = ["4242 4242", "4242-4242", "4111 1111", "4000 0566", "021000021", "5555 5555"];

  /** All a person can read or hear in `el`: its text and every title, accessible name and placeholder. */
  const noneShown = (text: string, what: string) => {
    for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full);
  };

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
        if (cap === "actions.invoke" && op === "skills") return { skills: [] };
        return { actions: [] };
      },
      capStream: async function* () { /* never asked */ },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
  }

  async function setup() {
    const c = new Controller(stub() as never, env.init);
    env.controllers.push(c);
    await c.load();
    return c;
  }
  const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const until = async (check: () => void | Promise<void>) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
  const card = (within: ParentNode = env.root) => must(within.querySelector<HTMLElement>(".halted-card"), "the halted card");
  const left = (within: ParentNode = env.root) => [...card(within).querySelectorAll(".halted-left li")].map((li) => li.textContent);

  let n = 0;
  const step = (title: string, o: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", action: "files.write.v1", title, status: "ok", risk: "write_local", startedAt: 1, endedAt: 2, ...o });
  const run = (o: Partial<Run> = {}): Run => ({ id: "r_halt", conversationId: "conv_x", title: "Pay the ferry", prompt: "Pay the ferry", status: "stopped", reason: "stopped", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps: [step("Fill card 4111 1111 1111 1111"), step("Pay card 4242 4242 4242 4242")], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
    todo: [
      { text: "Fill card 4111 1111 1111 1111", status: "done" },
      { text: "Pay card 4242 4242 4242 4242", status: "done" },
      { text: "Wire to routing 021000021 on 2026-12-10", status: "pending" },
      { text: "Call +44 20 7946 0958 about card 4000-0566-5566-5556", status: "pending" },
    ], ...o } as Run);

  describe("haltedSummary with a mask", () => {
    it("masks the step titles, the items left and what went through, and leaves the run as it was", () => {
      const r = run();
      const before = structuredClone(r);
      const h = must(haltedSummary(r, 3, shownMasked));
      expect(h.where).toBe("It finished “Pay card •••• 4242” and stopped before the next step.");
      expect(h.left).toEqual(["Wire to routing •••••• 021 on 2026-12-10", "Call +44 20 7946 0958 about card •••• 5556"]);
      expect(h.made).toBe("What went through: Fill card •••• 1111, Pay card •••• 4242.");
      noneShown(JSON.stringify(h), "summary");
      expect(r).toEqual(before);
      // Without a mask, the words are as written, as before.
      const plain = must(haltedSummary(r));
      expect(plain.where).toBe("It finished “Pay card 4242 4242 4242 4242” and stopped before the next step.");
      expect(plain.left).toEqual(["Wire to routing 021000021 on 2026-12-10", "Call +44 20 7946 0958 about card 4000-0566-5566-5556"]);
    });

    it("masks a title before the quote cuts it, so no part of the number is left", () => {
      const long = `${"Fill the booking form for the evening ferry to the island and ".padEnd(60, "x")} card 4242 4242 4242 4242`;
      const h = must(haltedSummary(run({ steps: [step(long)], todo: undefined }), 3, shownMasked));
      expect(h.where).toContain("card •••• 4242");
      expect(h.where).not.toMatch(/4242 4/);
      // As written, the cut leaves part of the number.
      expect(must(haltedSummary(run({ steps: [step(long)], todo: undefined }))).where).toMatch(/card 4242 4242/);
    });

    it("masks the step it was stopped in, a cut-off step and a stop's reason while it waited", () => {
      const h = must(haltedSummary(run({ todo: undefined, steps: [
        step("Fill card 4111 1111 1111 1111"),
        step("Pay card 4242 4242 4242 4242", { status: "stopped", risk: "send_publish" }),
        step("Wire to routing 021000021", { status: "stopped", risk: "send_publish", request: "req_1", error: "Stopped while waiting for approval of card 4000 0566 5566 5556." }),
      ] }), 3, shownMasked));
      expect(h.where).toBe("It finished step 1 of 3, “Fill card •••• 1111”, and stopped before the next step. It was stopped during step 2, “Pay card •••• 4242”.");
      expect(h.unsure).toEqual([
        "“Pay card •••• 4242” was going when it stopped and may not have finished.",
        "“Wire to routing •••••• 021”: Stopped while waiting for approval of card •••• 5556.",
      ]);
      const unsettled = must(haltedSummary(run({ todo: undefined, steps: [step("Fill card 4111 1111 1111 1111"), step("Send card 4242 4242 4242 4242", { risk: "send_publish", unsettled: true })] }), 3, shownMasked));
      expect(unsettled.where).toBe("The last confirmed step was step 1 of 2, “Fill card •••• 1111”.");
      expect(unsettled.unsure).toEqual(["“Send card •••• 4242” was started and did not confirm it took effect; it may still."]);
      const none = must(haltedSummary(run({ todo: undefined, steps: [step("Pay card 4242 4242 4242 4242", { status: "error" })] }), 3, shownMasked));
      expect(none.where).toBe("No step finished. It stopped at step 1, “Pay card •••• 4242”.");
    });

    it("masks a plan's steps and a parallel batch's sub-tasks left", () => {
      const plan = { id: "p1", status: "executing", steps: [{ text: "Pay card 4242 4242 4242 4242", status: "done" }, { text: "Fill card 4111 1111 1111 1111", status: "pending" }] } as unknown as Run["plan"];
      expect(must(haltedSummary(run({ plan, todo: undefined }), 3, shownMasked)).left).toEqual(["Fill card •••• 1111"]);
      const children = [
        { id: "k1", task: "Pay card 4242 4242 4242 4242 for the ferry", status: "done" },
        { id: "k2", task: "Fill card 4111 1111 1111 1111", status: "running" },
        { id: "k3", task: "Check routing 021000021", status: "error" },
      ] as unknown as FanoutChild[];
      const fan = step("Run 3 sub-tasks", { action: "agent.fanout", virtualKind: "fanout", children, risk: "read" } as Partial<Step>);
      const r = run({ todo: undefined, steps: [step("Read the booking", { risk: "read" }), fan] });
      const before = structuredClone(r);
      const h = must(haltedSummary(r, 3, shownMasked));
      expect(h.counts).toBe("1 of 3 parts is done, 1 failed; 1 is left.");
      expect(h.left).toEqual(["Fill card •••• 1111"]);
      expect(r).toEqual(before);
    });
  });

  describe("the halted card", () => {
    it("in the thread shows no card or routing number in full, and the run is unchanged", async () => {
      const c = await setup();
      const r = run();
      const before = structuredClone(r);
      await act(() => render(<RunBody run={r} c={c} />, env.root));
      const el = card();
      expect(el.textContent).toContain("It finished “Pay card •••• 4242” and stopped before the next step. 2 of 4 checklist items are done; 2 are left.");
      expect(left()).toEqual(["Wire to routing •••••• 021 on 2026-12-10", "Call +44 20 7946 0958 about card •••• 5556"]);
      expect(el.textContent).toContain("What went through: Fill card •••• 1111, Pay card •••• 4242.");
      noneShown(everything(el), "thread card");
      expect(r).toEqual(before);
    });

    it("on a paused run in the thread masks too", async () => {
      const c = await setup();
      await act(() => render(<RunBody run={run({ status: "running", paused: true, endedAt: undefined })} c={c} />, env.root));
      expect(card().textContent).toContain("It finished “Pay card •••• 4242” and is holding before the next step.");
      noneShown(everything(card()), "paused card");
    });

    it("keeps two items left that look the same once masked", async () => {
      const c = await setup();
      await act(() => render(<RunBody run={run({ todo: [
        { text: "Pay card 4242 4242 4242 4242", status: "pending" },
        { text: "Pay card 4000 0566 5566 4242", status: "pending" },
      ] })} c={c} />, env.root));
      expect(left().length).toBe(2);
    });

    it("on the run inspector masks", async () => {
      const c = await setup();
      await c.store.saveRun(run());
      await act(() => render(<RunView c={c} runId="r_halt" />, env.root));
      await until(() => expect(env.root.querySelector(".halted-card")).toBeTruthy());
      expect(card().textContent).toContain("“Pay card •••• 4242”");
      noneShown(everything(card()), "run inspector card");
    });

    it("drawn on its own is as written, and masked under NumbersMasked", async () => {
      await act(() => render(<HaltedCard run={run()} />, env.root));
      expect(card().textContent).toContain("“Pay card 4242 4242 4242 4242”");
      expect(left()).toEqual(["Wire to routing 021000021 on 2026-12-10", "Call +44 20 7946 0958 about card 4000-0566-5566-5556"]);
      await act(() => render(<NumbersMasked.Provider value={true}><HaltedCard run={run()} /></NumbersMasked.Provider>, env.root));
      noneShown(everything(card()), "card under NumbersMasked");
      await act(() => render(<HaltedCard run={run()} masked />, env.root));
      noneShown(everything(card()), "masked card");
    });
  });
});

describe("Stain · inspector", () => {
  /** Every digit run a card or routing number below is written with, none of which may be shown. */
  /** The world file's real field is named "then"; a computed key keeps the fixture readable to the linter. */
  const THEN = "then";
  const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "5555555555554444", "021000021", "4111111111111111"];

  /** All a person can read or hear in `el`: its text and every title, accessible name, value and placeholder. */
  function everything(el: ParentNode): string {
    const parts = [(el as HTMLElement).textContent ?? ""];
    for (const n of el.querySelectorAll<HTMLElement>("*")) {
      for (const a of ["title", "aria-label", "aria-valuetext", "placeholder"]) {
        const v = n.getAttribute(a);
        if (v) parts.push(v);
      }
      if (n instanceof HTMLTextAreaElement || n instanceof HTMLInputElement) parts.push(n.value);
    }
    return parts.join("\n");
  }
  const noneShown = (el: ParentNode) => {
    const all = everything(el);
    for (const full of FULL) expect(all, full).not.toContain(full);
  };

  let copied: string[] = [];
  beforeEach(() => {
    copied = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
  });
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  describe("the helpers", () => {
    it("masks a title or line, and text line by line keeping each line's length", () => {
      expect(shownMasked("Pay card 4242 4242 4242 4242 for rent")).toBe("Pay card •••• 4242 for rent");
      expect(shownMasked("021000021")).toBe("•••••• 021");
      expect(shownMasked(undefined)).toBe("");
      expect(shownMasked("Order 1234 and version 1.2.3")).toBe("Order 1234 and version 1.2.3");
      const text = "card: 4242-4242-4242-4242\n021000021\nrouting 021000021 ok\norder 021000021";
      const shown = linesMasked(text);
      expect(shown.split("\n").map((l) => l.length)).toEqual(text.split("\n").map((l) => l.length));
      expect(shown).toBe("card: ••••-••••-••••-4242\n••••••021\nrouting ••••••021 ok\norder 021000021");
    });

    it("masks every string and whole number of a value at any depth, keys kept, the value unchanged", () => {
      const when = new Date(0);
      const value = { card: "4242 4242 4242 4242", n: 4242424242424242, list: [{ routing: "021000021" }, "for 5555 5555 5555 4444"], count: 3, when, ok: true };
      const before = structuredClone(value);
      expect(valueMasked(value)).toEqual({ card: "•••• 4242", n: "•••• 4242", list: [{ routing: "•••••• 021" }, "for •••• 4444"], count: 3, when, ok: true });
      expect(value).toEqual(before);
      expect(valueMasked("4111111111111111")).toBe("•••• 1111");
      expect(valueMasked(null)).toBe(null);
    });
  });

  // ---------------------------------------------------------------- a step row

  const PAY: Step = {
    id: "s1", kind: "tool", action: "bank.pay.v1", title: "Pay card 4242 4242 4242 4242", summary: "routing 021000021 used",
    status: "ok", startedAt: 1, endedAt: 2,
    input: { card: "4242424242424242", routing: "021000021", note: "for 5555 5555 5555 4444", n: 4111111111111111 },
    output: { ok: true, receipt: "card 4242-4242-4242-4242" },
  };

  describe("a step row in the Inspector and the run inspector", () => {
    it("shows its title, line, input and result masked, and the step is unchanged", async () => {
      const step = structuredClone(PAY);
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".step .t")).textContent).toBe("Pay card •••• 4242 · routing •••••• 021 used");
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      const detail = must(env.root.querySelector(".step-detail"), "detail");
      expect(detail.textContent).toContain('"card": "•••• 4242"');
      expect(detail.textContent).toContain('"routing": "•••••• 021"');
      expect(detail.textContent).toContain('"n": "•••• 1111"');
      expect(detail.textContent).toContain('"receipt": "card •••• 4242"');
      noneShown(env.root);
      expect(step).toEqual(PAY);
    });

    it("masks a failed step's error, and stays as written in a row drawn on its own", async () => {
      const failed = { ...structuredClone(PAY), status: "error", error: "Declined: card 4242 4242 4242 4242" } as Step;
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={failed} /></NumbersMasked.Provider>, env.root));
      expect(must(env.root.querySelector(".step-err")).textContent).toBe("Declined: card •••• 4242");
      await act(() => render(null, env.root));
      await act(() => render(<StepRow step={structuredClone(PAY)} />, env.root));
      expect(must(env.root.querySelector(".step .t")).textContent).toContain("4242 4242 4242 4242");
    });

    it("masks a command and its output and what Copy command and output copies; Copy command copies it as written", async () => {
      const cmd: Step = { id: "s2", kind: "tool", action: "terminal.run.v1", title: "Run", status: "ok", startedAt: 1, endedAt: 2,
        input: { command: "pay --card 4242424242424242" }, output: { stdout: "routing 021000021\ncharged 4242 4242 4242 4242", exitCode: 0 } };
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={cmd} /></NumbersMasked.Provider>, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      noneShown(env.root);
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy command and output']"), "copy").click());
      expect(copied).toEqual(["$ pay --card ••••••••••••4242\nrouting ••••••021\ncharged •••• •••• •••• 4242"]);
      await act(() => render(null, env.root));
      const bare = { ...cmd, id: "s3", output: undefined } as Step;
      await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={bare} /></NumbersMasked.Provider>, env.root));
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button.step"), "step").click());
      expect(must(env.root.querySelector(".term-view code")).textContent).toBe("$ pay --card ••••••••••••4242");
      await act(() => must(env.root.querySelector<HTMLButtonElement>("button[aria-label='Copy command']"), "copy").click());
      expect(copied[1]).toBe("$ pay --card 4242424242424242");
    });
  });

  // ---------------------------------------------------------------- the Inspector and the run inspector

  function stub() {
    const data = new Map<string, unknown>();
    const mini = {
      context: { workspace: "test" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", name: "Fake", provider: "test", default: true }] },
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
      activity: { list: async () => [{ id: "ev1", at: 1, kind: "action.invoke", actor: "agent:r1", summary: "Paid card 4242 4242 4242 4242", result: "ok", task: "r1" }] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return mini;
  }
  async function controller() {
    const c = new Controller(stub() as never, env.init);
    env.controllers.push(c);
    await c.load();
    return c;
  }

  const PATCH = ["@@ -1,2 +1,2 @@", " {", "-  \"card\": \"4242 4242 4242 4242\"", "+  \"routing\": \"021000021\"", " }"].join("\n");
  const DIFF: StepDiff = { path: "cards/4242424242424242.json", unified: PATCH, additions: 1, deletions: 1 };
  const run = (steps: Step[]): Run => ({
    id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const WRITE: Step = { id: "w1", kind: "tool", action: "files.write.v1", title: "Write cards/4242424242424242.json", status: "ok", startedAt: 1, endedAt: 2,
    input: { path: "cards/4242424242424242.json", content: "{}" }, diff: DIFF };

  describe("the run inspector", () => {
    it("shows the trace, the steps and the activity lines masked, and keeps the run as it ran", async () => {
      const c = await controller();
      const r = run([structuredClone(PAY), structuredClone(WRITE)]);
      await c.store.saveRun(r);
      await act(() => render(<RunView c={c} runId="r1" />, env.root));
      await settle();
      await settle();
      expect(must(env.root.querySelector(".trace")).textContent).toContain("Pay card •••• 4242");
      for (const b of env.root.querySelectorAll<HTMLButtonElement>("button.step")) await act(() => b.click());
      expect(env.root.querySelectorAll(".diff").length).toBe(1);
      expect(env.root.textContent).toContain("Paid card •••• 4242");
      noneShown(env.root);
      expect((await c.store.getRun("r1"))?.steps).toEqual(r.steps);
    });
  });

  describe("the Inspector's files", () => {
    it("shows newly recorded unsnapshotted edits without rereading the same run's saved snapshots", async () => {
      const c = await controller();
      const retained: StepDiff = { path: "retained.txt", unified: "@@ -1 +1 @@\n-before\n+after", additions: 1, deletions: 1, complete: true };
      const skipped: Step = { ...WRITE, title: "Fixture edit", id: "fixture-edit", diff: { ...DIFF, path: "new-step.txt" } };
      const r = run([]);
      const conv: Conversation = { id: "conv_1", title: "Fixture", createdAt: 1, updatedAt: 2, history: [], lastRunId: r.id, lastStatus: "done",
        items: [{ kind: "run", id: "i1", runId: r.id, at: 1 }],
        checkpoints: [{ id: "fixture-cp", runId: r.id, label: "Snapshot", itemCount: 1, historyLength: 0, createdAt: 1,
          files: [{ app: "editor", action: "editor.write.v1", path: retained.path, existed: true, at: 1 }] }] };
      await c.store.saveRun(r);
      await c.store.saveConversation(conv, { raw: true });
      c.set({ convs: await c.store.listConversations() });
      await act(async () => { await c.open(conv.id); });
      let release = () => {};
      const held = new Promise<{ diffs: StepDiff[]; unavailable: boolean }>(resolve => {
        release = () => resolve({ diffs: [retained], unavailable: false });
      });
      const read = vi.spyOn(c, "netRunDiffs").mockReturnValue(held);
      const restore = vi.spyOn(c, "restoreCheckpointFiles").mockRejectedValue(new Error("No restore in this fixture"));
      const show = () => render(<Inspector c={c} s={c.state} />, env.root);
      const nextRun = (steps: Step[]) => { c.set({ runs: { ...c.state.runs, [r.id]: { ...r, steps } } }); show(); };
      try {
        await act(() => { c.toggleInspector(true, "files"); show(); });
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
        expect(env.root.textContent).toContain("Checking saved snapshots…");
        const files = c.state.conv?.checkpoints?.[0]?.files;
        await act(() => nextRun([skipped, { ...WRITE, id: "retained-step", diff: retained }]));
        expect(c.state.conv?.checkpoints?.[0]?.files).toBe(files);
        await act(async () => { release(); await held; });
        expect(env.root.textContent).toContain("new-step.txt: Incomplete: snapshots unavailable.");
        expect(env.root.querySelector('.diff[aria-label="Changes to retained.txt: 1 added, 1 removed"] table')).not.toBeNull();
        // The run's net edits open in the Editor too, at their line.
        const opened = vi.spyOn(c.mini.ui, "openView");
        await act(() => must(env.root.querySelector<HTMLButtonElement>('button[aria-label="Open retained.txt in Editor at line 1"]'), "Open in Editor").click());
        expect(opened.mock.calls[0]?.[0]).toMatchObject({ params: { path: "retained.txt", line: 1 } });
        expect(env.root.querySelector('.diff[aria-label="Changes to new-step.txt: 0 added, 0 removed"]')).toBeNull();
        expect(env.root.querySelector('details .diff[aria-label^="Changes to new-step.txt"]')).not.toBeNull();
        await act(() => nextRun([{ ...skipped, id: "replacement-step", diff: { ...DIFF, path: "later-step.txt" } }]));
        expect(env.root.textContent).not.toContain("new-step.txt");
        expect(env.root.textContent).toContain("later-step.txt: Incomplete: snapshots unavailable.");
        expect(read).toHaveBeenCalledTimes(1);
        expect(restore).not.toHaveBeenCalled();
      } finally { release(); }
    });

    it("shows a run's diffs and their paths masked, and opens the real path", async () => {
      const c = await controller();
      const r = run([structuredClone(WRITE)]);
      const conv: Conversation = { id: "conv_1", title: "Pay", createdAt: 1, updatedAt: 2, history: [], lastRunId: "r1", lastStatus: "done",
        items: [{ kind: "user", id: "m1", text: "Pay", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }] };
      await c.store.saveRun(r);
      await c.store.saveConversation(conv, { raw: true });
      c.set({ convs: await c.store.listConversations() });
      await act(async () => { await c.open(conv.id); });
      await act(() => { c.toggleInspector(true, "files"); render(<Inspector c={c} s={c.state} />, env.root); });
      await settle();
      await act(() => render(<Inspector c={c} s={c.state} />, env.root));
      await settle();
      const diffs = [...env.root.querySelectorAll(".diff")];
      expect(diffs.length).toBeGreaterThan(0);
      const step = must(diffs.find((d) => d.querySelector("tr.diff-row")), "step diff");
      expect(step.textContent).toContain("\"card\": \"•••• •••• •••• 4242\"");
      expect(step.textContent).toContain("\"routing\": \"••••••021\"");
      expect(step.getAttribute("aria-label")).toBe("Changes to cards/•••• 4242.json: 1 added, 1 removed");
      noneShown(env.root);
      const opened = vi.spyOn(c.mini.ui, "openView");
      await act(() => must(step.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor").click());
      expect(JSON.stringify(opened.mock.calls)).toContain("cards/4242424242424242.json");
      expect((await c.store.getRun("r1"))?.steps[0]?.diff).toEqual(DIFF);
    });
  });

  // ---------------------------------------------------------------- the Changes pane's file row

  describe("the Changes pane's file row", () => {
    it("names the file masked in its label, title and buttons, and stages and discards the real path", async () => {
      const repo = "/fixture-repo";
      const path = "cards/4242424242424242.json";
      const gitStage = vi.fn(async () => ({}));
      const gitDiscard = vi.fn(async () => ({}));
      const c = {
        gitRepo: () => ({ repo }),
        gitChanges: async () => ({ status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path, index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } }),
        gitPatch: async () => ({ patch: PATCH, additions: 1, deletions: 1, patchHash: "h1" }),
        gitStage, gitDiscard, gitStageHunk: vi.fn(),
      } as unknown as Controller;
      const s = { conv: { id: "c1", lastRunId: "r1" }, sessions: { c1: { running: false, runId: "r1", queue: [] } }, runs: { r1: { id: "r1", steps: [] } as unknown as Run } } as unknown as UiState;
      await act(async () => render(<ChangesPane c={c} s={s} />, env.root));
      await vi.waitFor(() => expect(env.root.querySelector("button.ag-change-name")).not.toBeNull());
      const row = must(env.root.querySelector<HTMLButtonElement>("button.ag-change-name"), "row");
      expect(row.getAttribute("title")).toBe("cards/•••• 4242.json");
      expect(must(row.querySelector(".p")).textContent).toBe("cards/•••• 4242.json");
      expect(env.root.querySelector("[aria-label='Stage cards/•••• 4242.json']")).not.toBeNull();
      await act(async () => row.click());
      await vi.waitFor(() => expect(env.root.querySelector(".diff")).not.toBeNull());
      noneShown(env.root);
      await act(async () => must(env.root.querySelector<HTMLButtonElement>("[aria-label='Stage cards/•••• 4242.json']"), "Stage").click());
      await vi.waitFor(() => expect(gitStage).toHaveBeenCalledWith([path], true, { repo }));
      await vi.waitFor(() => expect(env.root.querySelector("[aria-label='Discard changes to cards/•••• 4242.json']:not([disabled])")).not.toBeNull());
      await act(async () => must(env.root.querySelector<HTMLButtonElement>("[aria-label='Discard changes to cards/•••• 4242.json']"), "Discard").click());
      const confirm = must(env.root.querySelector(".ag-changes-confirm"), "confirm");
      expect(confirm.getAttribute("aria-label")).toBe("Discard changes to cards/•••• 4242.json");
      noneShown(env.root);
    });
  });

  // ---------------------------------------------------------------- Replay

  describe("the Go back window", () => {
    it("names the files and what stays masked, and keeps an unticked file by its real path", async () => {
      const path = "pay/4242424242424242.txt";
      const goBack = vi.fn(async () => ({ ok: false as const, error: "Could not change card 5555 5555 5555 4444." }));
      const c = {
        previewRewind: async () => ({
          scope: { itemId: "m2", hiddenItems: 2, laterMessages: 0, runIds: ["r2"], files: [], untracked: 0, outside: [], kept: [] },
          stays: [{ kind: "sent", titles: ["Sent card 4242 4242 4242 4242 to Sam"] }],
          plan: { checkpointId: "ck", restored: 0, deleted: 0, skipped: 1, conflicts: [], errors: [], changed: [], plan: [
            { path, action: "files.write.v1", op: "restore" },
            { path: "routing 021000021.md", action: "files.write.v1", op: "skip", reason: "Changed since: routing 021000021" },
          ] },
        }),
        goBack, replayEnabled: () => false,
      } as unknown as Controller;
      await act(() => render(<GoBackDialog c={c} itemId="m2" locked={false} onClose={() => {}} />, env.root));
      await settle();
      const box = must(document.querySelector<HTMLElement>(".ag-back"), "window");
      expect(box.textContent).toContain("pay/•••• 4242.txt");
      expect(box.textContent).toContain("Sent card •••• 4242 to Sam");
      noneShown(document.body);
      await act(() => must(box.querySelector<HTMLInputElement>("input[type=checkbox]"), "box").click());
      await act(async () => must([...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Go back"), "Go back").click());
      await settle();
      expect(goBack).toHaveBeenCalledWith("m2", { keep: [path], apps: [] });
      expect([...document.querySelectorAll("[role=alert]")].map((e) => e.textContent)).toContain("Could not change card •••• 4444.");
      noneShown(document.body);
    });
  });

  describe("Replay's world at a step", () => {
    it("shows the step, the file, the file as it was and the change since masked", async () => {
      const step: WorldStep = { id: "r1:s1", runId: "r1", stepId: "s1", turn: 1, title: "Save card 4242 4242 4242 4242", status: "ok",
        files: ["cards/4242424242424242.json"], outside: false, simulated: false, app: "files", undo: "back" } as WorldStep;
      const file = { label: "cards/4242424242424242.json", state: "changed", existedThen: true, existsNow: true, [THEN]: "card: 4242 4242 4242 4242\nrouting 021000021",
        diff: { path: "cards/4242424242424242.json", unified: PATCH, additions: 1, deletions: 1 }, changedHere: true, laterChanges: 1,
        summary: "Changed later by routing 021000021", app: "files" } as WorldFile;
      const world: WorldAt = { turn: 1, total: 1, step, steps: [step], laterInTurn: [], files: [file], apps: [], readOnly: [] };
      const before = structuredClone(world);
      const c = { replayWorld: async () => world };
      const conv = { id: "conv_1", items: [], checkpoints: [] } as unknown as Conversation;
      await act(() => render(<ReplayWorld c={c as never} conv={conv} runs={{}} turn={1} />, env.root));
      await settle();
      expect(env.root.textContent).toContain("Save card •••• 4242");
      for (const label of ["Show the change since", "Show the file as it was"]) {
        await act(() => must([...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label), label).click());
      }
      expect(must(env.root.querySelector(".ag-replay-world-text")).textContent).toBe("card: •••• •••• •••• 4242\nrouting ••••••021");
      expect(must(env.root.querySelector(".diff")).textContent).toContain("\"routing\": \"••••••021\"");
      noneShown(env.root);
      expect(world).toEqual(before);
    });
  });
});

describe("Stain · tasks", () => {
  /** Four or more digits in a row, or a card's groups: anything a masked line must not show. */
  const DIGIT_RUN = /\d{4}[\s.-]*\d{2}|\d{5,}/;

  const MAIL_PROMPT = "Pay the ferry for Saturday with the card 4242 4242 4242 4242 and send me the receipt";
  /** A nineteen-digit card the store's cut leaves sixteen digits of, which pass the Luhn check on their own. */
  const CARD19 = "Pay the harbour ferry deposit, card 4242 4242 4242 4242 105 and file it";
  /** A cut as round two hundred and sixty-nine's note writes it: fourteen digits the shared rule reads as a whole card. */
  const CUT14 = "Pay the harbour ferry deposit, 4242 - 4242 - 4242 - 42…";

  describe("titles cut by the store", () => {
    it("leaves digits the shared rule cannot read as a whole, or reads a cut as a 14-digit card", () => {
      const cut = titleFrom(MAIL_PROMPT);
      expect(cut).toBe("Pay the ferry for Saturday with the card 4242 4242 4242…");
      expect(numbersMasked(cut)).toBe(cut);
      // The shared rule reads what is left as a card, so masking it as a whole shows the cut's last four, not the card's.
      expect(numbersMasked(CARD19)).toBe("Pay the harbour ferry deposit, card •••• 2105 and file it");
      const cut19 = titleFrom(CARD19);
      expect(cut19).toBe("Pay the harbour ferry deposit, card 4242 4242 4242 4242…");
      expect(numbersMasked(cut19)).toBe("Pay the harbour ferry deposit, card •••• 4242…");
      expect(numbersMasked(CUT14)).toBe("Pay the harbour ferry deposit, •••• 4242…");
    });

    it("closedCutAt finds the stretch that ends right at a closing “…”, unless glued to a letter", () => {
      expect(closedCutAt(CUT14)).toBe(CUT14.indexOf("4242"));
      expect(closedCutAt("Pay card 4242 4242…")).toBe(9);
      expect(closedCutAt("Pay card 4242 4242")).toBe(-1);
      expect(closedCutAt("Pay the ferry…")).toBe(-1);
      expect(closedCutAt("Ship release v2…")).toBe(-1);
      expect(closedCutAt("…")).toBe(-1);
    });

    it("titleMasked with no whole text hides every digit at a cut “…”, not a last four the card may not have", () => {
      expect(titleMasked(CUT14, undefined)).toBe("Pay the harbour ferry deposit, •••• - •••• - •••• - ••…");
      expect(titleMasked(titleFrom(CARD19), undefined)).toBe("Pay the harbour ferry deposit, card •••• •••• •••• ••••…");
      expect(titleMasked(titleFrom(MAIL_PROMPT), undefined)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
      // An order number at the cut is hidden too: nothing says it is not a number cut in two.
      expect(titleMasked("Chase the refund for the ferry booking, order 12345678…", undefined)).toBe("Chase the refund for the ferry booking, order ••••••••…");
      // Not closed with "…", or glued to a letter, or nothing at the cut: masked as before.
      expect(titleMasked("Pay card 4242 4242 4242 4242", undefined)).toBe("Pay card •••• 4242");
      expect(titleMasked("Ship release v2…", undefined)).toBe("Ship release v2…");
      expect(titleMasked("Pay card 4242 4242 4242 4242 for the…", undefined)).toBe("Pay card •••• 4242 for the…");
    });

    it("read against its whole text, as before: the whole decides, so a date or an order number stays as written", () => {
      const cut19 = titleFrom(CARD19);
      expect(cutNumberAt(cut19, CARD19)).toBe(cut19.indexOf("4242"));
      expect(titleMasked(cut19, CARD19)).toBe("Pay the harbour ferry deposit, card •••• •••• •••• ••••…");
      // A card left whole before the cut is masked by its own last four.
      const whole = "Pay the ferry deposit, card 4242 4242 4242 4242 and then file the receipt with the bank";
      expect(titleMasked(titleFrom(whole), whole)).toBe("Pay the ferry deposit, card •••• 4242 and then…");
      const order = "Chase the refund for the ferry booking, order 12345678 9 which never arrived on time";
      expect(titleMasked(titleFrom(order), order)).toBe(titleFrom(order));
      // A sub-agent's step (cut at seventy, no "…") with no task: masked as a whole, as before.
      expect(stepTitleMasked({ title: "Sub-agent · Pay card 4242 4242 4242 4242", subRunId: "s1", input: {} })).toBe("Sub-agent · Pay card •••• 4242");
    });
  });

  describe("runTitleOwn, runTitleShown and runErrorShown", () => {
    it("only a run the person started keeps its title as written", () => {
      expect(runTitleOwn({ origin: "ui" })).toBe(true);
      expect(runTitleOwn({ origin: "ui", triggerSource: " " })).toBe(true);
      expect(runTitleOwn({ origin: "worker" })).toBe(false);
      for (const triggerSource of ["mail:m1", "task:t1", "handoff:conv_9", "trigger:tr1", "deadletter:d1"]) expect(runTitleOwn({ origin: "ui", triggerSource })).toBe(false);
      const own = { title: "Pay card 4242 4242 4242 4242", origin: "ui" as const };
      expect(runTitleShown(own)).toBe(own.title);
      expect(runTitleShown({ ...own, triggerSource: "mail:m1" })).toBe("Pay card •••• 4242");
      expect(runTitleShown({ ...own, origin: "worker" })).toBe("Pay card •••• 4242");
    });

    it("a cut title is read against the run's prompt where it is held, else hidden at its cut", () => {
      const r = { title: titleFrom(MAIL_PROMPT), origin: "worker" as const, triggerSource: "mail:m1" };
      expect(runTitleShown(r, MAIL_PROMPT)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
      expect(runTitleShown(r)).toBe("Pay the ferry for Saturday with the card •••• •••• ••••…");
      // A routing number the cut left whole is masked by its last three where the prompt shows it whole; else all hidden.
      const routing = "Wire the harbour ferry deposit to routing 021 000 021 before Friday please";
      expect(titleFrom(routing)).toBe("Wire the harbour ferry deposit to routing 021 000 021…");
      expect(runTitleShown({ title: titleFrom(routing), origin: "worker" }, routing)).toBe("Wire the harbour ferry deposit to routing •••••• 021…");
      expect(runTitleShown({ title: titleFrom(routing), origin: "worker" })).toBe("Wire the harbour ferry deposit to routing ••• ••• •••…");
    });

    it("an error is masked; one the summary cut through a number hides what is left of it", () => {
      expect(runErrorShown("Declined: card 4242 4242 4242 4242 was refused")).toBe("Declined: card •••• 4242 was refused");
      expect(runErrorShown("Timed out on 2026-12-14")).toBe("Timed out on 2026-12-14");
      const pad = "x".repeat(RUN_ERROR_CHARS - "The bank said: card 4242 4242".length);
      const whole = `${pad}The bank said: card 4242 4242 4242 4242 was refused`;
      const saved = run("r", { status: "error", error: whole });
      const cut = must(runSummary(saved).error);
      expect(cut.length).toBe(RUN_ERROR_CHARS);
      expect(cut.endsWith("card 4242 4242")).toBe(true);
      expect(numbersMasked(cut)).toBe(cut);
      expect(runErrorShown(cut, whole)).toBe(`${pad}The bank said: card •••• ••••…`);
      expect(runErrorShown(cut)).toBe(`${pad}The bank said: card •••• ••••…`);
      // Read against the whole error, a date at the cut stays as written; the whole error itself is masked as any.
      const dated = `${"y".repeat(RUN_ERROR_CHARS - "Failed on 2026-12".length)}Failed on 2026-12-14 at the bank`;
      expect(runErrorShown(dated.slice(0, RUN_ERROR_CHARS), dated)).toBe(dated.slice(0, RUN_ERROR_CHARS));
      const exact = `${"z".repeat(RUN_ERROR_CHARS - 19)}4242 4242 4242 4242`;
      expect(runErrorShown(exact, exact)).toBe(`${"z".repeat(RUN_ERROR_CHARS - 19)}•••• 4242`);
    });
  });

  // ---------------------------------------------------------------- the page

  type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

  function stub() {
    const data = new Map<string, unknown>();
    const views: unknown[] = [];
    const mini = {
      context: { workspace: "test" }, settings: {},
      on() { return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        return cap === "actions.invoke" && op === "skills" ? { skills: [] } : { actions: [] };
      },
      capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => [] },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, views };
  }

  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const until = async (check: () => void) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
  const run = (id: string, o: Partial<Run> = {}): Run => ({ id, conversationId: `conv_${id}`, title: "Tidy Downloads", prompt: "Tidy Downloads", status: "done", startedAt: Date.now(), endedAt: Date.now() + 1, mode: "ask", research: false, maxSteps: 25, steps: [], tokens: { inputTokens: 1, outputTokens: 1 }, ...o } as Run);
  const rowWith = (text: string) => must([...env.root.querySelectorAll<HTMLElement>(".trow")].find((r) => r.textContent?.includes(text)), `row with ${text}`);
  const shown = (el: ParentNode) => [
    el.textContent ?? "",
    ...[...el.querySelectorAll("[title], [aria-label]")].flatMap((n) => [n.getAttribute("title") ?? "", n.getAttribute("aria-label") ?? ""]),
  ].join("\n");

  describe("the Tasks page", () => {
    it("masks a mail's, a task's and a hand-off's run title and a failed run's error; the person's own run is as written", async () => {
      const { mini, views } = stub();
      const c = new Controller(mini as never, env.init);
      env.controllers.push(c);
      await c.load();
      const mail = run("r_mail", { title: "Pay card 4242 4242 4242 4242 for the ferry", prompt: "Pay card 4242 4242 4242 4242 for the ferry", origin: "worker", triggerSource: "mail:m1" });
      const task = run("r_task", { title: titleFrom(CARD19), prompt: CARD19, origin: "worker", triggerSource: "task:t1", status: "error", error: "Declined: routing 021000021 was refused" });
      const handoff = run("r_hand", { title: titleFrom(MAIL_PROMPT), prompt: MAIL_PROMPT, origin: "ui", triggerSource: "handoff:conv_9" });
      const going = run("r_going", { title: "Send 4111 1111 1111 1111 the invoice", prompt: "Send 4111 1111 1111 1111 the invoice", origin: "worker", triggerSource: "trigger:tr1", status: "running", endedAt: undefined });
      const own = run("r_own", { title: "Keep card 5555 5555 5555 4444 on file", prompt: "Keep card 5555 5555 5555 4444 on file", origin: "ui" });
      for (const r of [mail, task, handoff, going, own]) await c.store.saveRun(r);
      const before = await Promise.all([mail, task, handoff, going, own].map((r) => c.store.getRun(r.id)));

      await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, env.root));
      await until(() => expect(c.state.tasks.runs.length).toBe(5));

      const mailRow = rowWith("Pay card •••• 4242 for the ferry");
      expect(shown(mailRow)).not.toMatch(DIGIT_RUN);
      expect(mailRow.querySelector(".t")?.getAttribute("title")).toBe("Pay card •••• 4242 for the ferry");
      // The task's run: its prompt is not held by this view (no run event), so its title is hidden at its cut.
      const taskRow = rowWith("card •••• •••• •••• ••••…");
      expect(shown(taskRow)).not.toMatch(DIGIT_RUN);
      expect(taskRow.textContent).toContain("Declined: routing •••••• 021 was refused");
      expect(shown(rowWith("with the card •••• •••• ••••…"))).not.toMatch(DIGIT_RUN);
      const goingRow = rowWith("Send •••• 1111 the invoice");
      expect(shown(goingRow)).not.toMatch(DIGIT_RUN);
      expect(goingRow.querySelector('[aria-label="Stop Send •••• 1111 the invoice"]')).not.toBeNull();
      expect(goingRow.querySelector('[aria-label="Control Send •••• 1111 the invoice"]')).not.toBeNull();
      // The person's own run keeps its words.
      expect(rowWith("Keep card 5555 5555 5555 4444 on file")).toBeTruthy();

      // Trace opens the run by its id, and the shell's "Opened … in a pane" names it masked.
      const trace = must([...mailRow.querySelectorAll("button")].find((b) => b.textContent?.trim() === "See steps"));
      await act(async () => { trace.click(); });
      expect(views.at(-1)).toEqual({ view: "run", params: { runId: "r_mail" }, slot: "pane", undoName: "Pay card •••• 4242 for the ferry" });

      // Nothing stored changed.
      const after = await Promise.all([mail, task, handoff, going, own].map((r) => c.store.getRun(r.id)));
      expect(after).toEqual(before);
      expect(after[1]?.error).toBe("Declined: routing 021000021 was refused");
      expect(c.state.tasks.runs.find((r) => r.id === "r_mail")?.title).toBe(mail.title);
    });

    it("reads a cut title against the run's prompt where the view holds the run", async () => {
      const { mini } = stub();
      const c = new Controller(mini as never, env.init);
      env.controllers.push(c);
      await c.load();
      const order = "Chase the refund for the ferry booking, order 12345678 9 which never arrived on time";
      const r = run("r_order", { title: titleFrom(order), prompt: order, origin: "worker", triggerSource: "mail:m2" });
      await c.store.saveRun(r);
      await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, env.root));
      await until(() => expect(c.state.tasks.runs.length).toBe(1));
      // Not held: hidden at its cut.
      expect(titleFrom(order)).toBe("Chase the refund for the ferry booking, order 12345678 9…");
      expect(rowWith("order •••••••• •…")).toBeTruthy();
      // Held (as a run event brings it): read against its prompt, so the order number stays as written.
      await act(async () => { c.set({ runs: { ...c.state.runs, [r.id]: r } }); });
      expect(rowWith(titleFrom(order))).toBeTruthy();
    });
  });
});
