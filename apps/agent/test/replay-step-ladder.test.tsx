// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): the undo ladder. Each step take-back since the last message keeps its Undo on
// the chat, newest on top; the note under the chat offers the newest, and once it ran the one before it comes up, also
// after a reload. A panel's Undo takes its own take-back off the ladder wherever it is, dismissing forgets them all, a
// message sent ends them all, and every copy any of them needs is held.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Conversation, ConvItem, ModelMessage, ReplayStepUndoRecord, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { dropStepUndo, forgetStepUndos, pushStepUndo, STEP_UNDO_KEEP, stepUndoHolds, stepUndoLadder, stepUndoSub } from "../src/core/replay-step-undo";
import { letGoScope } from "../src/core/replay-copies";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The parts of a capability call's argument this stub reads. */
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface EditorInput { path: string; content: string }
interface InvokeArg { action: string; input: EditorInput }

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const writes: [string, unknown][] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string, input: EditorInput) => {
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(cb);
      return () => must(listeners.get(ev), "listeners").delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, raw: unknown) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const arg = raw as KvSwap;
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, files, writes };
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

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
// r2 rewrote src/a.ts ("v1" → "v2") in w1, then src/b.ts ("b1" → "b2") in w2.
const snapA = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const snapB = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, beforeContent: "b1", afterContent: "b2", at: 20 };
const runs = () => [
  run("r1"),
  run("r2", [
    tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
    tool("w2", "editor.write.v1", { title: "Edit b.ts", risk: "write_local", input: { path: "src/b.ts" }, startedAt: 2000, endedAt: 2500 }),
  ]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapA, snapB] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2");
  s.files.set("src/b.ts", "b2");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };


const toasts = () => document.querySelector<HTMLElement>(".mini-toasts");
const inToasts = (text: string) => [...(toasts()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);

/** A second window on the same storage: what a reload sees. */
async function reload(mini: unknown) {
  const c = new Controller(mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.open("conv_1"); });
  return c;
}

describe("Replay: the undo ladder under the chat", () => {
  it("keeps both take-backs, offers the newest first, and the earlier one comes up after it, across a reload", async () => {
    const { c, mini, files } = await setup();
    const conv = () => must(c.state.conv, "conv");
    expect((await c.replayTakeBackStep(conv(), "r2:w1")).ok).toBe(true);
    expect((await c.replayTakeBackStep(conv(), "r2:w2")).ok).toBe(true);
    expect(files.get("src/a.ts")).toBe("v1");
    expect(files.get("src/b.ts")).toBe("b1");
    expect(stepUndoLadder(conv()).map((r) => r.stepId)).toEqual(["r2:w2", "r2:w1"]);
    expect(c.replayStepUndoEarlier()).toBe(1);
    // Only where the copies are kept, never their text, on either rung.
    expect(JSON.stringify(conv().replayStepUndoEarlier)).not.toMatch(/Content|"v1"|"v2"|"b1"|"b2"/);

    const again = await reload(mini);
    await act(() => render(<Chat c={again} />, root));
    await settleUntil(() => !!inToasts("Undo"));
    expect(toasts()?.textContent).toContain("Took back “Edit b.ts” in turn 2");
    expect(toasts()?.textContent).toContain("1 earlier take-back can be undone after this one, newest first.");

    await click(inToasts("Undo"));
    // The first take-back can still be in the toast stack while the reloaded controller restores b.ts.
    await settleUntil(() => files.get("src/b.ts") === "b2" && !!toasts()?.textContent?.includes("Undone: src/b.ts"));
    expect(toasts()?.textContent).toContain("Took back “Edit a.ts”");
    expect(files.get("src/b.ts")).toBe("b2");
    expect(files.get("src/a.ts")).toBe("v1");
    expect(toasts()?.textContent).toContain("Undone: src/b.ts is as the chat left it again.");
    expect(toasts()?.textContent).not.toContain("earlier take-back");

    await click(inToasts("Undo"));
    await settleUntil(() => files.get("src/a.ts") === "v2");
    await settleUntil(() => !inToasts("Undo"));
    expect(files.get("src/a.ts")).toBe("v2");
    expect(again.state.conv?.replayStepUndo).toBeUndefined();
    expect(again.state.conv?.replayStepUndoEarlier).toBeUndefined();
    expect(await again.replayUndoStepFromNote()).toBe("There is nothing to undo any more.");
  });

  it("a panel's Undo of the earlier take-back takes only that one off and leaves the newer one on top", async () => {
    const { c, files } = await setup();
    const conv = () => must(c.state.conv, "conv");
    const first = await c.replayTakeBackStep(conv(), "r2:w1");
    if (!first.ok) throw new Error(first.reason);
    await c.replayTakeBackStep(conv(), "r2:w2");
    await c.replayUndoStep(conv(), first.scope, first.result.changed);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(stepUndoLadder(conv()).map((r) => r.stepId)).toEqual(["r2:w2"]);
    expect(c.replayStepUndoEarlier()).toBe(0);
    expect(await c.replayUndoStepFromNote()).toBe("Undone: src/b.ts is as the chat left it again.");
    expect(files.get("src/b.ts")).toBe("b2");
  });

  it("dismissing the note forgets every rung without writing, and a message sent ends them all", async () => {
    const { c, writes } = await setup();
    const conv = () => must(c.state.conv, "conv");
    await c.replayTakeBackStep(conv(), "r2:w1");
    await c.replayTakeBackStep(conv(), "r2:w2");
    expect(stepUndoLadder({ ...conv(), items: [...conv().items, user("m3", "More")] })).toEqual([]);
    expect(stepUndoLadder({ ...conv(), activeBranchId: "b_other" })).toEqual([]);
    const n = writes.length;
    await c.replayForgetStepUndo();
    expect(conv().replayStepUndo).toBeUndefined();
    expect(conv().replayStepUndoEarlier).toBeUndefined();
    expect(writes.length).toBe(n);
  });

  it("holds the copies an earlier rung needs, not only the newest", async () => {
    const { c } = await setup();
    await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    // A newer take-back whose copies live elsewhere does not free the earlier one's.
    await c.store.saveConversation({ ...must(c.state.conv, "conv"), replayStepUndoEarlier: [must(c.state.conv?.replayStepUndo, "rec")], replayStepUndo: { ...must(c.state.conv?.replayStepUndo, "rec"), id: "step:other:9", stepId: "other", files: [{ checkpointId: "cp_9", at: 1, action: "editor.write.v1", path: "x" }] } }, { raw: true });
    const conv = must(await c.store.getConversation("conv_1"), "stored");
    expect(stepUndoHolds(conv, "cp_2")).toBe(true);
    expect(await letGoScope(c.store as never, conv, "cp_2")).toEqual({ ok: false, reason: "Undo of a take-back under the chat still needs these copies." });
  });
});

describe("Replay: the undo ladder (core)", () => {
  const rec = (id: string, o: Partial<ReplayStepUndoRecord> = {}): ReplayStepUndoRecord => ({ id, kind: "step", stepId: id, title: id, turn: 2, itemCount: 4, branchId: "", at: 1, changed: ["src/a.ts"], ...o });

  it("pushes newest on top, keeps at most the cap, and drops from anywhere", () => {
    const c = chat();
    for (let i = 1; i <= STEP_UNDO_KEEP + 2; i++) pushStepUndo(c, rec(`t${i}`));
    const ids = stepUndoLadder(c).map((r) => r.id);
    expect(ids.length).toBe(STEP_UNDO_KEEP);
    expect(ids[0]).toBe(`t${STEP_UNDO_KEEP + 2}`);
    expect(ids.at(-1)).toBe("t3");
    expect(dropStepUndo(c, "t5")).toBe(true);
    expect(stepUndoLadder(c).map((r) => r.id)).not.toContain("t5");
    expect(dropStepUndo(c, "t5")).toBe(false);
    expect(dropStepUndo(c, `t${STEP_UNDO_KEEP + 2}`)).toBe(true);
    expect(c.replayStepUndo?.id).toBe(`t${STEP_UNDO_KEEP + 1}`);
    expect(forgetStepUndos(c)).toBe(true);
    expect(stepUndoLadder(c)).toEqual([]);
    expect(forgetStepUndos(c)).toBe(false);
  });

  it("a take-back after a message sent starts a new ladder; stale rungs are not carried", () => {
    const c = chat();
    pushStepUndo(c, rec("old"));
    c.items = [...c.items, user("m3", "More")];
    pushStepUndo(c, rec("new", { itemCount: 5 }));
    expect(stepUndoLadder(c).map((r) => r.id)).toEqual(["new"]);
    expect(c.replayStepUndoEarlier).toBeUndefined();
    // Dropping a top that no longer holds clears it.
    c.items = [...c.items, user("m4", "Again")];
    expect(dropStepUndo(c, "new")).toBe(true);
    expect(c.replayStepUndo).toBeUndefined();
  });

  it("the note's second line counts the rungs below", () => {
    expect(stepUndoSub(rec("a"), 0)).toBe("Put back 1 file. Undo stays here until you send a message, also after a reload.");
    expect(stepUndoSub(rec("a"), 2)).toBe("Put back 1 file. 2 earlier take-backs can be undone after this one, newest first. Undo stays here until you send a message, also after a reload.");
  });
});
