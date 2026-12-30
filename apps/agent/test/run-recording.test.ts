// The file a run is saved as for a developer (core/run-recording.ts), what is taken out of it (core/redact-run.ts), and the
// deletion of a run's details (AgentStore.clearRunRecord).
import { describe, expect, it } from "vitest";
import { HOOK_LOG_KEY, type HookLogEntry } from "../src/core/hook-log";
import { HIDDEN, hiddenIn, redactRun } from "../src/core/redact-run";
import { readRecording, recordingOf } from "../src/core/run-recording";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { ActionInfo, ModelMessage, Run, Step } from "../src/core/types";

// The last four digits stay, as everywhere in Mini: a person knows their card by them.
const CARD = "5555 5555 5555 4444";
const NOTE: ActionInfo = { id: "notes.create.v1", title: "Create a note", appId: "dev.mini.notes", risk: "write_local", sideEffect: "local", inputSchema: { type: "object" } } as unknown as ActionInfo;
const step = (o: Partial<Step>): Step => ({ id: "s1", kind: "tool", title: "Create a note", status: "ok", startedAt: 2, endedAt: 3, ...o });
const model = (id: string, at: number): Step => step({ id, kind: "model", action: "claude-sonnet", title: "Model", startedAt: at, endedAt: at + 1, tokens: { inputTokens: 100, outputTokens: 10 } });
const run = (o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "Pay", prompt: "Write it down", status: "done", reason: "end_turn", startedAt: 1, endedAt: 9, mode: "ask", research: false, maxSteps: 25,
  steps: [model("m1", 1), step({ action: NOTE.id, toolUseId: "u1", input: { text: "a" }, output: { id: "n1" } }), model("m2", 4)],
  segments: [{ type: "step", stepId: "s1" }, { type: "text", text: "Written." }], tokens: { inputTokens: 200, outputTokens: 20 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});

describe("secrets in a run that leaves the Agent", () => {
  it("are taken out of fields, sentences, numbers and JSON kept as text", () => {
    const out = redactRun({
      password: "hunter2hunter2", card: { cardNumber: 5555555555554444 }, amount: 5555555555554444, note: `Paid with ${CARD}.`,
      header: "Authorization: Bearer abc.def.ghi", body: JSON.stringify({ apiKey: "k-123", page: "Lisbon" }), at: 1766600000000, count: 12, ok: true, none: null,
    });
    const text = JSON.stringify(out);
    for (const s of ["hunter2", "5555", "abc.def", "k-123"]) expect(text).not.toContain(s);
    expect(out).toMatchObject({ at: 1766600000000, count: 12, ok: true, none: null });
    expect(text).toContain("Lisbon");
    expect(hiddenIn(out)).toBe(6);
  });

  it("leaves ordinary words alone, and never changes what it is given", () => {
    const value = { title: "Dinner on 24 December", tokens: 1200, list: ["Phone Sam", "Order 48213"] };
    expect(redactRun(value)).toEqual(value);
    const secret = { password: "x" };
    redactRun(secret);
    expect(secret).toEqual({ password: "x" });
  });
});

describe("a run as a file", () => {
  it("holds the turns, their results and the actions used, from the chat", async () => {
    const history: ModelMessage[] = [
      { role: "user", content: "Write it down" },
      { role: "assistant", content: [{ type: "text", text: "One moment." }, { type: "tool_use", id: "u1", name: "notes__create__v1", input: { text: "a" } }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "u1", content: "{}" }] },
      { role: "assistant", content: "Written." },
    ];
    const rec = await recordingOf({ run: run(), history, actions: [NOTE, { ...NOTE, id: "notes.delete.v1" }], agent: "1.2.3" });
    expect(rec.turns).toEqual([
      { text: "One moment.", uses: [{ id: "u1", name: "notes__create__v1", input: { text: "a" }, action: NOTE.id, result: { status: "ok", output: { id: "n1" } } }], usage: { inputTokens: 100, outputTokens: 10 }, ms: 1 },
      { text: "Written.", uses: [], usage: { inputTokens: 100, outputTokens: 10 }, ms: 1 },
    ]);
    expect(rec.actions.map((a) => a.id)).toEqual([NOTE.id]);
    expect([rec.agent, rec.gaps, rec.hidden]).toEqual(["1.2.3", [], 0]);
    expect(readRecording(JSON.parse(JSON.stringify(rec)))).toHaveProperty("recording");
  });

  it("is made from the run alone when the chat no longer has it, and says what it lacks", async () => {
    const gone = run({ steps: [model("m1", 1), step({ action: NOTE.id, toolUseId: "u1", input: { _truncated: true, preview: "a" }, output: { _truncated: true, preview: "{" }, subRunId: "r2" }), model("m2", 4)] });
    const rec = await recordingOf({ run: gone, actions: [NOTE], helper: async () => undefined });
    expect(rec.turns.map((t) => [t.text, t.uses.length])).toEqual([["", 1], ["Written.", 0]]);
    expect(rec.gaps).toEqual(["Some long inputs were kept only in part.", "Some long results were kept only in part.", "A helper's own record is no longer kept."]);
  });

  it("reads the whole of a long result where it is kept apart", async () => {
    const long = run({ steps: [model("m1", 1), step({ action: NOTE.id, toolUseId: "u1", input: {}, output: { _truncated: true, preview: "{" }, outputRef: "out:r1:s1" }), model("m2", 4)] });
    const rec = await recordingOf({ run: long, actions: [NOTE], output: async (ref) => (ref === "out:r1:s1" ? '{"rows":[1,2]}' : undefined) });
    expect(rec.turns[0]?.uses[0]?.result?.output).toEqual({ rows: [1, 2] });
    expect(rec.gaps).toEqual([]);
  });

  it("has no password or card number in it, and counts what it hid", async () => {
    const secret = run({ prompt: `Pay with ${CARD}`, title: `Pay ${CARD}`, steps: [model("m1", 1), step({ action: NOTE.id, toolUseId: "u1", input: { password: "hunter2hunter2" }, error: `Refused ${CARD}`, status: "error" }), model("m2", 4)], segments: [{ type: "step", stepId: "s1" }, { type: "text", text: `Used ${CARD}.` }] });
    const rec = await recordingOf({ run: secret, actions: [NOTE] });
    const text = JSON.stringify(rec);
    expect(text).not.toMatch(/5555|hunter2/);
    expect(text).toContain(HIDDEN);
    expect(rec.hidden).toBeGreaterThanOrEqual(5);
    expect(rec.gaps).toContain("Passwords, card numbers and the like were taken out.");
  });

  it("says in words why a file is not one", () => {
    for (const [value, words] of [[null, "not a run"], [{ kind: "other" }, "not a run"], [{ kind: "mini.agent-run", version: 9 }, "version 9"], [{ kind: "mini.agent-run", version: 1 }, "damaged"]] as const) {
      const r = readRecording(value);
      expect("error" in r && r.error).toContain(words);
    }
  });
});

describe("deleting a run's details", () => {
  const seeded = async () => {
    const kv = new MemoryKv(), store = new AgentStore(kv);
    const helper = run({ id: "r2", parentRunId: "r1", steps: [step({ id: "h1", outputRef: "out:r2:h1" })] });
    await store.saveRun(run({ steps: [model("m1", 1), step({ outputRef: "out:r1:s1", input: { text: "private" }, subRunId: "r2" })], childJobs: [{ id: "j1", parentRunId: "r1", runId: "r2", state: "done", startedAt: 1, delivered: true, resultRef: "child-result:j1" }], cost: { usd: 0.4, unpriced: false }, segments: [{ type: "text", text: "Looking at the private file." }, { type: "step", stepId: "s1" }, { type: "text", text: "Written." }] }));
    await store.saveRun(helper);
    for (const k of ["out:r1:s1", "out:r2:h1", "out:r3:x", "child-result:j1"]) await kv.set(k, { text: "private" });
    const entry = (id: string, runId: string): HookLogEntry => ({ id, at: 1, hook: "h", source: "own", event: "PreToolUse", outcome: "asked", runId, conversationId: "c1" } as unknown as HookLogEntry);
    await kv.set(HOOK_LOG_KEY, [entry("a", "r1"), entry("b", "r2"), entry("c", "r3")]);
    return { kv, store };
  };

  it("takes what it read, wrote and sent, its helpers' too, and keeps the answer, the time and the cost", async () => {
    const { kv, store } = await seeded();
    const next = await store.clearRunRecord("r1", 50);
    expect(next).toMatchObject({ steps: [], segments: [{ type: "text", text: "Written." }], cleared: 50, cost: { usd: 0.4 }, startedAt: 1, endedAt: 9 });
    expect((await store.getRun("r2"))?.steps).toEqual([]);
    expect([await kv.get("out:r1:s1"), await kv.get("out:r2:h1"), await kv.get("child-result:j1")]).toEqual([undefined, undefined, undefined]);
    expect(await kv.get("out:r3:x")).toBeDefined();
    expect(JSON.stringify([await store.getRun("r1"), await store.getRun("r2")])).not.toContain("private");
    expect((await kv.get<HookLogEntry[]>(HOOK_LOG_KEY))?.map((e) => e.runId)).toEqual(["r3"]);
  });

  it("leaves a run that is still going alone", async () => {
    const { store } = await seeded();
    await store.saveRun(run({ id: "r9", status: "running", endedAt: undefined }));
    expect(await store.clearRunRecord("r9")).toBeUndefined();
    expect((await store.getRun("r9"))?.steps.length).toBe(3);
    expect(await store.clearRunRecord("nope")).toBeUndefined();
  });
});
