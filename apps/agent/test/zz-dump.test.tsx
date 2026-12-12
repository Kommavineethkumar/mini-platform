// @vitest-environment happy-dom
// A sub-agent that waits on the person (src/ui/childRequests.ts): the request is the child's, shown in the parent's chat
// and side panel with the same card, answered by the child's own request id; the parent then reads "Waiting for you".
// Also the sub-agent cards' state words and times, the engine's "Status: finished." lead, and the approval badge's source.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { requestSource } from "../src/ui/AskCard";
import { botStanding } from "../src/ui/bot";
import { childAskLine, childRequest, childRequests, heldStep, shownRunStatus, stepHeldOnPerson } from "../src/ui/childRequests";
import { Controller } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";
import { RunBody, childLine, fanoutChildState } from "../src/ui/parts";
import type { FamilyView } from "../src/ui/agents/family";

const NOW = Date.now();

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`Expected a ${what}, found none`);
  return v;
}

const step = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action: "notes.create.v1", title: `Step ${id}`, status: "ok", startedAt: NOW - 5000, endedAt: NOW - 4000, ...o });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: "Ask a helper to file a reminder for me.", status: "done", startedAt: NOW - 9000, endedAt: NOW - 1000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** A run its owner reported on just now: the proof that it is being driven. */
const beat = (at = NOW): Run["resume"] => ({ heartbeatAt: at } as Run["resume"]);
const going = (id: string, o: Partial<Run> = {}): Run => run(id, { status: "running", endedAt: undefined, resume: beat(), ...o });
const view = (runs: Run[], convs: FamilyView["convs"] = []): FamilyView => ({ sessions: {}, runs: Object.fromEntries(runs.map((r) => [r.id, r])), convs });

/** The approval the child waits on: a tool step of its own run with the host's request id. */
const approval = (o: Partial<Step> = {}) => step("cw", { title: "Create a note", status: "waiting", endedAt: undefined, request: "req_child", risk: "write_local", ...o });
const question = (o: Partial<Step> = {}) => step("cq", { title: "Which folder", action: "agent.ask_user.v1", virtual: "ask", status: "waiting", endedAt: undefined, request: "req_q", ask: { prompt: "Which folder should I use?", choices: [{ id: "a", label: "Work" }] }, ...o });
const delegate = (o: Partial<Step> = {}) => step("d1", { title: "Worker · File exactly one note", action: "agent.delegate.v1", virtual: "delegate", subRunId: "child", subRole: "worker", status: "running", endedAt: undefined, input: { task: "File exactly one note" }, ...o });
function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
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
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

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
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const one = <T extends Element = HTMLElement>(sel: string, within: ParentNode = root) => must(within.querySelector<T>(sel), sel);
const maybe = (sel: string, within: ParentNode = root) => within.querySelector(sel);
const all = (sel: string, within: ParentNode = root) => [...within.querySelectorAll(sel)];
const press = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
import { writeFileSync } from "node:fs";
import { AgentViewContext } from "../src/ui/agents/view";
describe("dump", () => {
  it("dumps", async () => {
    const { c } = await setup();
    const d = delegate({ status: "ok", subRole: "explore", endedAt: NOW - 1000, summary: "1 step · One duplicate: **Release checklist** and **Release checklist (copy)** have the same first line, and three more notes repeat the same heading across the project folders." });
    const fan = step("f1", { title: "In parallel", action: "agent.delegate_parallel.v1", virtualKind: "fanout", status: "ok", children: [
      { id: "t1", subRunId: "child", task: "File a note about the release checklist and the copy", role: "explore", status: "done", startedAt: NOW - 3000, endedAt: NOW - 1000, summary: "One duplicate: Release checklist and Release checklist (copy) have the same first line, and three more notes repeat it.", model: "claude-x" },
    ] });
    const p = run("parent", { steps: [d, fan], segments: [{ type: "step", stepId: "d1" }, { type: "step", stepId: "f1" }] });
    await act(() => c.set({ runs: { ...c.state.runs, parent: p, child: run("child", { parentRunId: "parent", steps: [step("x"), step("y")] }) } }));
    await act(() => render(<AgentViewContext.Provider value={() => undefined}><RunBody run={p} c={c} /></AgentViewContext.Provider>, root));
    const toggle = one<HTMLButtonElement>(".steps-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") await press(toggle);
    writeFileSync("/tmp/claude-0/s/748639318387/scratchpad/dump.html", root.innerHTML);
  });
});
