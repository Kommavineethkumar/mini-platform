// Replay (labs): the app's own way back from a step (core/undo-hint.ts, core/replay-inverse.ts). The hint is read with
// the contract's limits, only the same app's own action is offered, the check only reads, and a run is one invoke.
import { describe, expect, it } from "vitest";
import { runInverse, stepInverseScope } from "../src/core/replay-inverse";
import { worldSteps } from "../src/core/replay-world";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";
import { sameAppHint, undoHintOf, UNDO_INPUT_MAX } from "../src/core/undo-hint";

const ACTIONS = [
  { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
  { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
  { id: "notes.revisions.restore.v1", appId: "dev.mini.other", appName: "Other", title: "Put back a version", sideEffect: "local" },
] as never[];

const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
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
