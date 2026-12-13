// @vitest-environment happy-dom
// Round two hundred and forty-five: the "Halted safely" card under a stopped or paused run names the step it finished and
// the one it was stopped in, lists the plan steps, checklist items or sub-tasks left, what went through and a stop's
// reason with a card or routing number masked, in the thread and on the run inspector, as the steps above it do since round
// two hundred and thirty-six. Drawn on its own, outside the thread and the run inspector, it is as before. The run, its
// steps, its plan, checklist and sub-tasks are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { haltedSummary } from "../src/ui/halted";
import { HaltedCard } from "../src/ui/HaltedCard";
import { NumbersMasked, shownMasked } from "../src/ui/numbersShown";
import { RunBody } from "../src/ui/parts";
import { RunView } from "../src/ui/RunView";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242-4242", "4111 1111", "4000 0566", "021000021", "5555 5555"];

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
async function setup() {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
  await c.load();
  return c;
}
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const until = async (check: () => void | Promise<void>) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
const card = (within: ParentNode = root) => must(within.querySelector<HTMLElement>(".halted-card"), "the halted card");
const left = (within: ParentNode = root) => [...card(within).querySelectorAll(".halted-left li")].map((li) => li.textContent);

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
    expect(h.counts).toBe("1 of 3 sub-tasks is done, 1 failed; 1 is left.");
    expect(h.left).toEqual(["Fill card •••• 1111"]);
    expect(r).toEqual(before);
  });
});

describe("the halted card", () => {
  it("in the thread shows no card or routing number in full, and the run is unchanged", async () => {
    const c = await setup();
    const r = run();
    const before = structuredClone(r);
    await act(() => render(<RunBody run={r} c={c} />, root));
    const el = card();
    expect(el.textContent).toContain("It finished “Pay card •••• 4242” and stopped before the next step. 2 of 4 checklist items are done; 2 are left.");
    expect(left()).toEqual(["Wire to routing •••••• 021 on 2026-12-10", "Call +44 20 7946 0958 about card •••• 5556"]);
    expect(el.textContent).toContain("What went through: Fill card •••• 1111, Pay card •••• 4242.");
    noneShown(everything(el), "thread card");
    expect(r).toEqual(before);
  });

  it("on a paused run in the thread masks too", async () => {
    const c = await setup();
    await act(() => render(<RunBody run={run({ status: "running", paused: true, endedAt: undefined })} c={c} />, root));
    expect(card().textContent).toContain("It finished “Pay card •••• 4242” and is holding before the next step.");
    noneShown(everything(card()), "paused card");
  });

  it("keeps two items left that look the same once masked", async () => {
    const c = await setup();
    await act(() => render(<RunBody run={run({ todo: [
      { text: "Pay card 4242 4242 4242 4242", status: "pending" },
      { text: "Pay card 4000 0566 5566 4242", status: "pending" },
    ] })} c={c} />, root));
    expect(left().length).toBe(2);
  });

  it("on the run inspector masks", async () => {
    const c = await setup();
    await c.store.saveRun(run());
    await act(() => render(<RunView c={c} runId="r_halt" />, root));
    await until(() => expect(root.querySelector(".halted-card")).toBeTruthy());
    expect(card().textContent).toContain("“Pay card •••• 4242”");
    noneShown(everything(card()), "run inspector card");
  });

  it("drawn on its own is as written, and masked under NumbersMasked", async () => {
    await act(() => render(<HaltedCard run={run()} />, root));
    expect(card().textContent).toContain("“Pay card 4242 4242 4242 4242”");
    expect(left()).toEqual(["Wire to routing 021000021 on 2026-12-10", "Call +44 20 7946 0958 about card 4000-0566-5566-5556"]);
    await act(() => render(<NumbersMasked.Provider value={true}><HaltedCard run={run()} /></NumbersMasked.Provider>, root));
    noneShown(everything(card()), "card under NumbersMasked");
    await act(() => render(<HaltedCard run={run()} masked />, root));
    noneShown(everything(card()), "masked card");
  });
});
