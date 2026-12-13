// @vitest-environment happy-dom
// Round two hundred and fifty-one: a sub-agent's step is titled with its task cut by the engine at seventy characters (core/
// loop.ts), and its own run with the task's first sentence cut on a word (core/store.ts `titleFrom`), so a card or routing
// number can be cut in two ("card 4242 4242") and its first digits are no longer a number the shared rule finds. Where
// numbers are masked, those digits are hidden and the title closed with "…": the thread's row, its live lines, the
// sub-agent's card, the side panel's live line, the halted card and the run inspector's trace. What the engine stored, where
// it cut and the task as given are unchanged; dates, order numbers and titles cut elsewhere stay as written.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { titleFrom } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { haltedSummary } from "../src/ui/halted";
import { NumbersMasked, cutNumberAt, shownMasked, stepTitleMasked, titleMasked } from "../src/ui/numbersShown";
import { StepsBlock, SubagentCard, namedMasked } from "../src/ui/parts";
import { liveLine } from "../src/ui/panel/Thread";
import { RunView } from "../src/ui/RunView";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** The titles as the engine writes them (core/loop.ts `execDelegate`, `execDelegateParallel`, the hand-off). */
const delegated = (task: string, label = "Sub-agent") => `${label} · ${task.replace(/\s+/g, " ").slice(0, 70)}`;
const parallel = (task: string) => task.replace(/\s+/g, " ").slice(0, 70);
const handedTo = (task: string) => `Handed to Ops bot · ${task.replace(/\s+/g, " ").slice(0, 60)}`;

const CARD = "Book the ferry for the two of us on Saturday, paying by card 4242 4242 4242 4242 and send me the receipt";
const DOTTED = "Book the ferry for the two of us on Saturday, paying by card 4242.4242.4242.4242 and send me the receipt";
const ROUTING = "Wire the deposit for the cabin to the bank account at routing 021000021 today please";
const DATE = "Book the ferry for the two of us on Saturday the 10th, order 2026-12-10-4471 and send me the receipt";
const WHOLE = "Pay card 4242 4242 4242 4242 for the ferry on Saturday and then send me the receipt by mail";

/** Every first part of a number the engine's cut left, none of which may be shown where numbers are masked. */
const CUT = ["4242 4242", "4242.4242", "02100002", "021000021"];
const everything = (el: ParentNode): string => {
  const parts = [(el as HTMLElement).textContent ?? ""];
  for (const n of el.querySelectorAll<HTMLElement>("*")) {
    for (const a of ["title", "aria-label"]) {
      const v = n.getAttribute(a);
      if (v) parts.push(v);
    }
  }
  return parts.join("\n");
};
const noneShown = (text: string, what: string) => {
  for (const part of CUT) expect(text, `${what}: ${part}`).not.toContain(part);
};

const delegateStep = (task: string, o: Partial<Step> = {}): Step => ({
  id: "d1", kind: "tool", action: "agent.delegate.v1", virtual: "delegate", title: delegated(task), status: "ok", startedAt: 1, endedAt: 2,
  input: { task, mode: "read", maxSteps: 10 }, ...o,
});

describe("the engine's cut", () => {
  it("leaves the first part of a number the shared rule no longer finds", () => {
    expect(delegated(CARD)).toBe("Sub-agent · Book the ferry for the two of us on Saturday, paying by card 4242 4242");
    expect(shownMasked(delegated(CARD))).toBe(delegated(CARD));
    expect(delegated(ROUTING)).toMatch(/routing 02100002$/);
  });
});

describe("cutNumberAt and titleMasked", () => {
  it("hide the digits a cut card number left and close the title", () => {
    const title = delegated(CARD);
    expect(cutNumberAt(title, CARD)).toBe(title.indexOf("4242"));
    expect(titleMasked(title, CARD)).toBe("Sub-agent · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
    expect(titleMasked(delegated(DOTTED), DOTTED)).toBe("Sub-agent · Book the ferry for the two of us on Saturday, paying by card ••••.••••…");
  });

  it("hide a labelled routing number the cut ran through", () => {
    expect(titleMasked(delegated(ROUTING), ROUTING)).toBe("Sub-agent · Wire the deposit for the cabin to the bank account at routing ••••••••…");
  });

  it("read a role's label, a parallel task with no label and a hand-off the same way", () => {
    expect(titleMasked(delegated(CARD, "Explore"), CARD)).toBe("Explore · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
    expect(titleMasked(parallel(CARD), CARD)).toBe("Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
    const pay = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 please";
    expect(handedTo(pay)).toMatch(/card 4242 4242 4$/);
    expect(titleMasked(handedTo(pay), pay)).toBe("Handed to Ops bot · Pay the ferry for Saturday with the company card •••• •••• •…");
  });

  it("hide the number in a sub-agent's run title cut on a word", () => {
    const task = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 and send the receipt.";
    expect(titleFrom(task)).toBe("Pay the ferry for Saturday with the company card 4242…");
    expect(titleMasked(titleFrom(task), task)).toBe("Pay the ferry for Saturday with the company card ••••…");
    // The task as the step's input keeps it, with white space the engine folds.
    expect(titleMasked(titleFrom(`  ${task.replace("ferry for", "ferry\nfor")}`), `  ${task.replace("ferry for", "ferry\nfor")}`)).toBe("Pay the ferry for Saturday with the company card ••••…");
  });

  it("leave a date, an order number, a title that was not cut and a number the cut left whole as before", () => {
    expect(cutNumberAt(delegated(DATE), DATE)).toBe(-1);
    expect(titleMasked(delegated(DATE), DATE)).toBe(delegated(DATE));
    expect(titleMasked(delegated(WHOLE), WHOLE)).toBe("Sub-agent · Pay card •••• 4242 for the ferry on Saturday and then send m");
    const short = "Pay card 4242 4242 4242 4242";
    expect(titleMasked(delegated(short), short)).toBe("Sub-agent · Pay card •••• 4242");
    // Cut right after a whole number: the rule finds it in the title, as before.
    const exact = "Book the ferry for us on Saturday and pay by card: 4242 4242 4242 4242 and send the receipt";
    expect(delegated(exact)).toMatch(/card: 4242 4242 4242 4242$/);
    expect(titleMasked(delegated(exact), exact)).toBe("Sub-agent · Book the ferry for us on Saturday and pay by card: •••• 4242");
    expect(titleMasked("Pay card 4242 4242", undefined)).toBe("Pay card 4242 4242");
    expect(titleMasked("Read the notes", CARD)).toBe("Read the notes");
  });

  it("change nothing given", () => {
    const step = delegateStep(CARD);
    const before = structuredClone(step);
    expect(stepTitleMasked(step)).toMatch(/card •••• ••••…$/);
    expect(namedMasked(step).title).toMatch(/card •••• ••••…$/);
    expect(step).toEqual(before);
  });

  it("only for a sub-agent's or a hand-off's step", () => {
    const other: Step = { ...delegateStep(CARD), virtual: undefined, action: "tasks.add.v1" };
    expect(stepTitleMasked(other)).toBe(delegated(CARD));
    expect(stepTitleMasked({ ...other, subRunId: "sub_1" })).toMatch(/•••• ••••…$/);
    expect(stepTitleMasked({ ...other, virtual: "handoff" })).toMatch(/•••• ••••…$/);
    expect(stepTitleMasked(delegateStep(CARD), (t) => t.toUpperCase())).toBe("SUB-AGENT · BOOK THE FERRY FOR THE TWO OF US ON SATURDAY, PAYING BY CARD •••• ••••…");
  });
});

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

const lite = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;
const runOf = (steps: Step[], status: Run["status"]) => ({ id: "run_1", steps, status, startedAt: 1 }) as unknown as Run;

describe("the thread", () => {
  it("names a cut sub-agent's step with the digits hidden, in its row and the block's live line", async () => {
    const done = delegateStep(ROUTING, { id: "d0" });
    const going = delegateStep(CARD, { status: "running", endedAt: undefined });
    const steps = [structuredClone(done), structuredClone(going)];
    await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, root));
    const text = everything(root);
    expect(text).toContain("card •••• ••••…");
    noneShown(text, "thread");
    expect(steps).toEqual([done, going]);
  });

  it("names the sub-agent's card by its run's title or its step's, digits hidden", async () => {
    const task = "Pay the ferry for Saturday with the company card 4242 4242 4242 4242 and send the receipt.";
    const step = delegateStep(task, { subRunId: "sub_1" });
    const sub = { id: "sub_1", title: titleFrom(task), steps: [], status: "done", startedAt: 1 } as unknown as Run;
    await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={structuredClone(step)} sub={sub} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".sub-card")).getAttribute("aria-label")).toBe("Sub-task: Pay the ferry for Saturday with the company card ••••…");
    noneShown(everything(root), "card by its run");
    await act(() => render(null, root));
    await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={delegateStep(CARD, { subRunId: "sub_2" })} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".sub-card")).getAttribute("aria-label")).toMatch(/card •••• ••••…$/);
    noneShown(everything(root), "card by its step");
    await act(() => render(null, root));
    await act(() => render(<SubagentCard step={structuredClone(step)} sub={sub} />, root));
    expect(must(root.querySelector(".sub-card")).getAttribute("aria-label")).toBe(`Sub-task: ${titleFrom(task)}`);
  });

  it("names it so in the side panel's live line", () => {
    expect(liveLine({ status: "running" }, [delegateStep(CARD, { status: "running" })])).toBe("Sub-agent · Book the ferry for the two of us on Saturday, paying by card •••• ••••…");
    expect(liveLine({ status: "running" }, [{ status: "running", title: "Pay card 4242 4242 4242 4242" }])).toBe("Pay card •••• 4242");
  });
});

describe("the halted card", () => {
  it("quotes a cut sub-agent's step with the digits hidden, and as written with no mask", () => {
    const run = {
      id: "r_halt", conversationId: "c", title: "Ferry", prompt: "Ferry", status: "stopped", reason: "stopped", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
      steps: [delegateStep(ROUTING, { id: "a" }), delegateStep(CARD, { id: "b", status: "stopped" })], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
    } as unknown as Run;
    const before = structuredClone(run);
    const h = must(haltedSummary(run, 3, shownMasked));
    // The card's quote cuts a long title again, after the digits are hidden.
    expect(h.where).toContain("at routing •••••…”");
    expect(h.where).toContain("paying by card •••• •…”");
    noneShown(h.where, "halted");
    expect(must(haltedSummary(run)).where).toContain("paying by card 4242 4…”");
    expect(run).toEqual(before);
  });
});

describe("the run inspector", () => {
  it("names a cut sub-agent's step in its trace and rows with the digits hidden, and keeps the run as it ran", async () => {
    const c = new Controller(stub() as never, init);
    controllers.push(c);
    await c.load();
    const run = {
      id: "r_cut", conversationId: "conv_cut", title: "Ferry", prompt: "Ferry", status: "done", startedAt: 1, endedAt: 3, mode: "ask", research: false, maxSteps: 25,
      steps: [delegateStep(CARD, { id: "a" }), delegateStep(ROUTING, { id: "b", startedAt: 2, endedAt: 3 })], segments: [{ type: "text", text: "Done." }],
      tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
    } as unknown as Run;
    await c.store.saveRun(run);
    await act(() => render(<RunView c={c} runId="r_cut" />, root));
    await vi.waitFor(() => expect(root.querySelector(".trace")).toBeTruthy(), { timeout: 5000, interval: 5 });
    const trace = must(root.querySelector(".trace")).textContent ?? "";
    expect(trace).toContain("card •••• ••••…");
    expect(trace).toContain("routing ••••••••…");
    noneShown(everything(root), "run inspector");
    expect((await c.store.getRun("r_cut"))?.steps).toEqual(run.steps);
  });
});
