// Interleavings of two processes (views or workers) sharing one storage: each test pauses one writer at the exact point
// a race needs and lets the other act there, then checks nothing was lost and no claim was released unsafely.
import { expect, it } from "vitest";
import { readStepOutput } from "../src/core/output-spill";
import { keptClaimOf, runTurn } from "../src/core/loop";
import { checkTriggerIdempotency, listDeadLetters, noteTriggerFired, settleRetryingDeadLetter, updateBotHealthAfterRun, updateDeadLetterStatus } from "../src/core/bot-engine";
import { AgentStore, K, MAX_INDEX_MARKS, MemoryKv, swapOrSet, type BotClaim, type ClaimReconcile, type FollowUpRepair } from "../src/core/store";
import { FakePlatform, done, opts, text } from "./fake";
import type { Conversation, ConversationSummary, DeadLetterEntry, KvStore, Run } from "../src/core/types";

const botChat = (patch: Partial<Conversation> = {}): Conversation => ({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [], ...patch });
const endedRun = (patch: Partial<Run>): Run => ({ id: "run_x", conversationId: "bot", title: "t", prompt: "p", status: "error", error: "down", startedAt: 1, endedAt: 2, mode: "ask", steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "worker", ...patch } as Run);

/** A pause one test opens and closes; `reached` resolves once the paused writer is waiting at it. */
function gate() {
  let open!: () => void;
  let arrived!: () => void;
  const opened = new Promise<void>((r) => { open = r; });
  const reached = new Promise<void>((r) => { arrived = r; });
  return { open, reached, wait: () => { arrived(); return opened; } };
}

/** A second process's view of the same storage: `hook` may pause one of its calls before it goes through. */
function view(kv: MemoryKv, hook: { get?: (key: string) => Promise<void> | void; swap?: (key: string, next: unknown) => Promise<void> | void }): KvStore {
  return {
    get: async <T>(key: string) => { const v = await kv.get<T>(key); await hook.get?.(key); return v; },
    set: (key, value) => kv.set(key, value),
    delete: (key) => kv.delete(key),
    compareExchange: async (key, expected, next) => { await hook.swap?.(key, next); return kv.compareExchange(key, expected, next); },
  };
}

it("a turn whose final chat save committed but whose index update fails saves once, writes nothing stale, and stays unrecoverable until it returns", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  // The final chat save (terminal status) commits; the index update that follows it stalls, then fails.
  const indexing = gate();
  const swap = p.store.compareExchange.bind(p.store);
  const chatSaves: (string | undefined)[] = [];
  let failIndex = false;
  p.store.compareExchange = async (key, expected, next) => {
    if (key === K.conv("bot")) chatSaves.push((next as Conversation | undefined)?.lastStatus);
    if (key === K.convIndex && !failIndex && (await p.store.get<Conversation>(K.conv("bot")))?.lastStatus === "done") {
      failIndex = true;
      await indexing.wait();
      throw new Error("index write failed");
    }
    return swap(key, expected, next);
  };
  const turn = runTurn(p, { conversationId: "bot", text: "hello", options: opts() });
  await indexing.reached;
  const claim = await p.store.get<{ id: string }>(K.lock("bot"));
  // The run's record ended and the chat carries its final save, yet its holder is still inside `finish`: a person's
  // release is refused, because no state but the holder's own seal proves it has nothing left to write.
  expect((await store.getRun(claim!.id))!.status).toBe("done");
  expect((await store.getConversation("bot"))).toMatchObject({ lastRunId: claim!.id, lastStatus: "done" });
  await expect(new AgentStore(p.store).recoverBotLock("bot", claim)).rejects.toMatchObject({ code: "conflict", detail: { reason: "holder_unconfirmed", runId: claim!.id } });
  expect(await p.store.get(K.lock("bot"))).toEqual(claim);
  indexing.open();
  const result = await turn;
  // The committed save stands: no second finish saved the run or the chat again as failed.
  expect(result.run.status).toBe("done");
  expect(result.botAcknowledged).toBe(true);
  expect((await store.getRun(result.run.id))!.status).toBe("done");
  expect(chatSaves.filter((x) => x === "error")).toEqual([]);
  expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  // The list entry left behind catches up on the chat's next save.
  await store.updateConversation("bot", { seenAt: 99 });
  expect((await store.listConversations()).find((x) => x.id === "bot")).toMatchObject({ lastStatus: "done" });
});

it("a turn whose final save fails does not finish a second time; its claim is sealed after it unwinds, and only then releasable", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const swap = p.store.compareExchange.bind(p.store);
  const runSaves: string[] = [];
  p.store.compareExchange = async (key, expected, next) => {
    if (key === K.conv("bot") && (next as Conversation | undefined)?.lastStatus === "done") throw new Error("storage down");
    // A run record is written by compare-and-swap (so a deletion's fence can never be written over).
    if (key.startsWith("run:") && (next as Run | undefined)?.status) runSaves.push((next as Run).status);
    return swap(key, expected, next);
  };
  const set = p.store.set.bind(p.store);
  p.store.set = async (key, value) => {
    if (key.startsWith("run:")) runSaves.push((value as Run).status);
    return set(key, value);
  };
  await expect(runTurn(p, { conversationId: "bot", text: "hello", options: opts() })).rejects.toThrow("storage down");
  // One finish only: the run was never saved again as an error over its first ending.
  expect(runSaves).toContain("done");
  expect(runSaves.filter((x) => x === "error")).toEqual([]);
  const claim = await p.store.get<{ id: string; sealed?: { reason: string } }>(K.lock("bot"));
  expect(claim!.sealed).toMatchObject({ reason: "turn_failed" });
  p.store.compareExchange = swap;
  expect(await store.recoverBotLock("bot", claim)).toBe(true);
  expect(await p.store.get(K.lock("bot"))).toBeUndefined();
});

it("a failed run seals its claim for a person; the sealed claim is released without attestation, an unsealed one is not", async () => {
  const p = new FakePlatform({ script: [] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const result = await runTurn(p, { conversationId: "bot", text: "hello", options: opts() });
  expect(result).toMatchObject({ botAcknowledged: false, run: { status: "error" } });
  const sealed = await p.store.get<{ id: string; sealed?: { reason: string } }>(K.lock("bot"));
  expect(sealed).toMatchObject({ id: result.run.id, sealed: { reason: "run_unfinished" } });
  // A stale view that saw the claim before it was sealed cannot use that observation.
  expect(await store.recoverBotLock("bot", { id: result.run.id, at: (sealed as unknown as { at: number }).at })).toBe(false);
  expect(await store.recoverBotLock("bot", sealed)).toBe(true);
  // An unsealed claim of the same shape is refused, however old.
  const crashed = { id: "run_crashed", at: 1 };
  await p.store.set(K.lock("bot"), crashed);
  await expect(store.recoverBotLock("bot", crashed)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
  expect(await p.store.get(K.lock("bot"))).toEqual(crashed);
});

it("a settings change's claim is never released while the change may be live, and a failed change seals instead of stranding it", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const other = new AgentStore(kv);
  await store.saveConversation(botChat());
  const mid = gate();
  const change = store.withBotLock("bot", async () => {
    await mid.wait();
    await store.updateConversation("bot", { title: "Renamed", titleSet: true });
  });
  await mid.reached;
  const live = await kv.get<{ id: string }>(K.lock("bot"));
  // No run id, no run record: nothing shows whether this holder is alive, so recovery fails closed.
  await expect(other.recoverBotLock("bot", live)).rejects.toMatchObject({ code: "conflict", detail: { reason: "holder_unconfirmed" } });
  expect(await kv.get(K.lock("bot"))).toEqual(live);
  mid.open();
  await change;
  expect(await kv.get(K.lock("bot"))).toBeUndefined();
  // A change that fails part way (not a metadata edit that releases on error) seals its claim instead of leaving it bare.
  await expect(store.withBotLock("bot", async () => { throw new Error("half done"); })).rejects.toThrow("half done");
  expect(await kv.get(K.lock("bot"))).toMatchObject({ sealed: { reason: "change_failed" } });
});

it("a person who attests the holder stopped can release an unsealed claim; an ended worker run is then counted once", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  await store.saveRun(endedRun({ id: "run_gone" }));
  const claim = { id: "run_gone", at: 1 };
  await kv.set(K.lock("bot"), claim);
  await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
  expect(await store.recoverBotLock("bot", claim, { holderStopped: true })).toBe(true);
  expect((await store.getConversation("bot"))!.botHealth).toMatchObject({ totalRuns: 1, failedRuns: 1, countedRunIds: ["run_gone"] });
  // The same observation again is stale: nothing is released or counted twice.
  expect(await store.recoverBotLock("bot", claim, { holderStopped: true })).toBe(false);
  expect((await store.getConversation("bot"))!.botHealth).toMatchObject({ totalRuns: 1 });
});

it("a run's chat save that read before a pin in another view merges the pin instead of writing over it", async () => {
  const kv = new MemoryKv();
  const elsewhere = new AgentStore(kv);
  await elsewhere.saveConversation({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, history: [], items: [] });
  // The run's process reads the stored chat, then (before its write) the person pins and renames it in another view.
  let raced = false;
  const runStore = new AgentStore(view(kv, {
    get: async (key) => {
      if (key !== K.conv("c1") || raced) return;
      raced = true;
      await elsewhere.updateConversation("c1", { pinned: true, title: "Renamed", titleSet: true });
    },
  }));
  const held: Conversation = { id: "c1", title: "Chat", createdAt: 1, updatedAt: 9, history: [], items: [], lastStatus: "done" };
  const saved = await runStore.saveConversation(held);
  expect(raced).toBe(true);
  expect(saved).toMatchObject({ pinned: true, title: "Renamed", lastStatus: "done" });
  expect(await elsewhere.getConversation("c1")).toMatchObject({ pinned: true, title: "Renamed", lastStatus: "done", updatedAt: 9 });
  const summary = (await elsewhere.listConversations()).find((s) => s.id === "c1");
  expect(summary).toMatchObject({ pinned: true, title: "Renamed" });
});

it("a writer that indexes late never puts an older summary of the chat back in the list", async () => {
  const kv = new MemoryKv();
  const fast = new AgentStore(kv);
  await fast.saveConversation({ id: "c1", title: "First", createdAt: 1, updatedAt: 1, history: [], items: [] });
  // The slow writer saved v2 and read it back for its index entry, then stalls; the fast writer saves and indexes v3.
  const stall = gate();
  let conversationReads = 0;
  const slow = new AgentStore(view(kv, {
    get: async (key) => {
      if (key === K.conv("c1") && ++conversationReads === 2) await stall.wait();
    },
  }));
  const slowSave = slow.updateConversation("c1", { title: "Second", titleSet: true });
  await stall.reached;
  await fast.updateConversation("c1", { title: "Third", titleSet: true });
  expect((await kv.get<ConversationSummary[]>(K.convIndex))!.find((s) => s.id === "c1")!.title).toBe("Third");
  stall.open();
  await slowSave;
  expect((await fast.getConversation("c1"))!.title).toBe("Third");
  expect((await kv.get<ConversationSummary[]>(K.convIndex))!.find((s) => s.id === "c1")!.title).toBe("Third");
});

it("a worker run hands its claim back; a caller that dies before accounting leaves it unsealed, a sealed one is counted once on release", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const next = new FakePlatform({ script: [[text("again"), done()]] });
  next.store = p.store;
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat({ botTriggers: [{ id: "t1", kind: "schedule" } as never] }));
  const result = await runTurn(p, { conversationId: "bot", text: "scheduled", options: { ...opts(), origin: "worker", triggerSource: "trigger:t1", keepBotClaim: true } });
  expect(result).toMatchObject({ botAcknowledged: true, botClaimKept: true });
  const claim = await p.store.get<{ id: string }>(K.lock("bot"));
  expect(claim).toEqual({ id: result.run.id, at: expect.any(Number) });
  // Until the caller counts the run and releases, a new trigger cannot start on a circuit that has not seen this run.
  await expect(runTurn(next, { conversationId: "bot", text: "again", options: { ...opts(), origin: "worker", triggerSource: "trigger:t1" } })).rejects.toMatchObject({ code: "conflict" });
  // The caller is mid-accounting (or died there): its claim is unsealed, so recovery refuses.
  await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
  // Its count landed but was not confirmed: it seals, naming the firing still to count, instead of releasing.
  await store.modifyConversation("bot", (c) => void updateBotHealthAfterRun(c, result.run, Date.now()));
  expect(await store.sealRunClaim("bot", result.run.id, "accounting_failed", { trigger: { id: "t1", fireId: "f1", firedAt: 7 } })).toBe(true);
  expect(await store.releaseRunClaim("bot", result.run.id)).toBe(false);
  const sealed = await p.store.get(K.lock("bot"));
  expect(await store.recoverBotLock("bot", sealed)).toBe(true);
  const bot = (await store.getConversation("bot"))!;
  expect(bot.botHealth).toMatchObject({ totalRuns: 1, successRuns: 1, countedRunIds: [result.run.id] });
  expect(bot.botTriggers![0]).toMatchObject({ fireCount: 1, lastFireId: "f1", lastFiredAt: 7, lastStatus: "done" });
  // A new run now starts normally and, without `keepBotClaim`, releases its own claim.
  expect((await runTurn(next, { conversationId: "bot", text: "again", options: opts() })).botAcknowledged).toBe(true);
  expect(await p.store.get(K.lock("bot"))).toBeUndefined();
});

it("a trigger count whose save committed but whose index update failed resolves, and a retry of the same firing counts nothing", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat({ botTriggers: [{ id: "t1", kind: "schedule" } as never] }));
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.convIndex) throw new Error("index write failed");
    return swap(key, expected, next);
  };
  const count = () => store.modifyConversation("bot", (c) => (noteTriggerFired(c, "t1", "fire_1", "done", 5) ? undefined : false));
  await expect(count()).resolves.toBeDefined();
  await count();
  expect((await store.getConversation("bot"))!.botTriggers![0]).toMatchObject({ fireCount: 1, lastFireId: "fire_1" });
});

// ---- compare-and-swap whose outcome the host did not report

/** A host whose compare-and-swap answers without `swapped`: `commit` says whether it applied the swap before answering. */
function unreported(kv: MemoryKv, commit: boolean, before?: () => Promise<void>): KvStore {
  return {
    get: (key) => kv.get(key),
    set: (key, value) => kv.set(key, value),
    delete: (key) => kv.delete(key),
    compareExchange: async (key, expected, next) => {
      if (commit) await kv.compareExchange(key, expected, next);
      await before?.();
      throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
    },
  };
}

it("a swap with no reported outcome never falls back to a plain write over a concurrent committed swap", async () => {
  const kv = new MemoryKv();
  await kv.set("k", { v: 1 });
  // Another writer's swap commits while ours is unanswered: a plain write of ours would undo it.
  const racing = unreported(kv, false, async () => { await kv.compareExchange("k", { v: 1 }, { v: 2, by: "other" }); });
  await expect(swapOrSet(racing, "k", { v: 1 }, { v: 9 })).rejects.toMatchObject({ code: "atomic_outcome_unknown" });
  expect(await kv.get("k")).toEqual({ v: 2, by: "other" });
  // Our own swap committed but went unreported, then another writer swapped on top: still no write, theirs stands.
  const committedThenOverwritten = unreported(kv, true, async () => { await kv.compareExchange("k", { v: 3 }, { v: 4, by: "other" }); });
  await expect(swapOrSet(committedThenOverwritten, "k", { v: 2, by: "other" }, { v: 3 })).rejects.toMatchObject({ code: "atomic_outcome_unknown" });
  expect(await kv.get("k")).toEqual({ v: 4, by: "other" });
  // A swap that committed and is still what is stored stands.
  await expect(swapOrSet(unreported(kv, true), "k", { v: 4, by: "other" }, { v: 5 })).resolves.toBe(true);
  expect(await kv.get("k")).toEqual({ v: 5 });
  // A host without the operation at all (`not_found`, nothing written) is a host without atomic storage: plain write.
  const noOp: KvStore = { get: (k) => kv.get(k), set: (k, v) => kv.set(k, v), compareExchange: async () => { throw Object.assign(new Error("no op"), { code: "not_found" }); } };
  await expect(swapOrSet(noOp, "k", { v: 5 }, { v: 6 })).resolves.toBe(true);
  expect(await kv.get("k")).toEqual({ v: 6 });
});

it("a chat save whose swap outcome is unreported fails without a second write, so a concurrent edit is never undone", async () => {
  const kv = new MemoryKv();
  await new AgentStore(kv).saveConversation(botChat());
  const racing = unreported(kv, false, async () => { await new AgentStore(kv).updateConversation("bot", { pinned: true }); });
  await expect(new AgentStore(racing).updateConversation("bot", { title: "Mine", titleSet: true })).rejects.toMatchObject({ code: "atomic_outcome_unknown" });
  expect(await kv.get<Conversation>(K.conv("bot"))).toMatchObject({ pinned: true, title: "Bot" });
});

// ---- index entries that fail after their chat's save committed

it("a new bot whose index entry fails after its save committed is listed on the next list, reported, and never saved twice", async () => {
  const kv = new MemoryKv();
  const errors: string[] = [];
  const swap = kv.compareExchange.bind(kv);
  let failIndex = true;
  const chatSaves: string[] = [];
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.conv("bot")) chatSaves.push(key);
    // The index and the mark made after the failure both fail: only the mark made before the save is left.
    if (failIndex && key === K.convIndex) throw new Error("index write failed");
    if (failIndex && key === K.convIndexPending && expected !== undefined) throw new Error("mark write failed");
    return swap(key, expected, next);
  };
  const store = new AgentStore(kv, { onIndexError: (id) => errors.push(id) });
  await store.saveConversation(botChat());
  expect(chatSaves).toHaveLength(1);
  expect(errors).toContain("bot");
  expect(await kv.get(K.convIndex)).toBeUndefined();
  failIndex = false;
  // Another process lists: the marked chat is brought in from what is stored, and the mark is cleared.
  expect((await new AgentStore(kv).listConversations()).map((s) => s.id)).toEqual(["bot"]);
  expect(await kv.get(K.convIndexPending)).toEqual([]);
  expect(chatSaves).toHaveLength(1);
});

it("a process that dies between a new chat's save and its index entry leaves it findable", async () => {
  const kv = new MemoryKv();
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.convIndex) throw Object.assign(new Error("process died"), { died: true });
    return swap(key, expected, next);
  };
  await new AgentStore(kv).saveConversation(botChat());
  kv.compareExchange = swap;
  // A crash right after the chat committed is the same storage state: the chat stored, marked, and not in the index.
  await kv.delete(K.convIndex);
  expect(asIds(await kv.get(K.convIndexPending))).toEqual(["bot"]);
  expect((await new AgentStore(kv).listConversations()).map((s) => s.id)).toEqual(["bot"]);
});

it("a reconcile never clears the mark of a chat whose first save is still on its way", async () => {
  const kv = new MemoryKv();
  const stall = gate();
  const creator = new AgentStore(view(kv, { swap: async (key) => { if (key === K.conv("new")) await stall.wait(); } }));
  const creating = creator.saveConversation({ id: "new", title: "New", createdAt: 1, updatedAt: 1, history: [], items: [] });
  await stall.reached;
  // Marked, not stored yet: a list elsewhere leaves the mark.
  expect(await new AgentStore(kv).reconcileIndex()).toEqual({ indexed: [], failed: [] });
  expect(asIds(await kv.get(K.convIndexPending))).toEqual(["new"]);
  stall.open();
  await creating;
  expect((await new AgentStore(kv).listConversations()).map((s) => s.id)).toEqual(["new"]);
  expect(await kv.get(K.convIndexPending)).toEqual([]);
});

const asIds = (v: unknown) => (v as { id: string }[] | undefined)?.map((m) => m.id);

// ---- recovery takes the claim over before it writes

it("of two recoveries of one sealed claim only one counts the run, and the other writes nothing after the release", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat({ botTriggers: [{ id: "t1", kind: "schedule" } as never] }));
  await store.saveRun(endedRun({ id: "run_a" }));
  const sealed = { id: "run_a", at: 1, trigger: { id: "t1", fireId: "fire_a", firedAt: 3 }, sealed: { at: 2, reason: "run_unfinished" } };
  await kv.set(K.lock("bot"), sealed);
  // The slow recovery saw the claim as sealed (its check passed), then stalls before it acts.
  const stall = gate();
  let lockReads = 0;
  const slow = new AgentStore(view(kv, { get: async (key) => { if (key === K.lock("bot") && ++lockReads === 1) await stall.wait(); } }));
  const slowRecovery = slow.recoverBotLock("bot", sealed);
  await stall.reached;
  // Meanwhile the fast recovery counts and releases, and the bot fires again under a new claim.
  expect(await store.recoverBotLock("bot", sealed)).toBe(true);
  await store.withBotLock("bot", () => store.modifyConversation("bot", (c) => void noteTriggerFired(c, "t1", "fire_b", "done", 9)), true);
  stall.open();
  expect(await slowRecovery).toBe(false);
  const bot = (await store.getConversation("bot"))!;
  expect(bot.botTriggers![0]).toMatchObject({ fireCount: 2, lastFireId: "fire_b" });
  expect(bot.botHealth).toMatchObject({ totalRuns: 1, countedRunIds: ["run_a"] });
  expect(await kv.get(K.lock("bot"))).toBeUndefined();
});

it("a recovery that dies part way leaves the bot held; releasing it needs the person's word, and counts nothing twice", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat({ botTriggers: [{ id: "t1", kind: "schedule" } as never] }));
  await store.saveRun(endedRun({ id: "run_a" }));
  const sealed = { id: "run_a", at: 1, trigger: { id: "t1", fireId: "fire_a", firedAt: 3 }, sealed: { at: 2, reason: "turn_failed" } };
  await kv.set(K.lock("bot"), sealed);
  // The recovery counted the run, then died before its release.
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.lock("bot") && next === undefined) throw new Error("process died");
    return swap(key, expected, next);
  };
  await expect(store.recoverBotLock("bot", sealed)).rejects.toThrow("process died");
  kv.compareExchange = swap;
  const left = await kv.get<{ id: string; recovering?: unknown; sealed?: unknown }>(K.lock("bot"));
  expect(left).toMatchObject({ id: expect.stringMatching(/^recover_/), recovering: sealed });
  expect(left!.sealed).toBeUndefined();
  // Nothing proves the recovery stopped: refused without the person's word, which names the original run.
  await expect(store.recoverBotLock("bot", left)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed", runId: "run_a", interruptedRecovery: true } });
  expect(await store.recoverBotLock("bot", left, { holderStopped: true })).toBe(true);
  const bot = (await store.getConversation("bot"))!;
  expect(bot.botHealth).toMatchObject({ totalRuns: 1, countedRunIds: ["run_a"] });
  expect(bot.botTriggers![0]).toMatchObject({ fireCount: 1, lastFireId: "fire_a" });
  expect(await kv.get(K.lock("bot"))).toBeUndefined();
});

// ---- every chat save is marked before it commits

it("an existing chat whose save commits and whose process dies before its index entry is brought up to date on the next list", async () => {
  const kv = new MemoryKv();
  await new AgentStore(kv).saveConversation(botChat({ title: "Old" }));
  expect(await kv.get(K.convIndexPending)).toEqual([]);
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.convIndex) throw Object.assign(new Error("process died"), { died: true });
    return swap(key, expected, next);
  };
  // Both write paths of an existing chat: a whole save and an in-place change.
  await new AgentStore(kv).saveConversation(botChat({ title: "Saved", updatedAt: 5 }));
  await new AgentStore(kv).updateConversation("bot", { pinned: true });
  kv.compareExchange = swap;
  expect(asIds(await kv.get(K.convIndexPending))).toEqual(["bot", "bot"]);
  expect((await kv.get<ConversationSummary[]>(K.convIndex))![0]).toMatchObject({ title: "Old" });
  const listed = await new AgentStore(kv).listConversations();
  expect(listed[0]).toMatchObject({ id: "bot", title: "Saved", pinned: true });
  expect(await kv.get(K.convIndexPending)).toEqual([]);
  // The save tokens stay in storage: callers never see them.
  expect(Object.keys((await new AgentStore(kv).getConversation("bot"))!)).not.toContain("indexTokens");
});

it("the mark goes in before the save: a mark that cannot be written saves nothing", async () => {
  const kv = new MemoryKv();
  await new AgentStore(kv).saveConversation(botChat({ title: "Old" }));
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.convIndexPending) throw new Error("mark write failed");
    return swap(key, expected, next);
  };
  await expect(new AgentStore(kv).saveConversation(botChat({ title: "New" }))).rejects.toThrow("mark write failed");
  await expect(new AgentStore(kv).updateConversation("bot", { title: "Newer" })).rejects.toThrow("mark write failed");
  expect((await new AgentStore(kv).getConversation("bot"))!.title).toBe("Old");
});

it("a reconcile during an existing chat's save keeps its mark, so a crash after that save commits is still reconciled", async () => {
  const kv = new MemoryKv();
  await new AgentStore(kv).saveConversation(botChat({ title: "Old" }));
  const stall = gate();
  let died = false;
  const writer = new AgentStore(view(kv, {
    swap: async (key) => {
      if (key === K.conv("bot")) await stall.wait();
      // The writer dies right after its save commits, before indexing it.
      if (key === K.convIndex) { died = true; throw new Error("process died"); }
    },
  }));
  const saving = writer.saveConversation(botChat({ title: "New", updatedAt: 9 }));
  await stall.reached;
  // Marked, not committed: another list indexes what is stored (the old chat) and leaves the mark.
  expect((await new AgentStore(kv).listConversations())[0]).toMatchObject({ title: "Old" });
  expect(asIds(await kv.get(K.convIndexPending))).toEqual(["bot"]);
  stall.open();
  await saving;
  expect(died).toBe(true);
  expect((await new AgentStore(kv).listConversations())[0]).toMatchObject({ title: "New" });
  expect(await kv.get(K.convIndexPending)).toEqual([]);
});

it("a save that indexes and clears its own mark never clears the mark of an earlier save still waiting to be indexed", async () => {
  const kv = new MemoryKv();
  await new AgentStore(kv).saveConversation(botChat({ title: "Old" }));
  // Save A commits, then stalls before indexing (and later dies there).
  const stall = gate();
  const a = new AgentStore(view(kv, { swap: async (key) => { if (key === K.convIndex) { await stall.wait(); throw new Error("process died"); } } }));
  const saving = a.saveConversation(botChat({ title: "A", updatedAt: 5 }));
  await stall.reached;
  // Save B of another field commits, indexes and clears only its own mark.
  await new AgentStore(kv).updateConversation("bot", { pinned: true });
  expect(asIds(await kv.get(K.convIndexPending))).toEqual(["bot"]);
  stall.open();
  await saving;
  // A's mark is still there; its stored token proves its save committed, so the next list indexes and clears it.
  expect((await new AgentStore(kv).listConversations())[0]).toMatchObject({ title: "A", pinned: true });
  expect(await kv.get(K.convIndexPending)).toEqual([]);
});

// ---- follow-up writes a run could not finish outlive its claim

const deadLetter = (patch: Partial<DeadLetterEntry> = {}): DeadLetterEntry => ({ id: "dlq_a", conversationId: "bot", source: "trigger:t1", prompt: "p", error: "down", failedAt: 3, attempts: 1, status: "pending", lastRunId: "run_a", ...patch });
const repairOf = (): FollowUpRepair => ({ deadLetters: [deadLetter()], idempotency: { key: "k1", at: 2, result: { fired: true, conversationId: "bot", runId: "run_a", deadLetterId: "dlq_a" } } });
const reconcileOf = (repair?: FollowUpRepair): ClaimReconcile => ({ at: 4, reason: "follow_up_failed", error: "dead letter write failed", runId: "run_a", followUp: { kind: "trigger", triggerId: "t1", idempotencyKey: "k1" }, ...(repair ? { repair } : {}) });

async function sealedWith(reconcile: ClaimReconcile) {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  await store.saveRun(endedRun({ id: "run_a", status: "error" }));
  await kv.set(K.lock("bot"), { id: "run_a", at: 1 });
  expect(await store.sealRunClaim("bot", "run_a", "follow_up_failed", { reconcile })).toBe(true);
  return { kv, store, sealed: await kv.get<BotClaim>(K.lock("bot")) };
}

it("a claim sealed with unfinished follow-up writes finishes them before release, once, even when the recovery dies and is retried", async () => {
  const reconcile = reconcileOf(repairOf());
  const { kv, store, sealed } = await sealedWith(reconcile);
  expect(sealed).toMatchObject({ reconcile, sealed: { reason: "follow_up_failed" } });
  // A recovery that dies after repairing, then is retried with the person's word, repairs and logs once.
  const swap = kv.compareExchange.bind(kv);
  kv.compareExchange = async (key, expected, next) => {
    if (key === K.lock("bot") && next === undefined) throw new Error("process died");
    return swap(key, expected, next);
  };
  await expect(store.recoverBotLock("bot", sealed)).rejects.toThrow("process died");
  kv.compareExchange = swap;
  const left = await kv.get(K.lock("bot"));
  await expect(store.recoverBotLock("bot", left)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed", reconcile } });
  expect(await store.recoverBotLock("bot", left, { holderStopped: true })).toBe(true);
  expect(await kv.get(K.lock("bot"))).toBeUndefined();
  // The dead letter is there once, and the event's key is recorded: a repeat of it is a duplicate, never a second run.
  expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual(["dlq_a"]);
  expect(await checkTriggerIdempotency(kv, "bot", "k1", 3)).toMatchObject({ duplicate: true, result: { runId: "run_a" } });
  expect(await store.listBotReconcile("bot")).toEqual([{ ...reconcile, resolution: { at: expect.any(Number), how: "repaired" } }]);
});

it("a follow-up repair never writes a dead letter twice or undoes a person's change to one that landed unconfirmed", async () => {
  const { kv, store, sealed } = await sealedWith(reconcileOf(repairOf()));
  // The holder's dead-letter write had landed after all, and the person already resolved it.
  await kv.set(K.botDlq, [deadLetter({ status: "resolved" })]);
  expect(await store.recoverBotLock("bot", sealed)).toBe(true);
  expect(await listDeadLetters(kv)).toEqual([deadLetter({ status: "resolved" })]);
});

it("a follow-up repair that fails puts the observed claim back, logs nothing, and is retried cleanly", async () => {
  const reconcile = reconcileOf(repairOf());
  const { kv, store, sealed } = await sealedWith(reconcile);
  const swap = kv.compareExchange.bind(kv);
  let down = true;
  kv.compareExchange = async (key, expected, next) => {
    if (down && key === K.botDlq) throw new Error("storage down");
    return swap(key, expected, next);
  };
  await expect(store.recoverBotLock("bot", sealed)).rejects.toMatchObject({ code: "conflict", detail: { reason: "reconcile_failed", reconcile } });
  // Not released, and back to exactly what the person saw (sealed, not an unsealed recovery claim needing their word).
  expect(await kv.get(K.lock("bot"))).toEqual(sealed);
  expect(await store.listBotReconcile("bot")).toEqual([]);
  expect(await checkTriggerIdempotency(kv, "bot", "k1", 3)).toEqual({ duplicate: false });
  down = false;
  expect(await store.recoverBotLock("bot", sealed)).toBe(true);
  expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual(["dlq_a"]);
  expect(await store.listBotReconcile("bot")).toHaveLength(1);
});

it("a follow-up Mini cannot repair is released only on the person's word that they reconciled it, and logged as such", async () => {
  const reconcile = reconcileOf();
  const { kv, store, sealed } = await sealedWith(reconcile);
  await expect(store.recoverBotLock("bot", sealed)).rejects.toMatchObject({ code: "conflict", detail: { reason: "reconcile_unrepaired", reconcile } });
  expect(await kv.get(K.lock("bot"))).toEqual(sealed);
  expect(await store.recoverBotLock("bot", sealed, { reconciled: true })).toBe(true);
  expect(await store.listBotReconcile("bot")).toEqual([{ ...reconcile, resolution: { at: expect.any(Number), how: "acknowledged" } }]);
});

it("a dead-letter retry's repair settles only a retry still in flight: a discard made while the recovery runs stands", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  await store.saveRun(endedRun({ id: "run_a", status: "done", error: undefined }));
  await kv.set(K.botDlq, [deadLetter({ status: "retrying" })]);
  await kv.set(K.lock("bot"), { id: "run_a", at: 1 });
  const reconcile: ClaimReconcile = { at: 4, reason: "follow_up_failed", error: "retry status write failed", runId: "run_a", followUp: { kind: "dead_letter_retry", deadLetterId: "dlq_a" }, repair: { retry: { deadLetterId: "dlq_a", patch: { status: "resolved", attempts: 2, lastRunId: "run_a" } } } };
  expect(await store.sealRunClaim("bot", "run_a", "follow_up_failed", { reconcile })).toBe(true);
  const sealed = await kv.get(K.lock("bot"));
  // The recovery pauses as it reads the dead letters; another view discards the entry meanwhile.
  const pause = gate();
  const slow = new AgentStore(view(kv, { get: async (key) => { if (key === K.botDlq) await pause.wait(); } }));
  const recovering = slow.recoverBotLock("bot", sealed);
  await pause.reached;
  expect(await updateDeadLetterStatus(kv, "dlq_a", { status: "discarded" })).toMatchObject({ status: "discarded" });
  pause.open();
  expect(await recovering).toBe(true);
  expect((await listDeadLetters(kv))[0]).toMatchObject({ status: "discarded", attempts: 1 });
});

it("the same repair settles a retry left in flight", async () => {
  const kv = new MemoryKv();
  await kv.set(K.botDlq, [deadLetter({ status: "retrying" })]);
  expect(await settleRetryingDeadLetter(kv, "dlq_a", { status: "resolved", attempts: 2 })).toMatchObject({ status: "resolved", attempts: 2 });
  expect(await settleRetryingDeadLetter(kv, "dlq_a", { status: "pending", attempts: 9 })).toMatchObject({ status: "resolved", attempts: 2 });
  expect((await listDeadLetters(kv))[0]).toMatchObject({ status: "resolved", attempts: 2 });
});

// ---- approval requests left pending on the host

it("an unresolved approval request keeps the bot held even with the person's word that the holder stopped, until each request is confirmed by id", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  const claim: BotClaim = { id: "run_a", at: 1, unresolvedRequests: ["req_1", "req_2"] };
  await kv.set(K.lock("bot"), claim);
  await expect(store.recoverBotLock("bot", claim, { holderStopped: true })).rejects.toMatchObject({ code: "conflict", detail: { reason: "unresolved_requests", unresolvedRequests: ["req_1", "req_2"], openRequests: ["req_1", "req_2"] } });
  await expect(store.recoverBotLock("bot", claim, { holderStopped: true, resolvedRequests: ["req_2"] })).rejects.toMatchObject({ detail: { openRequests: ["req_1"] } });
  expect(await kv.get(K.lock("bot"))).toEqual(claim);
  expect(await store.recoverBotLock("bot", claim, { holderStopped: true, resolvedRequests: ["req_1", "req_2"] })).toBe(true);
});

it("a recovery interrupted after taking over a claim with unresolved requests still needs each request confirmed", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  const claim: BotClaim = { id: "run_a", at: 1, unresolvedRequests: ["req_1"] };
  // What an interrupted recovery of that claim leaves behind.
  const left: BotClaim = { id: "recover_x", at: 2, recovering: claim };
  await kv.set(K.lock("bot"), left);
  await expect(store.recoverBotLock("bot", left, { holderStopped: true })).rejects.toMatchObject({ detail: { reason: "unresolved_requests", runId: "run_a", interruptedRecovery: true, openRequests: ["req_1"] } });
  expect(await store.recoverBotLock("bot", left, { holderStopped: true, resolvedRequests: ["req_1"] })).toBe(true);
});

// ---- index marks are admitted within a bound and never evicted

const inFlight = (n: number, at: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, at, v: `tok${i}` }));

it("a full list of index marks refuses a new save before it writes anything, and never evicts a mark of a save still on its way", async () => {
  const kv = new MemoryKv();
  const marks = inFlight(MAX_INDEX_MARKS, Date.now());
  await kv.set(K.convIndexPending, marks);
  await expect(new AgentStore(kv).saveConversation(botChat({ title: "New" }))).rejects.toMatchObject({ code: "index_marks_full" });
  expect(await kv.get(K.conv("bot"))).toBeUndefined();
  expect(await kv.get(K.convIndexPending)).toEqual(marks);
});

it("a full list of index marks makes room from expired marks and committed saves only", async () => {
  const kv = new MemoryKv();
  const now = Date.now();
  // Half the marks are past their time; one belongs to a save that committed (its token is stored) but was never indexed.
  const old = inFlight(MAX_INDEX_MARKS / 2, now - 25 * 60 * 60_000);
  const live = inFlight(MAX_INDEX_MARKS / 2 - 1, now).map((m) => ({ ...m, id: `live${m.id}` }));
  const committed = { id: "done", at: now, v: "tokdone" };
  await kv.set(K.conv("done"), { ...botChat({ id: "done", title: "Done" }), indexTokens: ["tokdone"] });
  await kv.set(K.convIndexPending, [...old, ...live, committed]);
  expect(await kv.get<unknown[]>(K.convIndexPending)).toHaveLength(MAX_INDEX_MARKS);
  await new AgentStore(kv).saveConversation(botChat({ title: "New" }));
  const after = asIds(await kv.get(K.convIndexPending))!;
  // Every in-flight mark survives; the expired ones made room.
  for (const m of live) expect(after).toContain(m.id);
  expect(after.some((id) => id.startsWith("c") && !id.startsWith("live"))).toBe(false);
  // Full of live marks except the committed one: the index pass brings it in and frees its slot for the next save.
  await kv.set(K.convIndexPending, [...inFlight(MAX_INDEX_MARKS - 1, now), committed]);
  await new AgentStore(kv).saveConversation(botChat({ id: "other", title: "Other" }));
  const next = asIds(await kv.get(K.convIndexPending))!;
  expect(next).not.toContain("done");
  expect(next.filter((id) => id.startsWith("c"))).toHaveLength(MAX_INDEX_MARKS - 1);
  expect((await new AgentStore(kv).listConversations()).map((c) => c.id)).toEqual(expect.arrayContaining(["done", "other"]));
});

it("a save stalled between its mark and its commit keeps its mark while the list fills, and is indexed once it commits", async () => {
  const kv = new MemoryKv();
  const stall = gate();
  const writer = new AgentStore(view(kv, { swap: async (key) => { if (key === K.conv("bot")) await stall.wait(); } }));
  const saving = writer.saveConversation(botChat({ title: "Slow" }));
  await stall.reached;
  // Others fill every remaining slot; a further save is refused rather than evicting the stalled save's mark.
  const pending = await kv.get<{ id: string; at: number; v: string }[]>(K.convIndexPending);
  await kv.set(K.convIndexPending, [...pending!, ...inFlight(MAX_INDEX_MARKS - 1, Date.now())]);
  await expect(new AgentStore(kv).saveConversation(botChat({ id: "late" }))).rejects.toMatchObject({ code: "index_marks_full" });
  expect(asIds(await kv.get(K.convIndexPending))).toContain("bot");
  stall.open();
  await saving;
  expect((await new AgentStore(kv).listConversations()).find((c) => c.id === "bot")).toMatchObject({ title: "Slow" });
});

it("an unsealed claim (outcome unknown) keeps unfinished follow-up writes without being sealed", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  await store.saveConversation(botChat());
  await kv.set(K.lock("bot"), { id: "run_a", at: 1 });
  const reconcile = { at: 4, reason: "follow_up_failed" as const, error: "x", runId: "run_a" };
  expect(await store.noteRunClaimReconcile("bot", "run_a", reconcile)).toBe(true);
  expect(await store.noteRunClaimReconcile("bot", "run_other", reconcile)).toBe(false);
  const claim = await kv.get<{ sealed?: unknown; reconcile?: unknown }>(K.lock("bot"));
  expect(claim).toMatchObject({ id: "run_a", reconcile });
  expect(claim!.sealed).toBeUndefined();
  await expect(store.recoverBotLock("bot", claim)).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed", reconcile } });
});

// ---- a claim taken is always settled, even when the turn never starts

it("a read that throws after the claim is taken, before the turn starts, gives the claim back and runs nothing", async () => {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const get = p.store.get.bind(p.store);
  let fail = true;
  p.store.get = (async (key: string) => {
    if (fail && key === K.outbox("bot") && (await get(K.lock("bot")))) throw new Error("storage read failed");
    return get(key);
  }) as typeof p.store.get;
  await expect(runTurn(p, { conversationId: "bot", text: "hello", options: opts() })).rejects.toThrow("storage read failed");
  expect(await p.store.get(K.lock("bot"))).toBeUndefined();
  fail = false;
  expect((await runTurn(p, { conversationId: "bot", text: "hello", options: opts() })).run.status).toBe("done");
});

it("when that claim cannot be given back either, it is sealed (nothing ran), so a person can release it without vouching for the holder", async () => {
  const p = new FakePlatform({ script: [] });
  const store = new AgentStore(p.store);
  await store.saveConversation(botChat());
  const get = p.store.get.bind(p.store);
  const swap = p.store.compareExchange.bind(p.store);
  p.store.get = (async (key: string) => {
    if (key === K.outbox("bot") && (await get(K.lock("bot")))) throw new Error("storage read failed");
    return get(key);
  }) as typeof p.store.get;
  let releaseFails = true;
  p.store.compareExchange = async (key, expected, next) => {
    if (releaseFails && key === K.lock("bot") && expected !== undefined && next === undefined) throw new Error("release failed");
    return swap(key, expected, next);
  };
  await expect(runTurn(p, { conversationId: "bot", text: "hello", options: opts() })).rejects.toThrow("storage read failed");
  const held = await p.store.get<BotClaim>(K.lock("bot"));
  expect(held).toMatchObject({ sealed: { reason: "turn_failed" } });
  releaseFails = false;
  expect(await store.recoverBotLock("bot", held)).toBe(true);
});

it("with keepBotClaim, a claim that cannot be given back before the turn is handed to the caller on the error", async () => {
  const p = new FakePlatform({ script: [] });
  await new AgentStore(p.store).saveConversation(botChat());
  const get = p.store.get.bind(p.store);
  const swap = p.store.compareExchange.bind(p.store);
  p.store.get = (async (key: string) => {
    if (key === K.outbox("bot") && (await get(K.lock("bot")))) throw new Error("storage read failed");
    return get(key);
  }) as typeof p.store.get;
  p.store.compareExchange = async (key, expected, next) => {
    if (key === K.lock("bot") && expected !== undefined && next === undefined) return false;
    return swap(key, expected, next);
  };
  const err = await runTurn(p, { conversationId: "bot", text: "hello", options: { ...opts(), origin: "worker", keepBotClaim: true } }).catch((e: unknown) => e);
  const kept = keptClaimOf(err);
  expect(kept).toEqual({ runId: (await p.store.get<BotClaim>(K.lock("bot")))!.id });
  expect((await p.store.get<BotClaim>(K.lock("bot")))!.sealed).toBeUndefined();
});

it("keeps a retained chat's completed answer and output beyond the recent run limit", async () => {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const id = "retained-chat";
  const runId = "retained-old-run";
  const outputRef = "out:retained-old-run:step";
  const answer = { type: "text", text: "The earlier answer is still here." } as const;
  await store.saveConversation(botChat({ id, bot: false, title: "Retained chat", lastRunId: runId, lastStatus: "done",
    items: [{ kind: "run", id: "retained-message", runId, at: 1 }] }));
  await kv.set(outputRef, "Earlier full tool output");
  await store.saveRun(endedRun({ id: runId, conversationId: id, startedAt: 1, status: "done", error: undefined,
    segments: [answer], steps: [{ id: "step", kind: "tool", title: "Read", status: "ok", startedAt: 1, outputRef }] }));
  await store.saveRun(endedRun({ id: "detached", conversationId: "absent-chat", startedAt: 2 }));

  for (let i = 0; i < 500; i++) {
    await store.saveRun(endedRun({ id: `newer-${i}`, conversationId: "bulk-fixture", startedAt: i + 3 }));
  }
  const reopened = new AgentStore(kv);
  expect(await reopened.listRuns()).toHaveLength(500);
  expect((await reopened.listRuns()).some(run => run.id === runId)).toBe(false);
  const saved = await reopened.getConversation(id);
  expect(saved?.items).toContainEqual({ kind: "run", id: "retained-message", runId, at: 1 });
  expect((await reopened.getRun(runId))?.segments).toEqual([answer]);
  expect((await readStepOutput(kv, outputRef))?.text).toBe("Earlier full tool output");
  expect(await reopened.getRun("detached")).toBeUndefined();

  await reopened.deleteConversation(id);
  expect(await reopened.getConversation(id)).toBeUndefined();
  expect(await reopened.getRun(runId)).toBeUndefined();
  expect(await kv.get(outputRef)).toBeUndefined();
});
