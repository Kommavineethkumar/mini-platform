// The dead-letter store's safety boundaries, each driven deterministically:
// - mixed versions: an older writer rebuilds `bot-dlq` from its entries alone (no fences, no prune count, evicting entries
//   still to handle); it can never reach this version's fenced store, and its entries are read only until an explicit import;
// - a rate-limit hold racing its bot's deletion: one fence, decided by one compare-and-swap, so a hold never lands for a
//   deleted bot;
// - a hold refused for want of room whose key cannot be given back reports recovery required, never "retry later".
import { describe, expect, it } from "vitest";
import {
  checkTriggerIdempotency,
  claimDeadLetterRetry,
  claimTriggerIdempotency,
  discardDeadLetter,
  ensureDeadLetter,
  fenceDeadLetter,
  fenceDeletedBotDeadLetters,
  importLegacyDeadLetters,
  listDeadLetters,
  MAX_DEAD_LETTER_FENCES,
  MAX_DEAD_LETTERS,
  reconcileDeadLetterRetry,
  recordDeadLetter,
  releaseTriggerIdempotency,
  updateDeadLetterStatus,
} from "../src/core/bot-engine";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { DeadLetterEntry, KvStore } from "../src/core/types";
import worker from "../src/worker";

function gate() {
  let open!: () => void;
  let arrived!: () => void;
  const opened = new Promise<void>((r) => { open = r; });
  const reached = new Promise<void>((r) => { arrived = r; });
  return { open, reached, wait: () => { arrived(); return opened; } };
}

/** Another process's view of the same storage whose first compare-and-swap of `key` waits at `g`. */
function pausedAt(kv: MemoryKv, key: string, g: ReturnType<typeof gate>): KvStore {
  let paused = false;
  return {
    get: (k) => kv.get(k),
    set: (k, v) => kv.set(k, v),
    delete: (k) => kv.delete(k),
    compareExchange: async (k, expected, next) => {
      if (k === key && !paused) { paused = true; await g.wait(); }
      return kv.compareExchange(k, expected, next);
    },
  };
}

const letter = (id: string, patch: Partial<DeadLetterEntry> = {}): DeadLetterEntry => ({ id, conversationId: "bot", source: "trigger:t1", prompt: "go", error: "held", errorClass: "rate_limit", failedAt: 1000, attempts: 0, status: "pending", ...patch });
const retrying = (n: number): DeadLetterEntry[] => Array.from({ length: n }, (_, i) => letter(`dlq_r${i}`, { status: "retrying", retryAttempt: { id: `try_${i}`, at: 1, runId: `run_${i}` } }));

/**
 * The older version's writer, as it shipped: read `bot-dlq`, keep its entries only, cap at 200 (settled first, then any,
 * entries still to handle included) and write the value back whole, without compare-and-swap.
 */
async function olderVersionRecord(kv: KvStore, entry: DeadLetterEntry): Promise<void> {
  const cur = await kv.get<unknown[]>("bot-dlq");
  const list = [entry, ...(Array.isArray(cur) ? cur : []).filter((e): e is DeadLetterEntry => !!e && typeof (e as DeadLetterEntry).id === "string" && typeof (e as DeadLetterEntry).conversationId === "string")];
  let over = list.length - MAX_DEAD_LETTERS;
  const drop = new Set<string>();
  for (let i = list.length - 1; i >= 0 && over > 0; i--) if (list[i]!.status === "resolved" || list[i]!.status === "discarded") { drop.add(list[i]!.id); over--; }
  for (let i = list.length - 1; i >= 0 && over > 0; i--) if (!drop.has(list[i]!.id)) { drop.add(list[i]!.id); over--; }
  await kv.set("bot-dlq", list.filter((e) => !drop.has(e.id)));
}

describe("mixed versions: an older writer never reaches the fenced store", () => {
  it("an older writer filling and rebuilding its value erases no fence, prune count or pending entry of this version", async () => {
    const kv = new MemoryKv();
    expect(K.botDlq).not.toBe("bot-dlq");
    expect(K.botDlqLegacy).toBe("bot-dlq");
    await ensureDeadLetter(kv, letter("dlq_keep"));
    expect(await fenceDeadLetter(kv, "dlq_fenced", 2000)).toBe("fenced");
    // Enough fences that some moved out to tombstones and the prune count is set.
    for (let i = 0; i < MAX_DEAD_LETTER_FENCES + 5; i++) await fenceDeadLetter(kv, `dlq_x${i}`, 3000 + i);
    expect(JSON.stringify(await kv.get(K.botDlq))).toContain("fencesPruned");
    // A delayed writer is paused at its swap; meanwhile its id is fenced and the older version rebuilds its value over the cap.
    const g = gate();
    const late = ensureDeadLetter(pausedAt(kv, K.botDlq, g), letter("dlq_late"));
    await g.reached;
    expect(await fenceDeadLetter(kv, "dlq_late", 9000)).toBe("fenced");
    const before = JSON.stringify(await kv.get(K.botDlq));
    for (let i = 0; i < MAX_DEAD_LETTERS + 3; i++) await olderVersionRecord(kv, letter(`dlq_old${i}`, { conversationId: "bot" }));
    expect(JSON.stringify(await kv.get(K.botDlq))).toBe(before);
    g.open();
    await expect(late).rejects.toMatchObject({ code: "admission_revoked", detail: { deadLetterId: "dlq_late" } });
    await expect(ensureDeadLetter(kv, letter("dlq_fenced"))).rejects.toMatchObject({ code: "admission_revoked" });
    expect((await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })).filter((e) => !e.legacy).map((e) => e.id)).toEqual(["dlq_keep"]);
  });

  it("the older version's entries are listed read only, and every action on one fails closed without writing", async () => {
    const kv = new MemoryKv();
    await ensureDeadLetter(kv, letter("dlq_new"));
    await olderVersionRecord(kv, letter("dlq_old", { status: "pending" }));
    await olderVersionRecord(kv, letter("dlq_oldr", { status: "retrying" }));
    const legacyBefore = JSON.stringify(await kv.get("bot-dlq"));
    const v2Before = JSON.stringify(await kv.get(K.botDlq));
    expect(await listDeadLetters(kv)).toEqual([expect.objectContaining({ id: "dlq_new" }), expect.objectContaining({ id: "dlq_oldr", legacy: true }), expect.objectContaining({ id: "dlq_old", legacy: true })]);
    expect((await listDeadLetters(kv))[0]).not.toHaveProperty("legacy");
    const refused = { code: "legacy_dead_letter", detail: { deadLetterId: "dlq_old", recoveryRequired: true } };
    await expect(claimDeadLetterRetry(kv, "dlq_old", 1)).rejects.toMatchObject(refused);
    await expect(discardDeadLetter(kv, "dlq_old")).rejects.toMatchObject(refused);
    await expect(updateDeadLetterStatus(kv, "dlq_old", { status: "resolved" })).rejects.toMatchObject(refused);
    await expect(reconcileDeadLetterRetry(kv, "dlq_oldr", 1, { decision: "resolved" })).rejects.toMatchObject({ code: "legacy_dead_letter" });
    expect(JSON.stringify(await kv.get("bot-dlq"))).toBe(legacyBefore);
    expect(JSON.stringify(await kv.get(K.botDlq))).toBe(v2Before);
    // A truly unknown id is still just not found.
    expect(await claimDeadLetterRetry(kv, "dlq_nope", 1)).toEqual({ ok: false, reason: "not_found" });
  });

  it("an import needs the caller's word that older writers stopped, and never brings back a fenced, dropped or deleted bot's id", async () => {
    const kv = new MemoryKv();
    await olderVersionRecord(kv, letter("dlq_a", { status: "pending", failedAt: 1 }));
    await olderVersionRecord(kv, letter("dlq_b", { status: "resolved", failedAt: 2 }));
    await olderVersionRecord(kv, letter("dlq_fenced"));
    await olderVersionRecord(kv, letter("dlq_gone", { conversationId: "gone" }));
    await fenceDeadLetter(kv, "dlq_fenced", 5);
    await fenceDeletedBotDeadLetters(kv, "gone", 5);
    // The deleted bot's older entry went with it; put one back as a still-running older writer would.
    await olderVersionRecord(kv, letter("dlq_gone", { conversationId: "gone" }));
    const legacyBefore = JSON.stringify(await kv.get("bot-dlq"));
    await expect(importLegacyDeadLetters(kv, { oldWritersStopped: false })).rejects.toMatchObject({ code: "legacy_writers_unconfirmed" });
    expect(JSON.stringify(await kv.get("bot-dlq"))).toBe(legacyBefore);

    const out = await importLegacyDeadLetters(kv, { oldWritersStopped: true, now: 10 });
    expect(out.imported.sort()).toEqual(["dlq_a", "dlq_b"]);
    expect(out.skipped).toEqual(expect.arrayContaining([{ id: "dlq_fenced", reason: "fenced" }, { id: "dlq_gone", reason: "bot_deleted" }]));
    expect(out.remaining).toEqual([]);
    expect(await kv.get("bot-dlq")).toEqual([]);
    // Imported entries keep their status, newest first, and act like any other now.
    expect((await listDeadLetters(kv)).map((e) => [e.id, e.status, e.legacy])).toEqual([["dlq_b", "resolved", undefined], ["dlq_a", "pending", undefined]]);
    expect(await claimDeadLetterRetry(kv, "dlq_a", 20, (p) => `${p}_1`)).toMatchObject({ ok: true });
    // Repeating it is a no-op.
    expect(await importLegacyDeadLetters(kv, { oldWritersStopped: true })).toEqual({ imported: [], skipped: [], remaining: [] });
  });

  it("an import with no safe room leaves the rest with the older version and evicts nothing still to handle", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botDlq, retrying(MAX_DEAD_LETTERS));
    await olderVersionRecord(kv, letter("dlq_old"));
    expect(await importLegacyDeadLetters(kv, { oldWritersStopped: true })).toEqual({ imported: [], skipped: [], remaining: ["dlq_old"] });
    expect((await kv.get<DeadLetterEntry[]>("bot-dlq"))!.map((e) => e.id)).toEqual(["dlq_old"]);
    expect((await listDeadLetters(kv, { limit: MAX_DEAD_LETTERS })).filter((e) => e.status === "retrying")).toHaveLength(MAX_DEAD_LETTERS);
  });
});

describe("a bot's deletion and its dead letter writes share one fence", () => {
  it("a hold paused before its swap, then the bot deleted: the hold lands nothing, even after the fence moved to its tombstone", async () => {
    const kv = new MemoryKv();
    await new AgentStore(kv).saveConversation({ id: "bot", bot: true, title: "Bot", createdAt: 1, updatedAt: 1, history: [], items: [] });
    const g = gate();
    const hold = ensureDeadLetter(pausedAt(kv, K.botDlq, g), letter("dlq_h"));
    await g.reached;
    await new AgentStore(kv).deleteConversation("bot");
    g.open();
    expect(await hold).toBe("bot_deleted");
    expect(await listDeadLetters(kv)).toEqual([]);
    await expect(recordDeadLetter(kv, { conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1 })).rejects.toMatchObject({ code: "not_found", detail: { reason: "bot_deleted" } });
    for (let i = 0; i < MAX_DEAD_LETTER_FENCES + 5; i++) await fenceDeadLetter(kv, `dlq_x${i}`, 3000 + i);
    expect(await kv.get(K.botDlqFence("conv:bot"))).toMatchObject({ fenced: "conv:bot", reason: "deleted" });
    expect(await ensureDeadLetter(kv, letter("dlq_h2"))).toBe("bot_deleted");
    expect(await listDeadLetters(kv)).toEqual([]);
  });

  it("a hold that landed first is dropped with the bot, and a replay of its write never brings it back", async () => {
    const kv = new MemoryKv();
    expect(await ensureDeadLetter(kv, letter("dlq_h"))).toBe("kept");
    await ensureDeadLetter(kv, letter("dlq_other", { conversationId: "other" }));
    await fenceDeletedBotDeadLetters(kv, "bot", 50);
    await fenceDeletedBotDeadLetters(kv, "bot", 60); // idempotent
    expect(await ensureDeadLetter(kv, letter("dlq_h"))).toBe("kept");
    expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual(["dlq_other"]);
    const fences = ((await kv.get<unknown[]>(K.botDlq)) ?? []).filter((x) => typeof (x as { fenced?: unknown }).fenced === "string");
    expect(fences).toEqual([{ fenced: "conv:bot", at: 50, reason: "deleted" }, { fenced: "dlq_h", at: 50, reason: "evicted" }]);
  });
});

// ------------------------------------------------------------------ through the worker

type Hook = (cap: string, op: string, args: { key?: string }) => Promise<void> | void;
function workerCtx(kv = new Map<string, unknown>()) {
  let models = 0;
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    hook: undefined as undefined | Hook,
    async cap(cap: string, op: string, args: any = {}) {
      await ctx.hook?.(cap, op, args);
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key)) };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, copy(args.value));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "model") { models++; return [{ type: "done", stopReason: "end_turn" }]; }
      if (cap === "actions.invoke" && op === "list") return { actions: [] };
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

describe("rate-limit holds through the worker", () => {
  const setup = () => {
    const w = workerCtx();
    w.kv.set("conv:bot", { id: "bot", title: "bot", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], botMaxRunsPerHour: 1, botTriggers: [{ id: "t1", kind: "webhook", enabled: true, prompt: "go", limitPolicy: "wait" }] });
    w.kv.set(K.botRate("bot"), [Date.now()]);
    return w;
  };
  const fire = (ctx: unknown) => worker["agent.bot.trigger.v1"]({ conversationId: "bot", triggerId: "t1", idempotencyKey: "evt" }, ctx as never);

  it("a hold paused at its dead letter swap while the bot is deleted holds nothing and leaves no key behind", async () => {
    const { ctx, kv, models } = setup();
    const g = gate();
    ctx.hook = async (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botDlq) { ctx.hook = undefined; await g.wait(); }
    };
    const firing = fire(ctx);
    await g.reached;
    await new AgentStore(new MapKv(kv)).deleteConversation("bot");
    g.open();
    expect(await firing).toMatchObject({ fired: false, reason: "bot_deleted" });
    expect(await listDeadLetters(new MapKv(kv))).toEqual([]);
    expect(kv.has(K.botIdem("bot"))).toBe(false);
    expect(kv.has("conv:bot")).toBe(false);
    expect(models()).toBe(0);
  });

  it("a hold with no room whose key release fails reports recovery required, not a retryable refusal", async () => {
    const { ctx, kv, models } = setup();
    kv.set(K.botDlq, retrying(MAX_DEAD_LETTERS));
    let idemSwaps = 0;
    // The key's swaps: its claim, its queueing to the dead letter, then its release, which fails.
    ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botIdem("bot") && ++idemSwaps === 3) throw new Error("storage down");
    };
    const err = await fire(ctx).then(() => undefined, (e: unknown) => e);
    expect(err).toMatchObject({ code: "hold_release_unconfirmed", detail: { reason: "hold_release_unconfirmed", idempotencyKey: "evt", fenced: true, retryable: false, recoveryRequired: true } });
    expect((err as Error).message).toContain("storage down");
    const store = new MapKv(kv);
    const id = (err as { detail: { deadLetterId: string } }).detail.deadLetterId;
    // Fenced for good: it can never land later, and the key stays pending for its recovery.
    expect(JSON.stringify(kv.get(K.botDlq))).toContain(`"fenced":"${id}"`);
    expect((await checkTriggerIdempotency(store, "bot", "evt", Date.now())).duplicate).toBe(true);
    expect(models()).toBe(0);
  });

  it("a hold with no room whose key was taken by someone else meanwhile reports recovery required too", async () => {
    const { ctx, kv, models } = setup();
    kv.set(K.botDlq, retrying(MAX_DEAD_LETTERS));
    let idemSwaps = 0;
    ctx.hook = (cap, op, args) => {
      if (cap === "storage.kv" && op === "compareExchange" && args.key === K.botIdem("bot") && ++idemSwaps === 3) {
        // A recovery admitted the key to a run between the refusal and the release.
        kv.set(K.botIdem("bot"), (kv.get(K.botIdem("bot")) as { key: string }[]).map((e) => ({ ...e, runId: "run_other" })));
      }
    };
    await expect(fire(ctx)).rejects.toMatchObject({ code: "hold_release_unconfirmed", detail: { retryable: false, recoveryRequired: true } });
    expect((kv.get(K.botIdem("bot")) as { runId?: string }[])[0].runId).toBe("run_other");
    expect(models()).toBe(0);
  });

  it("legacy dead letters fail closed through the worker, and import only on the caller's word", async () => {
    const { ctx, kv } = setup();
    kv.set("bot-dlq", [letter("dlq_old")]);
    await expect(worker["agent.bot.deadletter.v1"]({ op: "discard", id: "dlq_old" }, ctx as never)).rejects.toMatchObject({ code: "legacy_dead_letter" });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "import_legacy" }, ctx as never)).rejects.toMatchObject({ code: "legacy_writers_unconfirmed" });
    const out = await worker["agent.bot.deadletter.v1"]({ op: "import_legacy", oldWritersStopped: true }, ctx as never);
    expect(out.legacyImport).toEqual({ imported: ["dlq_old"], skipped: [], remaining: [] });
    expect(await worker["agent.bot.deadletter.v1"]({ op: "discard", id: "dlq_old" }, ctx as never)).toMatchObject({ discarded: true, entries: [{ id: "dlq_old", status: "discarded" }] });
  });
});

describe("releasing a key says whether it is free", () => {
  it("true when given back or already gone, false when someone else's decision holds it", async () => {
    const kv = new MemoryKv();
    expect(await releaseTriggerIdempotency(kv, "bot", "evt", 1, "fire_a")).toBe(true);
    expect(await claimTriggerIdempotency(kv, "bot", "evt", 1, { fireId: "fire_a" })).toEqual({ claimed: true });
    expect(await releaseTriggerIdempotency(kv, "bot", "evt", 1, "fire_b")).toBe(false);
    expect(await releaseTriggerIdempotency(kv, "bot", "evt", 1, "fire_a")).toBe(true);
    expect((await checkTriggerIdempotency(kv, "bot", "evt", 1)).duplicate).toBe(false);
  });
});
