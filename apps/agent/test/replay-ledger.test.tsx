// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the Trust ledger opens Replay at a rewound run (CRITIQUE: "drag across ticks to
// open those runs in Replay"). The ledger names only a run; the Agent finds its chat, opens Replay's scrubber at the run's
// turn with the world view at its last tool step, lays out the branch a rewind set aside the run in (never switching to it),
// and says why when it can't. Nothing is written, rewound or switched.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { branchFromItem } from "../src/core/branch";
import { RUN_WORDS, chatOfRun, parseReplayRunLaunch, placeOfRun, topRun } from "../src/core/replay-ledger";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const invoked: string[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string) => { invoked.push(action); return { status: "ok", output: {} }; };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      const set = listeners.get(ev) ?? new Set<(v: unknown) => void>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; action: string }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  /** The shell handing params to the open view (`view.params`), as a second press in the ledger does. */
  const command = (name: string, args: unknown) => { for (const cb of listeners.get("command") ?? []) cb({ name, args }); };
  return { mini, invoked, command };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = [], o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const runs = (): Run[] => [
  run("r1", [tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]),
  run("r2", [tool("m0", "model.x", { kind: "model", title: "Thinking" }), tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("m1", "model.x", { kind: "model", title: "Thinking" })]),
  run("r3", [tool("w2", "editor.write.v1", { title: "Edit c.ts", risk: "write_local" })]),
  // A sub-agent r2 started: its own chat is the sub-task's, its root chat is conv_1.
  run("sub1", [tool("x1", "editor.write.v1", { title: "Edit d.ts" })], { conversationId: "sub_conv", rootConversationId: "conv_1", parentRunId: "r2", parentStepId: "w1" }),
];
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  { role: "user", content: "Tidy up" }, { role: "assistant", content: [{ type: "text", text: "Tidied." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
  history, lastRunId: "r3", lastStatus: "done", ...o,
});
const other = (): Conversation => ({ id: "conv_2", title: "Other", createdAt: 1, updatedAt: 6, items: [user("o1", "Something else")], history: [], lastStatus: "done" });

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = chat()) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  await c.store.saveConversation(other(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  // The person is on another chat when the ledger's press comes.
  await act(async () => { await c.open("conv_2"); });
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const ledger = (runId: string) => ({ replay: { runId, from: "ledger" } });
const itemIds = (c: Controller) => must(c.state.conv, "chat").items.map((i) => i.id);

describe("Replay from the ledger: the pure half", () => {
  it("reads only the ledger's hand-off, never a step's", () => {
    expect(parseReplayRunLaunch(ledger("r2"))).toEqual({ runId: "r2" });
    expect(parseReplayRunLaunch({ replay: { runId: "r2" } })).toBeUndefined();
    expect(parseReplayRunLaunch({ replay: { runId: "r2", stepId: "w1", from: "ledger" } })).toBeUndefined();
    expect(parseReplayRunLaunch({ replay: { runId: "r 2", from: "ledger" } })).toBeUndefined();
    expect(parseReplayRunLaunch({ replay: { runId: 7, from: "ledger" } })).toBeUndefined();
    expect(parseReplayRunLaunch({ conversationId: "conv_1" })).toBeUndefined();
    expect(parseReplayRunLaunch(undefined)).toBeUndefined();
  });

  it("follows a sub-agent's run to the run its turn holds, and gives up on a gap or a loop", async () => {
    const all = new Map(runs().map((r) => [r.id, r]));
    const get = async (id: string) => all.get(id);
    expect((await topRun("sub1", get))?.id).toBe("r2");
    expect(chatOfRun(must(all.get("sub1")))).toBe("conv_1");
    expect((await topRun("r3", get))?.id).toBe("r3");
    expect(await topRun("nope", get)).toBeUndefined();
    all.set("orphan", run("orphan", [], { parentRunId: "gone" }));
    expect(await topRun("orphan", get)).toBeUndefined();
    all.set("a", run("a", [], { parentRunId: "b" }));
    all.set("b", run("b", [], { parentRunId: "a" }));
    expect(await topRun("a", get)).toBeUndefined();
    expect(await topRun("r1", async () => { throw new Error("store down"); })).toBeUndefined();
  });

  it("places a run at its turn and last tool step, in a branch set aside, or nowhere", () => {
    const all = new Map(runs().map((r) => [r.id, r]));
    const r2 = must(all.get("r2"));
    expect(placeOfRun(chat(), r2)).toEqual({ kind: "turn", turn: 2, step: "r2:w1" });
    expect(placeOfRun(chat(), run("r9", [tool("m", "model.x", { kind: "model" })]))).toEqual({ kind: "gone" });
    expect(placeOfRun(chat({ items: [...chat().items, user("m4", "More"), runItem("i4", "bare")] }), run("bare"))).toEqual({ kind: "turn", turn: 4 });
    const rewound = chat();
    const res = branchFromItem(rewound, "m2", { label: "Rewound" });
    expect(res.ok).toBe(true);
    expect(placeOfRun(rewound, r2)).toEqual({ kind: "branch", id: "main", label: "Main" });
    expect(placeOfRun(rewound, must(all.get("r1")))).toEqual({ kind: "turn", turn: 1, step: "r1:w0" });
    expect(RUN_WORDS.branch("Main")).not.toMatch(/[—–]/);
  });
});

describe("Replay from the ledger: the Agent opens there", () => {
  it("opens the run's chat with the scrubber at its turn and the world after its last tool step; nothing changes", async () => {
    const { c, invoked } = await setup();
    await show(c);
    expect(c.state.conv?.id).toBe("conv_2");
    await act(async () => { expect(await c.openReplayRun(ledger("r2"))).toBe(true); });
    expect(c.state.conv?.id).toBe("conv_1");
    await settleUntil(() => !!root.querySelector(".ag-replay-scrub"));
    expect(must(root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
    await settleUntil(() => (root.querySelector("#ag-replay-world-h")?.textContent ?? "").includes("Edit a.ts"));
    expect(must(root.querySelector("#ag-replay-world-h"), "world heading").textContent).toBe("The world after “Edit a.ts” in turn 2");
    expect(c.state.error).toBeUndefined();
    expect(invoked.filter((a) => a !== "editor.read.v1")).toEqual([]);
    expect(itemIds(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
  });

  it("a sub-agent's run opens at the turn of the run that started it", async () => {
    const { c } = await setup();
    await show(c);
    await act(async () => { await c.openReplayRun(ledger("sub1")); });
    expect(c.state.conv?.id).toBe("conv_1");
    await settleUntil(() => !!root.querySelector(".ag-replay-scrub"));
    expect(must(root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
  });

  it("takes the hand-off when the Agent is already open (view.params with no chat named)", async () => {
    const { c, command } = await setup();
    await show(c);
    c.watchHandoffs();
    await act(async () => { command("view.params", { params: ledger("r3") }); });
    await settleUntil(() => c.state.conv?.id === "conv_1" && !!root.querySelector(".ag-replay-scrub"));
    expect(must(root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 3 of 3: ‘Tidy up’");
    // Other hand-offs are not taken as this one.
    expect(await c.openReplayRun({ replay: { runId: "r3", stepId: "w2" } })).toBe(false);
  });

  it("lays out the branch a rewind set aside the run in, and stays on the branch on screen", async () => {
    const rewound = chat();
    expect(branchFromItem(rewound, "m2", { label: "Rewound" }).ok).toBe(true);
    const active = rewound.activeBranchId;
    const { c } = await setup(undefined, rewound);
    await show(c);
    await act(async () => { await c.openReplayRun(ledger("r2")); });
    expect(c.state.conv?.id).toBe("conv_1");
    // The branch is shown read only where it stands (test/replay-peek.test.tsx); switching waits for a press.
    expect(c.state.error).toBeUndefined();
    expect(c.state.replayPeek).toMatchObject({ convId: "conv_1", branchId: "main", runId: "r2" });
    await settleUntil(() => !!root.querySelector(".ag-replay-peek"));
    expect(root.querySelector(".ag-replay-peek h3")?.textContent).toBe("The branch “Main”, set aside");
    expect(c.state.conv?.activeBranchId).toBe(active);
    expect(root.querySelector(".ag-replay-scrub")).toBeNull();
  });

  it("says why when it can't: Replay off, the run gone, a run going", async () => {
    const off = await setup({});
    await act(async () => { await off.c.openReplayRun(ledger("r2")); });
    expect(off.c.state.error).toBe(RUN_WORDS.off);
    expect(off.c.state.conv?.id).toBe("conv_2");

    const { c } = await setup();
    await act(async () => { await c.openReplayRun(ledger("not_kept")); });
    expect(c.state.error).toBe(RUN_WORDS.gone);
    expect(c.state.conv?.id).toBe("conv_2");

    await c.store.saveConversation({ ...chat(), lastStatus: "running" }, { raw: true });
    c.set({ error: undefined });
    await act(async () => { await c.openReplayRun(ledger("r2")); });
    expect(c.state.conv?.id).toBe("conv_1");
    expect(c.state.error).toBe(RUN_WORDS.busy);
    expect(c.state.replayFocus).toBeUndefined();
  });
});
