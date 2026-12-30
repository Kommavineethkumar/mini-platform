// @vitest-environment happy-dom
// Consolidated Agent Replay test suite (step-undo, takeback, tell, tostep-apps, tostep, turn-apps, replay).
import { MAIN_BRANCH_ID, removeBranch } from "../src/core/branch";
import { runTurn } from "../src/core/loop";
import { keepFiles, replayAt, replayScope, replayTurns } from "../src/core/replay";
import { letGoScope } from "../src/core/replay-copies";
import { liveStepUndo, runStepUndo, stepUndoRecord, stepUndoneLine } from "../src/core/replay-step-undo";
import { pendingTell, tellTakeBack, toldSteps } from "../src/core/replay-tell";
import { checkTurnApps, turnInverseIds } from "../src/core/replay-turn-apps";
import { worldSteps } from "../src/core/replay-world";
import { readSettings } from "../src/core/settings";
import { AgentStore } from "../src/core/store";
import type { Conversation, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { rewoundAppsLine } from "../src/ui/Replay";
import { ReplayToStep, type ToStepSource } from "../src/ui/ReplayToStep";
import { Controller } from "../src/ui/controller";
import { undoState, undoable } from "../src/ui/replayModel";
import { FakePlatform, done, opts, text } from "./fake";
import { closeMore, moreOn, moreRow, pickMore } from "./headerMore";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { useStainCardEnv, replayUser as user, replayRunItem as runItem, STAIN_INIT as init } from "./replayHarness";

const env = useStainCardEnv();
describe("Replay · step-undo", () => {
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

  describe("Replay: a step take-back's Undo kept with the chat", () => {
    it("keeps the Undo of Take back this step on the chat, offers it under the chat after a reload, and runs it once", async () => {
      const { c, mini, files, writes } = await setup();
      const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
      expect(r.ok).toBe(true);
      expect(files.get("src/a.ts")).toBe("v1");
      const rec = must(c.state.conv?.replayStepUndo, "record");
      expect(rec).toMatchObject({ kind: "step", stepId: "r2:w1", title: "Edit a.ts", turn: 2, itemCount: 4, changed: ["src/a.ts"] });
      // Only where the copy is kept, never its text.
      expect(rec.files).toEqual([{ checkpointId: "cp_2", at: 10, action: "editor.write.v1", path: "src/a.ts" }]);
      expect(JSON.stringify(rec)).not.toMatch(/Content|"v1"|"v2"/);

      // A reload: the panel is gone, the Undo is still offered under the chat.
      const again = await reload(mini);
      await act(() => render(<Chat c={again} />, env.root));
      await settleUntil(() => !!inToasts("Undo"));
      expect(toasts()?.textContent).toContain("Took back “Edit a.ts” in turn 2");
      expect(toasts()?.textContent).toContain("Put back 1 file. Undo stays here until you send a message, also after a reload.");
      const before = writes.length;
      await click(inToasts("Undo"));
      await settleUntil(() => !!toasts()?.textContent?.includes("Undone:"));
      expect(toasts()?.textContent).toContain("Undone: src/a.ts is as the chat left it again.");
      expect(files.get("src/a.ts")).toBe("v2");
      expect(writes.length).toBe(before + 1);
      expect(again.state.conv?.replayStepUndo).toBeUndefined();
      expect(inToasts("Undo")).toBeFalsy();

      // The panel's own Undo for the same take-back can't run it a second time.
      const scope = r.ok ? r.scope : undefined;
      const twice = await again.replayUndoStep(must(again.state.conv, "conv"), must(scope, "scope"), ["src/a.ts"]);
      expect(twice.errors).toEqual(["That was already undone from the note under the chat."]);
      expect(writes.length).toBe(before + 1);
    });

    it("the panel's Undo takes the record off the chat, and dismissing the note forgets it without writing", async () => {
      const { c, files, writes } = await setup();
      const r = await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
      if (!r.ok) throw new Error(r.reason);
      await c.replayUndoStep(must(c.state.conv, "conv"), r.scope, r.result.changed);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(c.state.conv?.replayStepUndo).toBeUndefined();

      await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
      expect(c.state.conv?.replayStepUndo).toBeTruthy();
      const n = writes.length;
      await c.replayForgetStepUndo();
      expect(c.state.conv?.replayStepUndo).toBeUndefined();
      expect(writes.length).toBe(n);
      expect(files.get("src/a.ts")).toBe("v1");
    });

    it("Rewind files to here keeps its Undo too, and the note puts the files back as the chat left them", async () => {
      // r2 edits a.ts twice: v1 → v2 (w1), then v2 → v3 (w2). Rewinding to after w1 puts back v2.
      const twice = [run("r1"), run("r2", [
        tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
        tool("w2", "editor.write.v1", { title: "Edit a.ts again", risk: "write_local", input: { path: "src/a.ts" }, startedAt: 2000, endedAt: 2500 }),
      ])];
      const snaps = [snapshot, { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 }];
      const { c, mini, files } = await setup({ labsReplay: true }, { runs: twice, conv: chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before", itemCount: 3, historyLength: 2, createdAt: 2, files: snaps }] }) });
      files.set("src/a.ts", "v3");
      const r = await c.replayToStep(must(c.state.conv, "conv"), "r2:w1", {});
      if (!r.ok) throw new Error(r.reason);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(c.state.conv?.replayStepUndo).toMatchObject({ kind: "to-step", stepId: "r2:w1", changed: ["src/a.ts"], files: [{ checkpointId: "cp_2", at: 20 }] });

      const again = await reload(mini);
      expect(again.replayStepUndoReady()?.kind).toBe("to-step");
      const line = await again.replayUndoStepFromNote();
      expect(line).toBe("Undone: src/a.ts is as the chat left it again.");
      expect(files.get("src/a.ts")).toBe("v3");
      expect(again.state.conv?.replayStepUndo).toBeUndefined();
      // A second press finds nothing left to do.
      expect(await again.replayUndoStepFromNote()).toBe("There is nothing to undo any more.");
      expect(files.get("src/a.ts")).toBe("v3");
    });

    it("ends once a message is sent or another branch shows, and is never offered with the lab off", async () => {
      const { c, mini } = await setup();
      await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
      const conv = must(c.state.conv, "conv");
      expect(liveStepUndo(conv)).toBeTruthy();
      expect(liveStepUndo({ ...conv, items: [...conv.items, user("m3", "More")] })).toBeUndefined();
      expect(liveStepUndo({ ...conv, activeBranchId: "b_other" })).toBeUndefined();
      expect(c.replayStepUndoReady()).toBeTruthy();
      c.state.sessions[conv.id] = { running: true } as never;
      expect(c.replayStepUndoReady()).toBeUndefined();
      expect(await c.replayUndoStepFromNote()).toBe("Wait for the run to finish first.");

      // The lab off: the same stored record is not offered, and the controller refuses.
      const off = await reload({ ...(mini as object), settings: {} });
      await act(() => render(<Chat c={off} />, env.root));
      await settle();
      expect(off.replayStepUndoReady()).toBeUndefined();
      expect(inToasts("Undo")).toBeFalsy();
      expect(await off.replayUndoStepFromNote()).toBe("Replay is off.");
    });

    it("holds the copies Undo needs: letting go of them is refused while it stands", async () => {
      const { c } = await setup();
      await c.replayTakeBackStep(must(c.state.conv, "conv"), "r2:w1");
      const conv = must(c.state.conv, "conv");
      const held = await letGoScope(c.store as never, conv, "cp_2");
      expect(held).toEqual({ ok: false, reason: "Undo of a take-back under the chat still needs these copies." });
    });
  });

  describe("Replay: step Undo records (core)", () => {
    const conv = chat();
    const snap = must(conv.checkpoints?.[0]?.files[0], "snap");

    it("keeps nothing when the take-back put nothing back or the app named no way back", () => {
      expect(stepUndoRecord(conv, { kind: "step", stepId: "r2:w1", title: "Edit a.ts", turn: 2, files: [snap], changed: [] })).toBeUndefined();
      expect(stepUndoRecord(conv, { kind: "inverse", stepId: "r2:n1", title: "Trash note", turn: 2, appName: "Notes", from: "notes.restore.v1", again: null })).toBeUndefined();
    });

    it("an app's way back is checked against the catalog again and runs through invoke", async () => {
      const rec = must(stepUndoRecord(conv, { kind: "inverse", stepId: "r2:n1", title: "Trash   note", turn: 2, appName: "Notes", from: "notes.restore.v1", again: { action: "notes.delete.v1", input: { id: "n1" }, line: null } }, 5));
      expect(rec).toMatchObject({ id: "inverse:r2:n1:5", title: "Trash note", inverse: { from: "notes.restore.v1" } });
      const calls: unknown[] = [];
      const tools = [{ id: "notes.restore.v1", appId: "dev.mini.notes", title: "Restore" }, { id: "notes.delete.v1", appId: "dev.mini.notes", title: "Delete", sideEffect: "destructive" }];
      const p = {
        invoke: async (action: string, input: unknown, task: string) => { calls.push([action, input, task]); return { status: "ok", output: { deleted: true } }; },
        store: { get: async () => undefined },
        listTools: async () => tools,
      };
      const done = await runStepUndo(p as never, conv, rec);
      expect(calls).toEqual([["notes.delete.v1", { id: "n1" }, "replay-undo:r2:n1"]]);
      expect(stepUndoneLine(done)).toBe("Undone: the step is back as the chat left it.");

      // Another app's action is never run.
      const other = await runStepUndo({ ...p, listTools: async () => [tools[0], { ...tools[1], appId: "dev.mini.mail" }] } as never, conv, rec);
      expect(other.inverse).toEqual({ status: "refused", reason: "That way back belongs to another app, so it is not offered." });
      expect(calls.length).toBe(1);
      // A stop (lab off, run going) runs nothing.
      expect((await runStepUndo(p as never, conv, rec, () => "Replay was turned off.")).inverse).toEqual({ status: "refused", reason: "Replay was turned off." });
      expect(calls.length).toBe(1);
    });
  });
});

describe("Replay · takeback", () => {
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

  const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-takeback");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
  const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

  describe("Replay: take back this step", () => {
    it("checks first, then puts back only that step's file on the second press, with Undo", async () => {
      const { c, files, writes } = await setup();
      await show(c);
      await open();
      // Without a picked step there is nothing to take back from the world view.
      expect(panel()).toBeFalsy();
      await pickStep(0, "Edit a.ts");
      const start = inPanel("Take back this step");
      expect(start).toBeTruthy();
      expect(panel()?.textContent).toContain("Only this step's file changes; the chat and the other steps stay.");
      start!.focus();
      await click(start);
      await settleUntil(() => !!inPanel("Take back 1 file"));
      expect(panel()?.tagName).toBe("FIELDSET");
      expect(panel()?.textContent).toContain("Take back “Edit a.ts” only");
      expect(panel()?.textContent).toContain("src/a.ts: goes back to how it was just before this step");
      expect(document.activeElement).toBe(inPanel("Take back 1 file"));
      // The check only read.
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");

      await click(inPanel("Take back 1 file"));
      await settleUntil(() => !!panel()?.textContent?.includes("Put back: src/a.ts."));
      expect(files.get("src/a.ts")).toBe("v1");
      // The chat is untouched: no turn was set aside.
      expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(document.activeElement).toBe(inPanel("Undo"));

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
      expect(panel()?.textContent).toContain("Undone: src/a.ts is as the step left it again.");
      expect(files.get("src/a.ts")).toBe("v2");
      await click(inPanel("Done"));
      await settleUntil(() => !!inPanel("Take back this step"));
      expect(inPanel("Take back this step")).toBeTruthy();
    });

    it.each(["open", "move", "refusal", "unowned"] as const)(
      "keeps keyboard focus with the owned control while the single-step preview checks (%s)", async mode => {
        const { c, files, writes } = await setup();
        const actualCheck = c.replayStepCheck.bind(c);
        let finish!: () => void;
        const held = new Promise<void>(resolve => { finish = resolve; });
        const read = vi.spyOn(c, "replayStepCheck").mockImplementationOnce(async (conv, id) => {
          await held;
          return mode === "refusal" ? { ok: false, reason: "Synthetic preview refusal" } : actualCheck(conv, id);
        });
        const takeBack = vi.spyOn(c, "replayTakeBackStep");
        const undo = vi.spyOn(c, "replayUndoStep");
        await show(c);
        await open();
        await pickStep(0, "Edit a.ts");
        const outside = document.createElement("button");
        document.body.append(outside);
        try {
          const start = must(inPanel("Take back this step"), "initial preview control");
          (mode === "unowned" ? outside : start).focus();
          await click(start);
          expect(inPanel("Checking")).toBe(start);
          expect(start.disabled).toBe(false);
          expect(start.getAttribute("aria-busy")).toBe("true");
          if (mode === "move" || mode === "refusal") outside.focus();
          await click(start);
          expect(read).toHaveBeenCalledTimes(1);
          await act(async () => finish());
          const final = mode === "refusal" ? "Done" : "Take back 1 file";
          await settleUntil(() => !!inPanel(final));
          expect(inPanel(final)).toBeTruthy();
          expect(document.activeElement).toBe(mode === "open" ? inPanel(final) : outside);
          expect(takeBack).not.toHaveBeenCalled();
          expect(undo).not.toHaveBeenCalled();
          expect(writes).toEqual([]);
          expect(files.get("src/a.ts")).toBe("v2");
        } finally {
          finish();
          outside.remove();
        }
      },
    );

    it("Cancel changes nothing, and a file edited since the step is left alone and named", async () => {
      const { c, files, writes } = await setup();
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Cancel"));
      await click(inPanel("Cancel"));
      await settleUntil(() => !!inPanel("Take back this step"));
      expect(writes).toEqual([]);

      files.set("src/a.ts", "v2 and a hand edit");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!panel()?.textContent?.includes("stays as it is"));
      expect(panel()?.textContent).toContain("src/a.ts: stays as it is. It was changed later.");
      expect(panel()?.textContent).toContain("Nothing this step changed can go back on its own.");
      expect(inPanel("Take back 1 file")).toBeFalsy();
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2 and a hand edit");
    });

    it("never takes back a canceled step and accepts a fresh double-click only once", async () => {
      const { c, files, writes } = await setup();
      const takeBack = vi.spyOn(c, "replayTakeBackStep");
      const undo = vi.spyOn(c, "replayUndoStep");
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take back 1 file"));
      const old = must(inPanel("Take back 1 file"), "old confirmation");
      const cancel = must(inPanel("Cancel"), "Cancel");
      await act(() => { cancel.click(); old.click(); });
      expect(takeBack).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take back 1 file"));
      const fresh = must(inPanel("Take back 1 file"), "fresh confirmation");
      await act(() => { fresh.click(); fresh.click(); });
      expect(takeBack).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!inPanel("Undo"));
      expect(files.get("src/a.ts")).toBe("v1");
      expect(writes).toHaveLength(1);
      const putBack = must(inPanel("Undo"), "Undo");
      await act(() => { putBack.click(); putBack.click(); });
      expect(undo).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
      expect(files.get("src/a.ts")).toBe("v2");
      expect(writes).toHaveLength(2);
      expect(must(c.state.conv, "conv").items.map(i => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("marks a step done outside Mini and offers nothing for it", async () => {
      const { c, writes } = await setup();
      await show(c);
      await open();
      await pickStep(1, "Send mail to Dana");
      expect(panel()?.getAttribute("role")).toBe("note");
      expect(panel()?.textContent).toContain("Done outside Mini: no take-back or rewind can undo this step.");
      expect(must(panel(), "panel").querySelector("button")).toBeNull();
      expect(writes).toEqual([]);
    });

    it("is refused by the controller when Replay is off or a run is going", async () => {
      const off = await setup({});
      const conv = must(off.c.state.conv, "conv");
      expect(await off.c.replayStepCheck(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await off.c.replayTakeBackStep(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
      const on = await setup();
      on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
      expect(await on.c.replayTakeBackStep(must(on.c.state.conv, "conv"), "r2:w1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(on.writes).toEqual([]);
      expect(on.files.get("src/a.ts")).toBe("v2");
    });
  });
});

describe("Replay · tell", () => {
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

      await act(() => render(<Chat c={c} />, env.root));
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
      await act(() => render(<Chat c={c} />, env.root));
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
});

describe("Replay · tostep-apps", () => {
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
    const invoke = async (action: string, input: EditorInput) => {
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
    return { mini, files, writes, notes };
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

  const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-tostep");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
  const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

  describe("Replay: rewind to here through the apps", () => {
    it("checks first, lists the note with a ticked box, then takes it back with the files, with Undo for both", async () => {
      const { c, files, writes, notes } = await setup();
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      // click() in this fixture does not move focus from Replay’s slider, and the check only hands focus on from its own button.
      inPanel("Rewind files to here")?.focus();
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
      const text = panel()?.textContent ?? "";
      expect(text).toContain("Taken back through their apps, newest first.");
      expect(text).toContain("“Make “Plan”” in turn 2");
      expect(text).toContain("Notes takes it back with its own action, Move a note to Trash: Move “Plan” to Trash.");
      expect(text).toContain("It removes or overwrites something in Notes.");
      // Listed once: not also under what stays.
      expect(text).not.toContain("pick that step to do it on its own");
      const box = panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      expect(box?.checked).toBe(true);
      expect(document.activeElement).toBe(inPanel("Rewind 1 file, take back 1 step"));
      // The check only read.
      expect(writes).toEqual([]);

      await click(inPanel("Rewind 1 file, take back 1 step"));
      await settleUntil(() => !!panel()?.textContent?.includes("taken back through its app"));
      expect(files.get("src/a.ts")).toBe("v2");
      expect(notes.get("n_plan")).toBe("trash");
      expect(panel()?.textContent).toContain("Rewound: src/a.ts. 1 step taken back through its app.");
      expect(panel()?.textContent).toContain("“Make “Plan”” in turn 2: taken back by Notes.");
      expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("put back through its app"));
      expect(panel()?.textContent).toContain("Undone: src/a.ts is as the chat left it again. 1 step put back through its app.");
      expect(files.get("src/a.ts")).toBe("v3");
      expect(notes.get("n_plan")).toBe("live");
      // Notes first, then the file: the reverse of the rewind.
      expect(writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1", "notes.restore.v1", "editor.write.v1"]);
    });

    it("unticked, the note stays and only the files go back; a file edited since leaves only the note", async () => {
      const { c, files, writes, notes } = await setup();
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
      const box = must(panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "box");
      const rewind = must(inPanel("Rewind 1 file, take back 1 step"), "rewind");
      await act(() => { box.click(); rewind.click(); });
      await settleUntil(() => !!panel()?.textContent?.includes("Rewound: src/a.ts."));
      expect(notes.get("n_plan")).toBe("live");
      expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
      await click(inPanel("Done"));
      await settleUntil(() => !!inPanel("Rewind files to here"));

      files.set("src/a.ts", "v3 and a hand edit");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Take back 1 step"));
      expect(panel()?.textContent).toContain("src/a.ts: stays as it is.");
      expect(panel()?.textContent).not.toContain("No file a later step changed can go back.");
      const appOnly = must(inPanel("Take back 1 step"), "app-only confirmation");
      const appOnlyBox = must(panel()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "app-only checkbox");
      await act(() => { appOnlyBox.click(); appOnly.click(); });
      await settleUntil(() => !inPanel("Take back 1 step"));
      expect(notes.get("n_plan")).toBe("live");
      expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
      expect(inPanel("Close")).toBeTruthy();
      await click(appOnlyBox);
      await settleUntil(() => !!inPanel("Take back 1 step"));
      await click(inPanel("Take back 1 step"));
      await settleUntil(() => !!panel()?.textContent?.includes("taken back through its app"));
      expect(panel()?.textContent).toContain("1 file stayed as it was. 1 step taken back through its app.");
      expect(notes.get("n_plan")).toBe("trash");
      expect(files.get("src/a.ts")).toBe("v3 and a hand edit");
    });

    it("blocks canceled step rewind and runs its fresh confirmation and Undo once", async () => {
      const { c, files, writes, notes } = await setup();
      const rewind = vi.spyOn(c, "replayToStep");
      const undo = vi.spyOn(c, "replayUndoToStepApps");
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
      const old = must(inPanel("Rewind 1 file, take back 1 step"), "old confirmation");
      const cancel = must(inPanel("Cancel"), "Cancel");
      await act(() => { cancel.click(); old.click(); });
      expect(rewind).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
      expect(notes.get("n_plan")).toBe("live");
      expect(files.get("src/a.ts")).toBe("v3");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Rewind 1 file, take back 1 step"));
      const fresh = must(inPanel("Rewind 1 file, take back 1 step"), "fresh confirmation");
      await act(() => { fresh.click(); fresh.click(); });
      expect(rewind).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!inPanel("Undo"));
      expect(files.get("src/a.ts")).toBe("v2");
      expect(notes.get("n_plan")).toBe("trash");
      const putBack = must(inPanel("Undo"), "Undo");
      await act(() => { putBack.click(); putBack.click(); });
      expect(undo).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!panel()?.textContent?.includes("put back through its app"));
      expect(notes.get("n_plan")).toBe("live");
      expect(files.get("src/a.ts")).toBe("v3");
      expect(writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1", "notes.restore.v1", "editor.write.v1"]);
    });

    it("the controller runs no app step that was not picked, and none while a run is going", async () => {
      const { c, writes, notes } = await setup();
      const conv = must(c.state.conv, "conv");
      const check = await c.replayToStepCheck(conv, "r2:w1");
      expect(check.ok && check.apps?.ready.map((a) => a.id)).toEqual(["r2:n1"]);
      const r = await c.replayToStep(conv, "r2:w1", { apps: ["r2:nope"] });
      expect(r.ok ? r.apps : "refused").toBeUndefined();
      expect(notes.get("n_plan")).toBe("live");
      c.state.sessions[conv.id] = { running: true } as never;
      expect(await c.replayToStep(conv, "r2:w1", { apps: ["r2:n1"] })).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    });
  });
});

describe("Replay · tostep", () => {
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
  // r2 rewrote src/a.ts ("v1" → "v2"), sent a mail, which no rewind can take back, then rewrote src/a.ts again ("v2" → "v3").
  const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
  const again = { ...snapshot, beforeContent: "v2", afterContent: "v3", at: 20 };
  const runs = () => [
    run("r1"),
    run("r2", [
      tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
      tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish", startedAt: 1600, endedAt: 1700 }),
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

  const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-tostep");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };
  const pickStep = async (i: number, title: string) => { await click(steps()[i]); await settleUntil(() => heading().includes(title)); };

  describe("Replay: rewind files to here", () => {
    it("checks first and names the mail that stays, then rewinds on the second press, with Undo", async () => {
      const { c, files, writes } = await setup();
      await show(c);
      await open();
      expect(panel()).toBeFalsy();
      await pickStep(0, "Edit a.ts");
      const start = inPanel("Rewind files to here");
      expect(start).toBeTruthy();
      expect(panel()?.textContent).toContain("Every file a later step changed goes back to right after this step; the chat stays.");
      // click() in this fixture does not move focus from Replay’s slider.
      start?.focus();
      await click(start);
      await settleUntil(() => !!inPanel("Rewind 1 file"));
      expect(panel()?.tagName).toBe("FIELDSET");
      expect(panel()?.textContent).toContain("Rewind files to right after “Edit a.ts”");
      expect(panel()?.textContent).toContain("2 later steps in this chat.");
      expect(panel()?.textContent).toContain("src/a.ts: goes back to how it was right after this step");
      expect(panel()?.textContent).toContain("“Send mail to Dana” in turn 2 stays done: it left Mini, so no rewind can take it back.");
      expect(document.activeElement).toBe(inPanel("Rewind 1 file"));
      // The check only read.
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v3");

      await click(inPanel("Rewind 1 file"));
      await settleUntil(() => !!panel()?.textContent?.includes("Rewound: src/a.ts."));
      expect(files.get("src/a.ts")).toBe("v2");
      // The chat is untouched: no turn was set aside.
      expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(document.activeElement).toBe(inPanel("Undo"));

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone:"));
      expect(panel()?.textContent).toContain("Undone: src/a.ts is as the chat left it again.");
      expect(files.get("src/a.ts")).toBe("v3");
      await click(inPanel("Done"));
      await settleUntil(() => !!inPanel("Rewind files to here"));
    });

    it("Cancel changes nothing, a file edited since is left alone, and the last step has nothing to rewind", async () => {
      const { c, files, writes } = await setup();
      await show(c);
      await open();
      await pickStep(0, "Edit a.ts");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!inPanel("Cancel"));
      await click(inPanel("Cancel"));
      await settleUntil(() => !!inPanel("Rewind files to here"));
      expect(writes).toEqual([]);

      files.set("src/a.ts", "v3 and a hand edit");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!panel()?.textContent?.includes("stays as it is"));
      expect(panel()?.textContent).toContain("src/a.ts: stays as it is. It was changed later.");
      expect(panel()?.textContent).toContain("No file a later step changed can go back.");
      expect(inPanel("Rewind 1 file")).toBeFalsy();
      await click(inPanel("Close"));
      await settleUntil(() => !!inPanel("Rewind files to here"));

      await pickStep(2, "Tidy a.ts");
      await click(inPanel("Rewind files to here"));
      await settleUntil(() => !!panel()?.textContent?.includes("Nothing happened after this step"));
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v3 and a hand edit");
    });

    it("is refused by the controller when Replay is off or a run is going", async () => {
      const off = await setup({});
      const conv = must(off.c.state.conv, "conv");
      expect(await off.c.replayToStepCheck(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await off.c.replayToStep(conv, "r2:w1")).toEqual({ ok: false, reason: "Replay is off." });
      const on = await setup();
      on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
      expect(await on.c.replayToStep(must(on.c.state.conv, "conv"), "r2:w1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(on.writes).toEqual([]);
      expect(on.files.get("src/a.ts")).toBe("v3");
    });
  });

  it.each([
    ["outside", "checked"], ["opener", "checked"], ["outside", "refused"], ["opener", "refused"],
  ] as const)("keeps %s focus when a held Replay preview is %s", async (focus, result) => {
    const conv = chat(), savedRuns = Object.fromEntries(runs().map(r => [r.id, r]));
    const step = must(worldSteps(conv, savedRuns).find(s => s.stepId === "w1"), "fixture step");
    type Check = Awaited<ReturnType<ToStepSource["replayToStepCheck"]>>;
    const planned: Check = result === "refused" ? { ok: false, reason: "Fixture preview unavailable." } : {
      ok: true, scope: { step, later: 1, files: [], labels: [], outside: [], uncopied: [], inverseIds: [] },
      plan: { checkpointId: "fixture", plan: [{ path: "fixture.txt", op: "restore", action: "fixture.restore" }], restored: 0, deleted: 0,
        skipped: 0, conflicts: [], errors: [], changed: [] },
    };
    let finish!: () => void;
    const check = vi.fn<ToStepSource["replayToStepCheck"]>(() => new Promise(resolve => { finish = () => resolve(planned); }));
    const rewind = vi.fn<ToStepSource["replayToStep"]>(), undo = vi.fn<ToStepSource["replayUndoToStep"]>();
    const other = document.body.appendChild(document.createElement("button"));
    try {
      await act(() => render(<ReplayToStep c={{ replayToStepCheck: check, replayToStep: rewind, replayUndoToStep: undo }} conv={conv} step={step} />, env.root));
      const opener = must(env.root.querySelector(".ag-replay-tostep button"), "preview button") as HTMLButtonElement;
      opener.focus();
      await act(() => { opener.click(); opener.click(); });
      const busy = opener.getAttribute("aria-busy");
      const focusWhilePending = document.activeElement;
      if (focus === "outside") other.focus();
      await act(async () => { finish(); });
      const reviewButton = must(btn(result === "checked" ? "Rewind 1 file" : "Done"), "preview result button");
      expect(document.activeElement).toBe(focus === "outside" ? other : reviewButton);
      expect(focusWhilePending).toBe(opener);
      expect(busy).toBe("true");
      expect(check.mock.calls).toEqual([[conv, step.id]]);
      expect(rewind).not.toHaveBeenCalled();
      expect(undo).not.toHaveBeenCalled();
    } finally { other.remove(); }
  });
});

describe("Replay · turn-apps", () => {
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
    const toasts: string[] = [];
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
      ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
      invoke,
    };
    return { mini, files, writes, notes, pending, toasts };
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

  const panel = () => document.querySelector<HTMLElement>(".ag-back");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  const toastText = () => document.querySelector(".mini-toasts")?.textContent ?? "";
  const rows = () => [...(panel()?.querySelectorAll<HTMLElement>('[aria-label="What changes"] > li') ?? [])];
  const box = (row: string) => must(rows().find((li) => li.textContent?.includes(row))?.querySelector<HTMLInputElement>('input[type="checkbox"]'), `${row}'s box`);
  const ids = (c: Controller) => must(c.state.conv, "conv").items.map((i) => i.id);
  /** Open the Go back window for the message "Rewrite it" and wait for its check. */
  const openPanel = async (c: Controller) => {
    await show(c);
    await act(() => c.askGoBack("m2"));
    await settleUntil(() => rows().length > 0);
  };
  const undoButton = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-toasts button")].find((b) => b.textContent?.trim() === "Undo");

  describe("Going back through the apps: the check", () => {
    it("names the steps of the set-aside turns whose app named a way back, and reads only", async () => {
      const conv = chat();
      const byId = Object.fromEntries(runs().map((r) => [r.id, r]));
      expect(turnInverseIds(conv, byId, "m2")).toEqual(["r2:n1"]);
      expect(turnInverseIds(conv, byId, "m1")).toEqual(["r2:n1"]);
      expect(turnInverseIds(conv, byId, "nope")).toEqual([]);
      const reads: string[] = [];
      const p = { store: { get: async () => undefined } as never, listTools: async () => { reads.push("list"); return ACTIONS as never; } };
      const r = await checkTurnApps(p, conv, byId, "m2");
      expect(r.ready.map((a) => [a.id, a.turn, a.scope.actionTitle])).toEqual([["r2:n1", 2, "Move a note to Trash"]]);
      expect(r.refused).toEqual([]);
      // Left out of what can't be taken back when its app is checked for it.
      expect(replayScope(conv, "m2", byId).ok && replayScope(conv, "m2", byId)).toMatchObject({ scope: { outside: ["Make “Plan”"] } });
      expect(replayScope(conv, "m2", byId, { except: new Set(["r2:n1"]) })).toMatchObject({ scope: { outside: [] } });
    });

    it("words what the apps did", () => {
      expect(rewoundAppsLine(undefined, undefined)).toBe("");
      expect(rewoundAppsLine(undefined, { id: "x", title: "Make “Plan”", turn: 2, why: "pending", reason: "" }))
        .toBe("“Make “Plan”” stays: it waits for your OK in Requests. ");
      expect(rewoundAppsLine(undefined, undefined, [{ id: "x", title: "Make “Plan”", turn: 2, why: "refused", reason: "That note changed since." }]))
        .toBe("“Make “Plan”” stays: That note changed since. ");
    });
  });

  describe("Going back through the apps", () => {
    it.each([true, false])("lists the note with a ticked box, takes it back with the files on the press, and Undo after a reload puts both back (Replay lab %s)", async (labsReplay) => {
      const s = await setup({ labsReplay });
      await openPanel(s.c);
      expect(rows().map((li) => li.textContent)).toEqual(["src/a.tsGoes back to how it was", "Move “Plan” to TrashIn Notes, undoing “Make “Plan””"]);
      // Listed once: not also as something that can't be undone.
      expect(panel()?.textContent).not.toContain("This can't be undone");
      expect(box("Plan").checked).toBe(true);
      // The check only read.
      expect(s.writes).toEqual([]);

      await click(inPanel("Go back"));
      await settleUntil(() => s.notes.get("n_plan") === "trash" && toastText().includes("Undid 1 change"));
      expect(s.files.get("src/a.ts")).toBe("v1");
      expect(ids(s.c)).toEqual(["m1", "i1"]);
      // Files first, then the note through Notes.
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1", "notes.delete.v1"]);
      expect(toastText()).toContain("Put back 1 file. Undid 1 change in Notes.");
      const stored = must(await s.c.store.getConversation("conv_1"), "stored");
      expect(stored.replayUndo?.apps?.map((d) => [d.id, d.again?.action])).toEqual([["r2:n1", "notes.restore.v1"]]);

      // A new view over the same storage: Undo comes from the record kept with the chat.
      s.c.dispose();
      const c = new Controller(s.mini as never, init);
      env.controllers.push(c);
      await c.load();
      await act(async () => { await c.open("conv_1"); });
      await show(c);
      await settleUntil(() => !!undoButton());
      expect(toastText()).toContain("Undid 1 change in Notes.");
      s.writes.length = 0;
      await click(undoButton());
      await settleUntil(() => toastText().includes("The chat is back"));
      expect(s.notes.get("n_plan")).toBe("live");
      expect(s.files.get("src/a.ts")).toBe("v3");
      expect(ids(c)).toEqual(["m1", "i1", "m2", "i2"]);
      // Notes first, then the file: the reverse of going back.
      expect(s.writes.map(([a]) => a)).toEqual(["notes.restore.v1", "editor.write.v1"]);
      expect(toastText()).toContain("The chat is back, with 1 file and 1 change as before.");
      expect(must(await c.store.getConversation("conv_1"), "stored").replayUndo).toBeUndefined();
    });

    it("unticked, the note stays and only the files go back, with nothing to put back through Notes", async () => {
      const s = await setup();
      await openPanel(s.c);
      await act(async () => { box("Plan").click(); await Promise.resolve(); });
      expect(rows()[1]?.textContent).toContain("Stays as it is now");
      await click(inPanel("Go back"));
      await settleUntil(() => !!undoButton());
      expect(s.notes.get("n_plan")).toBe("live");
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
      expect(must(s.c.state.conv, "conv").replayUndo?.apps).toBeUndefined();
      expect(toastText()).not.toContain("Undid");
    });

    it("runs nothing through the apps that it was not told to", async () => {
      const s = await setup();
      expect((await s.c.rewindToMessage("m2")).ok).toBe(true);
      expect(s.writes.map(([a]) => a)).toEqual(["editor.write.v1"]);
    });

    it.each(["allowed", "denied"] as const)("where one of the person's rules asks first, it waits for the answer and goes by it: %s", async (status) => {
      const s = await setup();
      s.pending.add("notes.delete.v1");
      const waits: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        waits.push(url);
        s.pending.clear();
        return { ok: true, status: 200, json: async () => ({ request: { status, decidedBy: "user" } }) };
      });
      try {
        const r = await s.c.rewindToMessage("m2", { apps: ["r2:n1"] });
        expect(waits).toHaveLength(1);
        expect(s.toasts).toEqual(["One of your rules asks first. Answer in Requests and this goes on."]);
        expect(s.files.get("src/a.ts")).toBe("v1");
        if (status === "allowed") {
          expect(r.ok && r.apps?.done.map((d) => d.id)).toEqual(["r2:n1"]);
          expect(s.notes.get("n_plan")).toBe("trash");
        } else {
          expect(r.ok && r.apps?.refused).toMatchObject([{ id: "r2:n1", why: "refused" }]);
          expect(s.notes.get("n_plan")).toBe("live");
          await show(s.c);
          await settleUntil(() => !!undoButton());
          expect(toastText()).toContain("“Make “Plan”” stays: Not allowed in Requests.");
        }
      } finally { vi.unstubAllGlobals(); }
    });
  });

  // In Ask, where every chat starts, Mini asks about each of these. The host only notes the yes: whoever asked has to go on.
  describe("a step taken back while Mini asks first", () => {
    /** Every named action asks once; the person answers `status` in Requests. */
    async function asking(status: "allowed" | "denied", run: (s: Awaited<ReturnType<typeof setup>>, ask: (...actions: string[]) => void) => Promise<void>) {
      const s = await setup();
      vi.stubGlobal("fetch", async () => {
        s.pending.clear();
        return { ok: true, status: 200, json: async () => ({ request: { status, decidedBy: "user" } }) };
      });
      try { await run(s, (...actions) => { for (const a of actions) s.pending.add(a); }); } finally { vi.unstubAllGlobals(); }
    }
    const conv = (s: Awaited<ReturnType<typeof setup>>) => must(s.c.state.conv, "conv");

    it("goes through its app once the person says yes, and so does its Undo", () => asking("allowed", async (s, ask) => {
      ask("notes.delete.v1");
      const r = await s.c.replayInverseRun(conv(s), "r2:n1");
      expect(r.ok && r.outcome.status).toBe("done");
      expect(s.notes.get("n_plan")).toBe("trash");
      ask("notes.restore.v1");
      expect(await s.c.replayUndoStepFromNote()).toContain("Undone");
      expect(s.notes.get("n_plan")).toBe("live");
      expect(s.toasts.every((t) => t.includes("Answer in Requests and this goes on."))).toBe(true);
      expect(s.toasts).toHaveLength(2);
    }));

    it("puts its file back once the person says yes, and so does its Undo", () => asking("allowed", async (s, ask) => {
      const at = must(s.c.state.runs.r2, "r2").steps.filter((x) => x.action === "editor.write.v1").at(-1)?.id;
      ask("editor.write.v1");
      const r = await s.c.replayTakeBackStep(conv(s), `r2:${at}`);
      expect(r.ok && r.result.errors).toEqual([]);
      expect(s.files.get("src/a.ts")).toBe("v2");
      ask("editor.write.v1");
      expect(await s.c.replayUndoStepFromNote()).toContain("Undone");
      expect(s.files.get("src/a.ts")).toBe("v3");
    }));

    it("stays as it is after a no, and says so", () => asking("denied", async (s, ask) => {
      ask("notes.delete.v1");
      const r = await s.c.replayInverseRun(conv(s), "r2:n1");
      expect(r.ok && r.outcome).toEqual({ status: "refused", reason: "Not allowed in Requests." });
      expect(s.notes.get("n_plan")).toBe("live");
    }));
  });

  it("honors the latest boxes and goes back once on a rapid confirm", async () => {
    const s = await setup();
    await openPanel(s.c);
    const go = vi.spyOn(s.c, "goBack");
    const confirm = must(inPanel("Go back"), "confirm");
    const files = box("src/a.ts"), note = box("Plan");
    await act(() => { files.click(); note.click(); confirm.click(); confirm.click(); });
    await settleUntil(() => !!undoButton());
    expect(go).toHaveBeenCalledExactlyOnceWith("m2", { keep: ["src/a.ts"], apps: [] });
    expect(s.files.get("src/a.ts")).toBe("v3");
    expect(s.notes.get("n_plan")).toBe("live");
    expect(s.writes).toEqual([]);
    expect(ids(s.c)).toEqual(["m1", "i1"]);
  });

  it("closing the Go back window retires its button, and asking again starts afresh", async () => {
    const s = await setup();
    await openPanel(s.c);
    const go = vi.spyOn(s.c, "goBack");
    const old = must(inPanel("Go back"), "confirm");
    await click(inPanel("Cancel"));
    await act(() => { old.click(); });
    expect(go).not.toHaveBeenCalled();
    expect(ids(s.c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(s.writes).toEqual([]);

    await act(() => s.c.askGoBack("m2"));
    await settleUntil(() => rows().length > 0);
    await click(inPanel("Go back"));
    await settleUntil(() => !!undoButton());
    expect(go).toHaveBeenCalledTimes(1);
    expect(ids(s.c)).toEqual(["m1", "i1"]);
  });
});

describe("Replay · replay", () => {
  const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

  /** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
  interface ReplayFiles {
    has(path: string): boolean;
    get(path: string): string | undefined;
    set(path: string, content: string): unknown;
    delete(path: string): unknown;
  }
  function stub(settings: Record<string, unknown>, files: ReplayFiles = new Map<string, string>()) {
    const data = new Map<string, unknown>();
    const writes: [string, unknown][] = [];
    const failWrite = new Set<string>();
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const invoke = async (action: string, input: any) => {
      if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
      if (action === "editor.write.v1" && failWrite.has(input.path)) return { status: "error", error: { code: "io", message: "disk is read-only" } };
      if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
      return { status: "ok", output: {} };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on(ev: string, cb: (v: unknown) => void) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(cb);
        return () => listeners.get(ev)!.delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, arg: any) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    /** The shell telling the app a setting changed (it also keeps the new values on `mini.settings`, as the SDK does). */
    const emit = (next: Record<string, unknown>) => { mini.settings = next; for (const cb of listeners.get("settings") ?? []) cb(next); };
    return { mini, files, writes, failWrite, emit };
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

  async function withReplayFiles(run: (storage: ReplayFiles, a: string, b: string) => Promise<void>) {
    const dir = mkdtempSync(join(tmpdir(), "mini-agent-rewind-"));
    try {
      const a = join(dir, "selected.txt"), b = join(dir, "excluded.txt");
      const file = (path: string) => {
        if (path === "src/a.ts") return a;
        if (path === "src/b.ts") return b;
        throw new Error("Unexpected path outside the two fixture files");
      };
      const storage: ReplayFiles = {
        has: path => existsSync(file(path)),
        get: path => readFileSync(file(path), "utf8"),
        set: (path, content) => writeFileSync(file(path), content, "utf8"),
        delete: path => rmSync(file(path), { force: true }),
      };
      await run(storage, a, b);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation; files?: ReplayFiles } = {}) {
    const s = stub(settings, opts.files);
    s.files.set("src/a.ts", "v2");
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
  const dialog = () => document.querySelector<HTMLElement>(".ag-back");
  const inDialog = (text: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
  const changes = () => [...(dialog()?.querySelectorAll<HTMLElement>('[aria-label="What changes"] > li') ?? [])];
  /** Open the Go back window for a message, and wait for its check. */
  const ask = async (c: Controller, itemId: string) => { await act(() => c.askGoBack(itemId)); await settleUntil(() => !!dialog() && !dialog()?.textContent?.includes("Checking what would change")); };
  /** Undo on the note after going back. */
  const undoNow = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-toasts button")].find((b) => b.textContent?.trim() === "Undo");
  const noteText = () => document.querySelector(".mini-toasts")?.textContent ?? "";
  const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const userIds = (c: Controller) => c.state.conv!.items.map((i) => i.id);

  describe("Replay: the switch", () => {
    it("is the app setting labsReplay, off by default", () => {
      expect(readSettings({}).labsReplay).toBe(false);
      expect(readSettings({ labsReplay: "true" }).labsReplay).toBe(false);
      expect(readSettings({ labsReplay: true }).labsReplay).toBe(true);
    });

    it("off: no scrubber, but going back works for everyone, with its note and Undo", async () => {
      const { c, files } = await setup({});
      await show(c);
      expect(await moreOn("Replay")).toBeUndefined();
      expect((await c.goBack("m2")).ok).toBe(true);
      await settleUntil(() => !!undoNow());
      expect(files.get("src/a.ts")).toBe("v1");
      await click(undoNow());
      await settleUntil(() => files.get("src/a.ts") === "v2" && noteText().includes("The chat is back"));
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });
  });

  describe("Replay: rewind to here", () => {
    it("scopes the message and later turns, their kept file changes, and what was done outside Mini", () => {
      const all = Object.fromEntries(runs().map((r) => [r.id, r]));
      const r = replayScope(chat(), "m2", all);
      expect(r.ok && r.scope).toMatchObject({ hiddenItems: 2, laterMessages: 0, runIds: ["r2"], untracked: 0, outside: ["Send mail to Dana"] });
      const first = replayScope(chat(), "m1", all);
      expect(first.ok && first.scope).toMatchObject({ hiddenItems: 4, laterMessages: 1, runIds: ["r1", "r2"] });
      expect(replayScope(chat(), "i1", all)).toEqual({ ok: false, reason: "That message is no longer in this chat." });
    });

    it("shows what changes, then puts the files back and takes the later messages out; Undo brings both back", async () => {
      const { c, files } = await setup();
      await show(c);
      await ask(c, "m2");
      expect(changes().map((li) => li.textContent)).toEqual(["src/a.tsGoes back to how it was"]);
      expect(dialog()?.textContent).toContain("This message and its reply leave the chat.");
      expect(dialog()?.querySelector('[role="note"]')?.textContent).toBe("This can't be undoneAlready sent or posted: Send mail to Dana");
      // The check changed nothing.
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);

      await click(inDialog("Go back"));
      await settleUntil(() => files.get("src/a.ts") === "v1" && !!undoNow() && !dialog());
      expect(files.get("src/a.ts")).toBe("v1");
      expect(userIds(c)).toEqual(["m1", "i1"]);
      // Set aside, not destroyed: the thread it left is a kept branch.
      const stored = await c.store.getConversation("conv_1");
      expect(stored!.branches!.find((b) => b.id !== stored!.activeBranchId)!.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(noteText()).toContain("Went back to before “Rewrite it”");

      await click(undoNow());
      await settleUntil(() => files.get("src/a.ts") === "v2" && noteText().includes("The chat is back"));
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(files.get("src/a.ts")).toBe("v2");
      const back = await c.store.getConversation("conv_1");
      expect(back!.branches).toBeUndefined();
      expect(back!.replayUndo).toBeUndefined();
      expect(noteText()).toContain("The chat is back, with 1 file as before.");
      // The agent hears of both, with its next message.
      // Undone before the agent was told: there is nothing to tell it.
      expect(back?.fileNotes).toBeUndefined();
    });

    it("leaves a file changed since alone, and Undo does not overwrite one changed after the rewind", async () => {
      const { c, files, writes } = await setup();
      files.set("src/a.ts", "mine");
      const r = await c.rewindToMessage("m2");
      expect(r.ok && r.files.conflicts).toEqual([{ path: "src/a.ts", action: "editor.write.v1", reason: "modified_since_run" }]);
      expect(files.get("src/a.ts")).toBe("mine");
      expect(writes).toEqual([]);
      expect(userIds(c)).toEqual(["m1", "i1"]);
      const u = await c.undoRewind();
      expect(u.ok && u.files.changed).toEqual([]);
      expect(files.get("src/a.ts")).toBe("mine");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("Undo that cannot save the chat says why and leaves the rewind, the files and the agent's note as they were", async () => {
      const { c, files, writes } = await setup();
      await c.rewindToMessage("m2");
      const notes = c.state.conv?.fileNotes;
      const writesBefore = writes.length;
      const modify = vi.spyOn(c.store, "modifyConversation").mockRejectedValueOnce(new Error("The chat could not be saved."));
      expect(await c.undoRewind()).toEqual({ ok: false, error: "The chat could not be saved." });
      modify.mockRestore();
      expect(userIds(c)).toEqual(["m1", "i1"]);
      expect(writes).toHaveLength(writesBefore);
      expect(c.state.conv?.fileNotes).toEqual(notes);
      expect(undoable(c.state)).toBeDefined();
      const retry = await c.undoRewind();
      expect(retry.ok).toBe(true);
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(files.get("src/a.ts")).toBe("v2");
    });

    it("Undo still reports the files written again when only the agent's note cannot be saved", async () => {
      const { c, files } = await setup();
      await c.rewindToMessage("m2");
      const real = c.store.modifyConversation.bind(c.store);
      let calls = 0;
      const modify = vi.spyOn(c.store, "modifyConversation").mockImplementation((...args) => {
        if (++calls === 2) return Promise.reject(new Error("The chat could not be saved."));
        return real(...args);
      });
      const u = await c.undoRewind();
      modify.mockRestore();
      expect(u.ok && u.files.changed).toEqual(["src/a.ts"]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("Undo is gone once a message is sent, and the toast says so until it is closed", async () => {
      const { c } = await setup();
      await c.rewindToMessage("m2");
      expect(undoable(c.state)).toBeDefined();
      const conv = c.state.conv!;
      await act(() => { c.set({ conv: { ...conv, items: [...conv.items, user("m3", "Something else")] } }); });
      expect(undoable(c.state)).toBeUndefined();
      expect(undoState(c.state)).toMatchObject({ kind: "gone", reason: expect.stringContaining("You sent a message since") });
      expect(await c.undoRewind()).toEqual({ ok: false, error: "There is nothing to undo." });
      await show(c);
      const toast = document.querySelector<HTMLElement>(".mini-toasts .mini-toast")!;
      expect(toast.textContent).toContain("Going back can't be undone any more");
      expect(toast.textContent).toContain("The messages that left are still kept");
      expect(undoNow()).toBeUndefined();
      // Closing the note forgets the record kept with the chat.
      await click(toast.querySelector('button[aria-label="Dismiss"]'));
      await settleUntil(() => !c.state.conv!.replayUndo);
      expect((await c.store.getConversation("conv_1"))!.replayUndo).toBeUndefined();
    });

    it("keeps the undo record with the chat, so Undo still works after a reload", async () => {
      const s = await setup();
      const r = await s.c.rewindToMessage("m2");
      expect(r.ok).toBe(true);
      expect(s.files.get("src/a.ts")).toBe("v1");
      const stored = (await s.c.store.getConversation("conv_1"))!;
      expect(stored.replayUndo).toMatchObject({ itemId: "m2", runIds: ["r2"], changed: ["src/a.ts"], itemCount: 2, text: "Rewrite it", parentBranchId: MAIN_BRANCH_ID });
      // A new view over the same storage: nothing held in memory survives.
      s.c.dispose();
      const c = new Controller(s.mini as never, init);
      env.controllers.push(c);
      await c.load();
      await act(async () => { await c.open("conv_1"); });
      expect(userIds(c)).toEqual(["m1", "i1"]);
      await show(c);
      await settleUntil(() => !!undoNow());
      const toast = document.querySelector<HTMLElement>(".mini-toasts .mini-toast")!;
      expect(toast.textContent).toContain("Went back to before “Rewrite it”");
      expect(toast.textContent).toContain("You can undo this until you send a message.");
      await click(undoNow());
      await settleUntil(() => s.files.get("src/a.ts") === "v2" && noteText().includes("The chat is back"));
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      const back = (await c.store.getConversation("conv_1"))!;
      expect(back.replayUndo).toBeUndefined();
      expect(back.branches).toBeUndefined();
      expect(noteText()).toContain("The chat is back, with 1 file as before.");
    });

    it("says Undo is gone when the turns it set aside were dropped or shortened, and clears it when a branch is removed", async () => {
      const { c } = await setup();
      await c.rewindToMessage("m2");
      const conv = c.state.conv!;
      const u = conv.replayUndo!;
      const without = { ...conv, branches: conv.branches!.filter((b) => b.id !== u.parentBranchId) };
      expect(undoState({ ...c.state, conv: without })).toMatchObject({ kind: "gone", reason: expect.stringContaining("no longer kept") });
      const trimmed = { ...conv, branches: conv.branches!.map((b) => (b.id === u.parentBranchId ? { ...b, history: [] } : b)) };
      expect(undoState({ ...c.state, conv: trimmed })).toMatchObject({ kind: "gone", reason: expect.stringContaining("shortened to save space") });
      // On another branch it says nothing (switching back makes Undo possible again); while a run goes, the same.
      expect(undoState({ ...c.state, conv: { ...conv, activeBranchId: MAIN_BRANCH_ID } })).toBeUndefined();
      expect(undoState({ ...c.state, sessions: { conv_1: { conversationId: "conv_1", running: true, queue: [] } } })).toBeUndefined();
      // When the branch the record names is removed, the record goes with it; nothing else ever drops one.
      const without2 = structuredClone(conv);
      without2.branches!.push({ id: "br_old", label: "Old", createdAt: 0, updatedAt: 0, items: [], history: [] });
      without2.replayUndo = { ...u, parentBranchId: "br_old" };
      expect(removeBranch(without2, "br_old").ok).toBe(true);
      expect(without2.replayUndo).toBeUndefined();
    });

    it("is disabled while a run is in progress", async () => {
      const { c, files } = await setup();
      c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } });
      await show(c);
      await ask(c, "m2");
      expect(inDialog("Go back")?.disabled).toBe(true);
      expect(dialog()?.textContent).toContain("Wait for the agent to finish first.");
      expect(await c.rewindToMessage("m2")).toEqual({ ok: false, error: "Wait for the agent to finish first." });
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });
  });

  describe("Replay: the scrubber", () => {
    const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
    const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    const dimmed = () => [...env.root.querySelectorAll<HTMLElement>("[data-replay-later]")].map((e) => e.dataset.item);
    const openScrubber = async () => { await pickMore("Replay"); await settleUntil(() => !!slider()); };

    it("reads each file as it was at a turn and what later turns did outside Mini", () => {
      const snap = (path: string, before: string, after: string, at: number, existed = true) => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed, beforeContent: before, afterContent: after, at });
      const conv = chat({
        items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
        checkpoints: [
          { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", "", "b1", 5, false)] },
          { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 2, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
          { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 4, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/c.ts", "", "c1", 21, false)] },
        ],
      });
      const all = Object.fromEntries([...runs(), run("r3")].map((r) => [r.id, r]));
      expect(replayTurns(conv).map((t) => [t.itemId, t.runIds])).toEqual([["m1", ["r1"]], ["m2", ["r2"]], ["m3", ["r3"]]]);
      const first = replayAt(conv, all, 1);
      expect(first).toMatchObject({ turn: 1, total: 3, rewindItemId: "m2", laterTurns: 2, outside: ["Send mail to Dana"] });
      expect(first.files.map((f) => `${f.label} — ${f.summary}`)).toEqual([
        "src/a.ts — as it was before this chat, changed 1 turn later",
        "src/c.ts — not made yet, made 2 turns later",
        "src/b.ts — v1 here, as the chat left it",
      ]);
      const second = replayAt(conv, all, 2);
      expect(second).toMatchObject({ rewindItemId: "m3", laterTurns: 1, outside: [] });
      expect(second.files.find((f) => f.label === "src/a.ts")!.summary).toBe("v1 here, changed 1 turn later");
      const now = replayAt(conv, all, 3);
      expect(now.rewindItemId).toBeUndefined();
      expect(now.files.find((f) => f.label === "src/a.ts")!.summary).toBe("v2 here, as the chat left it");
    });

    it("off: no Replay control", async () => {
      const { c } = await setup({});
      await show(c);
      expect(await moreOn("Replay")).toBeUndefined();
    });

    it.each(["Close", "Escape"] as const)("scrubber %s retires old Rewind, and a fresh double-click runs once", async (via) => {
      const required = <T,>(value: T | null | undefined, name: string): T => {
        if (value == null) throw new Error(`Missing ${name}`);
        return value;
      };
      const { c, files, writes } = await setup();
      const rewind = c.rewindToMessage.bind(c);
      const calls: string[] = [];
      c.rewindToMessage = (id, choice) => { calls.push(id); return rewind(id, choice); };
      await show(c);
      await openScrubber();
      const sl = required(slider(), "slider");
      await key(sl, "ArrowLeft");
      const region = required(env.root.querySelector(".ag-replay-scrub"), "scrubber");
      const close = required([...region.querySelectorAll("button")].find(b => b.textContent?.trim() === "Close"), "close");
      const old = required(btn("Rewind to here"), "rewind");
      await act(() => {
        if (via === "Close") close.click();
        else sl.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        old.click();
      });
      expect(calls).toEqual([]);
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");

      await openScrubber();
      await key(required(slider(), "fresh slider"), "ArrowLeft");
      const current = required(btn("Rewind to here"), "fresh rewind");
      await act(() => { current.click(); current.click(); });
      await settleUntil(() => !!undoNow());
      expect(calls).toEqual(["m2"]);
    });

    it("previews a turn read only: later items dimmed, files as they were, nothing changed; Escape closes", async () => {
      const { c, files, writes } = await setup();
      const rewind = c.rewindToMessage.bind(c);
      const calls: string[] = [];
      c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
      await show(c);
      await openScrubber();
      const sl = slider()!;
      expect(sl.getAttribute("aria-valuetext")).toBe("Turn 2 of 2: ‘Rewrite it’");
      expect(document.activeElement).toBe(sl);
      expect(dimmed()).toEqual([]);
      await key(sl, "ArrowLeft");
      expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
      expect(slider()!.getAttribute("aria-valuenow")).toBe("0");
      expect(dimmed()).toEqual(["m2", "i2"]);
      const side = env.root.querySelector<HTMLElement>(".ag-replay-side")!;
      expect([...side.querySelectorAll('[aria-label="Files as they were"] li')].map((li) => li.textContent)).toEqual(["src/a.ts — as it was before this chat, changed 1 turn later"]);
      expect(side.querySelector('[role="note"]')!.textContent).toContain("Can't be taken back after this point: Send mail to Dana.");
      expect(env.root.querySelector(".ag-replay-scrub [role=status]")!.textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
      // Previewing changed nothing.
      expect(files.get("src/a.ts")).toBe("v2");
      expect(writes).toEqual([]);
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(calls).toEqual([]);
      expect((await c.store.getConversation("conv_1"))!.branches).toBeUndefined();
      await key(sl, "End");
      expect(dimmed()).toEqual([]);
      await key(slider()!, "Home");
      expect(dimmed()).toEqual(["m2", "i2"]);
      await key(slider()!, "Escape");
      expect(slider()).toBeNull();
      expect(dimmed()).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(calls).toEqual([]);
    });

    it("Rewind to here takes the existing rewind path, keeping the previewed turn", async () => {
      const { c, files } = await setup();
      const rewind = c.rewindToMessage.bind(c);
      const calls: string[] = [];
      c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
      await show(c);
      await openScrubber();
      expect(btn("Current")!.disabled).toBe(true);
      await key(slider()!, "ArrowLeft");
      await click(btn("Rewind to here"));
      await settleUntil(() => files.get("src/a.ts") === "v1" && !!document.querySelector(".mini-toasts .mini-toast"));
      expect(calls).toEqual(["m2"]);
      expect(files.get("src/a.ts")).toBe("v1");
      expect(userIds(c)).toEqual(["m1", "i1"]);
      expect(slider()).toBeNull();
      expect(document.querySelector(".mini-toasts .mini-toast")?.textContent).toContain("Went back to before “Rewrite it”");
    });

    it("is disabled while a run is in progress, and closes when one starts", async () => {
      const { c } = await setup();
      await show(c);
      await openScrubber();
      await key(slider()!, "ArrowLeft");
      expect(dimmed()).toEqual(["m2", "i2"]);
      await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
      await settle();
      expect(slider()).toBeNull();
      expect(dimmed()).toEqual([]);
      expect((await moreRow("Replay"))?.disabled).toBe(true);
      await closeMore();
      await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: false, queue: [] } } }); });
      await settle();
      expect(slider()).toBeNull();
      expect((await moreRow("Replay"))?.disabled).toBe(false);
      await closeMore();
    });
  });

  describe("Replay: the world at this step", () => {
    const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
    const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
    const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
    const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
    const fileRows = () => [...(world()?.querySelectorAll<HTMLElement>(".ag-replay-world-file") ?? [])];
    const inWorld = (text: string) => [...(world()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
    const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };

    it("shows each file as it was at the previewed turn, the change since, and the steps so far, read only", async () => {
      const { c, files, writes } = await setup();
      await show(c);
      await open();
      await key(slider()!, "ArrowLeft");
      await settleUntil(() => heading() === "The world after turn 1");
      expect(heading()).toBe("The world after turn 1");
      expect(world()!.textContent).toContain("No tool steps up to here.");
      const row = fileRows()[0]!;
      expect(row.textContent).toContain("src/a.ts");
      expect(row.textContent).toContain("Changed later: 1 line added, 1 line removed");
      const showDiff = inWorld("Show the change since")!;
      expect(showDiff.getAttribute("aria-expanded")).toBe("false");
      await click(showDiff);
      expect(inWorld("Hide the change since")!.getAttribute("aria-expanded")).toBe("true");
      const diff = world()!.querySelector<HTMLElement>('[role="group"][aria-label="src/a.ts: from then to now"]')!;
      expect(diff.textContent).toContain("v1");
      expect(diff.textContent).toContain("v2");
      await click(inWorld("Show the file as it was"));
      const pre = world()!.querySelector<HTMLElement>("pre.ag-replay-world-text")!;
      expect(pre.getAttribute("aria-label")).toBe("src/a.ts as it was, read only");
      expect(pre.tabIndex).toBe(0);
      expect(pre.textContent).toBe("v1");
      // Looking changed nothing.
      expect(files.get("src/a.ts")).toBe("v2");
      expect(writes).toEqual([]);
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("picks a step from the list to see the world right after it; keyboard and Escape still work", async () => {
      const { c, files, writes } = await setup();
      const calls: string[] = [];
      const rewind = c.rewindToMessage.bind(c);
      c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
      await show(c);
      await open();
      expect(heading()).toBe("The world after turn 2");
      expect(steps().map((b) => b.textContent)).toEqual(["2Edit a.ts · changed src/a.ts", "2Send mail to Dana · done outside Mini"]);
      expect(steps()[1]!.getAttribute("aria-current")).toBe("step");
      const edit = steps()[0]!;
      edit.focus();
      await click(edit);
      await settleUntil(() => heading().includes("Edit a.ts"));
      expect(heading()).toBe("The world after “Edit a.ts” in turn 2");
      expect(world()!.querySelector('[role="status"]')!.textContent).toBe("Showing files as they were after “Edit a.ts” in turn 2.");
      expect(steps()[0]!.getAttribute("aria-pressed")).toBe("true");
      expect(steps()[0]!.getAttribute("aria-current")).toBe("step");
      expect(steps()[1]!.textContent).toContain("after this point");
      expect(document.activeElement).toBe(steps()[0]);
      expect(fileRows()[0]!.textContent).toContain("Changed here, and the same as now");
      expect(world()!.textContent).toContain("Rewind to here still works by turn: it keeps all of turn 2.");
      await click(inWorld("Show the end of turn 2"));
      await settleUntil(() => heading() === "The world after turn 2");
      expect(steps()[0]!.getAttribute("aria-pressed")).toBe("false");
      // Moving the slider leaves a picked step behind.
      await click(steps()[0]);
      await settleUntil(() => heading().includes("Edit a.ts"));
      await key(slider()!, "ArrowLeft");
      await settleUntil(() => heading() === "The world after turn 1");
      expect(heading()).toBe("The world after turn 1");
      // Escape from inside the world closes the replay, and nothing was rewound or written.
      await key(world()!.querySelector("button")!, "Escape");
      expect(slider()).toBeNull();
      expect(world()).toBeNull();
      expect(calls).toEqual([]);
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
    });
  });

  describe("Replay: from a step of the run view", () => {
    const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
    const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
    const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
    const stepRow = (title: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button.step")].find((b) => b.textContent?.includes(title));
    const entry = () => env.root.querySelector<HTMLElement>(".ag-replay-step");
    // A finished run's steps fold to their head: open every folded block before looking for a row.
    const openSteps = () => act(() => env.root.querySelectorAll<HTMLButtonElement>('.steps-toggle[aria-expanded="false"]').forEach((b) => { b.click(); }));
    const inEntry = (text: string) => [...(entry()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
    // Turn 1's run made src/b.ts, so its step has a turn after it to rewind to.
    // The run view lists a run's steps from its segments.
    const listed = (r: Run): Run => ({ ...r, segments: [...r.steps.map((st) => ({ type: "step" as const, stepId: st.id })), ...r.segments] });
    const withFirstStep = () => [run("r1", [tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]), ...runs().slice(1)].map(listed);

    it("off: an opened step row offers no way into Replay", async () => {
      const { c } = await setup({}, { runs: withFirstStep() });
      await show(c);
      await openSteps();
      await click(stepRow("Edit a.ts"));
      expect(entry()).toBeNull();
      expect(stepRow("Make b.ts")!.getAttribute("aria-expanded")).toBeNull();
    });

    it("See the world here opens the scrubber at the step, read only", async () => {
      const { c, files, writes } = await setup(undefined, { runs: withFirstStep() });
      const calls: string[] = [];
      const rewind = c.rewindToMessage.bind(c);
      c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
      await show(c);
      await openSteps();
      // A step with no detail of its own opens to the way into Replay.
      const row = stepRow("Make b.ts")!;
      expect(row.getAttribute("aria-expanded")).toBe("false");
      await click(row);
      expect(entry()!.textContent).toContain("Opens Replay at turn 1.");
      await click(inEntry("See the world here"));
      await settleUntil(() => heading().includes("Make b.ts"));
      expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
      expect(heading()).toBe("The world after “Make b.ts” in turn 1");
      expect(c.state.replayFocus).toBeUndefined();
      // Looking changed nothing.
      expect(calls).toEqual([]);
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("Rewind to here opens the scrubber at that turn with focus on its Rewind button; only that press rewinds", async () => {
      const { c, files } = await setup(undefined, { runs: withFirstStep() });
      const calls: string[] = [];
      const rewind = c.rewindToMessage.bind(c);
      c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
      await show(c);
      await openSteps();
      await click(stepRow("Make b.ts"));
      await click(inEntry("Rewind to here"));
      await settleUntil(() => !!slider() && document.activeElement?.textContent?.trim() === "Rewind to here");
      expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
      const focused = document.activeElement as HTMLButtonElement;
      expect(focused.closest(".ag-replay-scrub")).toBeTruthy();
      expect(env.root.querySelector(".ag-replay-scrub [role=status]")!.textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
      expect(calls).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      await click(focused);
      await settleUntil(() => files.get("src/a.ts") === "v1" && !!undoNow());
      expect(calls).toEqual(["m2"]);
      expect(userIds(c)).toEqual(["m1", "i1"]);
    });

    it("on the newest turn offers only the world view, and waits while a run goes", async () => {
      const { c } = await setup(undefined, { runs: withFirstStep() });
      await show(c);
      await openSteps();
      await click(stepRow("Edit a.ts"));
      expect(inEntry("Rewind to here")).toBeUndefined();
      expect(entry()!.textContent).toContain("This is the newest turn, so there is nothing after it to rewind.");
      await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
      await click(inEntry("See the world here"));
      await settle();
      expect(slider()).toBeNull();
      expect(entry()!.querySelector('[role="alert"]')!.textContent).toBe("Wait for the run to finish first.");
    });
  });

  describe("Replay: read the file now", () => {
    const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
    const inWorld = (text: string) => [...(world()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
    const disk = () => world()?.querySelector<HTMLElement>(".ag-replay-world-disk [role=status]")?.textContent ?? "";

    it("reads the file from disk on the press and says plainly when it differs from how the runs left it; it never writes", async () => {
      const { c, files, writes } = await setup();
      const reads: string[] = [];
      const platform = (c as unknown as { platform: { invoke: (...a: unknown[]) => unknown } }).platform;
      const real = platform.invoke.bind(platform);
      platform.invoke = (action: unknown, ...rest: unknown[]) => { reads.push(String(action)); return real(action, ...rest); };
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => !!inWorld("Read the file now"));
      expect(world()!.textContent).toContain("Read the file now checks it on disk");
      // Nothing is read until the press.
      expect(reads).toEqual([]);
      await click(inWorld("Read the file now"));
      await settleUntil(() => disk() !== "");
      expect(disk()).toMatch(/^On disk now: the same as the runs left it\. Read at /);
      expect(inWorld("Show the difference on disk")).toBeUndefined();
      // Someone edits the file outside the chat.
      files.set("src/a.ts", "v2\nadded by hand");
      await click(inWorld("Read it again"));
      await settleUntil(() => disk().includes("changed"));
      expect(disk()).toMatch(/^On disk now: changed since the runs left it: .*lines? added.*\. Read at /);
      await click(inWorld("Show the difference on disk"));
      const diff = world()!.querySelector<HTMLElement>('[role="group"][aria-label="src/a.ts: from how the runs left it to the disk now"]')!;
      expect(diff.textContent).toContain("added by hand");
      files.delete("src/a.ts");
      await click(inWorld("Read it again"));
      await settleUntil(() => disk().includes("not there"));
      expect(disk()).toContain("On disk now: not there. The runs left it in place");
      // Only reads ran, nothing was written, and the world's "now" is still how the runs left it.
      expect(reads.length).toBe(3);
      expect(reads.every((a) => a === "editor.read.v1")).toBe(true);
      expect(writes).toEqual([]);
      expect(world()!.querySelector(".ag-replay-world-file")!.textContent).toContain("the same as now");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });
  });

  describe("Replay: from a row of the run inspector's trace", () => {
    const listed = (r: Run): Run => ({ ...r, segments: [...r.steps.map((st) => ({ type: "step" as const, stepId: st.id })), ...r.segments] });
    const withFirstStep = () => [run("r1", [tool("m0", "model.x", { kind: "model", title: "Thinking", summary: "plan" }), tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]), ...runs().slice(1)].map(listed);
    const traceStep = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>(".trace button.trace-step")].find((b) => b.textContent?.includes(text));
    const entry = () => env.root.querySelector<HTMLElement>(".trace .ag-replay-step");
    const inEntry = (text: string) => [...(entry()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
    async function inspect(settings: Record<string, unknown> | undefined, runId: string) {
      const runEnv = await setup(settings, { runs: withFirstStep() });
      const opened: unknown[] = [];
      runEnv.mini.ui.openView = ((spec: unknown) => { opened.push(spec); }) as never;
      const { RunView } = await import("../src/ui/RunView");
      await act(() => render(<RunView c={runEnv.c} runId={runId} />, env.root));
      await settleUntil(() => !!env.root.querySelector(".trace"));
      return { ...runEnv, opened };
    }

    it("off: trace rows are plain", async () => {
      const { opened } = await inspect({}, "r1");
      await settle();
      expect(env.root.querySelector(".trace")).toBeTruthy();
      expect(env.root.querySelector(".trace button")).toBeNull();
      expect(opened).toEqual([]);
    });

    it("a tool step's row opens to See the world here and Rewind to here, which open the chat at that step and change nothing", async () => {
      const { opened, files, writes, c } = await inspect(undefined, "r1");
      await settleUntil(() => !!traceStep("editor.write"));
      // The model's row is not a step of the world view.
      expect(traceStep("model")).toBeUndefined();
      const row = traceStep("editor.write")!;
      expect(row.getAttribute("aria-expanded")).toBe("false");
      await click(row);
      expect(row.getAttribute("aria-expanded")).toBe("true");
      expect(row.getAttribute("aria-controls")).toBe(entry()!.closest("[role=row]")!.id);
      expect(entry()!.textContent).toContain("Opens the chat in Replay at turn 1.");
      await click(inEntry("See the world here"));
      await settleUntil(() => opened.length === 1);
      expect(opened[0]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } });
      await click(inEntry("Rewind to here"));
      await settleUntil(() => opened.length === 2);
      expect(opened[1]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } } });
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it.each([
      ["unreadable chat", "Mini couldn't check this chat. Try again."],
      ["missing chat", "This chat is gone, so Replay can't open it."],
    ] as const)("explains why Replay could not open: %s", async (issue, notice) => {
      const { c, opened, writes } = await inspect(undefined, "r1");
      await settleUntil(() => !!traceStep("editor.write"));
      await click(traceStep("editor.write"));
      const read = vi.spyOn(c.store, "getConversation");
      if (issue === "unreadable chat") read.mockRejectedValueOnce(new Error("Fixture chat read unavailable"));
      else read.mockResolvedValueOnce(undefined);
      try {
        await click(inEntry("See the world here"));
        await settleUntil(() => !!entry()?.querySelector('[role="alert"]'));
        expect(entry()?.querySelector('[role="alert"]')?.textContent).toBe(notice);
        expect(opened).toEqual([]);
        expect(writes).toEqual([]);
        if (issue === "unreadable chat") {
          await click(inEntry("See the world here"));
          await settleUntil(() => opened.length === 1);
          expect(entry()?.querySelector('[role="alert"]')).toBeNull();
          expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } }]);
          expect(writes).toEqual([]);
        }
      } finally {
        read.mockRestore();
      }
    });

    it("keeps one preview choice on the exact trace row while the saved chat is checked", async () => {
      const { c, opened, writes, files } = await inspect(undefined, "r1");
      await settleUntil(() => !!traceStep("editor.write"));
      await click(traceStep("editor.write"));
      const conversation = await c.store.getConversation("conv_1");
      let finish!: (value: typeof conversation) => void;
      const read = vi.spyOn(c.store, "getConversation").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      try {
        const world = inEntry("See the world here")!;
        const rewind = inEntry("Rewind to here")!;
        await act(() => { world.click(); rewind.click(); world.click(); });
        expect(read).toHaveBeenCalledExactlyOnceWith("conv_1");
        expect(entry()?.querySelector('[role="status"]')?.textContent).toContain("Checking this chat");
        expect(world.disabled).toBe(true);
        expect(rewind.disabled).toBe(true);
        expect(opened).toEqual([]);
        await act(async () => { finish(conversation); });
        await settleUntil(() => opened.length === 1 && !rewind.disabled);
        expect(entry()?.querySelector('[role="status"]')).toBeNull();
        expect(opened[0]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } });

        await click(rewind);
        await settleUntil(() => opened.length === 2);
        expect(opened[1]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } } });
        expect(read).toHaveBeenCalledTimes(2);
        expect(writes).toEqual([]);
        expect(files.get("src/a.ts")).toBe("v2");
        expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      } finally {
        read.mockRestore();
      }
    });

    it("does not jump to the old chat if the trace row closes during a pending replay open", async () => {
      const { c, opened } = await inspect(undefined, "r1");
      await settleUntil(() => !!traceStep("editor.write"));
      const row = traceStep("editor.write");
      if (!row) throw new Error("Missing trace row");
      await click(row);
      const conversation = await c.store.getConversation("conv_1");
      let finish!: (value: typeof conversation) => void;
      const read = vi.spyOn(c.store, "getConversation").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      try {
        await click(inEntry("See the world here"));
        expect(read).toHaveBeenCalledOnce();
        await click(row);
        await act(async () => { finish(conversation); });
        expect(opened).toEqual([]);
        await click(row);
        await click(inEntry("See the world here"));
        await settleUntil(() => opened.length === 1);
      } finally {
        read.mockRestore();
      }
    });

    it("on the newest turn offers only the world view, and waits while a run of the chat goes", async () => {
      const { opened, c } = await inspect(undefined, "r2");
      await settleUntil(() => !!traceStep("editor.write"));
      await click(traceStep("editor.write"));
      expect(inEntry("Rewind to here")).toBeUndefined();
      expect(entry()!.textContent).toContain("This is the newest turn, so there is nothing after it to rewind.");
      // A run started in another view: the chat is read again on the press.
      await c.store.saveConversation({ ...chat(), lastStatus: "running" }, { raw: true });
      await click(inEntry("See the world here"));
      await settleUntil(() => !!entry()?.querySelector('[role="alert"]'));
      expect(entry()!.querySelector('[role="alert"]')!.textContent).toBe("Wait for the run to finish first.");
      expect(opened).toEqual([]);
    });

    it("the chat view takes the hand-off: the scrubber at that step, Rewind focused but not pressed", async () => {
      const { c, files } = await setup(undefined, { runs: withFirstStep() });
      await show(c);
      await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } }); });
      await settleUntil(() => !!env.root.querySelector(".ag-replay-scrub") && document.activeElement?.textContent?.trim() === "Rewind to here");
      expect(env.root.querySelector('.ag-replay-scrub [role="slider"]')!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
      await settleUntil(() => (env.root.querySelector("#ag-replay-world-h")?.textContent ?? "").includes("Make b.ts"));
      expect(env.root.querySelector("#ag-replay-world-h")!.textContent).toBe("The world after “Make b.ts” in turn 1");
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      // Another chat's hand-off, or a step not in this chat, opens nothing here.
      await act(() => { c.applyReplayParams({ conversationId: "conv_other", replay: { runId: "r1", stepId: "w0" } }); });
      expect(c.state.replayFocus).toBeUndefined();
      await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "m0" } }); });
      expect(c.state.error).toBe("That step is no longer in this chat's turns, so Replay can't open at it.");
      await act(() => { c.set({ error: undefined, sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
      await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } }); });
      expect(c.state.error).toBe("Wait for the run to finish first.");
    });
  });

  describe("Replay: keep some files as they are", () => {
    // r2 changed two files; the person likes src/b.ts as it is now and wants only src/a.ts back.
    const snapB = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, beforeContent: "b1", afterContent: "b2", at: 11 };
    const two = () => chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, snapB] }] });
    const setupTwo = async () => { const s = await setup(undefined, { conv: two() }); s.files.set("src/b.ts", "b2"); return s; };
    const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
    const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    const must = <T,>(v: T | null | undefined, what: string): T => {
      if (v == null) throw new Error(`missing ${what}`);
      return v;
    };
    const box = (scope: Element, path: string) => [...scope.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]')].find((i) => must(i.closest("li"), "li").textContent?.includes(path));
    const untick = async (el: HTMLInputElement | undefined) => {
      expect(el).toBeTruthy();
      if (!el) throw new Error("missing checkbox");
      await act(async () => { el.checked = false; el.dispatchEvent(new Event("change", { bubbles: true })); });
    };

    it("leaves the kept files out of the scope, by the label the preview names them", () => {
      const all = Object.fromEntries(runs().map((r) => [r.id, r]));
      const r = replayScope(two(), "m2", all);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const k = keepFiles(r.scope, ["src/b.ts", "not/in/scope.ts"]);
      expect(k.files.map((f) => f.path)).toEqual(["src/a.ts"]);
      expect(k.kept).toEqual(["src/b.ts"]);
      expect(k.runIds).toEqual(["r2"]);
      expect(keepFiles(r.scope, undefined)).toMatchObject({ kept: [], files: r.scope.files });
    });

    it("an unticked file in the check stays as it is: the turns and the other files go back, and Undo leaves it alone", async () => {
      const { c, files, writes } = await setupTwo();
      await show(c);
      await ask(c, "m2");
      expect(changes()).toHaveLength(2);
      await untick(box(must(dialog(), "window"), "src/b.ts"));
      expect(changes().map((li) => li.textContent)).toEqual(["src/b.tsStays as it is now", "src/a.tsGoes back to how it was"]);
      expect(files.get("src/b.ts")).toBe("b2");
      await click(inDialog("Go back"));
      await settleUntil(() => files.get("src/a.ts") === "v1" && !!document.querySelector(".mini-toasts .mini-toast"));
      expect(files.get("src/a.ts")).toBe("v1");
      expect(files.get("src/b.ts")).toBe("b2");
      expect(writes.map(([, i]) => (i as { path: string }).path)).toEqual(["src/a.ts"]);
      expect(userIds(c)).toEqual(["m1", "i1"]);
      expect(must(must(await c.store.getConversation("conv_1"), "conversation").replayUndo, "replayUndo").changed).toEqual(["src/a.ts"]);
      await click(undoNow());
      await settleUntil(() => files.get("src/a.ts") === "v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(writes.map(([, i]) => (i as { path: string }).path)).toEqual(["src/a.ts", "src/a.ts"]);
      expect(files.get("src/b.ts")).toBe("b2");
    });

    it("with every file unticked it still sets the turns aside and writes nothing", async () => {
      const { c, files, writes } = await setupTwo();
      const r = await c.rewindToMessage("m2", { keep: ["src/a.ts", "src/b.ts"] });
      expect(r.ok && r.kept.sort()).toEqual(["src/a.ts", "src/b.ts"]);
      expect(r.ok && r.files.changed).toEqual([]);
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1"]);
    });

    it("rejects an old timeline turn and honors a last-second file exclusion", async () => {
      const { c, files, writes } = await setupTwo();
      const rewind = c.rewindToMessage.bind(c);
      const calls: unknown[] = [];
      c.rewindToMessage = (id, choice) => { calls.push([id, choice]); return rewind(id, choice); };
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => !!slider());
      await key(must(slider(), "slider"), "ArrowLeft");
      const stale = must(btn("Rewind to here"), "old rewind");
      await act(() => {
        must(slider(), "slider").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        stale.click();
      });
      expect(calls).toEqual([]);
      expect(writes).toEqual([]);
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);

      await key(must(slider(), "slider"), "ArrowLeft");
      const side = must(env.root.querySelector(".ag-replay-side"), "side list");
      const keepFile = must(box(side, "src/a.ts"), "file checkbox");
      const confirm = must(btn("Rewind to here"), "rewind after review");
      await act(() => {
        keepFile.checked = false;
        keepFile.dispatchEvent(new Event("change", { bubbles: true }));
        confirm.click();
      });
      await settleUntil(() => files.get("src/b.ts") === "b1");
      expect(calls).toEqual([["m2", { keep: ["src/a.ts"] }]]);
      expect(files.get("src/a.ts")).toBe("v2");
    });

    it("restores selected bytes on disk without touching a newer write to an excluded file", async () => {
      await withReplayFiles(async (storage, a, b) => {
        const { c, writes } = await setup(undefined, { conv: two(), files: storage });
        writeFileSync(b, "b2", "utf8");
        await show(c);
        await pickMore("Replay");
        await settleUntil(() => !!slider());
        await key(must(slider(), "slider"), "ArrowLeft");
        const side = must(env.root.querySelector(".ag-replay-side"), "side list");
        const excluded = must(box(side, "src/b.ts"), "excluded file");
        const confirm = must(btn("Rewind to here"), "reviewed rewind");
        await act(() => {
          excluded.checked = false;
          excluded.dispatchEvent(new Event("change", { bubbles: true }));
          // A separate writer does not call the Editor action or modify the reviewed fixture.
          writeFileSync(b, "newer bytes from another worker", "utf8");
          confirm.click();
        });
        await settleUntil(() => !!undoNow());
        expect(readFileSync(a, "utf8")).toBe("v1");
        expect(readFileSync(b, "utf8")).toBe("newer bytes from another worker");
        expect(writes).toHaveLength(1);
        expect(writes[0]).toMatchObject(["editor.write.v1", { path: "src/a.ts", content: "v1" }]);
        expect(env.root.textContent).toContain("Put back 1 file.");
        expect(userIds(c)).toEqual(["m1", "i1"]);
      });
    });

    it("Undo restores the chat but leaves a newer write to a previously restored file alone", async () => {
      await withReplayFiles(async (storage, a, b) => {
        const { c, writes } = await setup(undefined, { conv: two(), files: storage });
        writeFileSync(b, "b2", "utf8");
        await show(c);
        await pickMore("Replay");
        await settleUntil(() => !!slider());
        await key(must(slider(), "slider"), "ArrowLeft");
        await click(btn("Rewind to here"));
        await settleUntil(() => !!undoNow());
        expect(readFileSync(a, "utf8")).toBe("v1");
        expect(readFileSync(b, "utf8")).toBe("b1");
        expect(userIds(c)).toEqual(["m1", "i1"]);

        writeFileSync(a, "new work after rewind", "utf8");
        writes.length = 0;
        await click(undoNow());
        await settleUntil(() => noteText().includes("The chat is back"));
        expect(readFileSync(a, "utf8")).toBe("new work after rewind");
        expect(readFileSync(b, "utf8")).toBe("b2");
        expect(writes).toHaveLength(1);
        expect(writes[0]).toMatchObject(["editor.write.v1", { path: "src/b.ts", content: "b2" }]);
        expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
        expect(document.querySelector(".mini-toasts")?.textContent).toContain("src/a.ts:");
      });
    });

    it("the scrubber's side list has the same boxes, and Rewind to here keeps what was unticked", async () => {
      const { c, files } = await setupTwo();
      const rewind = c.rewindToMessage.bind(c);
      const calls: unknown[] = [];
      c.rewindToMessage = (id, choice) => { calls.push([id, choice]); return rewind(id, choice); };
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => !!slider());
      // At the newest turn nothing goes back, so no boxes.
      expect(box(must(env.root.querySelector(".ag-replay-side"), "side list"), "src/a.ts")).toBeUndefined();
      await key(must(slider(), "slider"), "ArrowLeft");
      const side = must(env.root.querySelector<HTMLElement>(".ag-replay-side"), "side list");
      expect(must(box(side, "src/a.ts"), "src/a.ts box").checked).toBe(true);
      await untick(box(side, "src/a.ts"));
      expect(must(env.root.querySelector(".ag-replay-scrub [role=status]"), "status").textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back; 1 file stays as it is now.");
      // Unticking changed nothing by itself.
      expect(files.get("src/a.ts")).toBe("v2");
      expect(calls).toEqual([]);
      await click(btn("Rewind to here"));
      await settleUntil(() => files.get("src/b.ts") === "b1");
      expect(calls).toEqual([["m2", { keep: ["src/a.ts"] }]]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(files.get("src/b.ts")).toBe("b1");
      expect(userIds(c)).toEqual(["m1", "i1"]);
    });
  });

  describe("Replay: the switch followed live, and a rewind that goes wrong", () => {
    const snapB = { ...snapshot, path: "src/b.ts", beforeContent: "b1", afterContent: "b2", at: 11 };
    const twoFiles = () => chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, snapB] }] });

    it("turning the lab off takes the scrubber away and leaves the note with its Undo, which still works", async () => {
      const { c, files, emit } = await setup();
      await show(c);
      expect((await c.rewindToMessage("m2")).ok).toBe(true);
      await settleUntil(() => !!undoNow());
      expect(files.get("src/a.ts")).toBe("v1");

      await act(async () => { emit({ labsReplay: false }); });
      await settle();
      expect(c.replayEnabled()).toBe(false);
      expect(await moreOn("Replay")).toBeUndefined();
      // Nothing was undone or dropped by switching it off.
      expect(c.state.conv?.replayUndo).toBeDefined();
      expect(files.get("src/a.ts")).toBe("v1");
      await click(undoNow());
      await settleUntil(() => files.get("src/a.ts") === "v2");
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("turning the lab on brings the scrubber without a reload", async () => {
      const { c, emit } = await setup({});
      await show(c);
      expect(await moreOn("Replay")).toBeUndefined();
      await act(async () => { emit({ labsReplay: true }); });
      await settle();
      expect(await moreOn("Replay")).toBeDefined();
    });

    it("when one file cannot be put back it says so, still rewinds the rest, and Undo writes back only what was restored", async () => {
      const { c, files, failWrite } = await setup({ labsReplay: true }, { conv: twoFiles() });
      files.set("src/b.ts", "b2");
      failWrite.add("src/b.ts");
      const r = await c.rewindToMessage("m2");
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.files.changed).toEqual(["src/a.ts"]);
      expect(r.files.errors).toEqual(["src/b.ts: disk is read-only"]);
      expect(files.get("src/a.ts")).toBe("v1");
      expect(files.get("src/b.ts")).toBe("b2");
      expect(userIds(c)).toEqual(["m1", "i1"]);
      expect((await c.store.getConversation("conv_1"))?.replayUndo?.changed).toEqual(["src/a.ts"]);

      failWrite.clear();
      const u = await c.undoRewind();
      expect(u.ok && u.files.changed).toEqual(["src/a.ts"]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(files.get("src/b.ts")).toBe("b2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("refuses to rewind or undo while a run is going, and changes nothing", async () => {
      const { c, files } = await setup();
      expect((await c.rewindToMessage("m2")).ok).toBe(true);
      c.set({ sessions: { ...c.state.sessions, conv_1: { running: true } as never } });
      expect(await c.rewindToMessage("m1")).toMatchObject({ ok: false });
      expect(await c.undoRewind()).toEqual({ ok: false, error: "There is nothing to undo." });
      expect(files.get("src/a.ts")).toBe("v1");
      expect(userIds(c)).toEqual(["m1", "i1"]);
    });
  });
});
