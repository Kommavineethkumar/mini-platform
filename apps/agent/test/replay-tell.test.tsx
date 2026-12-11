// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): a step take-back leaves the chat as it is, so the agent is told, with the next
// message, which files went back and which steps were taken back through their apps. An Undo that puts back exactly
// what was taken back takes that line off again. The person sees that the agent will be told, and the exact words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { pendingTell, tellTakeBack, toldSteps } from "../src/core/replay-tell";
import { AgentStore } from "../src/core/store";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { FakePlatform, done, opts, text } from "./fake";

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
// r2 rewrote src/a.ts ("v1" → "v2") and sent a mail, which no rewind can take back.
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const runs = () => [
  run("r1"),
  run("r2", [tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2");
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


const textOf = (m: ModelMessage) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
const bare = () => ({ id: "c" }) as Conversation;
const notes = { title: "Make a note “Standup”", turn: 2, appName: "Notes" };

describe("Replay tells the agent what a take-back changed (core)", () => {
  it("names the files and where they went back to, and the steps with their app and turn", () => {
    const c = bare();
    tellTakeBack(c, { how: "back", where: { kind: "before", title: "Edit a.ts", turn: 2 }, files: ["src/b.ts", "src/a.ts", "src/a.ts"], steps: [notes, notes] });
    expect(c.fileNotes).toEqual([
      "The person took back some of your changes from earlier in this chat; the chat itself was not cut. These files are back to how they were before your step “Edit a.ts” in turn 2: src/a.ts, src/b.ts.",
      "The person took back these steps of yours through their apps: “Make a note 'Standup'” in turn 2 (Notes).",
    ]);
    const said = pendingTell(c) ?? "";
    expect(said).toMatch(/^\[Mini: The person took back/);
    // Looking does not take it off the chat.
    expect(c.fileNotes).toHaveLength(2);
  });

  it("adds nothing when nothing changed, and an Undo of exactly that takes the lines off again", () => {
    const c = bare();
    tellTakeBack(c, { how: "back", files: [], steps: [] });
    expect(c.fileNotes).toBeUndefined();
    tellTakeBack(c, { how: "back", where: { kind: "after", title: "Edit a.ts", turn: 2 }, files: ["src/a.ts"], steps: [notes] });
    tellTakeBack(c, { how: "again", files: ["src/a.ts"], steps: [notes] });
    expect(c.fileNotes).toBeUndefined();
    expect(pendingTell(c)).toBeUndefined();
  });

  it("a partial Undo is said as its own line, and only the newest lines are kept", () => {
    const c = bare();
    tellTakeBack(c, { how: "back", files: ["src/a.ts", "src/b.ts"] });
    tellTakeBack(c, { how: "again", files: ["src/a.ts"] });
    expect(c.fileNotes?.[1]).toBe("The person undid a take-back. These files are as you left them again: src/a.ts.");
    for (let i = 0; i < 8; i++) tellTakeBack(c, { how: "back", files: [`f${i}.ts`] });
    expect(c.fileNotes).toHaveLength(6);
    expect(c.fileNotes?.[5]).toContain("f7.ts");
  });

  it("keeps titles plain and short, and leaves out a step whose app changed nothing", () => {
    const c = bare();
    tellTakeBack(c, { how: "back", steps: [{ title: `x\u0007${"y".repeat(90)}`, turn: 1, appName: "Notes" }] });
    const line = c.fileNotes?.[0] ?? "";
    expect(line).not.toContain("\u0007");
    expect(line).toContain("…” in turn 1 (Notes)");
    const scope = { appName: "Notes" } as never;
    expect(toldSteps([
      { id: "a", title: "Make a note", turn: 1, scope, again: null, unchanged: false },
      { id: "b", title: "Trash a note", turn: 1, scope, again: null, unchanged: true },
    ])).toEqual([{ title: "Make a note", turn: 1, appName: "Notes" }]);
  });

  it("goes to the model once, ahead of the next message", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done("end_turn")], [text("ok"), done("end_turn")]] });
    const first = await runTurn(p, { text: "one", options: opts() });
    const store = new AgentStore(p.store);
    await store.modifyConversation(first.conversation.id, (c) => tellTakeBack(c, { how: "back", steps: [notes] }));
    const second = await runTurn(p, { text: "two", conversationId: first.conversation.id, options: opts() });
    const sent = second.conversation.history.filter((m) => m.role === "user").map(textOf);
    expect(sent[1]).toMatch(/^\[Mini: The person took back these steps of yours through their apps: .*\(Notes\)\..*\]\n\ntwo$/s);
    expect((await store.getConversation(first.conversation.id))?.fileNotes).toBeUndefined();
  });
});

describe("Replay tells the agent what a take-back changed (in the Agent)", () => {
  it("Take back this step tells the agent; the person sees it and the words; the note's Undo takes it off again", async () => {
    const { c } = await setup();
    const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    expect(r.ok).toBe(true);
    expect(c.state.conv?.fileNotes).toEqual([
      "The person took back some of your changes from earlier in this chat; the chat itself was not cut. These files are back to how they were before your step “Edit a.ts” in turn 2: src/a.ts.",
    ]);
    // Only names: never a file's text.
    expect(JSON.stringify(c.state.conv?.fileNotes)).not.toMatch(/"v1"|"v2"|\bv1\b|\bv2\b/);

    await act(() => render(<Chat c={c} />, root));
    // The line rides on the take-back's Undo note.
    await settleUntil(() => !!toasts()?.textContent?.includes("Your next message also tells the agent what went back, so it checks again."));
    expect(toasts()?.textContent).toContain("Took back “Edit a.ts” in turn 2");
    await click(inToasts("What the agent hears"));
    await settleUntil(() => !!toasts()?.textContent?.includes("[Mini: The person took back"));
    expect(toasts()?.textContent).toContain("Read them again before relying on what you saw earlier.]");

    // The note's Undo puts the file back as the chat left it: there is nothing left to tell.
    expect(await c.replayUndoStepFromNote()).toBe("Undone: src/a.ts is as the chat left it again.");
    expect(c.state.conv?.fileNotes).toBeUndefined();
    await settleUntil(() => !toasts()?.textContent?.includes("Your next message also tells the agent"));
    expect(toasts()?.textContent ?? "").not.toContain("Your next message also tells the agent");
    expect(inToasts("What the agent hears")).toBeFalsy();
  });

  it("stands alone when no Undo note is up, and putting it away only hides it: the agent is still told", async () => {
    const { c } = await setup();
    await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    await c.replayForgetStepUndo();
    expect(c.state.conv?.fileNotes).toHaveLength(1);
    await act(() => render(<Chat c={c} />, root));
    await settleUntil(() => !!toasts()?.textContent?.includes("Your next message also tells the agent what went back"));
    expect(toasts()?.textContent).toContain("So it checks again instead of going on from what it saw before.");
    await click(toasts()?.querySelector('button[aria-label="Dismiss"]'));
    await settleUntil(() => !toasts()?.textContent?.includes("Your next message also tells the agent"));
    expect(c.state.conv?.fileNotes).toHaveLength(1);
  });

  it("Rewind files to here says where the files went back to, and the panel's Undo takes the line off", async () => {
    const twice = [run("r1"), run("r2", [
      tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
      tool("w2", "editor.write.v1", { title: "Edit a.ts again", risk: "write_local", input: { path: "src/a.ts" }, startedAt: 2000, endedAt: 2500 }),
    ])];
    const snaps = [snapshot, { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 }];
    const { c, files } = await setup({ labsReplay: true }, { runs: twice, conv: chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before", itemCount: 3, historyLength: 2, createdAt: 2, files: snaps }] }) });
    files.set("src/a.ts", "v3");
    const r = await c.replayToStep(must(c.state.conv, "conv"), "r2:w1", {});
    if (!r.ok) throw new Error(r.reason);
    expect(c.state.conv?.fileNotes?.[0]).toContain("back to how they were right after your step “Edit a.ts” in turn 2: src/a.ts.");
    // The panel's Undo writes the file back as the chat left it: nothing is left to tell.
    await c.replayUndoToStep(must(c.state.conv, "conv"), r.scope, r.result.changed);
    expect(files.get("src/a.ts")).toBe("v3");
    expect(c.state.conv?.fileNotes).toBeUndefined();
  });

  it("nothing is told when the lab is off or nothing went back", async () => {
    const { c, files } = await setup();
    files.set("src/a.ts", "edited by hand");
    const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
    expect(r.ok && r.result.changed).toEqual([]);
    expect(c.state.conv?.fileNotes).toBeUndefined();
    const off = await setup({});
    expect((await off.c.replayTakeBackStep(must(off.c.state.conv, "conv"), "r2:w1")).ok).toBe(false);
    expect(off.c.state.conv?.fileNotes).toBeUndefined();
  });
});
