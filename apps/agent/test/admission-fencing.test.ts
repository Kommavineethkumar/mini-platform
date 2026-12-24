// Admission fencing for bot runs: dead-letter retry attempts and trigger idempotency keys are claimed atomically, fenced
// to their run under the bot's claim, recovered only by explicit and safe steps, and never written without compare-and-swap.
// Approval requests are written on the bot's claim before a run waits on them.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { findInterruptedRuns, OWNER_TIMEOUT_MS, resumeRun } from "../src/core/resume";
import { createWorkerPlatform } from "../src/platform/worker";
import {
  ADMISSION_GRACE_MS,
  admitDeadLetterRetry,
  admitTriggerIdempotency,
  checkTriggerIdempotency,
  claimDeadLetterRetry,
  claimTriggerIdempotency,
  discardDeadLetter,
  ensureDeadLetter,
  fenceDeadLetter,
  listDeadLetters,
  listPendingTriggerIdempotency,
  MAX_DEAD_LETTER_FENCES,
  MAX_DEAD_LETTERS,
  queueTriggerIdempotency,
  reconcileDeadLetterRetry,
  recordDeadLetter,
  recordTriggerIdempotency,
  recoverTriggerIdempotency,
  releaseDeadLetterRetry,
  releaseTriggerIdempotency,
  settleRetryingDeadLetter,
  updateDeadLetterStatus,
  withoutConversationDeadLetters,
} from "../src/core/bot-engine";
import { AgentStore, K, MemoryKv, updateKvAtomic, type BotClaim } from "../src/core/store";
import { queueScheduledRun, scheduledAdmission, scheduledRuns } from "../src/core/schedule-queue";
import type { AgentPlatform, DeadLetterEntry, KvStore, WaitResult } from "../src/core/types";
import worker from "../src/worker";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

/** A pause one test opens and closes; `reached` resolves once the paused writer is waiting at it. */
function gate() {
  let open!: () => void;
  let arrived!: () => void;
  const opened = new Promise<void>((r) => { open = r; });
  const reached = new Promise<void>((r) => { arrived = r; });
  return { open, reached, wait: () => { arrived(); return opened; } };
}

/** A second process's view of the same storage: `beforeSwap` may pause its compare-and-swap before it goes through. */
function view(kv: MemoryKv, beforeSwap: (key: string) => Promise<void> | void): KvStore {
  return {
    get: (key) => kv.get(key),
    set: (key, value) => kv.set(key, value),
    delete: (key) => kv.delete(key),
    compareExchange: async (key, expected, next) => { await beforeSwap(key); return kv.compareExchange(key, expected, next); },
  };
}

/** A host with no compare-and-swap at all. */
const plainKv = (kv: MemoryKv): KvStore => ({ get: (k) => kv.get(k), set: (k, v) => kv.set(k, v), delete: (k) => kv.delete(k) });

async function pendingLetter(kv: KvStore): Promise<DeadLetterEntry> {
  let n = 0;
  return recordDeadLetter(kv, { conversationId: "bot", source: "trigger:t1", prompt: "do it", error: "down", failedAt: 1, attempts: 1 }, (p) => `${p}_${++n}`);
}

const botChat = (p: FakePlatform) => new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });

describe("dead-letter retry attempts", () => {
  it("of two retries started at once, exactly one claims the entry; the other is refused and runs nothing", async () => {
    const kv = new MemoryKv();
    const entry = await pendingLetter(kv);
    // Both read `pending`, then race to swap: the second swap sees a changed value, re-reads, and is refused.
    const g = gate();
    let paused = false;
    const slow = view(kv, async (key) => { if (key === K.botDlq && !paused) { paused = true; await g.wait(); } });
    const first = claimDeadLetterRetry(slow, entry.id, 10);
    await g.reached;
    const second = await claimDeadLetterRetry(kv, entry.id, 11);
    g.open();
    const a = await first;
    expect(second.ok).toBe(true);
    expect(a).toMatchObject({ ok: false, reason: "retrying" });
    const [stored] = await listDeadLetters(kv);
    expect(stored).toMatchObject({ status: "retrying", retryAttempt: { id: second.ok ? second.attemptId : "" } });
  });

  it("a discard never erases an admitted retry's evidence, and a retry not yet started never runs after a discard", async () => {
    const kv = new MemoryKv();
    const entry = await pendingLetter(kv);
    const started = await claimDeadLetterRetry(kv, entry.id, 10);
    const late = await claimDeadLetterRetry(kv, entry.id, 10);
    expect(late).toMatchObject({ ok: false, reason: "retrying" });
    if (!started.ok) throw new Error("claim failed");
    await admitDeadLetterRetry(kv, entry.id, started.attemptId, "run_1");
    // Admitted to a run: the discard is refused and the attempt (which run may have done the work) is kept.
    await expect(discardDeadLetter(kv, entry.id)).rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_admitted", runId: "run_1" } });
    expect((await listDeadLetters(kv))[0]).toMatchObject({ status: "retrying", retryAttempt: { id: started.attemptId, runId: "run_1" } });
    // The in-flight retry ends well and settles its own entry.
    expect(await settleRetryingDeadLetter(kv, entry.id, { status: "resolved", attempts: 2 }, started.attemptId)).toMatchObject({ status: "resolved" });
    // A second entry: discarded between its claim and its admission. The run must not start.
    const other = await pendingLetter(kv);
    const claim = await claimDeadLetterRetry(kv, other.id, 20);
    if (!claim.ok) throw new Error("claim failed");
    await discardDeadLetter(kv, other.id);
    await expect(admitDeadLetterRetry(kv, other.id, claim.attemptId, "run_2")).rejects.toMatchObject({ code: "admission_revoked" });
  });

  it("only the owning attempt settles or releases; a stale attempt's result is ignored", async () => {
    const kv = new MemoryKv();
    const entry = await pendingLetter(kv);
    const one = await claimDeadLetterRetry(kv, entry.id, 10);
    if (!one.ok) throw new Error("claim failed");
    // The bot was busy: given back untouched, attempts unchanged.
    expect(await releaseDeadLetterRetry(kv, entry.id, one.attemptId)).toMatchObject({ status: "pending", attempts: 1 });
    expect((await listDeadLetters(kv))[0].retryAttempt).toBeUndefined();
    const two = await claimDeadLetterRetry(kv, entry.id, 11);
    if (!two.ok) throw new Error("claim failed");
    expect(await settleRetryingDeadLetter(kv, entry.id, { status: "resolved" }, one.attemptId)).toMatchObject({ status: "retrying" });
    expect(await releaseDeadLetterRetry(kv, entry.id, one.attemptId)).toBeUndefined();
    expect(await settleRetryingDeadLetter(kv, entry.id, { status: "pending", attempts: 2, error: "stopped" }, two.attemptId)).toMatchObject({ status: "pending", attempts: 2 });
  });

  it("an unknown outcome keeps the entry retrying for a person; a stuck retry is recovered only safely", async () => {
    const kv = new MemoryKv();
    const entry = await pendingLetter(kv);
    const a = await claimDeadLetterRetry(kv, entry.id, 1000);
    if (!a.ok) throw new Error("claim failed");
    // Not yet admitted, inside the grace window: left alone (its holder may be about to start).
    expect(await reconcileDeadLetterRetry(kv, entry.id, 1001)).toEqual({ status: "held" });
    // A bot claim admitted for this attempt holds the bot: left alone whatever its age.
    const claim: BotClaim = { id: "run_9", at: 1, admission: { deadLetterRetry: { deadLetterId: entry.id, attemptId: a.attemptId } } };
    await kv.set(K.lock("bot"), claim);
    expect(await reconcileDeadLetterRetry(kv, entry.id, 1000 + ADMISSION_GRACE_MS)).toEqual({ status: "held" });
    // The holder vanished before admission (the claim is gone): back to pending. Its late admission is refused.
    await kv.delete(K.lock("bot"));
    expect(await reconcileDeadLetterRetry(kv, entry.id, 1000 + ADMISSION_GRACE_MS)).toMatchObject({ status: "released", entry: { status: "pending" } });
    await expect(admitDeadLetterRetry(kv, entry.id, a.attemptId, "run_9")).rejects.toMatchObject({ code: "admission_revoked" });

    // Admitted to a run whose outcome is unknown.
    const b = await claimDeadLetterRetry(kv, entry.id, 2000);
    if (!b.ok) throw new Error("claim failed");
    await admitDeadLetterRetry(kv, entry.id, b.attemptId, "run_b");
    expect(await settleRetryingDeadLetter(kv, entry.id, { outcomeUnknown: { at: 2100, runId: "run_b", error: "unknown" } }, b.attemptId)).toMatchObject({ status: "retrying", outcomeUnknown: { runId: "run_b" } });
    // Never retried by itself while unknown.
    expect(await claimDeadLetterRetry(kv, entry.id, 2200)).toMatchObject({ ok: false, reason: "retrying" });
    // Its run still holds the bot: held.
    await kv.set(K.lock("bot"), { id: "recover_1", at: 1, recovering: { id: "run_b", at: 1 } });
    expect(await reconcileDeadLetterRetry(kv, entry.id, 3000, { decision: "pending" })).toEqual({ status: "held" });
    await kv.delete(K.lock("bot"));
    // Without a decision it stays unknown; the person's decision settles it.
    expect(await reconcileDeadLetterRetry(kv, entry.id, 3000)).toMatchObject({ status: "unknown" });
    expect(await reconcileDeadLetterRetry(kv, entry.id, 3001, { decision: "resolved" })).toMatchObject({ status: "decided", entry: { status: "resolved", lastRunId: "run_b" } });
    expect((await listDeadLetters(kv))[0]).not.toHaveProperty("retryAttempt");
  });

  it("rejects a decision from a pane that reviewed a different retry of the same row", async () => {
    const kv = new MemoryKv();
    const entry = await pendingLetter(kv);
    const a = await claimDeadLetterRetry(kv, entry.id, 1000);
    if (!a.ok) throw new Error("claim failed");
    await admitDeadLetterRetry(kv, entry.id, a.attemptId, "run_a");
    await settleRetryingDeadLetter(kv, entry.id, { outcomeUnknown: { at: 2000, runId: "run_a", error: "unknown" } }, a.attemptId);
    const paneOne = { attemptId: a.attemptId, runId: "run_a", unknownAt: 2000 };
    expect(await reconcileDeadLetterRetry(kv, entry.id, 3000, { decision: "pending", reviewed: paneOne })).toMatchObject({ status: "decided" });
    const b = await claimDeadLetterRetry(kv, entry.id, 4000);
    if (!b.ok) throw new Error("claim failed");
    await admitDeadLetterRetry(kv, entry.id, b.attemptId, "run_b");
    await settleRetryingDeadLetter(kv, entry.id, { outcomeUnknown: { at: 5000, runId: "run_b", error: "unknown" } }, b.attemptId);
    expect(await reconcileDeadLetterRetry(kv, entry.id, 6000, { decision: "resolved", reviewed: paneOne })).toEqual({ status: "changed" });
    expect((await listDeadLetters(kv))[0]).toMatchObject({ status: "retrying", retryAttempt: { id: b.attemptId, runId: "run_b" } });
    const paneTwo = { attemptId: b.attemptId, runId: "run_b", unknownAt: 5000 };
    expect(await reconcileDeadLetterRetry(kv, entry.id, 7000, { decision: "resolved", reviewed: paneTwo })).toMatchObject({
      status: "decided", entry: { status: "resolved", lastRunId: "run_b" },
    });
  });
});

describe("trigger idempotency admission", () => {
  it("a key revoked by recovery before its run starts can never start that run; a repeat of the event may claim it again", async () => {
    const kv = new MemoryKv();
    expect(await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a", source: "webhook", triggerId: "t1" })).toEqual({ claimed: true });
    expect(await listPendingTriggerIdempotency(kv, "bot", 1001)).toMatchObject([{ key: "evt", fireId: "fire_a", source: "webhook", triggerId: "t1" }]);
    // Inside the grace window: left alone.
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1001)).toEqual({ status: "held", reason: "grace" });
    // A bot claim admitted for this firing: its admission is in progress.
    await kv.set(K.lock("bot"), { id: "run_a", at: 1, admission: { idempotency: { key: "evt", fireId: "fire_a" } } });
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1000 + ADMISSION_GRACE_MS)).toEqual({ status: "held", reason: "admission_in_progress" });
    await kv.delete(K.lock("bot"));
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1000 + ADMISSION_GRACE_MS)).toEqual({ status: "released" });
    // The orphan's firing comes back to life: its admission is refused, so it runs nothing.
    await expect(admitTriggerIdempotency(kv, "bot", "evt", "fire_a", "run_a", 1000 + ADMISSION_GRACE_MS)).rejects.toMatchObject({ code: "admission_revoked" });
    // A repeat claims the key and starts its run; the stale firing can neither release nor settle it.
    expect(await claimTriggerIdempotency(kv, "bot", "evt", 2e6, { fireId: "fire_b" })).toEqual({ claimed: true });
    await releaseTriggerIdempotency(kv, "bot", "evt", 2e6, "fire_a");
    await admitTriggerIdempotency(kv, "bot", "evt", "fire_b", "run_b", 2e6);
    await recordTriggerIdempotency(kv, "bot", "evt", 2e6, { fired: true, conversationId: "bot", runId: "stale" }, { fireId: "fire_a" });
    expect(await checkTriggerIdempotency(kv, "bot", "evt", 2e6)).toEqual({ duplicate: true });
    // An admitted key is never released as if unused.
    await releaseTriggerIdempotency(kv, "bot", "evt", 2e6, "fire_b");
    expect(await checkTriggerIdempotency(kv, "bot", "evt", 2e6)).toEqual({ duplicate: true });
  });

  it("an admitted key whose run's claim is gone without a result is unknown until a person decides", async () => {
    const kv = new MemoryKv();
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    await admitTriggerIdempotency(kv, "bot", "evt", "fire_a", "run_a", 1000);
    await kv.set(K.lock("bot"), { id: "run_a", at: 1000 });
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1e9, { decision: "rerun" })).toEqual({ status: "held", reason: "run_holds_bot" });
    await kv.delete(K.lock("bot"));
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1e9)).toEqual({ status: "unknown", runId: "run_a" });
    expect(await listPendingTriggerIdempotency(kv, "bot", 1e9)).toMatchObject([{ key: "evt", runId: "run_a", unknownSince: 1e9 }]);
    // Still a duplicate while unknown: the event never runs twice by itself.
    expect(await claimTriggerIdempotency(kv, "bot", "evt", 1e9 + 1, { fireId: "fire_x" })).toEqual({ claimed: false });
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", 1e9 + 2, { decision: "ran" })).toEqual({ status: "decided", decision: "ran" });
    expect(await checkTriggerIdempotency(kv, "bot", "evt", 1e9 + 3)).toEqual({ duplicate: true, result: { fired: true, conversationId: "bot", runId: "run_a", reason: "recovered" } });
    // The other decision gives the key back.
    await claimTriggerIdempotency(kv, "bot", "evt2", 1000, { fireId: "fire_c" });
    await admitTriggerIdempotency(kv, "bot", "evt2", "fire_c", "run_c", 1000);
    expect(await recoverTriggerIdempotency(kv, "bot", "evt2", 1e9, { decision: "rerun" })).toEqual({ status: "decided", decision: "rerun" });
    expect(await claimTriggerIdempotency(kv, "bot", "evt2", 1e9 + 1, { fireId: "fire_d" })).toEqual({ claimed: true });
  });
});

describe("safety records need atomic storage", () => {
  it("refuses idempotency, dead-letter and rate writes on a host without compare-and-swap, writing nothing", async () => {
    const mem = new MemoryKv();
    const kv = plainKv(mem);
    await expect(claimTriggerIdempotency(kv, "bot", "evt", 1)).rejects.toMatchObject({ code: "atomic_unavailable" });
    await expect(recordDeadLetter(kv, { conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1 })).rejects.toMatchObject({ code: "atomic_unavailable" });
    expect(await mem.get(K.botIdem("bot"))).toBeUndefined();
    expect(await mem.get(K.botDlq)).toBeUndefined();
    // A host whose compare-and-swap reports `not_found` (no such operation) is refused too, not given a plain write.
    const noOp: KvStore = { ...plainKv(mem), compareExchange: async () => { throw Object.assign(new Error("no op"), { code: "not_found" }); } };
    await expect(updateKvAtomic(noOp, "x", () => 1)).rejects.toMatchObject({ code: "atomic_unavailable" });
    expect(await mem.get("x")).toBeUndefined();
    await mem.set(K.botDlq, [{ id: "dlq_1", conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1, status: "pending" }]);
    await expect(claimDeadLetterRetry(kv, "dlq_1", 1)).rejects.toMatchObject({ code: "atomic_unavailable" });
    expect((await mem.get<DeadLetterEntry[]>(K.botDlq))![0].status).toBe("pending");
  });
});

describe("admission under the bot claim", () => {
  it("a revoked admission stops the turn before anything runs and gives the claim back", async () => {
    const p = new FakePlatform({ script: [[text("should not run"), done()]] });
    await botChat(p);
    let seen: BotClaim | undefined;
    const admit = async (runId: string) => {
      seen = await p.store.get<BotClaim>(K.lock("bot"));
      expect(seen?.id).toBe(runId);
      throw Object.assign(new Error("revoked"), { code: "admission_revoked" });
    };
    await expect(runTurn(p, { conversationId: "bot", text: "go", options: { ...opts(), admission: { record: { idempotency: { key: "evt", fireId: "fire_a" } }, admit } } })).rejects.toMatchObject({ code: "admission_revoked" });
    // The admission was on the claim from the start, so a recovery could tell which firing held the bot.
    expect(seen).toMatchObject({ admission: { idempotency: { key: "evt", fireId: "fire_a" } } });
    expect(p.requests).toHaveLength(0);
    expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  });
});

describe("approval requests are on the claim before the run waits", () => {
  function approvalHost() {
    const p = new FakePlatform({
      actions: [action("notes.delete.v1", "destructive")],
      script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("after"), done()]],
    });
    p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
    let waiting!: () => void;
    const waitStarted = new Promise<void>((r) => { waiting = r; });
    let waits = 0;
    p.waitRequest = async (_id: string, signal?: AbortSignal): Promise<WaitResult> => {
      waits++;
      waiting();
      await new Promise<void>((r) => (signal?.aborted ? r() : signal?.addEventListener("abort", () => r(), { once: true })));
      return { status: "pending" };
    };
    return { p, waitStarted, waits: () => waits };
  }

  it("a holder that dies while waiting already names the request on its claim, so recovery fails closed on it", async () => {
    const h = approvalHost();
    await botChat(h.p);
    const ac = new AbortController();
    const turn = runTurn(h.p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    await h.waitStarted;
    // The "crash" point: the run is inside its wait. Its claim is all a recovery would find.
    const held = await h.p.store.get<BotClaim>(K.lock("bot"));
    expect(held).toMatchObject({ unresolvedRequests: ["req_1"] });
    expect(held!.sealed).toBeUndefined();
    await expect(new AgentStore(h.p.store).recoverBotLock("bot", held, { holderStopped: true })).rejects.toMatchObject({ code: "conflict", detail: { reason: "unresolved_requests", openRequests: ["req_1"] } });
    ac.abort();
    await turn;
  });

  it("a request whose id cannot be written on the claim is never waited on; its placeholder stays, so recovery fails closed", async () => {
    const h = approvalHost();
    await botChat(h.p);
    const swap = h.p.store.compareExchange.bind(h.p.store);
    h.p.store.compareExchange = async (key, expected, next) => {
      if (key === K.lock("bot") && (next as BotClaim | undefined)?.unresolvedRequests?.includes("req_1")) return false;
      return swap(key, expected, next);
    };
    const out = await runTurn(h.p, { conversationId: "bot", text: "delete it", options: opts() });
    expect(h.waits()).toBe(0);
    expect(out.botOutcomeUnknown).toBe(true);
    expect(out.botAcknowledged).toBe(false);
    // Held unsealed: nothing proves the pending request will not still be approved and run. The request's id never
    // reached the claim, but the placeholder written before the invocation did: recovery cannot miss it.
    const held = await h.p.store.get<BotClaim>(K.lock("bot"));
    expect(held?.id).toBe(out.run.id);
    expect(held?.sealed).toBeUndefined();
    expect(held?.unresolvedRequests).toEqual([expect.stringMatching(/^unnamed:notes\.delete\.v1:/)]);
    await expect(new AgentStore(h.p.store).recoverBotLock("bot", held, { holderStopped: true })).rejects.toMatchObject({ code: "conflict", detail: { reason: "unresolved_requests", openRequests: held!.unresolvedRequests } });
    expect(await new AgentStore(h.p.store).recoverBotLock("bot", held, { holderStopped: true, resolvedRequests: held!.unresolvedRequests })).toBe(true);
  });

  it("a holder that dies after the host left a request pending but before its id was written still leaves the placeholder", async () => {
    const h = approvalHost();
    await botChat(h.p);
    const g = gate();
    const swap = h.p.store.compareExchange.bind(h.p.store);
    h.p.store.compareExchange = async (key, expected, next) => {
      // The "crash" point: the write that would name req_1 never completes.
      if (key === K.lock("bot") && (next as BotClaim | undefined)?.unresolvedRequests?.includes("req_1")) await g.wait();
      return swap(key, expected, next);
    };
    const ac = new AbortController();
    const turn = runTurn(h.p, { conversationId: "bot", text: "delete it", signal: ac.signal, options: opts() });
    await g.reached;
    const held = await h.p.store.get<BotClaim>(K.lock("bot"));
    expect(held?.unresolvedRequests).toEqual([expect.stringMatching(/^unnamed:notes\.delete\.v1:/)]);
    await expect(new AgentStore(h.p.store).recoverBotLock("bot", held, { holderStopped: true })).rejects.toMatchObject({ detail: { reason: "unresolved_requests" } });
    ac.abort();
    g.open();
    await turn;
  });

  it("an action whose placeholder cannot be written on the claim is not invoked at all", async () => {
    const h = approvalHost();
    await botChat(h.p);
    let invoked = 0;
    const pending = h.p.invokeImpl!;
    h.p.invokeImpl = async (...a) => { invoked++; return pending(...a); };
    const swap = h.p.store.compareExchange.bind(h.p.store);
    h.p.store.compareExchange = async (key, expected, next) => {
      if (key === K.lock("bot") && (next as BotClaim | undefined)?.unresolvedRequests) return false;
      return swap(key, expected, next);
    };
    const out = await runTurn(h.p, { conversationId: "bot", text: "delete it", options: opts() });
    expect(invoked).toBe(0);
    expect(h.waits()).toBe(0);
    expect(out.run.steps.find((s) => s.kind === "tool")).toMatchObject({ error: expect.stringMatching(/was not run/) });
    // Nothing ran and nothing is pending on the host: the run's outcome is known.
    expect(out.botOutcomeUnknown).toBeUndefined();
  });

  it("an answered request comes off the claim, and a clean run releases it", async () => {
    const p = new FakePlatform({
      actions: [action("notes.delete.v1", "destructive")],
      script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("after"), done()]],
    });
    // Approved: the host records it (not run), and the run's next invoke runs the action.
    p.invokeImpl = async (a, _i, n) => (n === 1 ? { status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 } : { status: "ok", output: { ok: true, action: a }, invocation: "inv" });
    const claims: unknown[] = [];
    p.waitRequest = async (): Promise<WaitResult> => {
      claims.push(await p.store.get(K.lock("bot")));
      return { status: "allowed", execution: "not_run" };
    };
    (p as AgentPlatform).cancelRequest = async () => ({ status: "cancelled" });
    await botChat(p);
    const out = await runTurn(p, { conversationId: "bot", text: "delete it", options: opts() });
    expect(claims[0]).toMatchObject({ unresolvedRequests: ["req_1"] });
    expect(out.botAcknowledged).toBe(true);
    expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  });
});

// ---- through the worker actions

type Responder = (args: unknown, n: number) => unknown[] | Promise<unknown[]>;
const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];

/** A ctx shaped like the host's runtime (see harness-v2-bots-branches.test.ts), with model replies from `respond`. */
function workerCtx(respond: Responder, kv = new Map<string, unknown>()) {
  let n = 0;
  let models = 0;
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    hook: undefined as undefined | ((cap: string, op: string, args: { key?: string; replacement?: { present: boolean; value?: unknown } }) => Promise<void> | void),
    async cap(cap: string, op: string, args: any = {}) {
      await ctx.hook?.(cap, op, args);
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "model" && op === "complete") { models++; return respond(args, n++); }
      if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local"), action("notes.list.v1")] };
      if (cap === "actions.invoke" && op === "invoke") return { status: "ok", output: { id: "n_1" }, invocation: "i" };
      if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
      if (cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv, models: () => models };
}

class MapKv extends MemoryKv {
  constructor(map: Map<string, unknown>) {
    super();
    this.data = map;
  }
}

const workerBot = (patch: Record<string, unknown> = {}) => ({ id: "bot", title: "bot", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], ...patch });

async function letterIn(kv: Map<string, unknown>): Promise<DeadLetterEntry> {
  kv.set("conv:bot", workerBot());
  return pendingLetter(new MapKv(kv));
}

describe("scheduled admission through the worker", () => {
  const trigger = { id: "t", kind: "schedule", label: "Check", enabled: true, prompt: "Check in." };

  it.each(["before write", "after commit"])("recovers a Start whose initial run save throws %s", async (fault) => {
    const { ctx, kv: data, models } = workerCtx(() => say("done"));
    const kv = new MapKv(data);
    const store = new AgentStore(kv);
    data.set(K.conv("bot"), workerBot({ botTriggers: [trigger] }));
    await queueScheduledRun(kv, { botId: "bot", triggerId: "t", label: "Check", scheduledAt: Date.now() - 60_000 });
    const [row] = await scheduledRuns(kv, "bot");
    const { runId } = scheduledAdmission(kv, row);
    const cap = ctx.cap;
    const failRunWrite = (afterCommit: boolean) => {
      ctx.cap = async (name, op, args) => {
        if (name === "storage.kv" && op === "compareExchange" && args.key === K.run(runId) && args.replacement.present) {
          ctx.cap = cap;
          if (afterCommit) await cap(name, op, args);
          throw new Error("injected initial run save failure");
        }
        return cap(name, op, args);
      };
    };

    const start = () => worker["agent.bot.work.v1"]({ op: "queue_start", botId: "bot", id: row.id }, ctx as never);
    failRunWrite(fault === "after commit");
    const first = await start().catch((error: unknown) => error);
    const chat = await store.getConversation("bot");
    expect(chat?.items).toEqual([
      expect.objectContaining({ kind: "user", text: trigger.prompt }),
      expect.objectContaining({ kind: "run", runId }),
    ]);
    expect(chat?.history).toHaveLength(1);
    const committed = await store.getRun(runId);
    if (fault === "before write") expect(committed).toBeUndefined();
    else expect(committed).toMatchObject({ id: runId, status: "running" });
    expect(await store.listRuns()).toEqual([]);
    await expect(start()).rejects.toThrow(/already saved|active or interrupted/);
    expect(models()).toBe(0);

    const claim = await kv.get(K.lock("bot"));
    expect(claim).toMatchObject({ id: runId, sealed: { reason: "turn_failed" } });
    const recoveryStore = new AgentStore(createWorkerPlatform(ctx as never).store);
    if (fault === "before write") {
      failRunWrite(true);
      await expect(recoveryStore.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "reconcile_failed" } });
      expect(await kv.get(K.lock("bot"))).toEqual(claim);
      expect(await store.getRun(runId)).toMatchObject({ id: runId, status: "running" });
    }
    await expect(recoveryStore.recoverBotLock("bot", claim)).resolves.toBe(true);
    const recovered = await store.getRun(runId);
    expect(recovered).toMatchObject({ id: runId, prompt: trigger.prompt, status: "running" });
    if (committed) expect(recovered).toEqual(committed);
    expect(await store.listRuns()).toMatchObject([{ id: runId }]);
    expect(await start()).toMatchObject({ started: false, reason: "gone" });
    expect(await scheduledRuns(kv, "bot")).toEqual([]);
    expect(await listDeadLetters(kv)).toEqual([]);
    expect(first).toMatchObject({ detail: { reason: "initial_admission_unconfirmed", runId } });
    expect(models()).toBe(0);

    if (!recovered?.resume) throw new Error("The recovered run is missing its execution checkpoint.");
    await findInterruptedRuns(store, recovered.resume.heartbeatAt + OWNER_TIMEOUT_MS + 1);
    await expect(resumeRun(createWorkerPlatform(ctx as never), runId)).resolves.toMatchObject({ run: { id: runId, status: "done" } });
    expect(models()).toBe(1);
    expect((await store.getConversation("bot"))?.items).toEqual(chat?.items);
  });

  it("a Start that loses the bot claim cannot dead-letter the winning Start", async () => {
    const claim = gate(), model = gate();
    const winner = workerCtx(async () => { await model.wait(); return say("done"); });
    const loser = workerCtx(() => say("unexpected"), winner.kv);
    const kv = new MapKv(winner.kv);
    const at = Date.now() - 60_000;
    winner.kv.set(K.conv("bot"), workerBot({ botTriggers: [trigger] }));
    await queueScheduledRun(kv, { botId: "bot", triggerId: "t", label: "Check", scheduledAt: at });
    loser.ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.lock("bot")) {
        loser.ctx.hook = undefined;
        return claim.wait();
      }
    };
    const input = { op: "queue_start", botId: "bot", id: `t@${at}` };
    const losing = worker["agent.bot.work.v1"](input, loser.ctx as never);
    const losingResult = losing.catch((error: unknown) => error);
    await claim.reached;
    const winning = worker["agent.bot.work.v1"](input, winner.ctx as never);
    await model.reached;
    claim.open();
    try {
      expect((await kv.get<BotClaim>(K.lock("bot")))?.initialRun).toBeUndefined();
      expect(await losingResult).toMatchObject({ code: "conflict", detail: { reason: "chat_busy" } });
      expect(await listDeadLetters(kv)).toEqual([]);
    } finally {
      model.open();
      await winning;
    }
    expect(await winning).toMatchObject({ started: true, status: "done" });
    expect(await scheduledRuns(kv, "bot")).toEqual([]);
    expect(winner.models() + loser.models()).toBe(1);
  });

  it("a rate-limited Start rechecks for a partially admitted prompt under the bot claim", async () => {
    const claim = gate();
    const { ctx, kv: data, models } = workerCtx(() => say("unexpected"));
    const kv = new MapKv(data);
    const store = new AgentStore(kv);
    const at = Date.now() - 60_000;
    data.set(K.conv("bot"), workerBot({ botMaxRunsPerHour: 1, botTriggers: [{ ...trigger, limitPolicy: "wait" }] }));
    data.set(K.botRate("bot"), [Date.now()]);
    await queueScheduledRun(kv, { botId: "bot", triggerId: "t", label: "Check", scheduledAt: at });
    const [row] = await scheduledRuns(kv, "bot");
    const { runId } = scheduledAdmission(kv, row);
    ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.lock("bot")) {
        ctx.hook = undefined;
        return claim.wait();
      }
    };
    const start = worker["agent.bot.work.v1"]({ op: "queue_start", botId: "bot", id: row.id }, ctx as never);
    const result = start.catch((error: unknown) => error);
    await claim.reached;
    try {
      // Another attempt saved the prompt and left no run record.
      await store.withBotRecordClaim("bot", () => store.modifyConversation("bot", (chat) => {
        chat.items.push({ kind: "user", id: "msg", at, text: trigger.prompt }, { kind: "run", id: "item", at, runId });
        chat.lastRunId = runId;
        chat.lastStatus = "error";
      }));
    } finally {
      claim.open();
    }
    expect(await result).toMatchObject({ code: "conflict", detail: { reason: "partially_admitted", id: row.id } });
    expect(await listDeadLetters(kv)).toEqual([]);
    expect(await scheduledRuns(kv, "bot")).toMatchObject([{ id: row.id, startRequested: true }]);
    expect(models()).toBe(0);
  });

  it("a regular chat admits one heartbeat before its run record or watermark exists", async () => {
    const chatWrite = gate(), runWrite = gate();
    const winner = workerCtx(() => say("done"));
    const loser = workerCtx(() => say("unexpected"), winner.kv);
    const store = new AgentStore(new MapKv(winner.kv));
    await store.saveConversation({ id: "chat", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history: [] });
    loser.ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.conv("chat")) {
        loser.ctx.hook = undefined;
        return chatWrite.wait();
      }
    };
    winner.ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key?.startsWith("run:")) {
        winner.ctx.hook = undefined;
        return runWrite.wait();
      }
    };
    const at = Date.now() - 60_000;
    const deliver = (ctx: typeof winner.ctx) => worker["agent.ask.v1"]({
      prompt: "Check in.", conversationId: "chat", mustExist: true,
      heartbeat: { routineId: "r", scheduledFor: at, by: "you" },
    }, { ...ctx, actor: { kind: "app", appId: "dev.mini.recipes" } } as never);
    const losing = deliver(loser.ctx);
    const losingResult = losing.catch((error: unknown) => error);
    await chatWrite.reached;
    const winning = deliver(winner.ctx);
    await runWrite.reached;
    chatWrite.open();
    try {
      expect(await losingResult).toMatchObject({ status: "duplicate", duplicate: true });
      expect(loser.models()).toBe(0);
    } finally {
      runWrite.open();
      await winning;
    }
    expect(await winning).toMatchObject({ status: "done", text: "done" });
    expect((await store.getConversation("chat"))?.items.filter((item) => item.kind === "user")).toHaveLength(1);
    expect(winner.models()).toBe(1);
    await expect(worker["agent.ask.v1"]({ prompt: "Manual follow-up", conversationId: "chat" }, winner.ctx as never)).resolves.toMatchObject({ status: "done" });
    expect((await store.getConversation("chat"))?.items.filter((item) => item.kind === "user")).toHaveLength(2);
  });
});

describe("dead-letter retries through the worker", () => {
  it("inspects exact uncertain evidence read-only and refuses stale or unreviewed decisions", async () => {
    const { ctx, kv, models } = workerCtx(() => say("must not run"));
    const dead = await letterIn(kv);
    const store = new MapKv(kv);
    const invoke = (input: Parameters<typeof worker["agent.bot.deadletter.v1"]>[0]) => worker["agent.bot.deadletter.v1"](input, ctx as never);
    async function admit(runId: string, at: number, conversationId = "bot") {
      const claim = await claimDeadLetterRetry(store, dead.id, at);
      if (!claim.ok) throw new Error("claim failed");
      await admitDeadLetterRetry(store, dead.id, claim.attemptId, runId);
      await settleRetryingDeadLetter(store, dead.id, { outcomeUnknown: { at: at + 1, runId, error: "unknown" } }, claim.attemptId);
      const binding = { attemptId: claim.attemptId, runId, unknownAt: at + 1 };
      kv.set(K.run(runId), { id: runId, conversationId, triggerSource: `deadletter:${dead.id}`, status: "stopped",
        startedAt: at, prompt: "private prompt", steps: [{ output: "private output" }] });
      return binding;
    }
    const first = await admit("run_first", 2000);
    const before = structuredClone([...kv]);
    expect(await invoke({ op: "inspect_retry", id: dead.id, conversationId: "bot" })).toEqual({
      entries: [], retryEvidence: { available: true, binding: first, status: "stopped", startedAt: 2000 },
    });
    expect([...kv]).toEqual(before);
    await expect(invoke({ op: "inspect_retry", id: dead.id, conversationId: "other" })).rejects.toMatchObject({ code: "not_found" });
    await expect(invoke({ op: "reconcile", id: dead.id, decision: "resolved" })).rejects.toMatchObject({ code: "invalid_input" });
    expect([...kv]).toEqual(before);
    expect((await invoke({ op: "reconcile", id: dead.id, decision: "pending", reviewedRetry: first })).entries[0]?.status).toBe("pending");
    const next = await admit("run_replacement", 3000, "other");
    expect(await invoke({ op: "inspect_retry", id: dead.id })).toEqual({ entries: [], retryEvidence: { available: false } });
    await expect(invoke({ op: "reconcile", id: dead.id, decision: "resolved", reviewedRetry: next }))
      .rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_review_changed" } });
    kv.delete(K.run(next.runId));
    expect(await invoke({ op: "inspect_retry", id: dead.id })).toEqual({ entries: [], retryEvidence: { available: false } });
    kv.set(K.run(next.runId), { id: next.runId, conversationId: "bot", triggerSource: `deadletter:${dead.id}`, status: "stopped", startedAt: 3000 });
    await expect(invoke({ op: "reconcile", id: dead.id, decision: "resolved", reviewedRetry: first }))
      .rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_review_changed" } });
    expect((await listDeadLetters(store))[0]).toMatchObject({ status: "retrying", retryAttempt: { id: next.attemptId } });
    kv.set(K.lock("bot"), { id: next.runId, at: 3000 });
    await expect(invoke({ op: "reconcile", id: dead.id, decision: "resolved", reviewedRetry: next }))
      .rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_held" } });
    kv.delete(K.lock("bot"));
    expect((await invoke({ op: "reconcile", id: dead.id, decision: "resolved", reviewedRetry: next })).entries[0])
      .toMatchObject({ status: "resolved", lastRunId: next.runId });
    expect(models()).toBe(0);
  });

  it("two retries asked for at once run the kept event once", async () => {
    const g = gate();
    const { ctx, kv, models } = workerCtx(async () => { await g.wait(); return say("done"); });
    const dead = await letterIn(kv);
    const first = worker["agent.bot.deadletter.v1"]({ op: "retry", id: dead.id }, ctx as never);
    await g.reached;
    // The first retry is inside its run; a second one (another view or worker) is refused before anything runs.
    await expect(worker["agent.bot.deadletter.v1"]({ op: "retry", id: dead.id }, ctx as never)).rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_in_progress" } });
    g.open();
    expect((await first).entries[0]).toMatchObject({ status: "resolved", attempts: 2 });
    expect(models()).toBe(1);
  });

  it("a discard while the admitted retry runs is refused: the run's attempt stays as evidence and the retry settles it", async () => {
    const g = gate();
    const { ctx, kv } = workerCtx(async () => { await g.wait(); return say("done"); });
    const dead = await letterIn(kv);
    const retry = worker["agent.bot.deadletter.v1"]({ op: "retry", id: dead.id }, ctx as never);
    await g.reached;
    await expect(worker["agent.bot.deadletter.v1"]({ op: "discard", id: dead.id }, ctx as never)).rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_admitted" } });
    expect((await listDeadLetters(new MapKv(kv)))[0]).toMatchObject({ status: "retrying", retryAttempt: { runId: expect.stringMatching(/^run_/) } });
    g.open();
    expect((await retry).entries[0]).toMatchObject({ status: "resolved", attempts: 2 });
  });

  it("a retry whose run is stopped is not resolved: it waits again with the attempt counted", async () => {
    // A tool call, then the bot's token budget stops the run before its next step.
    const { ctx, kv } = workerCtx((_a, n) => (n === 0 ? [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "x" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 50, outputTokens: 50 } }] : say("never")));
    const dead = await letterIn(kv);
    kv.set("conv:bot", workerBot({ botTokenBudget: 10 }));
    const out = await worker["agent.bot.deadletter.v1"]({ op: "retry", id: dead.id }, ctx as never);
    expect(out.status).toBe("stopped");
    expect(out.entries[0]).toMatchObject({ status: "pending", attempts: 2, error: expect.stringMatching(/stopped/) });
    expect(out.entries[0]).not.toHaveProperty("retryAttempt");
  });

  it("a retry refused before its run (the bot is busy) gives the entry back untouched", async () => {
    const { ctx, kv, models } = workerCtx(() => say("never"));
    const dead = await letterIn(kv);
    kv.set(K.lock("bot"), { id: "run_other", at: Date.now() });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "retry", id: dead.id }, ctx as never)).rejects.toMatchObject({ code: "conflict" });
    expect((await listDeadLetters(new MapKv(kv)))[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(models()).toBe(0);
  });
});

describe("keyed trigger firings through the worker", () => {
  const triggered = () => workerBot({ botTriggers: [{ id: "t1", kind: "webhook", enabled: true, prompt: "go" }] });

  it("a key recovered as orphaned while its firing takes the bot's claim stops that firing before anything runs", async () => {
    const { ctx, kv, models } = workerCtx(() => say("ran"));
    kv.set("conv:bot", triggered());
    // The recovery lands right after the firing took the bot's claim, before its admission.
    ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.lock("bot") && (args.replacement?.value as BotClaim | undefined)?.admission) {
        ctx.hook = undefined;
        kv.delete(K.botIdem("bot"));
      }
    };
    const out = await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never);
    expect(out).toMatchObject({ fired: false, reason: "admission_revoked" });
    expect(out.deadLetterId).toBeUndefined();
    expect(models()).toBe(0);
    expect(kv.get(K.lock("bot"))).toBeUndefined();
    // The event comes again: it runs once.
    expect(await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never)).toMatchObject({ fired: true, status: "done" });
    expect(models()).toBe(1);
  });

  it("an orphaned key left by a firing that died before its run is listed and recovered, and the event can run again", async () => {
    const { ctx, kv, models } = workerCtx(() => say("ran"));
    kv.set("conv:bot", triggered());
    // A firing claimed the key long ago and died before taking the bot's claim.
    await claimTriggerIdempotency(new MapKv(kv), "bot", "evt", Date.now() - 2 * ADMISSION_GRACE_MS, { fireId: "fire_dead", source: "trigger:t1", triggerId: "t1" });
    expect(await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never)).toMatchObject({ fired: false, duplicate: true });
    const keys = await worker["agent.bot.deadletter.v1"]({ op: "keys", conversationId: "bot" }, ctx as never);
    expect(keys.keys).toMatchObject([{ key: "evt", fireId: "fire_dead", source: "trigger:t1", triggerId: "t1" }]);
    expect(keys.keys![0]).not.toHaveProperty("runId");
    expect((await worker["agent.bot.deadletter.v1"]({ op: "recover_key", conversationId: "bot", key: "evt" }, ctx as never)).keyRecovery).toEqual({ status: "released" });
    expect(await worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never)).toMatchObject({ fired: true, status: "done" });
    expect(models()).toBe(1);
  });
});

// ---- review P1s: validated key recovery, fenced holds, admitted-retry discards, legacy provenance

/** A view whose `get` of `pauseKey` pauses once, at the gate, before it reads. */
function pausingGets(kv: MemoryKv, pauseKey: string, g: ReturnType<typeof gate>): KvStore {
  let paused = false;
  return {
    get: async (key) => { if (key === pauseKey && !paused) { paused = true; await g.wait(); } return kv.get(key); },
    set: (key, value) => kv.set(key, value),
    delete: (key) => kv.delete(key),
    compareExchange: (key, expected, next) => kv.compareExchange(key, expected, next),
  };
}

describe("key recovery reads the ledger before the claim and writes only an unchanged key", () => {
  const late = 1000 + ADMISSION_GRACE_MS + 1;
  const takeBotAndAdmit = async (kv: MemoryKv) => {
    await kv.set(K.lock("bot"), { id: "run_a", at: late, admission: { idempotency: { key: "evt", fireId: "fire_a" } } } satisfies BotClaim);
    await admitTriggerIdempotency(kv, "bot", "evt", "fire_a", "run_a", late);
  };

  it("a firing that takes the bot and is admitted while the recovery is between its ledger read and its claim read is left alone", async () => {
    const kv = new MemoryKv();
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    const g = gate();
    const recovery = recoverTriggerIdempotency(pausingGets(kv, K.lock("bot"), g), "bot", "evt", late, { decision: "rerun" });
    await g.reached;
    await takeBotAndAdmit(kv);
    g.open();
    expect(await recovery).toEqual({ status: "held", reason: "admission_in_progress" });
    expect(await listPendingTriggerIdempotency(kv, "bot", late)).toMatchObject([{ key: "evt", fireId: "fire_a", runId: "run_a" }]);
  });

  it("a firing admitted after the recovery read no claim, but before its write, makes it read again: the live run is never revoked", async () => {
    const kv = new MemoryKv();
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    const g = gate();
    let paused = false;
    const slow = view(kv, async (key) => { if (key === K.botIdem("bot") && !paused) { paused = true; await g.wait(); } });
    const recovery = recoverTriggerIdempotency(slow, "bot", "evt", late, { decision: "rerun" });
    await g.reached;
    await takeBotAndAdmit(kv);
    g.open();
    expect(await recovery).toEqual({ status: "held", reason: "run_holds_bot" });
    expect(await listPendingTriggerIdempotency(kv, "bot", late)).toMatchObject([{ key: "evt", runId: "run_a" }]);
    // The run settles its key as usual.
    await recordTriggerIdempotency(kv, "bot", "evt", late, { fired: true, conversationId: "bot", runId: "run_a" }, { fireId: "fire_a" });
    expect(await checkTriggerIdempotency(kv, "bot", "evt", late)).toMatchObject({ duplicate: true, result: { runId: "run_a" } });
  });

  it("a held key is never admitted to a run, and a revoked key is never held", async () => {
    const kv = new MemoryKv();
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    await queueTriggerIdempotency(kv, "bot", "evt", "fire_a", "dlq_1", 1000);
    await expect(admitTriggerIdempotency(kv, "bot", "evt", "fire_a", "run_a", 1000)).rejects.toMatchObject({ code: "admission_revoked" });
    await expect(queueTriggerIdempotency(kv, "bot", "evt", "fire_b", "dlq_2", 1000)).rejects.toMatchObject({ code: "admission_revoked" });
    await expect(queueTriggerIdempotency(kv, "bot", "missing", "fire_a", "dlq_3", 1000)).rejects.toMatchObject({ code: "admission_revoked" });
  });
});

describe("rate-limited holds are fenced to their key", () => {
  const waitBot = () => workerBot({ botMaxRunsPerHour: 1, botTriggers: [{ id: "t1", kind: "webhook", enabled: true, prompt: "go", limitPolicy: "wait" }] });
  const setup = () => {
    const w = workerCtx(() => say("never"));
    w.kv.set("conv:bot", waitBot());
    w.kv.set(K.botRate("bot"), [Date.now()]);
    return w;
  };
  const fire = (ctx: unknown) => worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never);

  it("a key revoked between its claim and its hold holds nothing: no dead letter, and the repeat that took the key keeps it", async () => {
    const { ctx, kv, models } = setup();
    ctx.hook = async (cap, op, args) => {
      if (cap === "storage.kv" && op === "get" && args.key === K.botRate("bot")) {
        ctx.hook = undefined;
        kv.delete(K.botIdem("bot"));
        await claimTriggerIdempotency(new MapKv(kv), "bot", "evt", Date.now(), { fireId: "fire_repeat" });
      }
    };
    const out = await fire(ctx);
    expect(out).toMatchObject({ fired: false, reason: "admission_revoked" });
    expect(out.deadLetterId).toBeUndefined();
    expect(await listDeadLetters(new MapKv(kv))).toEqual([]);
    expect(await listPendingTriggerIdempotency(new MapKv(kv), "bot", Date.now())).toMatchObject([{ key: "evt", fireId: "fire_repeat" }]);
    expect(models()).toBe(0);
  });

  it("a settle that fails after the hold is reported, not swallowed; recovery settles the key to the dead letter that is there", async () => {
    const { ctx, kv } = setup();
    ctx.hook = (cap, op, args) => {
      const next = args.replacement?.value as { result?: unknown }[] | undefined;
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botIdem("bot") && next?.some((e) => e.result)) throw new Error("storage down");
    };
    const failure = await fire(ctx).then(() => undefined, (e: { code?: string; detail?: { deadLetterId?: string } }) => e);
    expect(failure).toMatchObject({ code: "hold_unsettled", detail: { reason: "hold_unsettled", idempotencyKey: "evt" } });
    const id = failure!.detail!.deadLetterId!;
    expect(await listDeadLetters(new MapKv(kv))).toMatchObject([{ id, status: "pending", errorClass: "rate_limit" }]);
    expect(await listPendingTriggerIdempotency(new MapKv(kv), "bot", Date.now())).toMatchObject([{ key: "evt", heldAs: id }]);
    ctx.hook = undefined;
    // The hold is proven by its dead letter: settled at once, without waiting out the grace window or asking anyone.
    expect(await recoverTriggerIdempotency(new MapKv(kv), "bot", "evt", Date.now() + ADMISSION_GRACE_MS)).toEqual({ status: "queued", deadLetterId: id });
    expect(await fire(ctx)).toMatchObject({ duplicate: true, deadLetterId: id });
    expect(await listDeadLetters(new MapKv(kv))).toHaveLength(1);
  });

  it("a hold whose dead letter cannot be written is reported, and its key is unknown until a person decides", async () => {
    const { ctx, kv } = setup();
    ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botDlq) throw new Error("storage down");
    };
    const failure = await fire(ctx).then(() => undefined, (e: { code?: string; detail?: { deadLetterId?: string } }) => e);
    expect(failure).toMatchObject({ code: "hold_unconfirmed" });
    const id = failure!.detail!.deadLetterId!;
    ctx.hook = undefined;
    expect(await listDeadLetters(new MapKv(kv))).toEqual([]);
    const later = Date.now() + 2 * ADMISSION_GRACE_MS;
    expect(await recoverTriggerIdempotency(new MapKv(kv), "bot", "evt", later)).toEqual({ status: "unknown", deadLetterId: id });
    expect(await checkTriggerIdempotency(new MapKv(kv), "bot", "evt", later)).toEqual({ duplicate: true });
    expect(await recoverTriggerIdempotency(new MapKv(kv), "bot", "evt", later, { decision: "rerun" })).toEqual({ status: "decided", decision: "rerun" });
    expect(await checkTriggerIdempotency(new MapKv(kv), "bot", "evt", later)).toEqual({ duplicate: false });
  });
});

describe("legacy records without provenance need an explicit decision", () => {
  it("a pending key with no firing id is unknown, never released by itself or by a firing, and held while anything holds the bot", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botIdem("bot"), [{ key: "old", at: 1 }, { key: "old2", at: 1, triggerId: "t1" }]);
    expect(await recoverTriggerIdempotency(kv, "bot", "old", 1e9)).toEqual({ status: "unknown", legacy: true });
    expect(await listPendingTriggerIdempotency(kv, "bot", 1e9)).toMatchObject([{ key: "old2" }, { key: "old", unknownSince: 1e9 }]);
    await releaseTriggerIdempotency(kv, "bot", "old", 1e9);
    await releaseTriggerIdempotency(kv, "bot", "old", 1e9, "fire_any");
    expect(await checkTriggerIdempotency(kv, "bot", "old", 1e9)).toEqual({ duplicate: true });
    await kv.set(K.lock("bot"), { id: "run_old", at: 1 });
    expect(await recoverTriggerIdempotency(kv, "bot", "old", 1e9, { decision: "rerun" })).toEqual({ status: "held", reason: "run_holds_bot" });
    await kv.delete(K.lock("bot"));
    expect(await recoverTriggerIdempotency(kv, "bot", "old", 1e9, { decision: "rerun" })).toEqual({ status: "decided", decision: "rerun" });
    expect(await claimTriggerIdempotency(kv, "bot", "old", 1e9, { fireId: "fire_new" })).toEqual({ claimed: true });
    expect(await recoverTriggerIdempotency(kv, "bot", "old2", 1e9, { decision: "ran" })).toEqual({ status: "decided", decision: "ran" });
    expect(await checkTriggerIdempotency(kv, "bot", "old2", 1e9)).toEqual({ duplicate: true, result: { fired: true, conversationId: "bot", reason: "recovered", triggerId: "t1" } });
  });

  it("through the worker, a legacy key's recovery asks for a decision", async () => {
    const { ctx, kv } = workerCtx(() => say("never"));
    kv.set("conv:bot", workerBot());
    kv.set(K.botIdem("bot"), [{ key: "old", at: 1 }]);
    const out = await worker["agent.bot.deadletter.v1"]({ op: "recover_key", conversationId: "bot", key: "old" }, ctx as never);
    expect(out.keyRecovery).toEqual({ status: "unknown", legacy: true });
    expect(out.needsDecision).toMatch(/older version/);
  });

  it("a dead letter left retrying with no attempt recorded is neither discarded nor released: a person decides", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botDlq, [{ id: "dlq_old", conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1, status: "retrying" }]);
    await expect(discardDeadLetter(kv, "dlq_old")).rejects.toMatchObject({ code: "conflict", detail: { reason: "retry_admitted" } });
    await kv.set(K.lock("bot"), { id: "run_old", at: 1 });
    expect(await reconcileDeadLetterRetry(kv, "dlq_old", 1e9, { decision: "pending" })).toEqual({ status: "held" });
    await kv.delete(K.lock("bot"));
    expect(await reconcileDeadLetterRetry(kv, "dlq_old", 1e9)).toMatchObject({ status: "unknown", entry: { status: "retrying", outcomeUnknown: { error: expect.stringMatching(/older version/) } } });
    expect(await reconcileDeadLetterRetry(kv, "dlq_old", 1e9, { decision: "discarded" })).toMatchObject({ status: "decided", entry: { status: "discarded" } });
    expect((await listDeadLetters(kv))[0]).not.toHaveProperty("lastRunId");
  });
});

describe("a held firing's dead letter is fenced against a delayed writer, and never admitted without room", () => {
  const late = 1000 + 2 * ADMISSION_GRACE_MS;
  const held = (id: string): DeadLetterEntry => ({ id, conversationId: "bot", source: "trigger:t1", prompt: "go", error: "held", errorClass: "rate_limit", failedAt: 1000, attempts: 0, status: "pending" });
  /** A writer that read the dead letters and is paused just before its compare-and-swap. */
  const pausedWriter = (kv: MemoryKv, g: ReturnType<typeof gate>) => {
    let paused = false;
    return view(kv, async (key) => { if (key === K.botDlq && !paused) { paused = true; await g.wait(); } });
  };
  const heldKey = async (kv: MemoryKv) => {
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    await queueTriggerIdempotency(kv, "bot", "evt", "fire_a", "dlq_h", 1000);
  };
  const retrying = (n: number): DeadLetterEntry[] =>
    Array.from({ length: n }, (_, i) => ({ ...held(`dlq_r${i}`), status: "retrying" as const, retryAttempt: { id: `try_${i}`, at: 1, runId: `run_${i}` } }));

  for (const decision of ["rerun", "ran"] as const) {
    it(`an operator's ${decision} decision fences the dead letter: the paused original writer can never land it afterwards`, async () => {
      const kv = new MemoryKv();
      await heldKey(kv);
      const g = gate();
      const writing = ensureDeadLetter(pausedWriter(kv, g), held("dlq_h"));
      await g.reached;
      expect(await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision })).toEqual({ status: "decided", decision });
      // A repeat takes the key after the rerun decision (it may run or hold the event now).
      if (decision === "rerun") expect(await claimTriggerIdempotency(kv, "bot", "evt", late, { fireId: "fire_b" })).toEqual({ claimed: true });
      g.open();
      await expect(writing).rejects.toMatchObject({ code: "admission_revoked", detail: { deadLetterId: "dlq_h" } });
      expect(await listDeadLetters(kv)).toEqual([]);
      // Its late settlement touches nothing: the key is the repeat's (rerun) or settled by the person (ran).
      await recordTriggerIdempotency(kv, "bot", "evt", late, { fired: false, conversationId: "bot", reason: "rate_limited", deadLetterId: "dlq_h" }, { fireId: "fire_a", heldAs: "dlq_h" });
      const after = await listPendingTriggerIdempotency(kv, "bot", late);
      if (decision === "rerun") expect(after).toMatchObject([{ key: "evt", fireId: "fire_b" }]);
      else expect(await checkTriggerIdempotency(kv, "bot", "evt", late)).toMatchObject({ duplicate: true, result: { reason: "recovered" } });
    });
  }

  it("a writer resumed only after the decision reads the fence and writes nothing", async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision: "rerun" });
    await expect(ensureDeadLetter(kv, held("dlq_h"))).rejects.toMatchObject({ code: "admission_revoked" });
    expect(await listDeadLetters(kv)).toEqual([]);
  });

  it("a decision never overrides a dead letter that landed: a held event is settled to it, not rerun", async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    const g = gate();
    // The recovery read no dead letter and is paused just before writing its fence; the original writer lands it meanwhile.
    const recovery = recoverTriggerIdempotency(pausedWriter(kv, g), "bot", "evt", late, { decision: "rerun" });
    await g.reached;
    await ensureDeadLetter(kv, held("dlq_h"));
    g.open();
    expect(await recovery).toEqual({ status: "queued", deadLetterId: "dlq_h" });
    expect(await checkTriggerIdempotency(kv, "bot", "evt", late)).toMatchObject({ duplicate: true, result: { deadLetterId: "dlq_h" } });
    await recordTriggerIdempotency(kv, "bot", "evt", late, { fired: false, conversationId: "bot", reason: "rate_limited", deadLetterId: "dlq_h" }, { fireId: "fire_a", heldAs: "dlq_h" });
    expect(await listDeadLetters(kv)).toMatchObject([{ id: "dlq_h", status: "pending" }]);
  });

  it("fences survive every other dead-letter write and never show in listings", async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision: "rerun" });
    const other = await pendingLetter(kv);
    const claim = await claimDeadLetterRetry(kv, other.id, 10);
    if (!claim.ok) throw new Error("claim failed");
    await discardDeadLetter(kv, other.id).catch(() => undefined);
    expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual([other.id]);
    await expect(ensureDeadLetter(kv, held("dlq_h"))).rejects.toMatchObject({ code: "admission_revoked" });
  });

  it("with every kept dead letter being retried, a new one is refused, not written and silently evicted", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botDlq, retrying(MAX_DEAD_LETTERS));
    await expect(ensureDeadLetter(kv, held("dlq_new"))).rejects.toMatchObject({ code: "dead_letters_full" });
    await expect(recordDeadLetter(kv, { conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1 })).rejects.toMatchObject({ code: "dead_letters_full" });
    const kept = await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS });
    expect(kept).toHaveLength(MAX_DEAD_LETTERS);
    expect(kept.every((e) => e.status === "retrying")).toBe(true);
    // One settled entry frees room: the new one lands and the settled one gives way.
    await settleRetryingDeadLetter(kv, "dlq_r0", { status: "resolved" }, "try_0");
    await ensureDeadLetter(kv, held("dlq_new"));
    expect((await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })).map((e) => e.id)).toContain("dlq_new");
  });

  describe("through the worker", () => {
    const setup = () => {
      const w = workerCtx(() => say("never"));
      w.kv.set("conv:bot", workerBot({ botMaxRunsPerHour: 1, botTriggers: [{ id: "t1", kind: "webhook", enabled: true, prompt: "go", limitPolicy: "wait" }] }));
      w.kv.set(K.botRate("bot"), [Date.now()]);
      return w;
    };
    const fire = (ctx: unknown) => worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never);

    it("a hold paused before its dead letter lands is revoked by an operator rerun; the repeat that took the key keeps it", async () => {
      const { ctx, kv, models } = setup();
      const g = gate();
      ctx.hook = async (cap, op, args) => {
        if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botDlq) { ctx.hook = undefined; await g.wait(); }
      };
      const firing = fire(ctx);
      await g.reached;
      const store = new MapKv(kv);
      const later = Date.now() + 2 * ADMISSION_GRACE_MS;
      expect(await recoverTriggerIdempotency(store, "bot", "evt", later, { decision: "rerun" })).toEqual({ status: "decided", decision: "rerun" });
      expect(await claimTriggerIdempotency(store, "bot", "evt", later, { fireId: "fire_repeat" })).toEqual({ claimed: true });
      g.open();
      expect(await firing).toMatchObject({ fired: false, reason: "admission_revoked" });
      expect(await listDeadLetters(store)).toEqual([]);
      expect(await listPendingTriggerIdempotency(store, "bot", later)).toMatchObject([{ key: "evt", fireId: "fire_repeat" }]);
      expect(models()).toBe(0);
    });

    it("a hold with no room for its dead letter is refused before its key is settled, and the key is given back", async () => {
      const { ctx, kv, models } = setup();
      kv.set(K.botDlq, retrying(MAX_DEAD_LETTERS));
      const out = await fire(ctx);
      expect(out).toMatchObject({ fired: false, reason: "dead_letters_full" });
      expect(out.deadLetterId).toBeUndefined();
      const store = new MapKv(kv);
      expect((await listDeadLetters(store, { limit: MAX_DEAD_LETTERS })).every((e) => e.status === "retrying")).toBe(true);
      expect(await checkTriggerIdempotency(store, "bot", "evt", Date.now())).toEqual({ duplicate: false });
      expect(models()).toBe(0);
    });
  });
});

describe("dead-letter retention fails closed: no fence or unresolved entry is ever forgotten", () => {
  const late = 1000 + 2 * ADMISSION_GRACE_MS;
  const held = (id: string): DeadLetterEntry => ({ id, conversationId: "bot", source: "trigger:t1", prompt: "go", error: "held", errorClass: "rate_limit", failedAt: 1000, attempts: 0, status: "pending" });
  const heldKey = async (kv: MemoryKv) => {
    await claimTriggerIdempotency(kv, "bot", "evt", 1000, { fireId: "fire_a" });
    await queueTriggerIdempotency(kv, "bot", "evt", "fire_a", "dlq_h", 1000);
  };
  const inlineFences = async (kv: MemoryKv) => ((await kv.get<unknown[]>(K.botDlq)) ?? []).filter((x) => typeof (x as { fenced?: unknown }).fenced === "string") as { fenced: string }[];
  /** Far more later decisions than are kept inline: the oldest fences move out to their tombstones. */
  const manyFences = async (kv: MemoryKv) => {
    for (let i = 0; i < MAX_DEAD_LETTER_FENCES + 100; i++) expect(await fenceDeadLetter(kv, `dlq_x${i}`, late + i)).toBe("fenced");
  };

  it(`a writer paused at its swap across more than ${MAX_DEAD_LETTER_FENCES} later fences still finds its id fenced`, async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    const g = gate();
    let paused = false;
    const writer = view(kv, async (key) => { if (key === K.botDlq && !paused) { paused = true; await g.wait(); } });
    const writing = ensureDeadLetter(writer, held("dlq_h"));
    await g.reached;
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision: "rerun" })).toEqual({ status: "decided", decision: "rerun" });
    await manyFences(kv);
    const inline = await inlineFences(kv);
    expect(inline.length).toBeLessThanOrEqual(MAX_DEAD_LETTER_FENCES);
    expect(inline.some((f) => f.fenced === "dlq_h")).toBe(false); // moved out of the shared value...
    expect(await kv.get(K.botDlqFence("dlq_h"))).toMatchObject({ fenced: "dlq_h" }); // ...to its durable tombstone
    g.open();
    await expect(writing).rejects.toMatchObject({ code: "admission_revoked", detail: { deadLetterId: "dlq_h" } });
    expect(await listDeadLetters(kv)).toEqual([]);
    // And any later replay, however late.
    await expect(ensureDeadLetter(kv, held("dlq_h"))).rejects.toMatchObject({ code: "admission_revoked" });
  });

  it("a writer paused between reading the dead letters and reading its tombstone never lands a fence moved out meanwhile", async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    const g = gate();
    let paused = false;
    const writer: KvStore = {
      get: async (key) => { if (key === K.botDlqFence("dlq_h") && !paused) { paused = true; await g.wait(); } return kv.get(key); },
      set: (key, value) => kv.set(key, value),
      delete: (key) => kv.delete(key),
      compareExchange: (key, expected, next) => kv.compareExchange(key, expected, next),
    };
    const writing = ensureDeadLetter(writer, held("dlq_h"));
    await g.reached;
    await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision: "rerun" });
    await manyFences(kv);
    g.open();
    await expect(writing).rejects.toMatchObject({ code: "admission_revoked" });
    expect(await listDeadLetters(kv)).toEqual([]);
  });

  it("a full queue of pending dead letters that settled keys answer with is never evicted: new ones are refused explicitly", async () => {
    const kv = new MemoryKv();
    for (let i = 0; i < MAX_DEAD_LETTERS; i++) {
      await ensureDeadLetter(kv, held(`dlq_p${i}`));
      await recordTriggerIdempotency(kv, "bot", `evt${i}`, 2000, { fired: false, conversationId: "bot", reason: "rate_limited", deadLetterId: `dlq_p${i}` });
    }
    await expect(recordDeadLetter(kv, { conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1 })).rejects.toMatchObject({ code: "dead_letters_full" });
    await expect(ensureDeadLetter(kv, held("dlq_new"))).rejects.toMatchObject({ code: "dead_letters_full", detail: { fenced: false } });
    await expect(ensureDeadLetter(kv, held("dlq_fenced"), { fenceIfFull: true })).rejects.toMatchObject({ code: "dead_letters_full", detail: { fenced: true } });
    // Every settled key still points at a dead letter that is there, still to handle.
    const kept = new Map((await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })).map((e) => [e.id, e.status]));
    expect(kept.size).toBe(MAX_DEAD_LETTERS);
    for (let i = 0; i < MAX_DEAD_LETTERS; i++) {
      const hit = await checkTriggerIdempotency(kv, "bot", `evt${i}`, 2000);
      expect(kept.get(hit.result!.deadLetterId!)).toBe("pending");
    }
    // Settling one frees room: it gives way, tombstoned as evicted, and a replay of its write never revives it.
    await updateDeadLetterStatus(kv, "dlq_p0", { status: "resolved" });
    await ensureDeadLetter(kv, held("dlq_new"));
    const after = await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS });
    expect(after.map((e) => e.id)).toContain("dlq_new");
    expect(after.map((e) => e.id)).not.toContain("dlq_p0");
    await ensureDeadLetter(kv, held("dlq_p0"));
    expect((await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })).map((e) => e.id)).not.toContain("dlq_p0");
    // A decision on a key held as it finds it landed (handled), not missing: the event is not rerun.
    expect(await fenceDeadLetter(kv, "dlq_p0", late)).toBe("present");
  });

  it("an evicted dead letter whose eviction fence was moved out still reads as landed to a held key's recovery", async () => {
    const kv = new MemoryKv();
    await heldKey(kv);
    await ensureDeadLetter(kv, held("dlq_h"));
    await updateDeadLetterStatus(kv, "dlq_h", { status: "resolved" });
    for (let i = 0; i < MAX_DEAD_LETTERS; i++) await ensureDeadLetter(kv, held(`dlq_p${i}`)); // evicts dlq_h
    await manyFences(kv);
    expect(await kv.get(K.botDlqFence("dlq_h"))).toMatchObject({ fenced: "dlq_h", reason: "evicted" });
    expect(await recoverTriggerIdempotency(kv, "bot", "evt", late, { decision: "rerun" })).toEqual({ status: "queued", deadLetterId: "dlq_h" });
    // Explicit timeout: this test fills both caps through the real write path (MAX_DEAD_LETTERS ensures, then
    // MAX_DEAD_LETTER_FENCES + 100 fences), about 800 full rewrites of a value that grows to 701 entries. Each
    // product call is bounded by the caps (about 1 ms at the cap, measured at load 20); only the setup is quadratic.
    // Measured 2026-11-24, 20 runs each: 696-1023 ms alone (load 11-22), 703-1456 ms beside `tools/gate.sh --fast`;
    // it once passed 5000 ms under heavier load (open-items.md, admission-fencing row).
  }, 20_000);

  it("deleting a bot's dead letters keeps every fence and fences the removed ids", () => {
    const cur = [held("dlq_a"), { ...held("dlq_b"), conversationId: "other" }, { fenced: "dlq_z", at: 1 }, { fencesPruned: 3 }];
    expect(withoutConversationDeadLetters(cur, "bot", 5)).toEqual([
      { ...held("dlq_b"), conversationId: "other" },
      { fenced: "dlq_a", at: 5, reason: "evicted" },
      { fenced: "dlq_z", at: 1 },
      { fencesPruned: 3 },
    ]);
  });
});
