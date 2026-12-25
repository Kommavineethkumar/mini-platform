// Consolidated Agent Replay test suite (inverse-core, step, to-step-apps, to-step, world).
import { runInverse, stepInverseScope } from "../src/core/replay-inverse";
import { checkTakeBack, stepTakeBackScope, takeBackStep, undoTakeBack } from "../src/core/replay-step";
import { checkRewindToStep, rewindToStep, rewindToStepScope, undoRewindToStep } from "../src/core/replay-to-step";
import { checkAppTakeBacks, runAppTakeBacks, undoAppTakeBacks } from "../src/core/replay-to-step-apps";
import { lastSnapshot, readOnDisk, readOnly, worldAt, worldSteps, type WorldCache } from "../src/core/replay-world";
import type { ConvItem, Conversation, Run, Step } from "../src/core/types";
import { UNDO_INPUT_MAX, sameAppHint, undoHintOf } from "../src/core/undo-hint";
import { describe, expect, it } from "vitest";
import { replayUser as user, replayRunItem as runItem, replayTool as tool, replayRun as run, replaySnap as snap } from "./replayHarness";
describe("Replay · inverse-core", () => {
  const ACTIONS = [
    { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
    { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
    { id: "notes.revisions.restore.v1", appId: "dev.mini.other", appName: "Other", title: "Put back a version", sideEffect: "local" },
  ] as never[];

  const run = (steps: Step[]): Run => ({
    id: "r1", conversationId: "c", title: "Run", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const conv: Conversation = {
    id: "c", title: "Notes", createdAt: 1, updatedAt: 1,
    items: [{ kind: "user", id: "m1", text: "Tidy", at: 1 } as ConvItem, { kind: "run", id: "i1", runId: "r1", at: 1 } as ConvItem],
    history: [],
  };
  const hint = (undo: unknown) => ({ deleted: true, undo });
  const store = (data: Record<string, unknown> = {}) => ({ get: async <T>(k: string) => data[k] as T, set: async () => {}, delete: async () => {} }) as never;

  describe("undoHintOf", () => {
    it("reads a well-formed hint and cuts its line to one plain line", () => {
      expect(undoHintOf(hint({ action: "notes.restore.v1", input: { id: "n1" }, title: "Take\n“Standup”‮ out" }))).toEqual({ action: "notes.restore.v1", input: { id: "n1" }, line: "Take “Standup” out" });
      expect(undoHintOf(hint({ action: "notes.restore.v1" }))).toEqual({ action: "notes.restore.v1", input: {}, line: null });
      expect(undoHintOf(hint({ action: "notes.restore.v1", title: "x".repeat(200) }))?.line).toHaveLength(80);
    });

    it("is void for a malformed hint, a secret in the input, or an input over the limit", () => {
      expect(undoHintOf({ deleted: true })).toBeNull();
      expect(undoHintOf(hint({ action: "../etc", input: {} }))).toBeNull();
      expect(undoHintOf(hint({ action: "notes.restore.v1", input: ["n1"] }))).toBeNull();
      expect(undoHintOf(hint({ action: "notes.restore.v1", input: { id: "n1", password: "x" } }))).toBeNull();
      expect(undoHintOf(hint({ action: "notes.restore.v1", input: { note: { text: "4111 1111 1111 1111" } } }))).toBeNull();
      expect(undoHintOf(hint({ action: "notes.restore.v1", input: { text: "x".repeat(UNDO_INPUT_MAX) } }))).toBeNull();
    });

    it("voids a hint whose input holds a card number however its digits are separated (round two hundred and fifteen)", () => {
      for (const v of ["4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242", "４２４２．４２４２．４２４２．４２４２", "Card 3782.822463.10005 on file"]) {
        expect(undoHintOf(hint({ action: "notes.restore.v1", input: { note: { text: v } } })), v).toBeNull();
        expect(undoHintOf(hint({ action: "notes.restore.v1", input: { lines: [`paid with ${v}`] } })), v).toBeNull();
      }
      for (const v of ["10.12.2026", "192.168.1.1", "+44 20 7946 0958", "1.2.3.4", "4242.4242.4242.4241", "EUR 4242.42"]) {
        expect(undoHintOf(hint({ action: "notes.restore.v1", input: { text: v } })), v).toEqual({ action: "notes.restore.v1", input: { text: v }, line: null });
      }
    });

    it("takes only a hint of the same app", () => {
      expect(sameAppHint("notes.delete.v1", hint({ action: "notes.restore.v1" }))).not.toBeNull();
      expect(sameAppHint("notes.update.v1", hint({ action: "notes.revisions.restore.v1" }))).not.toBeNull();
      expect(sameAppHint("notes.delete.v1", hint({ action: "mail.send.v1" }))).toBeNull();
      expect(sameAppHint(undefined, hint({ action: "notes.restore.v1" }))).toBeNull();
    });
  });

  describe("stepInverseScope and runInverse", () => {
    it("marks a step with no copy whose app named a way back, and not one without", () => {
      const steps = worldSteps(conv, { r1: run([
        tool("d1", "notes.delete.v1", { risk: "destructive", output: hint({ action: "notes.restore.v1", input: { id: "n1" } }) }),
        tool("d2", "notes.delete.v1", { risk: "destructive", output: { deleted: true } }),
        tool("g1", "notes.get.v1", { risk: "read", output: hint({ action: "notes.restore.v1" }) }),
      ]) });
      expect(steps.map((s) => [s.undo, s.inverse ?? false])).toEqual([["uncopied", true], ["uncopied", false], ["read", false]]);
    });

    it("finds the way back in an answer kept out of band, and checks it against the catalog", async () => {
      const full = JSON.stringify(hint({ action: "notes.restore.v1", input: { id: "n1" }, title: "Take it out" }));
      const runs = { r1: run([tool("d1", "notes.delete.v1", { risk: "destructive", output: { _truncated: true, preview: full.slice(0, 10) }, outputRef: "out:r1:d1" })]) };
      expect(worldSteps(conv, runs)[0]?.inverse).toBe(true);
      const r = await stepInverseScope({ store: store({ "out:r1:d1": { v: 1, action: "notes.delete.v1", text: full, chars: full.length } }), listTools: async () => ACTIONS }, conv, runs, "r1:d1");
      expect(r).toMatchObject({ ok: true, scope: { appName: "Notes", actionTitle: "Take a note out of Trash", destructive: false, hint: { action: "notes.restore.v1", input: { id: "n1" }, line: "Take it out" } } });
      // Gone from the store: no way back is offered.
      expect(await stepInverseScope({ store: store(), listTools: async () => ACTIONS }, conv, runs, "r1:d1")).toEqual({ ok: false, reason: "Notes gave no way to take this step back." });
    });

    it("refuses an action no longer listed, or one the catalog files under another app", async () => {
      const runs = (undo: unknown) => ({ r1: run([tool("d1", "notes.delete.v1", { risk: "destructive", output: hint(undo) })]) });
      const p = { store: store(), listTools: async () => ACTIONS };
      expect(await stepInverseScope(p, conv, runs({ action: "notes.undelete.v1" }), "r1:d1")).toEqual({ ok: false, reason: "Notes no longer offers that way back." });
      expect(await stepInverseScope(p, conv, runs({ action: "notes.revisions.restore.v1" }), "r1:d1")).toEqual({ ok: false, reason: "That way back belongs to another app, so it is not offered." });
    });

    it("runs once and says what the app answered", async () => {
      const scope = { step: { id: "r1:d1" } as never, appName: "Notes" };
      const h = { action: "notes.restore.v1", input: { id: "n1" }, line: null };
      const calls: unknown[] = [];
      const answer = (res: unknown) => ({ invoke: async (...a: unknown[]) => { calls.push(a); return res as never; } });
      expect(await runInverse(answer({ status: "ok", output: { restored: true, undo: { action: "notes.delete.v1", input: { id: "n1" } } } }), conv, scope, h, "take-back"))
        .toEqual({ status: "done", again: { action: "notes.delete.v1", input: { id: "n1" }, line: null }, unchanged: false });
      expect(calls).toEqual([["notes.restore.v1", { id: "n1" }, "replay-take-back:r1:d1", undefined, undefined]]);
      expect(await runInverse(answer({ status: "ok", output: { restored: false } }), conv, scope, h, "take-back")).toEqual({ status: "done", again: null, unchanged: true });
      expect(await runInverse(answer({ status: "pending", request: "q", expiresAt: 1 }), conv, scope, h, "undo")).toEqual({ status: "pending" });
      expect(await runInverse(answer({ status: "denied", error: { code: "x", message: "That note changed since, so it was left as it is." } }), conv, scope, h, "undo"))
        .toEqual({ status: "refused", reason: "That note changed since, so it was left as it is." });
      // A way back that answers with another app's action gives no Undo.
      expect(await runInverse(answer({ status: "ok", output: { restored: true, undo: { action: "mail.send.v1" } } }), conv, scope, h, "take-back")).toMatchObject({ again: null });
    });
  });
});

describe("Replay · step", () => {
  const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });

  // Turn 1 makes b.ts; turn 2 rewrites a.ts (v1 → v2) and sends a mail; turn 3 rewrites a.ts twice (v2 → v3 → v4) and makes c.ts.
  const runs: Record<string, Run> = {
    r1: run("r1", [write("w1", "src/b.ts")]),
    r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
    r3: run("r3", [write("w1", "src/a.ts"), tool("rd", "editor.read.v1", { title: "Read a.ts", risk: "read" }), write("w2", "src/a.ts"), write("w3", "src/c.ts")]),
  };
  const conv = (): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
      { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
      { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/a.ts", "v3", "v4", 22), snap("src/c.ts", undefined, "c1", 23)] },
    ],
  });

  /** An Editor holding `files`; every call is recorded with its mode. */
  function host(files: Record<string, string>) {
    const calls: [string, unknown, string | undefined][] = [];
    const data = new Map(Object.entries(files));
    return {
      calls, data,
      store: { get: async () => undefined, set: async () => { throw new Error("wrote to the store"); } } as never,
      listTools: async () => ["editor.read.v1", "editor.write.v1", "editor.delete.v1"].map((id) => ({ id }) as never),
      invoke: async (action: string, input: { path: string; content: string }, _task: string, mode?: string) => {
        calls.push([action, input, mode]);
        if (action === "editor.read.v1") return data.has(input.path) ? { status: "ok", output: { content: data.get(input.path) } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
        if (action === "editor.write.v1") { data.set(input.path, input.content); return { status: "ok", output: {} } as never; }
        if (action === "editor.delete.v1") { data.delete(input.path); return { status: "ok", output: {} } as never; }
        throw new Error(`unexpected ${action}`);
      },
    };
  }
  const writes = (h: ReturnType<typeof host>) => h.calls.filter(([a]) => a !== "editor.read.v1");

  describe("Replay: take back one step, the scope", () => {
    it("covers only what the step changed, when no later step changed it again", () => {
      const last = stepTakeBackScope(conv(), runs, "r3:w2");
      expect(last.ok && [last.scope.labels, last.scope.files.map((f) => f.afterContent), last.scope.changedLater]).toEqual([["src/a.ts"], ["v4"], []]);
      const made = stepTakeBackScope(conv(), runs, "r3:w3");
      expect(made.ok && made.scope.labels).toEqual(["src/c.ts"]);
      const first = stepTakeBackScope(conv(), runs, "r1:w1");
      expect(first.ok && first.scope.labels).toEqual(["src/b.ts"]);
    });

    it("leaves a file alone that a later step changed again, and names that step", () => {
      const early = stepTakeBackScope(conv(), runs, "r3:w1");
      expect(early.ok && early.scope.files).toEqual([]);
      expect(early.ok && early.scope.changedLater).toEqual([{ label: "src/a.ts", by: "Edit src/a.ts", turn: 3 }]);
      const turn2 = stepTakeBackScope(conv(), runs, "r2:w1");
      expect(turn2.ok && turn2.scope.changedLater).toEqual([{ label: "src/a.ts", by: "Edit src/a.ts", turn: 3 }]);
    });

    it("never offers a step done outside Mini, a read, a dry run or one no longer in the chat", () => {
      expect(stepTakeBackScope(conv(), runs, "r2:s1")).toEqual({ ok: false, reason: "It was done outside Mini, so it can't be taken back." });
      expect(stepTakeBackScope(conv(), runs, "r3:rd")).toEqual({ ok: false, reason: "It changed no files this chat kept a copy of." });
      expect(stepTakeBackScope(conv(), runs, "r9:x")).toEqual({ ok: false, reason: "That step is no longer in this chat's turns." });
      const sim = { ...runs, r1: run("r1", [write("w1", "src/b.ts", { simulated: true })]) };
      expect(stepTakeBackScope(conv(), sim, "r1:w1")).toEqual({ ok: false, reason: "It was a dry run and changed nothing." });
    });
  });

  describe("Replay: take back one step, on disk", () => {
    it("checks first by reading only, then puts back the step's file as it was just before it", async () => {
      const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
      const r = stepTakeBackScope(conv(), runs, "r3:w2");
      if (!r.ok) throw new Error(r.reason);
      const plan = await checkTakeBack(h, conv(), r.scope);
      expect(plan.plan.map((p) => [p.path, p.op])).toEqual([["src/a.ts", "restore"]]);
      expect(writes(h)).toEqual([]);
      expect(h.calls.every(([, , mode]) => mode === "read")).toBe(true);

      const done = await takeBackStep(h, conv(), r.scope);
      expect(done.changed).toEqual(["src/a.ts"]);
      expect(h.data.get("src/a.ts")).toBe("v3");
      // Every other file stays as the chat left it.
      expect([h.data.get("src/b.ts"), h.data.get("src/c.ts")]).toEqual(["b1", "c1"]);
    });

    it("removes again a file the step made, and leaves alone a file changed since", async () => {
      const h = host({ "src/a.ts": "v4", "src/c.ts": "c1" });
      const made = stepTakeBackScope(conv(), runs, "r3:w3");
      if (!made.ok) throw new Error(made.reason);
      expect((await takeBackStep(h, conv(), made.scope)).deleted).toBe(1);
      expect(h.data.has("src/c.ts")).toBe(false);

      const edited = host({ "src/a.ts": "v4 and a hand edit" });
      const r = stepTakeBackScope(conv(), runs, "r3:w2");
      if (!r.ok) throw new Error(r.reason);
      const res = await takeBackStep(edited, conv(), r.scope);
      expect(res.changed).toEqual([]);
      expect(res.conflicts.map((c) => [c.path, c.reason])).toEqual([["src/a.ts", "modified_since_run"]]);
      expect(writes(edited)).toEqual([]);
    });

    it("undoes a take-back only while the file is still as it left it", async () => {
      const h = host({ "src/a.ts": "v4" });
      const r = stepTakeBackScope(conv(), runs, "r3:w2");
      if (!r.ok) throw new Error(r.reason);
      const done = await takeBackStep(h, conv(), r.scope);
      const undo = await undoTakeBack(h, conv(), r.scope, done.changed);
      expect(undo.changed).toEqual(["src/a.ts"]);
      expect(h.data.get("src/a.ts")).toBe("v4");

      await takeBackStep(h, conv(), r.scope);
      h.data.set("src/a.ts", "v3 edited after");
      const late = await undoTakeBack(h, conv(), r.scope, ["src/a.ts"]);
      expect(late.changed).toEqual([]);
      expect(late.skipped).toEqual([{ path: "src/a.ts", reason: "It was changed since, so it is left as it is." }]);
      expect(h.data.get("src/a.ts")).toBe("v3 edited after");
    });
  });
});

describe("Replay · to-step-apps", () => {
  const ACTIONS = [
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Make a note", sideEffect: "local" },
    { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
    { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
    { id: "notes.share.v1", appId: "dev.mini.notes", appName: "Notes", title: "Share a note", sideEffect: "external" },
  ] as never[];

  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "c", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const undo = (action: string, id: string, title?: string) => ({ action, input: { id, expectedUpdatedAt: 5 }, ...(title ? { title } : {}) });

  // Turn 1 reads; turn 2 makes a note "Plan" and trashes the note "Old"; turn 3 makes "Draft", whose way back is no longer
  // listed, and shares a note, which leaves Mini.
  const runs: Record<string, Run> = {
    r1: run("r1", [tool("g1", "notes.list.v1", { title: "List notes", risk: "read" })]),
    r2: run("r2", [
      tool("c1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", output: { id: "n_plan", undo: undo("notes.delete.v1", "n_plan", "Move “Plan” to Trash") } }),
      tool("d1", "notes.delete.v1", { title: "Trash “Old”", risk: "destructive", output: { deleted: true, undo: undo("notes.restore.v1", "n_old", "Take “Old” out of Trash") } }),
    ]),
    r3: run("r3", [
      tool("c2", "notes.create.v1", { title: "Make “Draft”", risk: "write_local", output: { id: "n_draft", undo: undo("notes.undelete.v1", "n_draft") } }),
      tool("s1", "notes.share.v1", { title: "Share “Plan”", risk: "send_publish" }),
    ]),
  };
  const conv: Conversation = {
    id: "c", title: "Notes", createdAt: 1, updatedAt: 1, history: [],
    items: [user("m1", "Look"), runItem("i1", "r1"), user("m2", "Tidy"), runItem("i2", "r2"), user("m3", "Draft"), runItem("i3", "r3")],
  };
  const store = { get: async () => undefined, set: async () => { throw new Error("wrote to the store"); }, delete: async () => {} } as never;

  /** Notes as a host: every invoke recorded; `answers` decides what each action says. */
  function host(answers: Record<string, unknown> = {}) {
    const calls: [string, unknown][] = [];
    return {
      calls, store,
      listTools: async () => ACTIONS,
      invoke: async (action: string, input: unknown) => {
        calls.push([action, input]);
        if (action in answers) return answers[action] as never;
        if (action === "notes.delete.v1") return { status: "ok", output: { deleted: true, undo: undo("notes.restore.v1", (input as { id: string }).id) } } as never;
        if (action === "notes.restore.v1") return { status: "ok", output: { restored: true, undo: undo("notes.delete.v1", (input as { id: string }).id) } } as never;
        throw new Error(`unexpected ${action}`);
      },
    };
  }
  const scopeOf = (id: string) => {
    const s = rewindToStepScope(conv, runs, id);
    if (!s.ok) throw new Error(s.reason);
    return s.scope;
  };

  describe("Replay: rewind to a step through the apps, the check", () => {
    it("lists later steps whose app named a way back, in chat order, and nothing done outside Mini", () => {
      expect(scopeOf("r1:g1").inverseIds).toEqual(["r2:c1", "r2:d1", "r3:c2"]);
      expect(scopeOf("r2:d1").inverseIds).toEqual(["r3:c2"]);
      expect(scopeOf("r1:g1").outside.map((s) => s.title)).toEqual(["Share “Plan”"]);
    });

    it("checks by reading only: ready newest first, and a way back no longer listed says why", async () => {
      const h = host();
      const r = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
      expect(r.ready.map((a) => [a.id, a.turn, a.scope.actionTitle, a.scope.hint.line])).toEqual([
        ["r2:d1", 2, "Take a note out of Trash", "Take “Old” out of Trash"],
        ["r2:c1", 2, "Move a note to Trash", "Move “Plan” to Trash"],
      ]);
      expect(r.ready[1]?.scope.destructive).toBe(true);
      expect(r.refused).toEqual([{ id: "r3:c2", title: "Make “Draft”", turn: 3, reason: "Notes no longer offers that way back." }]);
      expect(h.calls).toEqual([]);
    });
  });

  describe("Replay: rewind to a step through the apps, the run and Undo", () => {
    it("takes back newest first, once each, and Undo goes the other way", async () => {
      const h = host();
      const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
      const done = await runAppTakeBacks(h, conv, ready);
      expect(h.calls.map(([a, i]) => [a, (i as { id: string }).id])).toEqual([["notes.restore.v1", "n_old"], ["notes.delete.v1", "n_plan"]]);
      expect(done.done.map((d) => [d.id, d.again?.action])).toEqual([["r2:d1", "notes.delete.v1"], ["r2:c1", "notes.restore.v1"]]);
      expect([done.stopped, done.left]).toEqual([undefined, []]);

      h.calls.length = 0;
      const back = await undoAppTakeBacks(h, conv, done.done);
      expect(h.calls.map(([a, i]) => [a, (i as { id: string }).id])).toEqual([["notes.restore.v1", "n_plan"], ["notes.delete.v1", "n_old"]]);
      expect(back.undone.map((u) => u.id)).toEqual(["r2:c1", "r2:d1"]);
      expect(back.left).toEqual([]);
    });

    it("stops at the first refusal or OK it waits for, and leaves the earlier steps as they are", async () => {
      const h = host({ "notes.restore.v1": { status: "denied", error: { code: "changed_since", message: "That note changed since, so it was left as it is." } } });
      const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
      const r = await runAppTakeBacks(h, conv, ready);
      expect(h.calls.map(([a]) => a)).toEqual(["notes.restore.v1"]);
      expect(r.done).toEqual([]);
      expect(r.stopped).toEqual({ id: "r2:d1", title: "Trash “Old”", turn: 2, why: "refused", reason: "That note changed since, so it was left as it is." });
      expect(r.left.map((l) => l.id)).toEqual(["r2:c1"]);

      const w = host({ "notes.delete.v1": { status: "pending", request: "q", expiresAt: 1 } });
      const p = await runAppTakeBacks(w, conv, ready);
      expect([p.done.map((d) => d.id), p.stopped?.why, p.left]).toEqual([["r2:d1"], "pending", []]);
    });

    it("asks before each step whether to go on, and runs nothing once told to stop", async () => {
      const h = host();
      const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
      let n = 0;
      const r = await runAppTakeBacks(h, conv, ready, () => (n++ ? "Wait for the run to finish first." : undefined));
      expect(h.calls.map(([a]) => a)).toEqual(["notes.restore.v1"]);
      expect(r.stopped).toMatchObject({ id: "r2:c1", why: "refused", reason: "Wait for the run to finish first." });
    });

    it("Undo passes over a step with no way back and refuses one the catalog files elsewhere or that sends data out", async () => {
      const h = host();
      const { ready } = await checkAppTakeBacks(h, conv, runs, scopeOf("r1:g1"));
      const [d1, c1] = ready;
      if (!d1 || !c1) throw new Error("missing steps");
      const done = [
        { id: d1.id, title: d1.title, turn: 2, scope: d1.scope, again: null, unchanged: false },
        { id: c1.id, title: c1.title, turn: 2, scope: c1.scope, again: { action: "notes.share.v1", input: { id: "n_plan" }, line: null }, unchanged: false },
      ];
      const back = await undoAppTakeBacks(h, conv, done);
      expect(h.calls).toEqual([]);
      expect(back.stopped).toMatchObject({ id: "r2:c1", why: "refused", reason: "That way back would send data out of Mini, so it is not offered." });
      expect(back.left).toEqual([{ id: "r2:d1", title: "Trash “Old”", turn: 2, reason: "Not reached, because Undo stopped first." }]);

      const only = await undoAppTakeBacks(h, conv, done.slice(0, 1));
      expect(only.left).toEqual([{ id: "r2:d1", title: "Trash “Old”", turn: 2, reason: "Notes gave no way to put it back." }]);
    });
  });
});

describe("Replay · to-step", () => {
  const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });

  // Turn 1 makes b.ts; turn 2 rewrites a.ts (v1 → v2) and sends a mail; turn 3 rewrites a.ts twice (v2 → v3 → v4) and makes c.ts.
  const runs: Record<string, Run> = {
    r1: run("r1", [write("w1", "src/b.ts")]),
    r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
    r3: run("r3", [write("w1", "src/a.ts"), tool("rd", "editor.read.v1", { title: "Read a.ts", risk: "read" }), write("w2", "src/a.ts"), write("w3", "src/c.ts")]),
  };
  const conv = (): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
      { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
      { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/a.ts", "v3", "v4", 22), snap("src/c.ts", undefined, "c1", 23)] },
    ],
  });

  /** An Editor holding `files`; every call is recorded with its mode. */
  function host(files: Record<string, string>) {
    const calls: [string, unknown, string | undefined][] = [];
    const data = new Map(Object.entries(files));
    return {
      calls, data,
      store: { get: async () => undefined, set: async () => { throw new Error("wrote to the store"); } } as never,
      listTools: async () => ["editor.read.v1", "editor.write.v1", "editor.delete.v1"].map((id) => ({ id }) as never),
      invoke: async (action: string, input: { path: string; content: string }, _task: string, mode?: string) => {
        calls.push([action, input, mode]);
        if (action === "editor.read.v1") return data.has(input.path) ? { status: "ok", output: { content: data.get(input.path) } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
        if (action === "editor.write.v1") { data.set(input.path, input.content); return { status: "ok", output: {} } as never; }
        if (action === "editor.delete.v1") { data.delete(input.path); return { status: "ok", output: {} } as never; }
        throw new Error(`unexpected ${action}`);
      },
    };
  }
  const writes = (h: ReturnType<typeof host>) => h.calls.filter(([a]) => a !== "editor.read.v1");

  const scopeOf = (id: string, r: Record<string, Run> = runs, c: Conversation = conv()) => {
    const s = rewindToStepScope(c, r, id);
    if (!s.ok) throw new Error(s.reason);
    return s.scope;
  };

  describe("Replay: rewind files to a step, the scope", () => {
    it("covers every file a later step changed, from the first copy after the step", () => {
      const mid = scopeOf("r3:w1");
      expect([mid.later, mid.labels, mid.files.map((f) => f.at)]).toEqual([3, ["src/a.ts", "src/c.ts"], [22, 23]]);
      const t2 = scopeOf("r2:w1");
      expect([t2.later, t2.labels, t2.files.map((f) => f.at)]).toEqual([5, ["src/a.ts", "src/c.ts"], [20, 22, 23]]);
      // The picked step's own change is kept: only later ones go back.
      expect(scopeOf("r1:w1").files.map((f) => f.at)).toEqual([10, 20, 22, 23]);
    });

    it("names later steps done outside Mini and those with no kept copy, and never lists them as going back", () => {
      const t2 = scopeOf("r1:w1");
      expect(t2.outside).toEqual([{ title: "Send mail to Dana", turn: 2 }]);
      expect(scopeOf("r2:s1").outside).toEqual([]);
      const withNote = { ...runs, r3: run("r3", [...(runs.r3?.steps ?? []), tool("n1", "notes.delete.v1", { title: "Trash “Standup”", risk: "write_local", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n_1" } } } })]) };
      expect(scopeOf("r3:w2", withNote).uncopied).toEqual([{ title: "Trash “Standup”", turn: 3, inverse: true }]);
    });

    it("refuses the last step and a step no longer in the chat", () => {
      expect(rewindToStepScope(conv(), runs, "r3:w3")).toEqual({ ok: false, reason: "Nothing happened after this step, so there is nothing to rewind." });
      expect(rewindToStepScope(conv(), runs, "r9:x")).toEqual({ ok: false, reason: "That step is no longer in this chat's turns." });
    });
  });

  describe("Replay: rewind files to a step, on disk", () => {
    it("checks first by reading only, then puts each file back as it was right after the step", async () => {
      const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
      const scope = scopeOf("r3:w1");
      const plan = await checkRewindToStep(h, conv(), scope);
      expect(plan.plan.map((p) => [p.path, p.op])).toEqual([["src/c.ts", "delete"], ["src/a.ts", "restore"]]);
      expect(writes(h)).toEqual([]);
      expect(h.calls.every(([, , mode]) => mode === "read")).toBe(true);

      const done = await rewindToStep(h, conv(), scope);
      expect(done.changed.sort()).toEqual(["src/a.ts", "src/c.ts"]);
      expect(h.data.get("src/a.ts")).toBe("v3");
      expect(h.data.has("src/c.ts")).toBe(false);
      // What came before the step stays.
      expect(h.data.get("src/b.ts")).toBe("b1");
    });

    it("goes back across turns to the state right after an earlier step", async () => {
      const h = host({ "src/a.ts": "v4", "src/b.ts": "b1", "src/c.ts": "c1" });
      await rewindToStep(h, conv(), scopeOf("r2:w1"));
      expect([h.data.get("src/a.ts"), h.data.has("src/c.ts"), h.data.get("src/b.ts")]).toEqual(["v2", false, "b1"]);
    });

    it("leaves alone a file changed since the chat left it, and names it", async () => {
      const h = host({ "src/a.ts": "v4 and a hand edit", "src/c.ts": "c1" });
      const res = await rewindToStep(h, conv(), scopeOf("r3:w1"));
      expect(res.changed).toEqual(["src/c.ts"]);
      expect(res.conflicts.map((c) => [c.path, c.reason])).toEqual([["src/a.ts", "modified_since_run"]]);
      expect(h.data.get("src/a.ts")).toBe("v4 and a hand edit");
    });

    it("undoes the rewind only while a file is still as the rewind left it", async () => {
      const h = host({ "src/a.ts": "v4", "src/c.ts": "c1" });
      const scope = scopeOf("r3:w1");
      const done = await rewindToStep(h, conv(), scope);
      const undo = await undoRewindToStep(h, conv(), scope, done.changed);
      expect(undo.changed).toEqual(["src/a.ts", "src/c.ts"]);
      expect([h.data.get("src/a.ts"), h.data.get("src/c.ts")]).toEqual(["v4", "c1"]);

      await rewindToStep(h, conv(), scope);
      h.data.set("src/a.ts", "v3 edited after");
      const late = await undoRewindToStep(h, conv(), scope, ["src/a.ts"]);
      expect(late.changed).toEqual([]);
      expect(late.skipped).toEqual([{ path: "src/a.ts", reason: "It was changed since, so it is left as it is." }]);
      expect(h.data.get("src/a.ts")).toBe("v3 edited after");
    });
  });
});

describe("Replay · world", () => {
  const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });

  /** A store this view may read; any write fails the test. */
  function store(data: Record<string, unknown> = {}) {
    const gets: string[] = [];
    return {
      gets,
      get: async <T,>(k: string) => { gets.push(k); return data[k] as T | undefined; },
      set: async () => { throw new Error("the world view wrote to the store"); },
    };
  }

  // Turn 1 makes b.ts; turn 2 rewrites a.ts (v1 → v2) and sends a mail; turn 3 rewrites a.ts twice (v2 → v3 → v4) and makes c.ts.
  const runs: Record<string, Run> = {
    r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), write("w1", "src/b.ts")]),
    r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
    r3: run("r3", [write("w1", "src/a.ts"), tool("rd", "editor.read.v1", { title: "Read a.ts", risk: "read" }), write("w2", "src/a.ts"), write("w3", "src/c.ts")]),
  };
  const conv = (): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
      { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
      { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/a.ts", "v3", "v4", 22), snap("src/c.ts", undefined, "c1", 23)] },
    ],
  });

  describe("Replay: the world at a step", () => {
    it("lists the chat's tool steps in order, with the files each changed and what was done outside Mini", () => {
      const steps = worldSteps(conv(), runs);
      expect(steps.map((s) => [s.id, s.turn, s.files, s.outside])).toEqual([
        ["r1:w1", 1, ["src/b.ts"], false],
        ["r2:w1", 2, ["src/a.ts"], false],
        ["r2:s1", 2, [], true],
        ["r3:w1", 3, ["src/a.ts"], false],
        ["r3:rd", 3, [], false],
        ["r3:w2", 3, ["src/a.ts"], false],
        ["r3:w3", 3, ["src/c.ts"], false],
      ]);
    });

    it("shows each file as it was after a turn, with the change since and the steps up to there", async () => {
      const w = await worldAt(store(), conv(), runs, { turn: 1 });
      expect(w).toMatchObject({ turn: 1, total: 3, laterInTurn: [] });
      expect(w.step).toBeUndefined();
      expect(w.steps.map((s) => s.id)).toEqual(["r1:w1"]);
      expect(w.files.map((f) => [f.label, f.state, f.then, f.now, f.summary])).toEqual([
        ["src/a.ts", "changed", "v1", "v4", "Changed later: 1 line added, 1 line removed"],
        ["src/c.ts", "made_later", undefined, "c1", "Not made yet; made later"],
        ["src/b.ts", "same", "b1", "b1", "Changed here, and the same as now"],
      ]);
      const a = w.files[0]!;
      expect(a.laterChanges).toBe(3);
      expect(a.diff!.unified).toContain("-v1");
      expect(a.diff!.unified).toContain("+v4");
      expect(w.files[1]!.diff).toMatchObject({ isNew: true, additions: 1, deletions: 0 });

      const now = await worldAt(store(), conv(), runs, { turn: 3 });
      expect(now.files.every((f) => f.state === "same" && !f.diff && !f.laterChanges)).toBe(true);
      expect(now.steps).toHaveLength(7);
    });

    it("shows the world right after one step of a turn, with the turn's later steps to move along", async () => {
      const w = await worldAt(store(), conv(), runs, { turn: 3, step: "r3:w1" });
      expect(w.step?.id).toBe("r3:w1");
      expect(w.steps.map((s) => s.id)).toEqual(["r1:w1", "r2:w1", "r2:s1", "r3:w1"]);
      expect(w.laterInTurn.map((s) => s.id)).toEqual(["r3:rd", "r3:w2", "r3:w3"]);
      const a = w.files.find((f) => f.label === "src/a.ts")!;
      expect([a.then, a.now, a.changedHere, a.laterChanges]).toEqual(["v3", "v4", true, 1]);
      expect(a.summary).toBe("Changed here, and again later: 1 line added, 1 line removed");
      expect(w.files.find((f) => f.label === "src/c.ts")!.state).toBe("made_later");
      // A step of another turn is not a cut in this one: the end of the turn is shown.
      const other = await worldAt(store(), conv(), runs, { turn: 3, step: "r2:w1" });
      expect(other.step).toBeUndefined();
      expect(other.files.every((f) => f.state === "same")).toBe(true);
    });

    it("reads full copies kept out of band, through a cache, and only ever reads", async () => {
      const c = conv();
      c.checkpoints![1]!.files = [snap("src/a.ts", undefined, undefined, 10, { existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after" })];
      c.checkpoints![2]!.files = [snap("src/a.ts", undefined, undefined, 20, { existed: true, contentRef: "snap:r3:1:before", afterRef: "snap:r3:1:after" })];
      const s = store({ "snap:r2:1:before": "old\n", "snap:r2:1:after": "new\n", "snap:r3:1:before": "new\n", "snap:r3:1:after": "newer\n" });
      const cache: WorldCache = new Map();
      const w = await worldAt(s, c, runs, { turn: 2 }, { cache });
      const a = w.files.find((f) => f.label === "src/a.ts")!;
      expect([a.then, a.now, a.state]).toEqual(["new\n", "newer\n", "changed"]);
      const first = s.gets.length;
      await worldAt(s, c, runs, { turn: 2 }, { cache });
      expect(s.gets.length).toBe(first);
      const before = await worldAt(s, c, runs, { turn: 1 }, { cache });
      expect(before.files.find((f) => f.label === "src/a.ts")!.then).toBe("old\n");
    });

    it("says so when no copy was kept, and follows a file the chat removed", async () => {
      const c = conv();
      // Only a shortened legacy copy from before turn 2, and turn 3 deletes c.ts again after making it.
      c.checkpoints![1]!.files = [snap("src/a.ts", "v1…[9,000 more characters]", undefined, 10, { afterSha256: "x" })];
      c.checkpoints![2]!.files = [snap("src/c.ts", undefined, "c1", 23), snap("src/c.ts", "c1", undefined, 24, { action: "editor.delete.v1" })];
      const r = { ...runs, r3: run("r3", [write("w3", "src/c.ts"), tool("d", "editor.delete.v1", { title: "Delete c.ts", risk: "destructive", input: { path: "src/c.ts" } })]) };
      const w = await worldAt(store(), c, r, { turn: 1 });
      expect(w.files.find((f) => f.label === "src/a.ts")).toMatchObject({ state: "unknown", summary: "No copy of it from then or now was kept" });
      expect(w.files.find((f) => f.label === "src/c.ts")).toMatchObject({ state: "absent", summary: "Not there then, and not there now" });
      const made = await worldAt(store(), c, r, { turn: 3, step: "r3:w3" });
      expect(made.files.find((f) => f.label === "src/c.ts")).toMatchObject({ state: "removed_later", then: "c1", summary: "Removed later" });
      const gone = await worldAt(store(), c, r, { turn: 3 });
      expect(gone.files.find((f) => f.label === "src/c.ts")!.summary).toBe("Removed here");
    });
  });

  describe("Replay: read the file now", () => {
    /** A host whose Editor holds `files`; any action that is not a read is recorded and fails the test. */
    function host(files: Record<string, string>, opts: { catalog?: string[] } = {}) {
      const calls: [string, unknown, string | undefined][] = [];
      const st = store();
      return {
        calls,
        store: st,
        listTools: async () => (opts.catalog ?? ["editor.read.v1", "editor.write.v1"]).map((id) => ({ id }) as never),
        invoke: async (action: string, input: any, _task: string, mode?: string) => {
          calls.push([action, input, mode]);
          if (!/\.(read|get)\.v1$/.test(action)) throw new Error(`wrote with ${action}`);
          if (!input.path) return { status: "ok", output: { text: "" } } as never;
          return input.path in files ? { status: "ok", output: { content: files[input.path] } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
        },
      };
    }

    it("finds the newest kept change to a file", () => {
      expect(lastSnapshot(conv(), "src/a.ts")?.afterContent).toBe("v4");
      expect(lastSnapshot(conv(), "src/nope.ts")).toBeUndefined();
    });

    it("says the disk matches when it holds what the runs left, reading in Read mode only", async () => {
      const h = host({ "src/a.ts": "v4" });
      const r = await readOnDisk(h, conv(), "src/a.ts", { now: () => 7 });
      expect(r).toMatchObject({ label: "src/a.ts", state: "same", at: 7, text: "v4", summary: "On disk now: the same as the runs left it." });
      expect(r.diff).toBeUndefined();
      expect(h.calls).toEqual([["editor.read.v1", { path: "src/a.ts" }, "read"]]);
    });

    it("says plainly when the disk differs from how the runs left it, with the difference", async () => {
      const h = host({ "src/a.ts": "v4\nedited by hand" });
      const r = await readOnDisk(h, conv(), "src/a.ts");
      expect(r.state).toBe("changed");
      expect(r.summary).toBe("On disk now: changed since the runs left it: 2 lines added, 1 line removed.");
      expect(r.diff!.unified).toContain("+edited by hand");
      expect(h.calls.every(([a]) => a === "editor.read.v1")).toBe(true);
    });

    it("says when a file the runs left is gone, and when it can't read", async () => {
      expect((await readOnDisk(host({}), conv(), "src/c.ts")).summary).toBe("On disk now: not there. The runs left it in place, so it was removed outside this chat.");
      const none = await readOnDisk(host({ "src/c.ts": "c1" }, { catalog: ["editor.write.v1"] }), conv(), "src/c.ts");
      expect(none.state).toBe("unreadable");
      expect(none.summary).toBe("Mini could not read it now, so it can't say whether it changed.");
    });

    it("knows a file the runs removed: still gone is the same, there again is not", async () => {
      const c = conv();
      c.checkpoints![2]!.files.push(snap("src/c.ts", "c1", undefined, 30, { action: "editor.delete.v1" }));
      expect((await readOnDisk(host({}), c, "src/c.ts")).state).toBe("same");
      const back = await readOnDisk(host({ "src/c.ts": "c2" }), c, "src/c.ts");
      expect(back.state).toBe("back");
      expect(back.summary).toBe("On disk now: there again, though the runs removed it.");
    });

    it("compares with the kept hash when no copy is kept, and says when there is nothing to compare with", async () => {
      const c = conv();
      const last = c.checkpoints![2]!.files[1]!;
      delete last.afterContent;
      expect((await readOnDisk(host({ "src/a.ts": "v4" }), c, "src/a.ts")).state).toBe("unverified");
      last.afterSha256 = "0".repeat(64);
      expect((await readOnDisk(host({ "src/a.ts": "v4" }), c, "src/a.ts")).state).toBe("changed");
    });

    it("refuses every action that is not a read", async () => {
      const h = host({ "src/a.ts": "v4" });
      const ro = readOnly(h);
      await expect(ro.invoke("editor.write.v1", { path: "src/a.ts", content: "x" }, "t")).rejects.toThrow("Replay only reads");
      await expect(ro.invoke("notes.delete.v1", { id: "n" }, "t")).rejects.toThrow("Replay only reads");
      await ro.invoke("notes.get.v1", { id: "n" }, "t", "act" as never);
      expect(h.calls).toEqual([["notes.get.v1", { id: "n" }, "read"]]);
    });
  });
});
