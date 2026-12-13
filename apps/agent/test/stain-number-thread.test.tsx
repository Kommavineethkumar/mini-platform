// @vitest-environment happy-dom
// Round two hundred and thirty-six: the thread's steps show a card or routing number masked, as the Inspector and the run
// inspector do: the block's live line, every row's title, line and error, its input and result, a sub-agent's name and
// report, the full output viewer a row opens, and the side panel's live line. A command copied to run again keeps it as
// written, and the steps, what they send and the stored output are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { NumbersMasked } from "../src/ui/numbersShown";
import { StepRow, StepsBlock, SubagentCard, namedMasked } from "../src/ui/parts";
import { liveLine } from "../src/ui/panel/Thread";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242424242424242", "4242-4242", "5555 5555", "021000021", "4111111111111111", "4111 1111"];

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
  for (const s of document.querySelectorAll("[role=dialog]")) s.remove();
  vi.restoreAllMocks();
});

const lite = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;
const runOf = (steps: Step[], status: Run["status"]) => ({ id: "run_1", steps, status, startedAt: 1 }) as unknown as Run;

const PAY: Step = {
  id: "s1", kind: "tool", action: "bank.pay.v1", title: "Pay card 4242 4242 4242 4242", summary: "routing 021000021 used",
  status: "ok", startedAt: 1, endedAt: 2,
  input: { card: "4242424242424242", routing: "021000021", note: "for 5555 5555 5555 4444", n: 4111111111111111 },
  output: { ok: true, receipt: "card 4242-4242-4242-4242" },
};
const CMD: Step = {
  id: "s2", kind: "tool", action: "terminal.run.v1", title: "Run", status: "ok", startedAt: 3, endedAt: 4,
  input: { command: "pay --card 4242424242424242" }, output: { stdout: "routing 021000021\ncharged 4242 4242 4242 4242", exitCode: 0 },
};

describe("namedMasked", () => {
  it("masks a step's title and input for a row, and leaves the step unchanged", () => {
    const step = structuredClone(PAY);
    const named = namedMasked(step);
    expect(named.title).toBe("Pay card •••• 4242");
    expect(named.input).toEqual({ card: "•••• 4242", routing: "•••••• 021", note: "for •••• 4444", n: "•••• 1111" });
    expect(named.output).toBe(step.output);
    expect(step).toEqual(PAY);
  });
});

describe("the thread's steps", () => {
  it("show each row's title, line, input and result masked; the steps are unchanged", async () => {
    const steps = [structuredClone(PAY), structuredClone(CMD)];
    await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, root));
    const rows = [...root.querySelectorAll<HTMLButtonElement>("button.step")];
    expect(rows).toHaveLength(2);
    expect(must(rows[0]?.querySelector(".t")).textContent).toBe("Pay card •••• 4242 · routing •••••• 021 used");
    for (const r of rows) await act(() => r.click());
    const text = root.textContent ?? "";
    expect(text).toContain('"card": "•••• 4242"');
    expect(text).toContain('"receipt": "card •••• 4242"');
    expect(must(root.querySelector(".term-view code")).textContent).toBe("$ pay --card ••••••••••••4242");
    noneShown(root, "thread");
    expect(steps).toEqual([PAY, CMD]);
  });

  it("show a failed step's error masked, open and closed", async () => {
    const failed = { ...structuredClone(PAY), status: "error", error: "Declined: card 4242 4242 4242 4242" } as Step;
    await act(() => render(<StepsBlock steps={[failed]} run={runOf([failed], "error")} c={lite} />, root));
    // An ended run folds its block unless a step needs the person: open it as a person would.
    if (!root.querySelector("button.step")) await act(() => must(root.querySelector<HTMLButtonElement>(".steps-toggle"), "toggle").click());
    expect(must(root.querySelector(".step-err")).textContent).toBe("Declined: card •••• 4242");
    noneShown(root, "failed");
  });

  it("name the step at work masked in the folded block's live line", async () => {
    const working = { ...structuredClone(PAY), id: "s3", status: "running", endedAt: undefined, output: undefined } as Step;
    await act(() => render(<StepsBlock steps={[working]} run={runOf([working], "running")} c={lite} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>(".steps-toggle"), "toggle").click());
    expect(root.querySelector("button.step")).toBeNull();
    expect(must(root.querySelector(".steps-now")).textContent).toBe("· Pay card •••• 4242");
    noneShown(root, "live line");
  });

  it("copy a command and its output masked, and the command alone as written, to run it again", async () => {
    const steps = [structuredClone(CMD)];
    await act(() => render(<StepsBlock steps={steps} run={runOf(steps, "running")} c={lite} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy command and output']"), "copy").click());
    expect(copied).toEqual(["$ pay --card ••••••••••••4242\nrouting ••••••021\ncharged •••• •••• •••• 4242"]);
    await act(() => render(null, root));
    const bare = [{ ...structuredClone(CMD), id: "s4", output: undefined } as Step];
    await act(() => render(<StepsBlock steps={bare} run={runOf(bare, "running")} c={lite} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy command']"), "copy").click());
    expect(copied[1]).toBe("$ pay --card 4242424242424242");
  });

  it("leave other numbers as written, and a row drawn on its own as before", async () => {
    const plain: Step = { id: "s5", kind: "tool", action: "notes.create.v1", title: "Order 1234, version 1.2.3 on 2026-12-10", status: "ok", startedAt: 1, endedAt: 2, input: { phone: "+44 20 7946 0958" } };
    await act(() => render(<StepsBlock steps={[plain]} run={runOf([plain], "running")} c={lite} />, root));
    expect(must(root.querySelector(".step .t")).textContent).toBe("Order 1234, version 1.2.3 on 2026-12-10");
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    expect(root.textContent).toContain("+44 20 7946 0958");
    await act(() => render(null, root));
    await act(() => render(<StepRow step={structuredClone(PAY)} />, root));
    expect(must(root.querySelector(".step .t")).textContent).toContain("4242 4242 4242 4242");
  });
});

describe("a sub-agent's card", () => {
  const SUB: Step = {
    id: "s6", kind: "tool", action: "agent.delegate.v1", title: "Check card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
    subRunId: "sub_1", input: { task: "Check card 4242 4242 4242 4242" }, output: { report: "Card 4242 4242 4242 4242 is fine; routing 021000021 too." },
  };

  it("names it and says its report masked where numbers are masked, and as written elsewhere", async () => {
    const step = structuredClone(SUB);
    await act(() => render(<NumbersMasked.Provider value={true}><SubagentCard step={step} /></NumbersMasked.Provider>, root));
    expect(must(root.querySelector(".sub-said"), "report").textContent).toBe("Card •••• 4242 is fine; routing •••••• 021 too.");
    noneShown(root, "sub-agent card");
    expect(step).toEqual(SUB);
    await act(() => render(null, root));
    await act(() => render(<SubagentCard step={structuredClone(SUB)} />, root));
    expect(must(root.querySelector(".sub-said"), "report").textContent).toContain("4242 4242 4242 4242");
  });
});

describe("the side panel's live line", () => {
  it("names the step at work masked", () => {
    expect(liveLine({ status: "running" }, [{ status: "ok", title: "Read" }, { status: "running", title: "Pay card 4242 4242 4242 4242" }])).toBe("Pay card •••• 4242");
    expect(liveLine({ status: "running" }, [{ status: "running", title: "Read notes" }])).toBe("Read notes");
    expect(liveLine({ status: "running" }, [])).toBe("Thinking…");
    expect(liveLine({ status: "waiting" }, [])).toBe("Waiting for you");
  });
});

// ---------------------------------------------------------------- View full output from the thread

function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", name: "Fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });

const OUTPUT = "paid card 4242 4242 4242 4242\nrouting 021000021 for payroll\norder 1234, version 1.2.3";
const MASKED = "paid card •••• •••• •••• 4242\nrouting ••••••021 for payroll\norder 1234, version 1.2.3";

describe("View full output from the thread", () => {
  it("shows its title, the output and what Copy copies masked; the step and the stored output are unchanged", async () => {
    const c = new Controller(stub() as never, init);
    controllers.push(c);
    await c.load();
    const stored = { v: 1, action: "terminal.run.v1", text: OUTPUT, chars: OUTPUT.length };
    await c.store.kv.set("out:r1:c1", stored);
    const step: Step = { id: "c1", kind: "tool", action: "terminal.run.v1", title: "Charge card 4242 4242 4242 4242", status: "ok", startedAt: 1, endedAt: 2,
      input: { command: "pay" }, output: { stdout: "paid" }, outputRef: "out:r1:c1", outputChars: OUTPUT.length };
    const before = structuredClone(step);
    await act(() => render(<StepsBlock steps={[step]} run={runOf([step], "running")} c={c} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    const view = must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "View full output"), "View full output");
    await act(() => view.click());
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull(), { timeout: 5_000 });
    expect(document.querySelector(".out-text")?.textContent).toBe(MASKED);
    noneShown(document.body, "thread viewer");
    const copy = must(document.querySelector<HTMLButtonElement>('button[aria-label="Copy output"], button[aria-label="Copy what is loaded"]'), "copy");
    await act(() => copy.click());
    expect(copied).toEqual([MASKED]);
    expect(step).toEqual(before);
    expect(await c.store.kv.get("out:r1:c1")).toEqual(stored);
  });
});
