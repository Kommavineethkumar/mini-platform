// @vitest-environment happy-dom
// Consolidated Agent Replay test suite (ledger, note-look, peek-files, peek, recipes, scrub-apps, step-ladder, step-timeline).
import { MAIN_BRANCH_ID, branchFromItem } from "../src/core/branch";
import { letGoScope } from "../src/core/replay-copies";
import type { StepInverse } from "../src/core/replay-inverse";
import { RUN_WORDS, chatOfRun, parseReplayRunLaunch, placeOfRun, topRun } from "../src/core/replay-ledger";
import { NOTES_APP_ID, noteLookOf } from "../src/core/replay-note-look";
import { PEEK_TURNS_SHOWN, PEEK_WORDS, branchRunIds, branchView, peekBranch, peekSummary } from "../src/core/replay-peek";
import { PEEK_FILES_SHOWN, PEEK_FILE_WORDS, peekStepFiles } from "../src/core/replay-peek-files";
import { STEP_UNDO_KEEP, dropStepUndo, forgetStepUndos, pushStepUndo, stepUndoHolds, stepUndoLadder, stepUndoSub } from "../src/core/replay-step-undo";
import { laterThan, timelineIndex, timelineLine, timelineValueText } from "../src/core/replay-timeline";
import { worldAt, worldSteps, type DiskRead, type WorldCut, type WorldStep } from "../src/core/replay-world";
import type { Conversation, FileSnapshot, ModelMessage, ReplayStepUndoRecord, Run, RunCheckpoint, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { appsStatus } from "../src/ui/ReplayScrubber";
import { ReplayWorld } from "../src/ui/ReplayWorld";
import { Controller } from "../src/ui/controller";
import { moreOn, pickMore } from "./headerMore";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useStainCardEnv, must, replayUser as user, replayRunItem as runItem, replayTool as tool, replayRun as run, replaySnap as snap, STAIN_INIT as init, replaySettle as settle, settleUntil } from "./replayHarness";

const RECIPES = join(dirname(fileURLToPath(import.meta.url)), "../../recipes");
const recipes = (await import(/* @vite-ignore */ join(RECIPES, "src/worker.ts"))).default as Record<string, (input: Record<string, unknown>, ctx: unknown) => Promise<unknown>>;

const env = useStainCardEnv();
describe("Replay · ledger", () => {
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

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = [], o: Partial<Run> = {}): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
  });
  const runs = (): Run[] => [
    run("r1", [tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]),
    run("r2", [tool("m0", "model.x", { kind: "model", title: "Thinking" }), tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("m1", "model.x", { kind: "model", title: "Thinking" })]),
    run("r3", [tool("w2", "editor.write.v1", { title: "Edit c.ts", risk: "write_local" })]),
    // A sub-agent r2 started: its own chat is the sub-task's, its env.root chat is conv_1.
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

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = chat()) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    await c.store.saveConversation(other(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    // The person is on another chat when the ledger's press comes.
    await act(async () => { await c.open("conv_2"); });
    return { c, ...s };
  }
  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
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
      await settleUntil(() => !!env.root.querySelector(".ag-replay-scrub"));
      expect(must(env.root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
      await settleUntil(() => (env.root.querySelector("#ag-replay-world-h")?.textContent ?? "").includes("Edit a.ts"));
      expect(must(env.root.querySelector("#ag-replay-world-h"), "world heading").textContent).toBe("The world after “Edit a.ts” in turn 2");
      expect(c.state.error).toBeUndefined();
      expect(invoked.filter((a) => a !== "editor.read.v1")).toEqual([]);
      expect(itemIds(c)).toEqual(["m1", "i1", "m2", "i2", "m3", "i3"]);
    });

    it("a sub-agent's run opens at the turn of the run that started it", async () => {
      const { c } = await setup();
      await show(c);
      await act(async () => { await c.openReplayRun(ledger("sub1")); });
      expect(c.state.conv?.id).toBe("conv_1");
      await settleUntil(() => !!env.root.querySelector(".ag-replay-scrub"));
      expect(must(env.root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
    });

    it("takes the hand-off when the Agent is already open (view.params with no chat named)", async () => {
      const { c, command } = await setup();
      await show(c);
      c.watchHandoffs();
      await act(async () => { command("view.params", { params: ledger("r3") }); });
      await settleUntil(() => c.state.conv?.id === "conv_1" && !!env.root.querySelector(".ag-replay-scrub"));
      expect(must(env.root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 3 of 3: ‘Tidy up’");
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
      await settleUntil(() => !!env.root.querySelector(".ag-replay-peek"));
      expect(env.root.querySelector(".ag-replay-peek h3")?.textContent).toBe("The branch “Main”, set aside");
      expect(c.state.conv?.activeBranchId).toBe(active);
      expect(env.root.querySelector(".ag-replay-scrub")).toBeNull();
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
});

describe("Replay · note-look", () => {
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
  interface InvokeArg { action: string; input: unknown }

  const ACTIONS = [
    { id: "notes.update.v1", appId: "dev.mini.notes", appName: "Notes", title: "Update a note", sideEffect: "local" },
    { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
    { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
    { id: "notes.revisions.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Restore an earlier version", sideEffect: "local" },
  ];
  const SECRET_TEXT = "Standup: the private line";

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const calls: [string, unknown][] = [];
    const opened: unknown[] = [];
    const invoke = async (action: string, input: unknown) => { calls.push([action, input]); return { status: "ok", output: {} }; };
    const mini = {
      context: { workspace: "test" }, settings,
      on() { return () => {}; },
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
      ui: { setTitle() {}, island() {}, toast() {}, openView(o: unknown) { opened.push(o); } },
      invoke,
    };
    return { mini, calls, opened };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
    { role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Tidied." }] },
  ];
  // r1, the second turn, edited "Standup" (Notes kept the version before and named its restore) and moved another note to Trash.
  const edited = { note: { id: "n_1", text: SECRET_TEXT }, undo: { action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_a", expectedUpdatedAt: 5 }, title: "Put back “Standup” as it was" } };
  const trashed = { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n_2" }, title: "Take “Old” out of Trash" } };
  const runs = () => [
    run("r0"),
    run("r1", [
      tool("e1", "notes.update.v1", { title: "Edit Standup", risk: "write_local", input: { id: "n_1", text: SECRET_TEXT }, output: edited }),
      tool("d1", "notes.delete.v1", { title: "Move Old to Trash", risk: "destructive", input: { id: "n_2" }, output: trashed }),
    ]),
  ];
  const chat = (): Conversation => ({
    id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Tidy my notes"), runItem("i2", "r1")],
    history, lastRunId: "r1", lastStatus: "done",
    checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Tidy my notes”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
  });

  async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const openReplay = async () => {
    await pickMore("Replay");
    await settleUntil(() => steps().some((s) => s.textContent?.includes("Edit Standup")));
  };
  const pickStep = async (title: string) => {
    await click(steps().find((s) => s.textContent?.includes(title)));
    await settleUntil(() => heading().includes(title));
  };
  const checkTakeBack = async () => {
    await click(inPanel("Take back this step"));
    await settleUntil(() => !!inPanel("Take it back"));
  };

  describe("Replay: a note's take-back drawn over the note in Notes", () => {
    it("opens Notes beside the chat with ids only, between the two presses, and changes nothing", async () => {
      const { c, calls, opened } = await setup();
      await show(c);
      await openReplay();
      await pickStep("Edit Standup");
      // Before the check there is nothing to draw yet.
      expect(inPanel("Show over the note")).toBeUndefined();
      await checkTakeBack();
      const look = inPanel("Show over the note");
      expect(look).toBeTruthy();
      await click(look);
      expect(opened).toEqual([{ app: NOTES_APP_ID, view: "main", slot: "pane", params: { noteId: "n_1", rewindLook: { kind: "text", revisionId: "r_a", expectedUpdatedAt: 5, step: "Edit Standup", turn: 2 } } }]);
      // Ids and a time go to Notes, never the note's text.
      expect(JSON.stringify(opened)).not.toContain("private line");
      expect(panel()?.querySelector("[role='status']")?.textContent).toBe("Asked Notes to draw it over the note beside the chat. It only shows; nothing changes there.");
      // Nothing was taken back: the take-back still waits for its own press, and the chat is as it was.
      expect(calls).toEqual([]);
      expect(inPanel("Take it back")).toBeTruthy();
      expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(c.state.conv?.fileNotes).toBeUndefined();

      // Cancel takes the line away with the panel.
      await click(inPanel("Cancel"));
      await settleUntil(() => !!inPanel("Take back this step"));
      await checkTakeBack();
      expect(panel()?.querySelector("[role='status']")).toBeNull();
    });

    it("offers nothing where Notes can't draw the way back (taking a note out of Trash)", async () => {
      const { c, opened } = await setup();
      await show(c);
      await openReplay();
      await pickStep("Move Old to Trash");
      await checkTakeBack();
      expect(inPanel("Show over the note")).toBeUndefined();
      expect(opened).toEqual([]);
    });

    it("does nothing with the lab off", async () => {
      const { c, opened } = await setup({ labsReplay: false });
      const conv = c.state.conv as Conversation;
      const scope = { step: { app: "notes", title: "Edit Standup", turn: 2 } as WorldStep, appName: "Notes", actionTitle: "Restore", destructive: false, hint: { action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_a", expectedUpdatedAt: 5 }, line: null } } as StepInverse;
      expect(c.replayNoteLook(conv, scope)).toEqual({ ok: false, error: "Replay is off." });
      expect(opened).toEqual([]);
      await show(c);
      expect(await moreOn("Replay")).toBeUndefined();
    });
  });

  describe("noteLookOf", () => {
    const step = { app: "notes", title: "Create Standup", turn: 1 } as WorldStep;
    const of = (action: string, input: Record<string, unknown>, s: WorldStep = step) => noteLookOf({ step: s, hint: { action, input, line: null } });
    it("names a move to Trash, and only for Notes' own plain ids", () => {
      expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7 })).toEqual({ noteId: "n_1", rewindLook: { kind: "trash", expectedUpdatedAt: 7, step: "Create Standup", turn: 1 } });
      expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7, permanent: true })).toBeUndefined();
      expect(of("notes.delete.v1", { id: "n_1" })).toBeUndefined();
      expect(of("notes.delete.v1", { id: "../n", expectedUpdatedAt: 7 })).toBeUndefined();
      expect(of("notes.revisions.restore.v1", { id: "n_1", revisionId: "x y", expectedUpdatedAt: 7 })).toBeUndefined();
      expect(of("notes.restore.v1", { id: "n_1", expectedUpdatedAt: 7 })).toBeUndefined();
      expect(of("notes.delete.v1", { id: "n_1", expectedUpdatedAt: 7 }, { ...step, app: "capital" })).toBeUndefined();
    });
  });
});

describe("Replay · peek-files", () => {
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

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const write = (id: string, path: string, title: string) => tool(id, "editor.write.v1", { title, risk: "write_local", input: { path } });
  const runs = (): Run[] => [
    run("r1", [tool("rd0", "editor.read.v1", { title: "Read the brief", risk: "read" })]),
    run("r2", [tool("m0", "model.x", { kind: "model", title: "Thinking" }), write("w1", "src/a.ts", "Edit a.ts")]),
    run("r3", [write("w2", "src/a.ts", "Edit a.ts again"), tool("s1", "mail.send.v1", { title: "Send the summary", risk: "send_publish" })]),
    run("r5", [write("w5", "src/a.ts", "Start a.ts over")]),
  ];
  const snap = (path: string, before: string, after: string, at: number): FileSnapshot =>
    ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: before, afterContent: after, at });
  const cp = (runId: string, files: FileSnapshot[]): RunCheckpoint => ({ id: `cp_${runId}`, runId, label: runId, itemCount: 0, historyLength: 0, createdAt: 1, files });
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
    { role: "user", content: "Mail it" }, { role: "assistant", content: [{ type: "text", text: "Sent." }] },
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Mail it"), runItem("i3", "r3")],
    history: [...history], lastRunId: "r3", lastStatus: "done",
    checkpoints: [cp("r2", [snap("src/a.ts", "a\n", "b\n", 1200)]), cp("r3", [snap("src/a.ts", "b\n", "c\n", 1300)])], ...o,
  });
  /** After Rewind to here on "Rewrite it": the thread on screen keeps turn 1, "Main" keeps all three. */
  const rewound = (o: Partial<Conversation> = {}): Conversation => {
    const c = chat(o);
    expect(branchFromItem(c, "m2", { label: "Rewound" }).ok).toBe(true);
    return c;
  };
  /** The same, and then a new turn on the thread on screen that changed a.ts its own way. */
  const rewoundThenEdited = (): Conversation => {
    const c = rewound();
    c.items.push(user("m4", "Start it over"), runItem("i4", "r5"));
    c.checkpoints = [...(c.checkpoints ?? []), cp("r5", [snap("src/a.ts", "a\n", "z\n", 1500)])];
    return c;
  };
  const rewoundThenUnreadable = (): Conversation => {
    const c = rewoundThenEdited();
    c.checkpoints = c.checkpoints?.map((record) => record.runId === "r5" ? {
      ...record, files: record.files.map((file) => ({ ...file, afterContent: undefined, afterRef: "snap:screen-copy" })),
    } : record);
    return c;
  };
  const byId = (): Record<string, Run> => Object.fromEntries(runs().map((r) => [r.id, r]));
  /** A store that can only be read: every write would throw. */
  const readOnlyStore = (data: Record<string, unknown> = {}) => ({ get: async <T,>(k: string) => data[k] as T | undefined });

  describe("Replay's look: a set-aside step's files, the pure half", () => {
    it("reads the file as it was right after the step, against the branch's end and the split", async () => {
      const conv = rewound();
      const r = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()), "files");
      expect([r.title, r.turn, r.hidden]).toEqual(["Edit a.ts", 2, 0]);
      expect(r.files).toHaveLength(1);
      const f = must(r.files[0], "a.ts");
      expect(f.label).toBe("src/a.ts");
      expect(f.after).toBe("b\n");
      // Turn 3 of the set-aside branch changed it again.
      expect(f.laterInBranch).toBe(1);
      expect(f.branchSummary).toBe("Changed again later in this branch: 1 line added, 1 line removed");
      expect(must(f.branchDiff, "branch diff").unified).toContain("+c");
      // The thread on screen never changed it after the split: compared with how it was there.
      expect(f.against).toBe("split");
      expect(f.screenSummary).toBe("Differs from the thread on screen: 1 line added, 1 line removed");
      const d = must(f.screenDiff, "screen diff");
      expect(d.unified).toContain("-a");
      expect(d.unified).toContain("+b");
      // Looking changed nothing about the chat.
      expect(conv.items.map((i) => i.id)).toEqual(["m1", "i1"]);
    });

    it("compares with how the thread on screen's own runs left the file when they changed it after the split", async () => {
      const conv = rewoundThenEdited();
      const last = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r3:w2", byId(), byId()), "files");
      const f = must(last.files[0], "a.ts");
      expect(f.after).toBe("c\n");
      expect(f.laterInBranch).toBe(0);
      expect(f.branchSummary).toBe("Not changed again in this branch");
      expect(f.branchDiff).toBeUndefined();
      expect(f.against).toBe("thread");
      expect(must(f.screenDiff, "screen diff").unified).toContain("-z");
      expect(f.screenSummary).toBe("Differs from the thread on screen: 1 line added, 1 line removed");
    });

    it.each(["missing", "refused"])("does not substitute the split for a %s on-screen copy", async (outcome) => {
      const conv = rewoundThenUnreadable();
      conv.checkpoints = conv.checkpoints?.map((record) => record.runId === "r2" ? {
        ...record, files: record.files.map((file) => ({ ...file, beforeContent: undefined, contentRef: "snap:split-copy" })),
      } : record);
      const read = vi.fn(async (ref: string) => {
        // The old split text happens to match the set-aside step. It says nothing about the on-screen branch.
        if (ref === "snap:split-copy") return "b\n";
        if (outcome === "refused") throw new Error("Could not read the fixture's saved copy");
        return undefined;
      });
      const store = { get: async <T,>(ref: string) => (await read(ref)) as T | undefined };
      const result = must(await peekStepFiles(store, conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId(), { cache: new Map() }));
      const file = must(result.files[0]);
      expect(file).toMatchObject({
        against: "thread", onScreenExists: true, after: "b\n",
        screenSummary: "The saved text from the thread on screen is unavailable.",
      });
      expect(file.screenDiff).toBeUndefined();
      expect(must(file.branchDiff).unified).toContain("+c");
      expect(read.mock.calls).toEqual([["snap:screen-copy"]]);
    });

    it("says the same when nothing differs, and reads full copies out of the store", async () => {
      // Turn 1 of the thread on screen kept a copy of a.ts that matches what the set-aside step left.
      const conv = rewound({ checkpoints: [cp("r1", [{ ...snap("src/a.ts", "", "", 1100), afterRef: "snap:full", afterContent: undefined }]), cp("r2", [snap("src/a.ts", "a\n", "b\n", 1200)])] });
      const r = must(await peekStepFiles(readOnlyStore({ "snap:full": "b\n" }), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()), "files");
      const f = must(r.files[0], "a.ts");
      expect(f.against).toBe("thread");
      expect(f.screenSummary).toBe("The same as on the thread on screen");
      expect(f.screenDiff).toBeUndefined();
    });

    it("names a missing copy, and gives nothing for a step with no files, the branch on screen or a step it does not hold", async () => {
      const conv = rewound({ checkpoints: [{ ...cp("r2", [{ ...snap("src/a.ts", "a\n", "b\n", 1200), beforeContent: undefined, contentRef: "snap:gone" }]) }] });
      const f = must((await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:w1", byId(), byId()))?.files[0], "a.ts");
      expect(f.against).toBe("none");
      expect(f.screenSummary).toBe("No copy on the thread on screen was kept to compare with");
      expect(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r3:s1", byId(), byId())).toBeUndefined();
      expect(await peekStepFiles(readOnlyStore(), conv, must(conv.activeBranchId, "active"), "r2:w1", byId(), byId())).toBeUndefined();
      expect(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r9:x", byId(), byId())).toBeUndefined();
    });

    it(`reads at most ${PEEK_FILES_SHOWN} files of a step and counts the rest, and never writes an em dash`, async () => {
      const many = Array.from({ length: PEEK_FILES_SHOWN + 2 }, (_, i) => snap(`src/f${i}.ts`, "x\n", `y${i}\n`, 1200 + i));
      // One step that wrote every file: its snapshots all fall to it, the one write with no path.
      const one = run("r2", [tool("all", "editor.write.v1", { title: "Edit many", risk: "write_local" })]);
      const conv = rewound({ checkpoints: [cp("r2", many)] });
      const r = must(await peekStepFiles(readOnlyStore(), conv, MAIN_BRANCH_ID, "r2:all", { ...byId(), r2: one }, byId()), "files");
      expect(r.files).toHaveLength(PEEK_FILES_SHOWN);
      expect(r.hidden).toBe(2);
      for (const w of [...Object.values(PEEK_FILE_WORDS), ...r.files.flatMap((f) => [f.branchSummary, f.screenSummary])]) expect(w).not.toMatch(/[—–]/);
    });
  });

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = rewound()) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    await act(() => render(<Chat c={c} />, env.root));
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const peekEl = () => env.root.querySelector(".ag-replay-peek");
  const button = (label: string, within: ParentNode = env.root) => [...within.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
  const press = async (el: Element | undefined | null) => { await act(async () => { must(el as HTMLElement | null, "button").click(); }); await settle(); };

  describe("Replay's look: a set-aside step's files, in the Agent", () => {
    it("See its files reads on the press, shows the file and both comparisons, and changes nothing", async () => {
      const { c, invoked } = await setup();
      const active = c.state.conv?.activeBranchId;
      const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      await settle();
      tall.mockRestore();
      const look = must(peekEl(), "look");
      // Longer than its box, the list of turns takes the keyboard so that it can be scrolled.
      expect(look.querySelector<HTMLElement>('[aria-label="Turns set aside"]')?.tabIndex).toBe(0);
      // Only steps that changed kept files offer it: two edits, not the send.
      expect([...look.querySelectorAll("button")].filter((b) => b.textContent === "See its files")).toHaveLength(2);
      expect(look.querySelector(".ag-replay-peek-filebox")).toBeNull();
      const step = must([...look.querySelectorAll("li.ag-replay-peek-step")].find((li) => (li.textContent ?? "").startsWith("Edit a.ts") && !(li.textContent ?? "").includes("again")), "step");
      await press(button("See its files", step));
      await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
      const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
      expect(must(button("Hide its files", step), "toggle").getAttribute("aria-expanded")).toBe("true");
      expect(box.textContent).toContain(PEEK_FILE_WORDS.readOnly);
      expect(box.textContent).toContain("src/a.ts");
      expect(box.textContent).toContain("Differs from the thread on screen: 1 line added, 1 line removed");
      expect(box.textContent).toContain("Changed again later in this branch");
      expect(box.textContent).toContain(PEEK_FILE_WORDS.split);
      await press(button("Show the file as it was", box));
      const text = must(box.querySelector<HTMLTextAreaElement>("textarea.ag-replay-peek-filetext"), "text");
      expect([text.value, text.readOnly]).toEqual(["b\n", true]);
      await press(button("Show the difference from the thread on screen", box));
      expect(box.querySelector(".ag-replay-peek-filetext")).toBeNull();
      expect(must(box.querySelector('fieldset[aria-label^="src/a.ts: from the thread on screen"]'), "diff").textContent).toContain("b");
      await press(button("Show what this branch changed later", box));
      expect(box.querySelector('[aria-label^="src/a.ts: from right after this step"]')).not.toBeNull();
      await press(button("Hide its files", step));
      expect(look.querySelector(".ag-replay-peek-filebox")).toBeNull();
      // Nothing was written, switched or run.
      expect(invoked).toEqual([]);
      expect(c.state.conv?.activeBranchId).toBe(active);
      expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "i1"]);
      expect(c.state.conv?.checkpoints?.map((x) => x.id)).toEqual(["cp_r2", "cp_r3"]);
    });

    it("distinguishes an unconfirmed step from a confirmed empty saved file list", async () => {
      const { c, mini, invoked } = await setup();
      const original = JSON.stringify(c.state.conv);
      const write = vi.spyOn(mini.kv, "set");
      const load = c.replayPeekFiles.bind(c);
      let finish!: () => void;
      const read = vi.spyOn(c, "replayPeekFiles")
        .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(undefined); }))
        .mockImplementationOnce(async (...args) => ({ ...must(await load(...args)), files: [], hidden: 0 }));
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      const look = must(peekEl(), "look");
      const step = must([...look.querySelectorAll("li.ag-replay-peek-step")].find(row => row.textContent?.startsWith("Edit a.ts")), "step");
      const box = () => must(step.querySelector(".ag-replay-peek-filebox"), "files");
      await press(button("See its files", step));
      expect(box().textContent).toContain("Reading the kept copies");
      await act(async () => { finish(); });
      expect(box().textContent).toContain("Mini could not confirm saved files for this step.");
      expect(box().textContent).not.toContain(PEEK_FILE_WORDS.none);
      expect(box().querySelector(".ag-replay-peek-filelist")).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);

      await press(button("Hide its files", step));
      await press(button("See its files", step));
      await settleUntil(() => box().textContent?.includes(PEEK_FILE_WORDS.none) ?? false);
      expect(box().textContent).toContain(PEEK_FILE_WORDS.none);
      expect(box().textContent).not.toContain("Mini could not confirm");
      await press(button("Hide its files", step));
      await press(button("See its files", step));
      await settleUntil(() => !!box().querySelector(".ag-replay-peek-filelist"));
      expect(box().textContent).toContain("src/a.ts");
      expect(read.mock.calls.map(([id]) => id)).toEqual(Array(3).fill(read.mock.calls[0]?.[0]));
      expect(write).not.toHaveBeenCalled();
      expect(invoked).toEqual([]);
      expect(JSON.stringify(c.state.conv)).toBe(original);
    });

    it("shows unavailable on-screen text without substituting a split diff in See its files", async () => {
      const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      const look = must(peekEl(), "look");
      const original = JSON.stringify(c.state.conv);
      const read = vi.spyOn(mini.kv, "get");
      const write = vi.spyOn(mini.kv, "set");
      const cap = vi.spyOn(mini, "cap");

      await press(button("See its files", look));
      await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
      const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
      expect(box.textContent).toContain("The saved text from the thread on screen is unavailable.");
      expect(box.textContent).not.toContain(PEEK_FILE_WORDS.split);
      expect(button("Show the difference from the thread on screen", box)).toBeUndefined();
      expect(button("Retry kept copies", box)).toBeUndefined();
      await press(button("Show the file as it was", box));
      const text = must(box.querySelector<HTMLTextAreaElement>("textarea"));
      expect([text.value, text.readOnly]).toEqual(["b\n", true]);
      await press(button("Show what this branch changed later", box));
      expect(box.querySelector('[aria-label^="src/a.ts: from right after this step"]')?.textContent).toContain("c");

      expect(read.mock.calls.filter(([key]) => key === "snap:screen-copy")).toHaveLength(1);
      expect(write).not.toHaveBeenCalled();
      expect(cap.mock.calls.filter(([namespace, op]) => namespace === "actions.invoke" || op === "compareExchange")).toEqual([]);
      expect(invoked).toEqual([]);
      expect(JSON.stringify(c.state.conv)).toBe(original);
    });

    it("retries an unavailable kept file without closing the selected Replay step", async () => {
      const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      const look = must(peekEl(), "look");
      const original = JSON.stringify(c.state.conv);
      const get = mini.kv.get.bind(mini.kv);
      let finish!: (text: string) => void;
      const held = new Promise<string>(resolve => { finish = resolve; });
      let attempts = 0;
      const read = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
        if (key !== "snap:screen-copy") return get(key);
        if (++attempts === 1) throw new Error("first exact copy read unavailable");
        return held;
      });
      const write = vi.spyOn(mini.kv, "set");
      const reads = () => read.mock.calls.filter(([key]) => key === "snap:screen-copy");
      try {
        await press(button("See its files", look));
        await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
        expect(look.textContent).toContain("The saved text from the thread on screen is unavailable.");
        const box = must(look.querySelector<HTMLElement>(".ag-replay-peek-filebox"), "files");
        const retry = button("Retry kept copies", box);
        expect(retry).toBeDefined();
        await act(() => { retry?.focus(); retry?.click(); retry?.click(); });
        expect(box.getAttribute("aria-busy")).toBe("true");
        expect(document.activeElement).toBe(box);
        await settleUntil(() => reads().length === 2);
        expect(reads()).toHaveLength(2);
        await act(async () => { finish("recovered on-screen text\n"); await held; });
        await settleUntil(() => !!button("Show the difference from the thread on screen", look));
        expect(box.getAttribute("aria-busy")).toBe("false");
        expect(look.querySelector(".ag-replay-peek-filebox")).toBe(box);
        expect(button("Retry kept copies", box)).toBeUndefined();
        expect(reads()).toHaveLength(2);
        expect(c.state.replayPeek).toBeDefined();
        expect(JSON.stringify(c.state.conv)).toBe(original);
        expect(write).not.toHaveBeenCalled();
        expect(invoked).toEqual([]);
      } finally { finish("fixture finished"); }
    });

    it("rereads only a failed saved copy when the same step is reopened", async () => {
      const { c, mini, invoked } = await setup({ labsReplay: true }, rewoundThenUnreadable());
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      const look = must(peekEl(), "look");
      const original = JSON.stringify(c.state.conv);
      const get = mini.kv.get.bind(mini.kv);
      let failed = false;
      const read = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
        if (key !== "snap:screen-copy") return get(key);
        if (!failed) { failed = true; throw new Error("temporary fixture read failure"); }
        return "recovered on-screen text\n";
      });
      const write = vi.spyOn(mini.kv, "set");
      const targetReads = () => read.mock.calls.filter(([key]) => key === "snap:screen-copy");
      await press(button("See its files", look));
      await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
      expect(look.textContent).toContain("The saved text from the thread on screen is unavailable.");
      expect(targetReads()).toHaveLength(1);

      await press(button("Hide its files", look));
      await press(button("See its files", look));
      await settleUntil(() => !!look.querySelector(".ag-replay-peek-file"));
      expect(targetReads()).toHaveLength(2);
      expect(look.textContent).not.toContain("The saved text from the thread on screen is unavailable.");
      const diff = must(button("Show the difference from the thread on screen", look), "recovered diff");
      await press(diff);
      expect(look.querySelector('[aria-label^="src/a.ts: from the thread on screen"]')?.textContent).toContain("recovered on-screen text");

      await press(button("Hide its files", look));
      await press(button("See its files", look));
      expect(targetReads()).toHaveLength(2);
      expect(write).not.toHaveBeenCalled();
      expect(invoked).toEqual([]);
      expect(JSON.stringify(c.state.conv)).toBe(original);
    });

    it("clears an old kept-copy error when refreshed checkpoints load successfully", async () => {
      const { c } = await setup();
      const read = vi.spyOn(c, "replayPeekFiles").mockRejectedValueOnce(new Error("old read failed"));
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID, "r2"); });
      await settleUntil(() => !!peekEl());
      const look = must(peekEl(), "look");
      await press(button("See its files", look));
      const box = must(look.querySelector(".ag-replay-peek-filebox"), "files");
      expect(box.querySelector('[role="alert"]')?.textContent).toContain("old read failed");
      const conv = must(c.state.conv, "chat");
      await act(() => c.set({ conv: { ...conv, checkpoints: [...(conv.checkpoints ?? [])] } }));
      await settleUntil(() => read.mock.calls.length >= 2 && !!box.querySelector(".ag-replay-peek-file"));
      expect(box.textContent).toContain("src/a.ts");
      expect(box.querySelector('[role="alert"]')).toBeNull();
    });

    it("reads nothing with the lab off or no look open", async () => {
      const settings: Record<string, unknown> = { labsReplay: true };
      const { c } = await setup(settings);
      expect(await c.replayPeekFiles("r2:w1")).toBeUndefined();
      await act(async () => { await c.openReplayPeek(MAIN_BRANCH_ID); });
      expect((await c.replayPeekFiles("r2:w1"))?.files.map((f) => f.label)).toEqual(["src/a.ts"]);
      settings.labsReplay = false;
      expect(await c.replayPeekFiles("r2:w1")).toBeUndefined();
    });
  });
});

describe("Replay · peek", () => {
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

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, conv: Conversation = rewound()) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    await act(() => render(<Chat c={c} />, env.root));
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const peekEl = () => env.root.querySelector<HTMLElement>(".ag-replay-peek");
  const button = (label: string) => [...env.root.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label);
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
      await settleUntil(() => !!env.root.querySelector(".ag-replay-scrub"));
      expect(must(env.root.querySelector('.ag-replay-scrub [role="slider"]'), "slider").getAttribute("aria-valuetext")).toBe("Turn 2 of 3: ‘Rewrite it’");
      expect(peekEl()).toBeNull();
      await settleUntil(() => (env.root.textContent ?? "").includes(PEEK_WORDS.switched("Main")));
      expect(env.root.textContent).toContain(PEEK_WORDS.switchSub);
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
      await settleUntil(() => (env.root.textContent ?? "").includes(PEEK_WORDS.switched("Main")));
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
      expect(env.root.querySelector('li[aria-current="true"]')).toBeNull();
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
});

describe("Replay · recipes", () => {
  type Handler = (input: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
  type Answer = Record<string, unknown> & { routine?: { id: string; updatedAt: number } };

  // The real Recipes worker, loaded at run time from its own app (not compiled with this app's settings).
  const manifest = JSON.parse(readFileSync(join(RECIPES, "manifest.json"), "utf8")) as { actions: { id: string; title: string; sideEffect: string }[] };
  const ACTIONS = manifest.actions.map((a) => ({ id: a.id, appId: "dev.mini.recipes", appName: "Recipes", title: a.title, sideEffect: a.sideEffect }));

  /** Recipes as installed in the workspace "test", with its own storage and the host's schedule, called by an Agent run. */
  function recipesApp() {
    const rows = new Map<string, unknown>();
    const schedules = new Map<string, { id: string; enabled: boolean }>();
    const clone = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));
    const ctx = {
      actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, context: { workspace: "test" }, settings: {}, log() {},
      invoke: async () => { throw Object.assign(new Error("unexpected invoke"), { code: "not_found" }); },
      async cap(capability: string, op: string, args: { key: string; prefix: string; value: unknown; id: string; enabled?: boolean }) {
        if (capability === "notify") return {};
        if (capability === "schedule") {
          if (op === "set") { const e = { ...clone(args), enabled: args.enabled !== false, nextAt: args.enabled === false ? null : 1_000, runs: 0, describe: "Every 15 minutes" }; schedules.set(args.id, e); return { schedule: clone(e) }; }
          if (op === "remove") return { removed: schedules.delete(args.id) };
          if (op === "list") return { schedules: [...schedules.values()].map(clone) };
        }
        if (capability !== "storage.kv") throw new Error(`unexpected capability ${capability}.${op}`);
        switch (op) {
          case "get": return { value: clone(rows.get(args.key) ?? null) };
          case "set": rows.set(args.key, clone(args.value)); return {};
          case "delete": rows.delete(args.key); return {};
          case "list": return { keys: [...rows.keys()].filter((k) => k.startsWith(args.prefix)).sort() };
          case "getPrefix": return { entries: [...rows.keys()].filter((k) => k.startsWith(args.prefix)).sort().map((key) => ({ key, value: clone(rows.get(key)) })) };
          default: throw Object.assign(new Error("unexpected operation"), { code: "capability_not_declared" });
        }
      },
    };
    const run = async (action: string, input: Record<string, unknown>) => {
      const h = recipes[action];
      if (!h) throw new Error(`unknown action ${action}`);
      return (await h(input, ctx)) as Answer;
    };
    const routines = () => [...rows.entries()].filter(([k]) => k.startsWith("routine:")).map(([, v]) => v as Record<string, unknown>);
    const recipe = (id: string) => rows.get(`recipe:${id}`) as (Record<string, unknown> & { title?: string; actions?: string[] }) | undefined;
    return { run, routines, schedules, recipe };
  }

  function stub(settings: Record<string, unknown>, app: ReturnType<typeof recipesApp>) {
    const data = new Map<string, unknown>();
    const calls: [string, Record<string, unknown>][] = [];
    const invoke = async (action: string, input: Record<string, unknown>) => {
      calls.push([action, input]);
      // The host runs the app's worker; a worker's refusal comes back as an error.
      return { status: "ok", output: await app.run(action, input), invocation: `inv_${calls.length}` };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on() { return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") { const arg = raw as { action: string; input: Record<string, unknown> }; return invoke(arg.action, arg.input); }
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, calls };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
    { role: "user", content: "Check the Q3 invoices every morning" }, { role: "assistant", content: [{ type: "text", text: "Set up." }] },
  ];
  const chat = (): Conversation => ({
    id: "conv_1", title: "Invoices", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Check the Q3 invoices every morning"), runItem("i2", "r1")],
    history, lastRunId: "r1", lastStatus: "done",
    checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Check the Q3 invoices every morning”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
  });

  const MAKE = { conversationId: "conv_9", prompt: "Any news on the Q3 invoices?", every: 15, label: "Invoice sweep" };
  const MADE = "Create the routine Invoice sweep";
  const GONE = "Delete the routine Invoice sweep";

  /** A chat whose second turn set up a routine in Recipes (or deleted one), through the real worker, with its answer kept on the step. */
  async function setup(o: { deleted?: boolean; settings?: Record<string, unknown> } = {}) {
    const app = recipesApp();
    const made = await app.run("recipes.routine.create.v1", MAKE);
    const deleted = o.deleted ? await app.run("recipes.routine.delete.v1", { id: made.routine?.id }) : undefined;
    const s = stub(o.settings ?? { labsReplay: true }, app);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await c.store.saveRun(run("r0"));
    const step = deleted
      ? tool("h1", "recipes.routine.delete.v1", { title: GONE, risk: "destructive", input: { id: made.routine?.id }, output: deleted })
      : tool("h1", "recipes.routine.create.v1", { title: MADE, risk: "write_local", input: MAKE, output: made });
    await c.store.saveRun(run("r1", [step]));
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, app, made, ...s };
  }

  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const marks = () => [...(world()?.querySelectorAll(".ag-replay-world-mark") ?? [])].map((m) => m.textContent?.trim());
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const openAtStep = async (title: string) => {
    await pickMore("Replay");
    await settleUntil(() => steps().some((s) => s.textContent?.includes(title)));
    await click(steps().find((s) => s.textContent?.includes(title)));
    await settleUntil(() => !!inPanel("Take back this step"));
  };

  describe("Replay: a routine a run set up is taken back through Recipes", () => {
    it("marks the step, checks first, deletes the routine and its schedule on the second press, and Undo puts it back", async () => {
      const { c, app, made, calls } = await setup();
      const id = must(made.routine).id;
      expect(app.routines()).toHaveLength(1);
      expect(app.schedules.has(id)).toBe(true);
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => steps().some((s) => s.textContent?.includes(MADE)));
      expect(marks()).toEqual(["Its app can take it back"]);
      await click(steps().find((s) => s.textContent?.includes(MADE)));
      await settleUntil(() => !!inPanel("Take back this step"));
      expect(panel()?.textContent).toContain("No copy was kept, but Recipes named its own way back.");

      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Delete a routine: Delete “Invoice sweep” again.");
      expect(panel()?.textContent).toContain("It removes or overwrites something in Recipes");
      // The check only read.
      expect(calls).toEqual([]);
      expect(app.routines()).toHaveLength(1);

      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
      expect(calls).toEqual([["recipes.routine.delete.v1", { id, expectedRoutine: { updatedAt: must(made.routine).updatedAt, enabled: true } }]]);
      expect(app.routines()).toHaveLength(0);
      expect(app.schedules.has(id)).toBe(false);
      expect(must(c.state.conv).fileNotes).toEqual([`The person took back these steps of yours through their apps: “${MADE}” in turn 2 (Recipes).`]);

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(panel()?.textContent).toContain("Undone through Recipes: Put “Invoice sweep” back.");
      expect(calls.at(-1)?.[0]).toBe("recipes.routine.restore.v1");
      expect(app.routines()).toEqual([expect.objectContaining({ id, label: "Invoice sweep", enabled: true, heartbeat: { conversationId: "conv_9", prompt: "Any news on the Q3 invoices?" } })]);
      expect(app.schedules.get(id)?.enabled).toBe(true);
      expect(must(c.state.conv).fileNotes).toBeUndefined();
    });

    it("a routine the run deleted comes back as it was", async () => {
      const { c, app, made, calls } = await setup({ deleted: true });
      const id = must(made.routine).id;
      expect(app.routines()).toHaveLength(0);
      await show(c);
      await openAtStep(GONE);
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Put back a routine: Put “Invoice sweep” back.");
      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
      expect(calls.map(([a]) => a)).toEqual(["recipes.routine.restore.v1"]);
      expect(app.routines()).toEqual([expect.objectContaining({ id, label: "Invoice sweep" })]);
      expect(app.schedules.has(id)).toBe(true);
    });

    it("leaves a routine paused since as it is, and says why", async () => {
      const { c, app, made } = await setup();
      await app.run("recipes.routine.pause.v1", { id: must(made.routine).id });
      await show(c);
      await openAtStep(MADE);
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
      expect(panel()?.textContent).toContain("That routine changed since, so it was left as it is.");
      expect(app.routines()).toEqual([expect.objectContaining({ enabled: false })]);
    });

    it("offers nothing with Replay off", async () => {
      const { c, calls, app } = await setup({ settings: {} });
      expect(await c.replayInverseCheck(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await c.replayInverseRun(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(calls).toEqual([]);
      expect(app.routines()).toHaveLength(1);
    });
  });

  // Deleting a recipe and saving over one: Recipes keeps it as it was and answers with putting it back, so these steps are
  // taken back through Recipes too, and the put back's own answer gives the Undo.
  const RECIPE = { title: "Q3 check", mode: "ask", actions: ["notes.create.v1"], steps: [{ label: "save", action: "notes.create.v1", input: { text: "y" } }] };
  const DROPPED = "Delete the recipe Q3 check";
  const WIDENED = "Save the recipe Q3 check";

  async function setupRecipe(kind: "deleted" | "replaced") {
    const app = recipesApp();
    const first = (await app.run("recipes.save.v1", { recipe: RECIPE })) as Answer & { recipe: { id: string; updatedAt: number } };
    const id = first.recipe.id;
    await new Promise((r) => setTimeout(r, 2));
    const input = kind === "deleted" ? { id } : { recipe: { ...RECIPE, id, title: "Q3 check, wider", actions: ["notes.create.v1", "files.write.v1"] } };
    const action = kind === "deleted" ? "recipes.delete.v1" : "recipes.save.v1";
    const output = await app.run(action, input);
    const s = stub({ labsReplay: true }, app);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await c.store.saveRun(run("r0"));
    const title = kind === "deleted" ? DROPPED : WIDENED;
    await c.store.saveRun(run("r1", [tool("h1", action, { title, risk: kind === "deleted" ? "destructive" : "write_local", input, output })]));
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, app, id, title, first, ...s };
  }

  describe("Replay: a recipe a run deleted or saved over is taken back through Recipes", () => {
    it("a deleted recipe comes back as it was, and Undo deletes it again", async () => {
      const { c, app, id, first, calls } = await setupRecipe("deleted");
      expect(app.recipe(id)).toBeUndefined();
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => steps().some((s) => s.textContent?.includes(DROPPED)));
      expect(marks()).toEqual(["Its app can take it back"]);
      await click(steps().find((s) => s.textContent?.includes(DROPPED)));
      await settleUntil(() => !!inPanel("Take back this step"));
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.textContent).toContain("Recipes takes it back with its own action, Put back a recipe: Put the recipe “Q3 check” back.");
      expect(calls).toEqual([]);

      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
      expect(calls.map(([a]) => a)).toEqual(["recipes.restore.v1"]);
      expect(app.recipe(id)).toEqual(first.recipe);

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(calls.at(-1)).toEqual(["recipes.delete.v1", { id, expectedUpdatedAt: first.recipe.updatedAt }]);
      expect(app.recipe(id)).toBeUndefined();
    });

    it("a recipe saved over gets its earlier version back, and Undo puts the later one back", async () => {
      const { c, app, id, first, calls } = await setupRecipe("replaced");
      expect(app.recipe(id)?.actions).toEqual(["notes.create.v1", "files.write.v1"]);
      await show(c);
      await openAtStep(WIDENED);
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.textContent).toContain("Put the recipe “Q3 check” back as it was before.");
      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Recipes."));
      expect(calls.map(([a]) => a)).toEqual(["recipes.restore.v1"]);
      expect(app.recipe(id)).toEqual(first.recipe);

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(app.recipe(id)?.title).toBe("Q3 check, wider");
    });

    it("leaves a recipe changed since as it is, and says why", async () => {
      const { c, app, id } = await setupRecipe("replaced");
      await new Promise((r) => setTimeout(r, 2));
      await app.run("recipes.save.v1", { recipe: { ...RECIPE, id, title: "Edited by hand" } });
      await show(c);
      await openAtStep(WIDENED);
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
      expect(panel()?.textContent).toContain("That recipe changed since, so it was left as it is.");
      expect(app.recipe(id)?.title).toBe("Edited by hand");
    });
  });

  function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
});

describe("Replay · scrub-apps", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  /** The parts of a capability call's argument this stub reads. */
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
  interface EditorInput { path: string; content: string }
  interface InvokeArg { action: string; input: EditorInput }

  const ACTIONS = [
    { id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" },
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Make a note", sideEffect: "local" },
    { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
    { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
  ];

  /** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const files = new Map<string, string>();
    const writes: [string, unknown][] = [];
    /** Notes' notes: id to "live" or "trash". */
    const notes = new Map<string, string>([["n_plan", "live"]]);
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    /** Actions that wait for the person's OK in Requests. */
    const pending = new Set<string>();
    const invoke = async (action: string, input: EditorInput) => {
      if (pending.has(action)) return { status: "pending", request: "q1", expiresAt: 1 };
      if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
      if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
      const id = (input as unknown as { id: string }).id;
      if (action === "notes.delete.v1") { writes.push([action, input]); notes.set(id, "trash"); return { status: "ok", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id }, title: "Take “Plan” out of Trash" } } }; }
      if (action === "notes.restore.v1") { writes.push([action, input]); notes.set(id, "live"); return { status: "ok", output: { restored: true, undo: { action: "notes.delete.v1", input: { id } } } }; }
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
    return { mini, files, writes, notes, pending };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  ];
  // r2 rewrote src/a.ts ("v1" → "v2"), made the note "Plan" through Notes (no copy kept, but Notes named its way back), then rewrote src/a.ts again ("v2" → "v3").
  const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
  const again = { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 };
  const runs = () => [
    run("r1"),
    run("r2", [
      tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
      tool("n1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", startedAt: 1600, endedAt: 1700,
        output: { id: "n_plan", undo: { action: "notes.delete.v1", input: { id: "n_plan", expectedUpdatedAt: 5 }, title: "Move “Plan” to Trash" } } }),
      tool("w2", "editor.write.v1", { title: "Tidy a.ts", risk: "write_local", input: { path: "src/a.ts" }, startedAt: 1800, endedAt: 1900 }),
    ]),
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
    history, lastRunId: "r2", lastStatus: "done",
    checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, again] }],
    ...o,
  });

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
    const s = stub(settings);
    s.files.set("src/a.ts", "v3");
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
    await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  /** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const undoNow = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-toasts button")].find((b) => b.textContent?.trim() === "Undo");
  const toastText = () => document.querySelector(".mini-toasts")?.textContent ?? "";
  const ids = (c: Controller) => must(c.state.conv, "conv").items.map((i) => i.id);
  const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const side = () => env.root.querySelector<HTMLElement>(".ag-replay-side");
  const status = () => env.root.querySelector(".ag-replay-scrub [role=status]")?.textContent ?? "";
  const rewindBtn = () => [...env.root.querySelectorAll<HTMLButtonElement>(".ag-replay-scrub .mk-rewind button")].find((b) => b.textContent?.trim() === "Rewind to here");
  const stepBox = () => side()?.querySelector<HTMLInputElement>('ul[aria-label="Steps their apps take back"] input[type="checkbox"]');
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  /** Open the scrubber and move it to turn 1, where a rewind sets "Rewrite it" aside. */
  const toTurnOne = async (c: Controller) => {
    await show(c);
    await pickMore("Replay");
    await settleUntil(() => !!slider());
    await key(must(slider(), "slider"), "ArrowLeft");
    expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
  };

  describe("Replay: the scrubber's rewind through the apps", () => {
    it("words the status line", () => {
      expect(appsStatus(0)).toBe("");
      expect(appsStatus(1)).toBe("; 1 step goes back through its app");
      expect(appsStatus(2)).toBe("; 2 steps go back through their apps");
    });

    it("lists the note with a ticked box once checked, reading only, and not as something that can't be taken back", async () => {
      const s = await setup();
      await toTurnOne(s.c);
      expect(side()?.textContent).toContain("Checking which later steps their apps can take back…");
      await settleUntil(() => !!stepBox());
      const text = side()?.textContent ?? "";
      expect(text).toContain("Taken back through their apps");
      expect(text).toContain("“Make “Plan”” in turn 2");
      expect(text).toContain("Notes takes it back with its own action, Move a note to Trash: Move “Plan” to Trash.");
      expect(text).toContain("It removes or overwrites something in Notes.");
      expect(text).not.toContain("Can't be taken back");
      expect(stepBox()?.checked).toBe(true);
      expect(status()).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back; 1 step goes back through its app.");
      // The check only read.
      expect(s.writes).toEqual([]);
      expect(s.notes.get("n_plan")).toBe("live");
      expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
      // Back at the newest turn there is nothing to rewind and nothing to check.
      await key(must(slider(), "slider"), "ArrowRight");
      expect(stepBox()).toBeFalsy();
      expect(side()?.textContent).not.toContain("Taken back through their apps");
    });

    it("the press takes the note back after the files, and Undo rewind puts both back", async () => {
      const s = await setup();
      await toTurnOne(s.c);
      await settleUntil(() => !!stepBox());
      await click(rewindBtn());
      await settleUntil(() => s.notes.get("n_plan") === "trash" && toastText().includes("Undid 1 change"));
      expect(s.files.get("src/a.ts")).toBe("v1");
      expect(ids(s.c)).toEqual(["m1", "i1"]);
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1"]);
      expect(env.root.querySelector(".ag-replay-scrub")).toBeNull();
      expect(must(s.c.state.conv, "conv").replayUndo?.apps?.map((d) => d.id)).toEqual(["r2:n1"]);
      s.writes.length = 0;
      await click(undoNow());
      await settleUntil(() => toastText().includes("The chat is back"));
      expect(s.notes.get("n_plan")).toBe("live");
      expect(s.files.get("src/a.ts")).toBe("v3");
      expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(s.writes.map(([a]) => a)).toEqual(["notes.restore.v1", "editor.write.v1"]);
    });

    it("unticked, the note stays and only the files go back", async () => {
      const s = await setup();
      await toTurnOne(s.c);
      await settleUntil(() => !!stepBox());
      await act(async () => { must(stepBox(), "box").click(); await Promise.resolve(); });
      expect(stepBox()?.checked).toBe(false);
      expect(status()).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
      await click(rewindBtn());
      await settleUntil(() => !!undoNow());
      expect(s.notes.get("n_plan")).toBe("live");
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
      expect(must(s.c.state.conv, "conv").replayUndo?.apps).toBeUndefined();
    });

    it("a press before the check is done changes nothing and says why", async () => {
      const s = await setup();
      await toTurnOne(s.c);
      await click(rewindBtn());
      expect(env.root.querySelector(".ag-replay-scrub [role=alert]")?.textContent).toBe("Still checking which steps their apps can take back. Try again in a moment.");
      expect(s.writes).toEqual([]);
      expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
      // Once listed, the same press works.
      await settleUntil(() => !!stepBox());
      await click(rewindBtn());
      await settleUntil(() => s.notes.get("n_plan") === "trash");
      expect(s.files.get("src/a.ts")).toBe("v1");
    });

    it("a step its app no longer offers is named as staying, and nothing runs through Notes", async () => {
      const s = await setup();
      const at = ACTIONS.findIndex((a) => a.id === "notes.delete.v1");
      const [gone] = ACTIONS.splice(at, 1);
      try {
        await toTurnOne(s.c);
        await settleUntil(() => !!side()?.querySelector('ul[aria-label="Steps their apps can\'t take back"]'));
        expect(stepBox()).toBeFalsy();
        expect(side()?.textContent).toContain("“Make “Plan”” in turn 2 stays:");
        expect(side()?.textContent).not.toContain("Can't be taken back");
        await click(rewindBtn());
        await settleUntil(() => !!undoNow());
        expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
        expect(s.notes.get("n_plan")).toBe("live");
      } finally {
        ACTIONS.splice(at, 0, must(gone, "action"));
      }
    });

    it("with the lab off the check is the Go back window's, and still only reads", async () => {
      const s = await setup({});
      expect((await s.c.checkRewindApps("m2")).ready.map((a) => a.id)).toEqual(["r2:n1"]);
      expect(s.writes).toEqual([]);
    });

    it("Scrub the steps moves the turn scrubber with it across turns, and only reads", async () => {
      const withRead = [run("r1", [tool("p1", "browser.read.v1", { title: "Read the brief", risk: "read" })]), ...runs().slice(1)];
      const s = await setup({ labsReplay: true }, { runs: withRead });
      await show(s.c);
      await pickMore("Replay");
      await settleUntil(() => !!slider());
      const steps = () => must(env.root.querySelector<HTMLElement>('.ag-replay-steps-scrub [role="slider"]'), "step slider");
      await settleUntil(() => !!env.root.querySelector(".ag-replay-steps-scrub"));
      expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 2 of 2: ‘Rewrite it’");
      expect(steps().getAttribute("aria-valuetext")).toBe("Step 4 of 4, turn 2: “Tidy a.ts”, can be taken back");
      // Home lands on the read in turn 1: the turn scrubber follows and the thread dims from "Rewrite it" on.
      await key(steps(), "Home");
      await settleUntil(() => slider()?.getAttribute("aria-valuetext") === "Turn 1 of 2: ‘Start the doc’");
      expect(slider()?.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
      expect(steps().getAttribute("aria-valuetext")).toBe("Step 1 of 4, turn 1: “Read the brief”, read only");
      expect(env.root.querySelector(".ag-replay-steps-scrub [role=status]")?.textContent).toBe("After step 1 of 4, in turn 1. 2 later steps changed files that can go back; 1 later step can be taken back through its app.");
      // Moving the turn scrubber back to turn 2 puts the timeline at that turn's last step.
      await key(must(slider(), "slider"), "ArrowRight");
      expect(steps().getAttribute("aria-valuenow")).toBe("4");
      // Scrubbing only read: nothing was written and the chat is whole.
      expect(s.writes).toEqual([]);
      expect(s.notes.get("n_plan")).toBe("live");
      expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
    });
  });
});

describe("Replay · step-ladder", () => {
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
    env.controllers.push(c);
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
    env.controllers.push(c);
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
      await act(() => render(<Chat c={again} />, env.root));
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
});

describe("Replay · step-timeline", () => {
  const snap = (path: string, before: string | undefined, after: string | undefined, at: number): FileSnapshot => ({
    action: "editor.write.v1", app: "dev.mini.editor", path, existed: before !== undefined,
    ...(before !== undefined ? { beforeContent: before } : {}), ...(after !== undefined ? { afterContent: after } : {}), at,
  });
  const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });
  const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the timeline wrote to the store"); } });

  // Turn 1 reads a page and makes b.ts; turn 2 rewrites a.ts and sends a mail; turn 3 rewrites a.ts, makes a note whose
  // app named its way back, and adds a calendar event with no kept copy.
  const runs: Record<string, Run> = {
    r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), tool("p", "browser.read.v1", { title: "Read the invoice page", risk: "read" }), write("w1", "src/b.ts")]),
    r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
    r3: run("r3", [
      write("w1", "src/a.ts"),
      tool("n1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", output: { id: "n_plan", undo: { action: "notes.delete.v1", input: { id: "n_plan" } } } }),
      tool("c1", "calendar.add.v1", { title: "Add Pay Northwind on Friday", risk: "write_local" }),
    ]),
  };
  const conv = (): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
      { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
      { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20)] },
    ],
  });

  const settle = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const slider = () => must(env.root.querySelector<HTMLElement>('.ag-replay-steps-scrub [role="slider"]'), "step slider");
  const line = () => env.root.querySelector(".ag-replay-steps-scrub [role=status]")?.textContent ?? "";

  describe("Replay: one timeline of the chat's steps", () => {
    const steps = worldSteps(conv(), runs);

    it("places a cut on the timeline: a picked step, or the end of the turn", () => {
      expect(steps.map((s) => s.id)).toEqual(["r1:p", "r1:w1", "r2:w1", "r2:s1", "r3:w1", "r3:n1", "r3:c1"]);
      expect(timelineIndex(steps, { turn: 1 })).toBe(1);
      expect(timelineIndex(steps, { turn: 2 })).toBe(3);
      expect(timelineIndex(steps, { turn: 3, step: "r3:w1" })).toBe(4);
      expect(timelineIndex(steps, { turn: 3, step: "gone" })).toBe(-1);
      expect(timelineIndex([{ id: "r9:a", turn: 2 }], { turn: 1 })).toBe(-1);
    });

    it("sorts what comes later by what a rewind can do with it", () => {
      const l = laterThan(steps, 1);
      expect([l.files, l.apps, l.stay, l.outside.map((s) => s.id)]).toEqual([2, 1, 1, ["r2:s1"]]);
      expect(laterThan(steps, 3).outside).toEqual([]);
      expect(laterThan(steps, -1).files).toBe(3);
    });

    it("flags the step that left Mini before anything is pressed, in plain words", () => {
      expect(timelineLine(steps, 1)).toBe("After step 2 of 7, in turn 1. 2 later steps changed files that can go back; 1 later step can be taken back through its app; 1 later step kept no copy, so it stays. “Send mail to Dana” can't be taken back: it left Mini.");
      expect(timelineLine(steps, 4)).toBe("After step 5 of 7, in turn 3. 1 later step can be taken back through its app; 1 later step kept no copy, so it stays.");
      expect(timelineLine(steps, 6)).toBe("This is the last step. Move back to see what a rewind to an earlier step would take back.");
      expect(timelineLine([], -1)).toBe("This chat has no tool steps yet.");
      const two = [...steps.slice(0, 4), { ...must(steps[3]), id: "r2:s2", title: "Publish the post" }];
      expect(timelineLine(two, 2)).toBe("After step 3 of 5, in turn 2. “Send mail to Dana” can't be taken back: it left Mini, and so did 1 more step.");
      expect(timelineLine(steps.slice(0, 2), 0)).toBe("After step 1 of 2, in turn 1. 1 later step changed files that can go back.");
      expect(timelineLine([must(steps[0]), { ...must(steps[0]), id: "r1:q" }], 0)).toBe("After step 1 of 2, in turn 1. Nothing after it changed anything a rewind takes back.");
    });

    it("names each point for screen readers with its mark", () => {
      expect(timelineValueText(steps, 3)).toBe("Step 4 of 7, turn 2: “Send mail to Dana”, can't be taken back");
      expect(timelineValueText(steps, 5)).toBe("Step 6 of 7, turn 3: “Make “Plan””, its app can take it back");
      expect(timelineValueText(steps, 0)).toBe("Step 1 of 7, turn 1: “Read the invoice page”, read only");
      expect(timelineValueText(steps, -1)).toBe("Before step 1 of 7");
    });

    it("arrows along the steps across turns: the world view reads each step and the turn follows, writing nothing", async () => {
      const c = conv();
      const calls: WorldCut[] = [];
      const turns: number[] = [];
      const src = { replayWorld: (cv: Conversation, cut: WorldCut) => { calls.push(cut); return worldAt(store(), cv, runs, cut); } };
      let turn = 1;
      const draw = () => render(<ReplayWorld c={src} conv={c} runs={runs} turn={turn} allSteps={steps} onTurn={(t) => { turns.push(t); turn = t; void draw(); }} />, env.root);
      await act(() => draw());
      await settle();
      // At the end of turn 1: step 2 of 7, with the mail later flagged.
      expect(slider().getAttribute("aria-valuenow")).toBe("2");
      expect(slider().getAttribute("aria-valuetext")).toBe("Step 2 of 7, turn 1: “Edit src/b.ts”, can be taken back");
      expect(line()).toContain("“Send mail to Dana” can't be taken back: it left Mini.");
      // The flag sits on the mail's tick only, and the legend says what it means.
      expect([...env.root.querySelectorAll(".ag-replay-steps-flag")].map((t) => (t as HTMLElement).dataset.step)).toEqual(["r2:s1"]);
      expect(env.root.querySelector(".ag-replay-steps-scrub")?.textContent).toContain("marks a step that can't be taken back. Rewind leaves it as it is.");

      // One step on lands in turn 2: the turn scrubber is asked to follow and the world is read after that step.
      await key(slider(), "ArrowRight");
      await settle();
      expect(turns).toEqual([2]);
      expect(calls.at(-1)).toEqual({ turn: 2, step: "r2:w1" });
      expect(slider().getAttribute("aria-valuenow")).toBe("3");
      expect(env.root.querySelector("#ag-replay-world-h")?.textContent).toBe("The world after “Edit src/a.ts” in turn 2");
      // The picked step offers the existing rewinds, which still ask first; nothing ran.
      await key(slider(), "ArrowRight");
      await settle();
      expect(slider().getAttribute("aria-valuetext")).toBe("Step 4 of 7, turn 2: “Send mail to Dana”, can't be taken back");
      expect(line()).not.toContain("Send mail to Dana” can't");
      // Within a turn the turn does not move; End goes to the last step, Home to the first.
      await key(slider(), "End");
      await settle();
      expect(turns).toEqual([2, 3]);
      expect(calls.at(-1)).toEqual({ turn: 3, step: "r3:c1" });
      expect(line()).toBe("This is the last step. Move back to see what a rewind to an earlier step would take back.");
      await key(slider(), "Home");
      await settle();
      expect(turns).toEqual([2, 3, 1]);
      expect(calls.at(-1)).toEqual({ turn: 1, step: "r1:p" });
      await key(slider(), "ArrowLeft");
      await settle();
      expect(turns).toEqual([2, 3, 1]);
      expect(calls.filter((x) => x.step === "r1:p")).toHaveLength(1);
    });

    it("scrubs with one pointer until that gesture loses capture", async () => {
      const c = conv();
      const cuts: WorldCut[] = [];
      const src = { replayWorld: (cv: Conversation, cut: WorldCut) => { cuts.push(cut); return worldAt(store(), cv, runs, cut); } };
      let turn = 1;
      const draw = () => render(<ReplayWorld c={src} conv={c} runs={runs} turn={turn} allSteps={steps} onTurn={(t) => { turn = t; draw(); }} />, env.root);
      await act(draw);
      await settle();
      const track = slider();
      vi.spyOn(track, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 60, 10));
      const capture = vi.fn();
      Object.defineProperty(track, "setPointerCapture", { value: capture });
      const point = async (type: string, pointerId: number, clientX: number) => {
        await act(() => { track.dispatchEvent(new PointerEvent(type, { pointerId, clientX, button: 0, pointerType: "touch" })); });
        await settle();
      };

      await point("pointerdown", 1, 20);
      expect(cuts.at(-1)).toMatchObject({ step: "r2:w1" });
      const beforeSecond = cuts.length;
      await point("pointerdown", 2, 50);
      await point("pointermove", 2, 60);
      await point("pointerup", 2, 60);
      expect(cuts).toHaveLength(beforeSecond);
      expect(capture.mock.calls).toEqual([[1]]);

      await point("pointermove", 1, 40);
      expect(cuts.at(-1)).toMatchObject({ step: "r3:w1" });
      await point("lostpointercapture", 1, 40);
      const afterLoss = cuts.length;
      await point("pointermove", 1, 60);
      expect(cuts).toHaveLength(afterLoss);

      await point("pointerdown", 3, 60);
      expect(cuts.at(-1)).toMatchObject({ step: "r3:c1" });
      expect(capture.mock.calls).toEqual([[1], [3]]);
    });

    it("follows the turn scrubber: a new turn puts the timeline at its last step", async () => {
      const c = conv();
      const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut) };
      await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} allSteps={steps} />, env.root));
      expect(slider().getAttribute("aria-valuenow")).toBe("7");
      await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} allSteps={steps} />, env.root));
      expect(slider().getAttribute("aria-valuenow")).toBe("4");
    });

    it("is not shown without the chat's steps, or when there are none", async () => {
      const c = conv();
      const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut) };
      await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} />, env.root));
      expect(env.root.querySelector(".ag-replay-steps-scrub")).toBeNull();
      await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} allSteps={[]} />, env.root));
      expect(env.root.querySelector(".ag-replay-steps-scrub")).toBeNull();
    });
  });

  it("does not carry a disk comparison into another chat with the same file label", async () => {
    const first = conv();
    const second = { ...conv(), id: "replacement-chat" };
    const src = {
      replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut),
      replayReadNow: async (_cv: Conversation, label: string) => ({
        label, state: "changed" as const, at: 1, summary: "Disk check from the old chat.",
      }),
    };
    const button = (text: string) => must([...env.root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text), text);
    const draw = (c: Conversation) => act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} />, env.root));
    await draw(first);
    await settle();
    await act(async () => { button("Read the file now").click(); });
    expect(env.root.textContent).toContain("Disk check from the old chat.");
    await draw(second);
    await settle();
    expect(env.root.textContent).not.toContain("Disk check from the old chat.");
    expect(button("Read the file now").disabled).toBe(false);
  });

  it.each(["visible", "pending"] as const)("does not carry a %s disk comparison over a newer snapshot in the same chat", async phase => {
    const first = conv();
    const newer = { ...first, checkpoints: first.checkpoints?.map((cp) => cp.id === "cp_3"
      ? { ...cp, files: [snap("src/a.ts", "v2", "newer checkpoint", 21)] } : cp) };
    let finish!: (value: DiskRead) => void;
    const held = new Promise<DiskRead>(resolve => { finish = resolve; });
    const old: DiskRead = { label: "src/a.ts", state: "changed", at: 1, summary: "Compared to the earlier checkpoint." };
    const current: DiskRead = { label: "src/a.ts", state: "same", at: 2, summary: "Compared to the newer checkpoint." };
    const read = vi.fn(async (cv: Conversation) => cv === first ? phase === "pending" ? held : old : current);
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut), replayReadNow: read };
    const draw = (c: Conversation) => act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} />, env.root));
    const file = () => [...env.root.querySelectorAll(".ag-replay-world-file")].find(el => el.querySelector(".p")?.textContent === "src/a.ts");
    const readButton = () => file()?.querySelector<HTMLButtonElement>(".ag-replay-world-disk button");
    await draw(first);
    await vi.waitFor(() => expect(readButton()?.textContent?.trim()).toBe("Read the file now"));
    await act(() => readButton()?.click());
    expect(read).toHaveBeenCalledExactlyOnceWith(first, "src/a.ts", expect.any(Map));
    if (phase === "visible") await vi.waitFor(() => expect(file()?.textContent).toContain(old.summary));
    else expect(readButton()?.disabled).toBe(true);

    try {
      await draw(newer);
      expect(file()?.textContent).not.toContain(old.summary);
      expect(readButton()?.textContent?.trim()).toBe("Read the file now");
      expect(readButton()?.disabled).toBe(false);
      expect(read).toHaveBeenCalledTimes(1);
      const button = must(readButton(), "fresh disk check");
      await act(() => { button.click(); button.click(); });
      await vi.waitFor(() => expect(file()?.textContent).toContain(current.summary));
      expect(read).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenLastCalledWith(newer, "src/a.ts", expect.any(Map));
    } finally { await act(async () => { finish(old); await held; }); }
    expect(file()?.textContent).toContain(current.summary);
    expect(file()?.textContent).not.toContain(old.summary);
  });

  it("keeps a prior disk comparison labelled as last confirmed until a fresh read succeeds", async () => {
    const current = conv();
    let fail!: (reason: Error) => void;
    const held = new Promise<DiskRead>((_, reject) => { fail = reject; });
    const earlier: DiskRead = { label: "src/a.ts", state: "changed", at: 1, summary: "Earlier disk comparison." };
    const next: DiskRead = { label: "src/a.ts", state: "same", at: 2, summary: "New disk comparison." };
    const read = vi.fn().mockResolvedValueOnce(earlier).mockReturnValueOnce(held).mockResolvedValueOnce(next);
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut), replayReadNow: read };
    const file = () => [...env.root.querySelectorAll(".ag-replay-world-file")].find(el => el.querySelector(".p")?.textContent === "src/a.ts");
    const button = () => file()?.querySelector<HTMLButtonElement>(".ag-replay-world-disk button");
    await act(() => render(<ReplayWorld c={src} conv={current} runs={runs} turn={2} />, env.root));
    await vi.waitFor(() => expect(button()?.textContent?.trim()).toBe("Read the file now"));
    try {
      await act(() => button()?.click());
      await vi.waitFor(() => expect(file()?.textContent).toContain(earlier.summary));
      await act(() => { button()?.click(); button()?.click(); });
      expect(read).toHaveBeenCalledTimes(2);
      expect(file()?.textContent).toContain("Last confirmed comparison: Earlier disk comparison.");
      expect(button()?.disabled).toBe(true);
      await act(async () => { fail(new Error("Fixture disk read unavailable")); await held.catch(() => undefined); });
      expect(file()?.textContent).not.toContain(earlier.summary);
      expect(file()?.textContent).toContain("Fixture disk read unavailable");
      await act(() => button()?.click());
      await vi.waitFor(() => expect(file()?.textContent).toContain(next.summary));
      expect(file()?.textContent).not.toContain("Last confirmed comparison:");
      expect(file()?.textContent).not.toContain(earlier.summary);
      expect(read).toHaveBeenCalledTimes(3);
    } finally { fail(new Error("Fixture finished")); await held.catch(() => undefined); }
  });
});
