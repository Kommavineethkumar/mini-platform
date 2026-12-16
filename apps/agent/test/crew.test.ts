// Labs: Crew. The switch and the concurrency the person picks, the pure model the card renders from (phases, the
// lead's state, the summary, the time running at once saved), the slot limit, and the loop honouring the limit.
import { describe, expect, it } from "vitest";
import { clampConcurrency, copyText, crewConcurrency, crewOn, crewPhase, crewStats, crewSummary, crewTitle, leadLabel, leadState, speedupLabel } from "../src/core/crew";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { Slots } from "../src/core/subagents";
import type { FanoutChild, ModelMessage, Run, Step } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const kid = (o: Partial<FanoutChild>): FanoutChild => ({ id: "k", subRunId: "", task: "Do a thing", status: "running", startedAt: 0, ...o });

describe("the Crew switch", () => {
  it("is the app setting labsCrew, off by default, and only true turns it on", () => {
    expect(crewOn({})).toBe(false);
    expect(crewOn({ labsCrew: "true" })).toBe(false);
    expect(crewOn({ labsCrew: true })).toBe(true);
    expect(readSettings({}).labsCrew).toBe(false);
    expect(readSettings({ labsCrew: true }).labsCrew).toBe(true);
  });

  it("sets no limit of its own while off, and clamps the person's pick to 1..4 while on", () => {
    expect(crewConcurrency({ crewConcurrency: 1 })).toBeUndefined();
    expect(readSettings({ crewConcurrency: 2 }).fanoutConcurrency).toBeUndefined();
    expect(crewConcurrency({ labsCrew: true })).toBe(4);
    expect(crewConcurrency({ labsCrew: true, crewConcurrency: 2 })).toBe(2);
    expect(crewConcurrency({ labsCrew: true, crewConcurrency: "3" })).toBe(3);
    expect(crewConcurrency({ labsCrew: true, crewConcurrency: 0 })).toBe(1);
    expect(crewConcurrency({ labsCrew: true, crewConcurrency: 99 })).toBe(4);
    expect(crewConcurrency({ labsCrew: true, crewConcurrency: "lots" })).toBe(4);
    expect(readSettings({ labsCrew: true, crewConcurrency: 2 }).fanoutConcurrency).toBe(2);
    expect(clampConcurrency(2.7)).toBe(2);
  });
});

describe("the crew model", () => {
  it("names each sub-agent's phase, and a running one that tries again is retrying", () => {
    expect(crewPhase(kid({ status: "waiting" }))).toBe("queued");
    expect(crewPhase(kid({ status: "running", lastAction: "Read file · docs/pricing.md" }))).toBe("working");
    expect(crewPhase(kid({ status: "running", lastAction: "Fetch page, attempt 2" }))).toBe("retrying");
    expect(crewPhase(kid({ status: "running", lastAction: "Failed, retrying in 1s" }))).toBe("retrying");
    expect(crewPhase(kid({ status: "done" }))).toBe("returned");
    expect(crewPhase(kid({ status: "error" }))).toBe("failed");
    expect(crewPhase(kid({ status: "interrupted" }))).toBe("stopped");
  });

  it("says what the lead is doing: waiting on its crew, writing the summary, done or stopped", () => {
    const working: Pick<Step, "status" | "children"> = { status: "running", children: [kid({ status: "running" }), kid({ status: "running" }), kid({ status: "waiting" })] };
    expect(leadLabel(leadState(working, { status: "running" }))).toBe("2 working, 1 waiting");
    const back: Pick<Step, "status" | "children"> = { status: "ok", children: [kid({ status: "done" }), kid({ status: "error" })] };
    expect(leadState(back, { status: "running" })).toEqual({ kind: "merging" });
    expect(leadLabel(leadState(back, { status: "running" }))).toBe("Writing summary");
    expect(leadState(back, { status: "done" })).toEqual({ kind: "done" });
    expect(leadState(back)).toEqual({ kind: "done" });
    expect(leadState({ status: "stopped", children: back.children })).toEqual({ kind: "stopped" });
    expect(leadState(working, { status: "interrupted" })).toEqual({ kind: "stopped" });
  });

  it("takes the lead's next words after the fan-out as the summary, and stops at its next step", () => {
    const run: Pick<Run, "segments" | "steps"> = { steps: [], segments: [
      { type: "text", text: "Splitting this four ways." },
      { type: "step", stepId: "f1" },
      { type: "thinking", text: "Merging." },
      { type: "text", text: "We charge more than Notewise." },
      { type: "text", text: "Three changes would close the gap." },
      { type: "step", stepId: "s2" },
      { type: "text", text: "Saved it to Notes." },
    ] };
    expect(crewSummary(run, "f1")).toBe("We charge more than Notewise.\n\nThree changes would close the gap.");
    expect(crewSummary(run, "missing")).toBe("");
    expect(crewSummary({ steps: [], segments: [{ type: "step", stepId: "f1" }] }, "f1")).toBe("");
    expect(crewSummary(undefined, "f1")).toBe("");
  });

  it.each(["virtualKind", "children"])("uses stored Crew step identity (%s), not its action label", (evidence) => {
    const step = (id: string, action: string): Step => ({ id, title: id, kind: "tool", action, status: "ok", startedAt: 10 });
    const first: Step = { ...step("first", "fictional_early"), virtualKind: "fanout" };
    const helper = step("helper", "delegate_parallel");
    const prefix: Run["segments"] = [{ type: "step", stepId: first.id }, { type: "step", stepId: helper.id }];
    const words = { type: "text", text: "Fictional conclusion." } as const;
    expect(crewSummary({ steps: [first, helper], segments: [...prefix, words] }, first.id)).toBe(words.text);

    const later: Step = {
      ...step("later", "fictional_later"),
      ...(evidence === "virtualKind" ? { virtualKind: "fanout" } : { children: [kid({ status: "done" })] }),
    };
    const run = { steps: [first, helper, later], segments: [...prefix, { type: "step", stepId: later.id } as const, words] };
    expect(crewSummary(run, later.id)).toBe(words.text);
    expect(crewSummary(run, first.id)).toBe("");
  });

  it("adds up tokens and cost, and compares the wall time with one after another", () => {
    const children = [
      kid({ status: "done", startedAt: 0, endedAt: 7_800, tokens: { inputTokens: 30_000, outputTokens: 1_200 } }),
      kid({ status: "done", startedAt: 0, endedAt: 6_800, tokens: { inputTokens: 19_000, outputTokens: 500 } }),
      kid({ status: "done", startedAt: 100, endedAt: 8_300, tokens: { inputTokens: 28_000, outputTokens: 900 } }),
      kid({ status: "error", startedAt: 100, endedAt: 7_100 }),
      kid({ status: "waiting", startedAt: 50 }),
    ];
    const s = crewStats(children, 10_000, () => ({ usd: 0.01, unpriced: true }));
    expect(s.tokens).toBe(79_600);
    expect(s.usd).toBeCloseTo(0.03);
    expect(s.estimated).toBe(true);
    expect(s.wallMs).toBe(8_300);
    expect(s.sequenceMs).toBe(7_800 + 6_800 + 8_200 + 7_000);
    expect(s.speedup).toBe(3.6);
    expect(speedupLabel(s)).toBe("3.6× faster than one after another");
    expect(s).toMatchObject({ returned: 3, total: 5 });
  });

  it("claims no speed-up when the sub-agents ran one after another, and counts a running one up to now", () => {
    const serial = crewStats([kid({ status: "done", startedAt: 0, endedAt: 1_000 }), kid({ status: "done", startedAt: 1_000, endedAt: 2_000 })], 5_000, () => ({ usd: 0, unpriced: false }));
    expect(serial.speedup).toBe(0);
    expect(speedupLabel(serial)).toBe("");
    const live = crewStats([kid({ status: "running", startedAt: 1_000 })], 4_000, () => ({ usd: 0, unpriced: false }));
    expect(live.wallMs).toBe(3_000);
    expect(crewStats([], 1, () => ({ usd: 0, unpriced: false })).wallMs).toBe(0);
  });

  it("shortens a task to a card title at a word, and copies the summary with each result", () => {
    expect(crewTitle("Compare Notewise seat pricing. Then write it down.")).toBe("Compare Notewise seat pricing");
    expect(crewTitle("Map the Driftboard business tier and every one of its paid add-ons in detail")).toBe("Map the Driftboard business tier and…");
    expect(copyText("Three changes would close the gap.", [
      { task: "Notewise seat pricing", status: "done", summary: "Notewise undercuts us." },
      { task: "Quillstack discounts", status: "error" },
    ])).toBe("Three changes would close the gap.\n\nSub-agents:\n- Notewise seat pricing: Notewise undercuts us.\n- Quillstack discounts: Failed");
  });
});

describe("slots", () => {
  it("lets at most its size through at once, in the order they asked", async () => {
    const slots = new Slots(2);
    let busy = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4, 5].map((n) => slots.run(async () => {
      busy++;
      peak = Math.max(peak, busy);
      order.push(n);
      await new Promise((r) => setTimeout(r, 5));
      busy--;
    })));
    expect(peak).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });

  it("frees its slot when a task fails", async () => {
    const slots = new Slots(1);
    await expect(slots.run(async () => { throw new Error("no"); })).rejects.toThrow("no");
    await expect(slots.run(async () => 7)).resolves.toBe(7);
  });
});

describe("the loop honours the person's limit", () => {
  const reads = () => [action("notes.list.v1"), action("files.list.v1")];
  const three = { tasks: [{ id: "a", task: "Count A", mode: "read" }, { id: "b", task: "Count B", mode: "read" }, { id: "c", task: "Count C", mode: "read" }] };

  const fanout = async (fanoutConcurrency?: number) => {
    let busy = 0;
    let peak = 0;
    const child = async (_req: { messages: ModelMessage[] }) => {
      busy++;
      peak = Math.max(peak, busy);
      await new Promise((r) => setTimeout(r, 20));
      busy--;
      return [text("counted"), done()];
    };
    const p = new FakePlatform({
      actions: reads(),
      script: [[tool("f", "delegate_parallel", three), done("tool_use")], child, child, child, [text("All counted."), done()]],
    });
    const r = await runTurn(p, { text: "Count three", options: opts(fanoutConcurrency === undefined ? {} : { fanoutConcurrency }) });
    const step = r.run.steps.find((s) => s.virtualKind === "fanout")!;
    return { peak, step };
  };

  it("runs one at a time when the person picked 1", async () => {
    const { peak, step } = await fanout(1);
    expect(peak).toBe(1);
    expect(step.children!.map((c) => c.status)).toEqual(["done", "done", "done"]);
  });

  it("runs two at a time when the person picked 2", async () => {
    expect((await fanout(2)).peak).toBe(2);
  });

  it("keeps the loop's own limit when there is none of the person's", async () => {
    expect((await fanout()).peak).toBe(3);
  });

  it("does not start the sub-agents still waiting for a slot once the run is stopped", async () => {
    const ctl = new AbortController();
    let started = 0;
    const child = async (_req: { messages: ModelMessage[] }) => {
      started++;
      ctl.abort();
      await new Promise((r) => setTimeout(r, 10));
      return [text("partial"), done()];
    };
    const p = new FakePlatform({
      actions: reads(),
      script: [[tool("f", "delegate_parallel", three), done("tool_use")], child, child, child, [text("Stopped."), done()]],
    });
    const r = await runTurn(p, { text: "Count three", signal: ctl.signal, options: opts({ fanoutConcurrency: 1 }) });
    const step = r.run.steps.find((s) => s.virtualKind === "fanout");
    expect(started).toBe(1);
    expect(step?.children?.map((c) => c.status === "stopped" && !!c.endedAt)).toEqual([true, true, true]);
    expect(step?.children?.[2].summary).toBe("Stopped before it started.");
  });
});
