// Bot deletion across versions, and looking up one dead letter by id however many are kept.
// The older version deletes a bot by tombstoning its outbox (`started`), dropping the bot's entries from its own
// `bot-dlq` and deleting its chat: it never writes this version's fence. An older writer still running may also write a
// deleted bot's entries into `bot-dlq` again. Neither can be prevented in one swap (two keys), so this version must
// never expose or act on such an entry, and must turn the shared tombstone into its own fence on the next write.
import { describe, expect, it } from "vitest";
import {
  ensureDeadLetter,
  fenceDeletedBotDeadLetters,
  getDeadLetter,
  importLegacyDeadLetters,
  listDeadLetters,
  MAX_DEAD_LETTERS,
  recordDeadLetter,
} from "../src/core/bot-engine";
import { K, MemoryKv } from "../src/core/store";
import type { DeadLetterEntry, KvStore } from "../src/core/types";
import worker from "../src/worker";

const letter = (id: string, patch: Partial<DeadLetterEntry> = {}): DeadLetterEntry => ({ id, conversationId: "bot", source: "trigger:t1", prompt: "go", error: "failed", failedAt: 1000, attempts: 1, status: "pending", ...patch });

/** The older version deleting a bot, as it shipped: tombstone (started), drop its `bot-dlq` entries, delete its chat. */
async function olderVersionDeleteBot(kv: KvStore, convId: string): Promise<void> {
  await kv.set(K.outbox(convId), { deleted: true, id: `del_${convId}`, started: true });
  const cur = await kv.get<DeadLetterEntry[]>("bot-dlq");
  if (Array.isArray(cur)) await kv.set("bot-dlq", cur.filter((e) => e.conversationId !== convId));
  await kv.delete!(K.conv(convId));
}

/** The older version's writer: read `bot-dlq`, prepend, write back whole (no fences, no compare-and-swap). */
async function olderVersionRecord(kv: KvStore, entry: DeadLetterEntry): Promise<void> {
  const cur = await kv.get<DeadLetterEntry[]>("bot-dlq");
  await kv.set("bot-dlq", [entry, ...(Array.isArray(cur) ? cur : [])]);
}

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

const v2Ids = async (kv: KvStore) => ((await kv.get<unknown[]>(K.botDlq)) ?? []).filter((x): x is DeadLetterEntry => typeof (x as DeadLetterEntry).id === "string").map((e) => e.id);

describe("an older version deletes a bot this version kept dead letters for", () => {
  it("hides the bot's entries at once, then fences the bot so no later write of this version lands", async () => {
    const kv = new MemoryKv();
    await ensureDeadLetter(kv, letter("dlq_a"));
    await ensureDeadLetter(kv, letter("dlq_other", { conversationId: "other" }));
    await olderVersionDeleteBot(kv, "bot");

    // Never exposed, whichever way it is looked up.
    expect(await getDeadLetter(kv, "dlq_a")).toBeUndefined();
    expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual(["dlq_other"]);
    // The read turned the shared tombstone into this version's fence and dropped the entry.
    expect(await v2Ids(kv)).toEqual(["dlq_other"]);
    expect(JSON.stringify(await kv.get(K.botDlq))).toContain('"fenced":"conv:bot"');

    // A delayed hold or follow-up for the deleted bot is refused, never kept.
    expect(await ensureDeadLetter(kv, letter("dlq_late"))).toBe("bot_deleted");
    await expect(recordDeadLetter(kv, { conversationId: "bot", source: "s", prompt: "p", error: "e", failedAt: 1, attempts: 1 })).rejects.toMatchObject({ code: "not_found", detail: { reason: "bot_deleted" } });
    expect(await v2Ids(kv)).toEqual(["dlq_other"]);
  });

  it("refuses a write of this version that read before the deletion, even with no read in between", async () => {
    const kv = new MemoryKv();
    await olderVersionDeleteBot(kv, "bot");
    // Not yet fenced here: only the older version's tombstone records the deletion.
    expect(JSON.stringify(await kv.get(K.botDlq) ?? null)).not.toContain("conv:bot");
    expect(await ensureDeadLetter(kv, letter("dlq_x"))).toBe("bot_deleted");
    expect(await v2Ids(kv)).toEqual([]);
  });

  it("an entry that wins the race against the deletion lands, but is never listed, found or acted on, and is dropped", async () => {
    const kv = new MemoryKv();
    const g = gate();
    // This version's writer read the bot as alive and pauses at its swap; the older version deletes the bot meanwhile.
    const late = ensureDeadLetter(pausedAt(kv, K.botDlq, g), letter("dlq_race"));
    await g.reached;
    await olderVersionDeleteBot(kv, "bot");
    g.open();
    expect(await late).toBe("kept");
    expect(await v2Ids(kv)).toEqual(["dlq_race"]); // landed: two keys cannot be decided in one swap

    const ctx = workerCtx(kv);
    await expect(worker["agent.bot.deadletter.v1"]({ op: "get", id: "dlq_race" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "retry", id: "dlq_race" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "discard", id: "dlq_race" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    expect((await worker["agent.bot.deadletter.v1"]({ op: "list" }, ctx as never)).entries).toEqual([]);
    expect(await v2Ids(kv)).toEqual([]);
    expect(ctx.models()).toBe(0);
  });

  it("a deletion that was claimed but never started (it may still be cancelled) hides nothing", async () => {
    const kv = new MemoryKv();
    await ensureDeadLetter(kv, letter("dlq_a"));
    await kv.set(K.outbox("bot"), { deleted: true, id: "del_bot" });
    expect(await getDeadLetter(kv, "dlq_a")).toMatchObject({ id: "dlq_a" });
    expect((await listDeadLetters(kv)).map((e) => e.id)).toEqual(["dlq_a"]);
  });
});

describe("this version deletes a bot an older writer still writes for", () => {
  it("an older writer's late entry for the deleted bot is hidden, refused by import, and dropped", async () => {
    const kv = new MemoryKv();
    await olderVersionRecord(kv, letter("dlq_old", { conversationId: "gone" }));
    await olderVersionRecord(kv, letter("dlq_keep", { conversationId: "alive" }));
    // This version's deletion: started tombstone, then the fence (`AgentStore.deleteBotConversation`).
    await kv.set(K.outbox("gone"), { deleted: true, id: "del_gone", started: true });
    await fenceDeletedBotDeadLetters(kv, "gone", 5);
    expect((await kv.get<DeadLetterEntry[]>("bot-dlq"))!.map((e) => e.id)).toEqual(["dlq_keep"]);
    // An older writer that missed the deletion writes the bot's entry back.
    await olderVersionRecord(kv, letter("dlq_old2", { conversationId: "gone" }));

    expect((await listDeadLetters(kv)).map((e) => [e.id, e.legacy])).toEqual([["dlq_keep", true]]);
    expect(await getDeadLetter(kv, "dlq_old2")).toBeUndefined();
    const ctx = workerCtx(kv);
    await expect(worker["agent.bot.deadletter.v1"]({ op: "get", id: "dlq_old2" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });

    // Rewritten again after the read dropped it: import still never brings it in.
    await olderVersionRecord(kv, letter("dlq_old3", { conversationId: "gone" }));
    const out = await importLegacyDeadLetters(kv, { oldWritersStopped: true, now: 10 });
    expect(out.imported).toEqual(["dlq_keep"]);
    expect(out.skipped).toEqual([{ id: "dlq_old3", reason: "bot_deleted" }]);
    expect(await kv.get("bot-dlq")).toEqual([]);
    expect(await v2Ids(kv)).toEqual(["dlq_keep"]);
  });
});

describe("one dead letter by id, beyond the capped list", () => {
  it("finds an older version's entry past 200 kept entries, so actions on it fail closed instead of 'not found'", async () => {
    const kv = new MemoryKv();
    // 200 entries here (settled, so the cap holds) and older ones after them: the list stops at 200.
    await kv.set(K.botDlq, Array.from({ length: MAX_DEAD_LETTERS }, (_, i) => letter(`dlq_n${i}`, { conversationId: `b${i % 7}`, status: "resolved" })));
    await kv.set("bot-dlq", Array.from({ length: 30 }, (_, i) => letter(`dlq_o${i}`, { conversationId: "legacybot" })));
    const listed = await listDeadLetters(kv, { limit: 200 });
    expect(listed).toHaveLength(200);
    expect(listed.some((e) => e.id === "dlq_o29")).toBe(false);

    expect(await getDeadLetter(kv, "dlq_o29")).toMatchObject({ id: "dlq_o29", legacy: true });
    const ctx = workerCtx(kv);
    expect((await worker["agent.bot.deadletter.v1"]({ op: "get", id: "dlq_o29" }, ctx as never)).entries).toEqual([expect.objectContaining({ id: "dlq_o29", legacy: true })]);
    // The action reaches the entry and fails closed as legacy (the capped lookup used to say "there is no dead letter").
    await expect(worker["agent.bot.deadletter.v1"]({ op: "discard", id: "dlq_o29" }, ctx as never)).rejects.toMatchObject({ code: "legacy_dead_letter", detail: { deadLetterId: "dlq_o29" } });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "retry", id: "dlq_o29" }, ctx as never)).rejects.toMatchObject({ code: "legacy_dead_letter" });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "get", id: "dlq_nope" }, ctx as never)).rejects.toMatchObject({ code: "not_found" });
    await expect(worker["agent.bot.deadletter.v1"]({ op: "get" }, ctx as never)).rejects.toMatchObject({ code: "invalid_input" });
    expect(ctx.models()).toBe(0);
  });

  it("finds an entry of this version that a filtered list would not reach", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botDlq, Array.from({ length: MAX_DEAD_LETTERS }, (_, i) => letter(`dlq_n${i}`, { status: i === MAX_DEAD_LETTERS - 1 ? "pending" : "resolved" })));
    expect((await listDeadLetters(kv)).some((e) => e.id === `dlq_n${MAX_DEAD_LETTERS - 1}`)).toBe(false); // default limit 50
    const ctx = workerCtx(kv);
    expect(await worker["agent.bot.deadletter.v1"]({ op: "discard", id: `dlq_n${MAX_DEAD_LETTERS - 1}` }, ctx as never)).toMatchObject({ discarded: true, entries: [{ status: "discarded" }] });
  });
});

/** A worker context over `kv` (the same storage the engine functions above use). */
function workerCtx(store: MemoryKv) {
  let models = 0;
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: { kind: "user" as const },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    models: () => models,
    async cap(cap: string, op: string, args: any = {}) {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = args.expected.present ? args.expected.value : undefined;
        return { swapped: await store.compareExchange(args.key, expected, args.replacement.present ? copy(args.replacement.value) : undefined) };
      }
      if (cap === "storage.kv" && op === "get") return { value: copy(await store.get(args.key)) };
      if (cap === "storage.kv" && op === "set") return void (await store.set(args.key, copy(args.value)));
      if (cap === "storage.kv" && op === "delete") return void (await store.delete(args.key));
      if (cap === "model") { models++; return [{ type: "done", stopReason: "end_turn" }]; }
      if (cap === "actions.invoke" && op === "list") return { actions: [] };
      if (cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return ctx;
}
