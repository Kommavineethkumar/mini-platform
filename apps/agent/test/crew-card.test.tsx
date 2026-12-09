// @vitest-environment happy-dom
// Labs: Crew in a real DOM. With the lab off a fan-out is today's grid; with it on it is a lead, its crew and the merged
// summary, and the person's pick of how many run at once is saved as the app setting.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const saved: Record<string, unknown>[] = [];
  const mini = {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) {
      saved.push(patch);
      Object.assign(settings, patch);
      return settings;
    },
  };
  return { mini, saved };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

async function setup(settings: Record<string, unknown>) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}

const kids = (): FanoutChild[] => [
  { id: "k1", subRunId: "", task: "Compare Notewise seat pricing and limits with our Team plan", model: "claude-sonnet", status: "done", summary: "Notewise undercuts our Team plan.", tokens: { inputTokens: 30_000, outputTokens: 1_200 }, startedAt: 1_000, endedAt: 8_800 },
  { id: "k2", subRunId: "", task: "Find the Quillstack annual discount and trial terms", model: "claude-haiku", status: "running", lastAction: "Fetch page, attempt 2", startedAt: 1_000 },
  { id: "k3", subRunId: "", task: "Map the Driftboard business tier", status: "waiting", startedAt: 1_000 },
];
const fanStep = (o: Partial<Step> = {}): Step => ({ id: "f1", kind: "tool", action: "delegate_parallel", virtual: "delegate", virtualKind: "fanout", title: "Parallel sub-agents · 3 tasks", status: "running", startedAt: 1_000, children: kids(), ...o });
const leadRun = (step: Step, o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Pricing", prompt: "Compare our pricing", status: "running", startedAt: 900, mode: "ask", research: false, maxSteps: 25, model: "claude-opus",
  steps: [step], segments: [{ type: "step", stepId: step.id }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});

describe("Labs: Crew", () => {
  it("leaves today's fan-out grid alone while the lab is off", async () => {
    const { c } = await setup({});
    await act(() => render(<StepRow step={fanStep()} c={c} />, root));
    expect(root.querySelector(".fan-card")).toBeTruthy();
    expect(root.querySelector(".crew")).toBeNull();
  });

  it("shows the lead, its plan and a live card per sub-agent while they work", async () => {
    const { c } = await setup({ labsCrew: true });
    const step = fanStep();
    c.set({ runs: { r1: leadRun(step) } });
    await act(() => render(<StepRow step={step} c={c} />, root));
    expect(root.querySelector(".fan-card")).toBeNull();
    const crew = root.querySelector(".crew")!;
    expect(crew.getAttribute("aria-label")).toBe("Lead and 3 sub-agents: 1 working, 1 waiting");
    expect(crew.querySelector(".crew-lead")!.textContent).toContain("claude-opus");
    expect([...crew.querySelectorAll(".crew-plan li")].map((li) => li.textContent)).toEqual(kids().map((k) => k.task));
    const members = [...crew.querySelectorAll<HTMLElement>(".crew-member")];
    expect(members.map((m) => m.getAttribute("data-phase"))).toEqual(["returned", "retrying", "queued"]);
    expect(members[0]!.querySelector(".crew-mtitle")!.textContent).toBe("Compare Notewise seat pricing and limits…");
    expect(members[0]!.querySelector(".crew-msnip")!.textContent).toBe("Notewise undercuts our Team plan.");
    expect(members[0]!.querySelector(".crew-mmeta")!.textContent).toMatch(/31K tokens · \$0\.\d{3}/);
    expect(members[1]!.querySelector(".crew-mline")!.textContent).toBe("Fetch page, attempt 2");
    expect(members[2]!.querySelector(".crew-mline")!.textContent).toBe("Waiting for a free slot");
    // Each sub-agent keeps one colour on its plan line and its card.
    expect(members[1]!.style.getPropertyValue("--c")).toBe(crew.querySelectorAll<HTMLElement>(".crew-plan li")[1]!.style.getPropertyValue("--c"));
    expect(crew.querySelector(".crew-summary")!.textContent).toContain("1 of 3 returned");
    expect(crew.querySelector(".crew-summary")!.textContent).toContain("The lead merges what the sub-agents return.");
    expect(crew.querySelector(".crew-note")!.textContent).toBe("Applies to the next split");
    expect([...crew.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(true);
  });

  it("shows the merged summary, what it cost and how much faster running at once was", async () => {
    const { c } = await setup({ labsCrew: true });
    const done: FanoutChild[] = [
      { ...kids()[0]! },
      { ...kids()[1]!, status: "done", summary: "Quillstack gives 20% off yearly.", tokens: { inputTokens: 20_000, outputTokens: 800 }, endedAt: 9_300 },
      { ...kids()[2]!, status: "done", summary: "SSO is a paid add-on.", tokens: { inputTokens: 24_000, outputTokens: 700 }, endedAt: 8_100 },
    ];
    const step = fanStep({ status: "ok", children: done, endedAt: 9_300 });
    c.set({ runs: { r1: leadRun(step, { status: "done", endedAt: 12_000, segments: [{ type: "step", stepId: "f1" }, { type: "text", text: "We charge more than Notewise for a smaller package." }] }) } });
    await act(() => render(<StepRow step={step} c={c} />, root));
    const crew = root.querySelector(".crew")!;
    expect(crew.getAttribute("aria-label")).toBe("Lead and 3 sub-agents: Done");
    const summary = crew.querySelector(".crew-summary")!;
    expect(summary.textContent).toContain("Merged 3 results");
    expect(summary.querySelector(".crew-sbody")!.textContent).toContain("We charge more than Notewise for a smaller package.");
    const stats = Object.fromEntries([...summary.querySelectorAll(".crew-stats div")].map((d) => [d.querySelector("dt")!.textContent, d.querySelector("dd")!.textContent]));
    expect(stats.Tokens).toBe("77K");
    expect(stats["Wall time"]).toBe("8.3 s");
    expect(stats["One after another"]).toBe("23 s");
    expect(summary.querySelector(".crew-speed")!.textContent).toBe("2.8× faster than one after another");
    expect([...summary.querySelectorAll("button")].some((b) => b.textContent === "Copy summary")).toBe(true);
    expect(crew.querySelector(".crew-note")).toBeNull();
  });

  it("saves the person's pick of how many run at once", async () => {
    const { c, saved } = await setup({ labsCrew: true, crewConcurrency: 4 });
    await act(() => render(<StepRow step={fanStep()} c={c} />, root));
    const radios = () => [...root.querySelectorAll<HTMLButtonElement>('.crew-seg button')];
    expect(radios().map((r) => r.textContent)).toEqual(["1", "2", "3", "4"]);
    expect(radios().find((r) => r.getAttribute("aria-pressed") === "true")!.textContent).toBe("4");
    await act(async () => { radios()[1]!.click(); await Promise.resolve(); });
    expect(saved).toEqual([{ crewConcurrency: 2 }]);
  });
});
