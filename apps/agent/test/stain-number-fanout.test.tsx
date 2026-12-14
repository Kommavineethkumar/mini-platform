// @vitest-environment happy-dom
// Round two hundred and thirty-nine: a parallel fan-out's child cards, and the crew's plan, cards and Copy summary (Labs:
// Crew), show a card or routing number masked where the thread, the Inspector and the run inspector mask a step: each
// child's task, report, last action and error. A fan-out drawn outside them is as before, and the step and its children
// (the tasks the sub-agents were sent) are unchanged. Round two hundred and sixty-three: the lead's own summary under the
// crew is shown masked too, and Copy summary still copies it as written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { NumbersMasked, childMasked } from "../src/ui/numbersShown";
import { StepRow, StepsBlock } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111 1111", "4000 0566"];

/** All a person can read or hear in `el`: its text and every title, accessible name and placeholder. */
function everything(el: ParentNode): string {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label", "placeholder"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
}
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

let root: HTMLElement;
let copied: string[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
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
    await act(() => render(<StepsBlock steps={[step]} run={runOf([step])} c={lite} />, root));
    const cards = [...root.querySelectorAll<HTMLElement>(".fan-child")];
    expect(cards).toHaveLength(4);
    expect(cards.map((k) => k.querySelector(".fan-task")?.textContent)).toEqual([
      "Pay card •••• 4242 for the ferry", "Check card •••• 4444", "Refund card •••• 5556", "Order 1234, version 1.2.3 on 2026-12-10",
    ]);
    expect(must(cards[0]).getAttribute("aria-label")).toContain("Pay card •••• 4242 for the ferry");
    expect(must(cards[0]?.querySelector(".fan-task")).getAttribute("title")).toBe("Pay card •••• 4242 for the ferry");
    expect(must(cards[0]?.querySelector(".fan-report")).textContent).toBe("Charged card •••• 4242; routing •••••• 021 used.");
    expect(must(cards[1]?.querySelector(".fan-report")).textContent).toBe("Fill card •••• 1111");
    expect(must(cards[2]?.querySelector(".fan-report.error")).textContent).toBe("Declined: card •••• 5556");
    noneShown(root, "fan-out");
    expect(step).toEqual(fanStep());
  });

  it("are masked in the Inspector's rows too, and as written in a step row drawn on its own", async () => {
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={fanStep()} c={lite} /></NumbersMasked.Provider>, root));
    noneShown(root, "masked row");
    await act(() => render(null, root));
    await act(() => render(<StepRow step={fanStep()} c={lite} />, root));
    expect(must(root.querySelector(".fan-task")).textContent).toBe("Pay card 4242 4242 4242 4242 for the ferry");
    expect(must(root.querySelector(".fan-report")).textContent).toContain("4242-4242-4242-4242");
  });
});

// ---------------------------------------------------------------- Labs: Crew

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings, on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

const LEAD_SAID = "Paid card 4242 4242 4242 4242 as asked.";
const leadRun = (step: Step): Run => ({
  id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay", status: "done", startedAt: 900, endedAt: 12_000, mode: "ask", research: false, maxSteps: 25, model: "claude-opus",
  steps: [step], segments: [{ type: "step", stepId: step.id }, { type: "text", text: LEAD_SAID }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});

async function crew() {
  const c = new Controller(stub({ labsCrew: true }) as never, init);
  controllers.push(c);
  await c.load();
  const step = fanStep({ status: "ok", endedAt: 9_000 });
  c.set({ runs: { r1: leadRun(step) } });
  return { c, step };
}

describe("the crew (Labs: Crew)", () => {
  it("shows each sub-agent's task, report and last action masked in the plan, the cards and Copy summary; the lead's summary masked, copied as written", async () => {
    const { c, step } = await crew();
    await act(() => render(<NumbersMasked.Provider value={true}><StepRow step={step} c={c} /></NumbersMasked.Provider>, root));
    const card = must(root.querySelector<HTMLElement>(".crew"), "crew");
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
    await act(() => render(<StepRow step={step} c={c} />, root));
    expect(must(root.querySelector(".crew-plan li")).textContent).toBe("Pay card 4242 4242 4242 4242 for the ferry");
    expect(must(root.querySelector(".crew-msnip")).textContent).toContain("4242-4242-4242-4242");
  });
});
