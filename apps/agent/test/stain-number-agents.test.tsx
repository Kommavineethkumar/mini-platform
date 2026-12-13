// @vitest-environment happy-dom
// Round two hundred and forty-two: the Agents list (its rows, a sub-agent opened in place) and the strip above the composer
// show a sub-agent's task, its line and its report with a card or routing number masked, as the fan-out's child cards under
// the same step do since round two hundred and thirty-nine. The list masks where numbers are masked (`NumbersMasked`: the
// Inspector, where it sits); the strip, which sits beside the thread, always does. The run, its steps, the task each
// sub-agent was sent and its report are unchanged.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { AgentsStrip } from "../src/ui/agents/AgentsStrip";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { NumbersMasked, agentMasked } from "../src/ui/numbersShown";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

/** Every digit run a card or routing number below is written with, none of which may be shown. */
const FULL = ["4242 4242", "4242-4242", "5555 5555", "021000021", "4111 1111", "4000 0566"];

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

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "Pay the ferry", prompt: "Pay the ferry", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "files.read.v1", ...o } as Step);

const PAY = "Pay card 4242 4242 4242 4242 for the ferry";
const REPORT = "Charged card 4242-4242-4242-4242; routing 021000021 used.";
const PLAIN = "Order 1234, version 1.2.3 on 2026-12-10";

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
const click = async (el: Element | undefined) => { await act(async () => { must(el as HTMLElement, "button").click(); await Promise.resolve(); }); };

/**
 * A running chat's run that started: a delegate given a task with a card number, which is done and reported one with a card
 * and a routing number; and a parallel step with one child going (its last action names a card), one failed (its reason names
 * one) and one waiting with an order number, a version and a date.
 */
async function setup() {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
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
    await act(() => render(<Host />, root));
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
    noneShown(root, "the list");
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
    noneShown(root, "the opened sub-agent");
    await click(all("button").find((b) => b.textContent === "Back to all agents"));
    await click(all("button.ag-agent-open").find((b) => b.getAttribute("title")?.startsWith("Refund")));
    expect(all(".ag-agent-task").map((el) => el.textContent)).toEqual(["Refund card •••• 5556"]);
    expect(all('.ag-agent-note[data-tone="danger"]').map((el) => el.textContent)).toEqual(["Declined: card •••• 5556"]);
    noneShown(root, "the failed sub-agent");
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
    await act(() => render(<Host />, root));
    await settle();
    expect(all(".ag-agent-row").length).toBe(4);
    noneShown(must(root.querySelector(".ag-agents"), "the Agents tab"), "the Inspector's Agents tab");
  });
});

describe("the strip above the composer", () => {
  it("masks a going sub-agent's task in its chip's title, beside the thread", async () => {
    const { c } = await setup();
    const Host = () => { const s = useCtl(c); return <AgentsStrip c={c} s={s} run={s.runs.r1} />; };
    await act(() => render(<Host />, root));
    await settle();
    expect(all(".ag-strip-chip").map((b) => b.getAttribute("title"))).toEqual(["Check card •••• 4444"]);
    noneShown(root, "the strip");
  });
});
