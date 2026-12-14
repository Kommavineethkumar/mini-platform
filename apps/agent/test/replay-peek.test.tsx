// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): look at a branch a rewind set aside without switching to it. The Trust ledger's
// See it in Replay names runs a rewind took back, and Rewind to here keeps them in a branch of their own, so the Agent now
// lays that branch out read only (each set-aside turn, its steps with the world view's marks, the files they changed, the
// run it was opened for marked) instead of only naming it. The branch bar's Look does the same for any kept branch.
// Nothing is written or switched until Switch to this branch is pressed, and Switch back follows it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_BRANCH_ID, branchFromItem } from "../src/core/branch";
import { PEEK_TURNS_SHOWN, PEEK_WORDS, branchRunIds, branchView, peekBranch, peekSummary } from "../src/core/replay-peek";
import type { Conversation, ConvItem, ModelMessage, Run, RunCheckpoint, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const invoked: string[] = [];
  const invoke = async (action: string) => { invoked.push(action); return { status: "ok", output: {} }; };
  const mini = {
    context: { workspace: "test" }, settings,
    on() { return () => undefined; },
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
  return { mini, invoked };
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
  run("r2", [tool("m0", "model.x", { kind: "model", title: "Thinking" }), tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } })]),
  run("r3", [tool("s1", "mail.send.v1", { title: "Send the summary", risk: "send_publish" }), tool("rd", "editor.read.v1", { title: "Read a.ts", risk: "read" })]),
];
const checkpoint: RunCheckpoint = {
  id: "cp2", runId: "r2", label: "Turn 2", itemCount: 4, historyLength: 4, createdAt: 1,
  files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "a\n", afterContent: "b\n", at: 1200 }],
};
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  { role: "user", content: "Mail it" }, { role: "assistant", content: [{ type: "text", text: "Sent." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Mail it"), runItem("i3", "r3")],
  history, lastRunId: "r3", lastStatus: "done", checkpoints: [checkpoint], ...o,
});
/** The chat after Rewind to here on "Rewrite it": the thread on screen keeps turn 1, "Main" keeps all three. */
const rewound = (): Conversation => {
  const c = chat();
  expect(branchFromItem(c, "m2", { label: "Rewound" }).ok).toBe(true);
  return c;
};
const byId = (): Record<string, Run> => Object.fromEntries(runs().map((r) => [r.id, r]));

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = rewound()) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<Chat c={c} />, root));
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const peekEl = () => root.querySelector<HTMLElement>(".ag-replay-peek");
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label);
const press = async (el: Element | undefined | null) => { await act(async () => { must(el as HTMLElement | null, "button").click(); }); await settle(); };

describe("Replay's look at a set-aside branch: the pure half", () => {
  it("lays the branch out from where it split, with the world view's marks and the run it was opened for", () => {
    const conv = rewound();
    expect(conv.activeBranchId).not.toBe(MAIN_BRANCH_ID);
    expect(branchView(conv, must(conv.activeBranchId))).toBeUndefined();
    expect(branchView(conv, "nope")).toBeUndefined();
    expect(branchRunIds(conv, MAIN_BRANCH_ID)).toEqual(["r1", "r2", "r3"]);
    const p = must(peekBranch(conv, MAIN_BRANCH_ID, byId(), "r2"), "peek");
    expect(p.label).toBe("Main");
    expect(p.shared).toBe(1);
    expect(p.turns.map((t) => [t.turn, t.text, t.focused])).toEqual([[2, "Rewrite it", true], [3, "Mail it", false]]);
    expect(p.focusTurn).toBe(2);
    expect(p.turns[0]?.steps.map((s) => [s.title, s.undo, s.files])).toEqual([["Edit a.ts", "back", ["src/a.ts"]]]);
    expect(p.turns[1]?.steps.map((s) => [s.title, s.undo])).toEqual([["Send the summary", "outside"], ["Read a.ts", "read"]]);
    expect(p.counts).toEqual({ back: 1, app: 0, outside: 1, uncopied: 0 });
    expect(peekSummary(p)).toBe("2 turns set aside after turn 1: 1 step with kept copies, 1 step that left Mini.");
    // The chat itself is untouched by looking.
    expect(conv.items.map((i) => i.id)).toEqual(["m1", "i1"]);
  });

  it("counts a run Mini no longer keeps, keeps the focused turn when many are set aside, and never writes an em dash", () => {
    const conv = rewound();
    const p = must(peekBranch(conv, MAIN_BRANCH_ID, { r1: byId().r1 }), "peek");
    expect(p.turns.map((t) => t.missing)).toEqual([1, 1]);
    const many = chat({ checkpoints: [], history: [...history] });
    for (let i = 4; i < 4 + PEEK_TURNS_SHOWN + 3; i++) {
      many.items.push(user(`m${i}`, `More ${i}`), runItem(`i${i}`, `x${i}`));
      many.history.push({ role: "user", content: `More ${i}` }, { role: "assistant", content: [{ type: "text", text: "Done." }] });
    }
    expect(branchFromItem(many, "m2", { label: "Rewound" }).ok).toBe(true);
    const big = must(peekBranch(many, MAIN_BRANCH_ID, byId(), "r2"), "peek");
    expect(big.turns.length).toBe(PEEK_TURNS_SHOWN);
    expect(big.turns[0]?.focused).toBe(true);
    // Turns 2 and 3 and the added ones are set aside; the focused turn and the newest seven are laid out.
    expect(big.hidden).toBe(2 + PEEK_TURNS_SHOWN + 3 - PEEK_TURNS_SHOWN);
    expect(big.turns[1]?.turn).toBe(big.turns[2] ? must(big.turns[2]).turn - 1 : 0);
    for (const w of [peekSummary(big), ...Object.values(PEEK_WORDS).map((v) => (typeof v === "function" ? v("Main") : v))]) expect(w).not.toMatch(/[—–]/);
  });
});

describe("Replay's look at a set-aside branch: in the Agent", () => {
  it("the ledger's run in a set-aside branch opens the look there, and nothing is switched or written", async () => {
    const { c, invoked } = await setup();
    const active = c.state.conv?.activeBranchId;
    await act(async () => { expect(await c.openReplayRun({ replay: { runId: "r2", from: "ledger" } })).toBe(true); });
    await settleUntil(() => !!peekEl());
    expect(c.state.error).toBeUndefined();
    const el = must(peekEl(), "look");
    expect(must(el.querySelector("h3"), "heading").textContent).toBe("The branch “Main”, set aside");
    expect(el.textContent).toContain(PEEK_WORDS.looking);
    const focused = must(el.querySelector('li[aria-current="true"]'), "focused turn");
    expect(focused.textContent).toContain("Turn 2");
    expect(focused.textContent).toContain("The run you opened");
    expect(focused.textContent).toContain("Edit a.ts");
    expect(focused.textContent).toContain("Can be taken back");
    expect(focused.textContent).toContain("src/a.ts");
    expect(el.textContent).toContain("Can't be taken back");
    expect(c.state.conv?.activeBranchId).toBe(active);
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1"]);
    expect(Object.keys(c.state.runs)).not.toContain("r3");
    expect(invoked).toEqual([]);
    await press(button("Close"));
    expect(peekEl()).toBeNull();
    expect(c.state.conv?.activeBranchId).toBe(active);
  });

  it("Switch to this branch switches only on the press, opens Replay at the run, and Switch back returns", async () => {
    const { c, invoked } = await setup();
    const active = must(c.state.conv?.activeBranchId, "active branch");
    await act(async () => { await c.openReplayRun({ replay: { runId: "r2", from: "ledger" } }); });
    await settleUntil(() => !!peekEl());
    await press(button("Switch to this branch"));
    expect(c.state.conv?.activeBranchId).toBe(MAIN_BRANCH_ID);
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    await settleUntil(() => !!root.querySelector(".ag-replay-scrub"));
    expect(must(root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
    expect(peekEl()).toBeNull();
    await settleUntil(() => (root.textContent ?? "").includes(PEEK_WORDS.switched("Main")));
    expect(root.textContent).toContain(PEEK_WORDS.switchSub);
    await press(button("Switch back"));
    expect(c.state.conv?.activeBranchId).toBe(active);
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1"]);
    expect(c.replayPeekBackReady()).toBeUndefined();
    expect(invoked).toEqual([]);
  });

  it("keeps a pending branch switch visible on Escape and switches only once", async () => {
    const { c, invoked } = await setup();
    const active = must(c.state.conv?.activeBranchId, "active branch");
    await act(async () => { await c.openReplayRun({ replay: { runId: "r2", from: "ledger" } }); });
    await settleUntil(() => !!peekEl());
    const realSwitch = c.switchChatBranch.bind(c);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const switchBranch = vi.spyOn(c, "switchChatBranch").mockImplementation(async id => {
      await held;
      return realSwitch(id);
    });
    const look = must(peekEl());
    const go = must(button("Switch to this branch"));
    try {
      await act(() => { go.click(); go.click(); });
      expect(c.state.conv?.activeBranchId).toBe(active);
      await act(() => {
        look.focus();
        look.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(peekEl()).toBe(look);
      expect(look.textContent).toContain("Switching to this branch…");
      expect(switchBranch).toHaveBeenCalledExactlyOnceWith(MAIN_BRANCH_ID);
      expect(must(button("Close")).disabled).toBe(true);
    } finally {
      await act(async () => { release(); await held; });
    }
    await settleUntil(() => (root.textContent ?? "").includes(PEEK_WORDS.switched("Main")));
    expect(c.state.conv?.activeBranchId).toBe(MAIN_BRANCH_ID);
    expect(peekEl()).toBeNull();
    expect(button("Switch back")).toBeDefined();
    expect(invoked).toEqual([]);
  });

  it("Switch back is gone once the chat moves on, and Switch waits while a run goes", async () => {
    const { c } = await setup();
    await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID); });
    await act(async () => { expect(await c.replayPeekSwitch()).toBe(true); });
    expect(c.replayPeekBackReady()).toBeDefined();
    // Another switch by hand: the note's way back no longer fits.
    await act(async () => { await c.stepChatBranch(1); });
    expect(c.replayPeekBackReady()).toBeUndefined();
    expect(await c.replayPeekSwitchBack()).toBe("Switch back is no longer possible.");

    await act(async () => { await c.openReplayPeek(must(c.state.conv?.branches?.find((b) => b.id !== c.state.conv?.activeBranchId), "other").id); });
    const before = c.state.conv?.activeBranchId;
    c.set({ conv: { ...must(c.state.conv, "chat"), lastStatus: "running" } });
    await act(async () => { expect(await c.replayPeekSwitch()).toBe(false); });
    expect(c.state.error).toBe(PEEK_WORDS.busy);
    expect(c.state.conv?.activeBranchId).toBe(before);
  });

  it("the branch bar's Look opens the same look, only while the lab is on", async () => {
    await setup();
    await press(button("Look at Main in Replay without switching"));
    await settleUntil(() => !!peekEl());
    expect(must(peekEl(), "look").textContent).toContain("2 turns set aside after turn 1");
    expect(root.querySelector('li[aria-current="true"]')).toBeNull();
    // No Look on the branch on screen.
    expect(button("Look at Rewound in Replay without switching")).toBeUndefined();
  });

  it("with the lab off there is no Look and the ledger's hand-off opens nothing", async () => {
    const { c } = await setup({});
    expect(button("Look at Main in Replay without switching")).toBeUndefined();
    await act(async () => { expect(await c.openReplayPeek(MAIN_BRANCH_ID)).toBe(false); });
    await settle();
    expect(peekEl()).toBeNull();
    expect(c.state.replayPeek).toBeUndefined();
  });
});
