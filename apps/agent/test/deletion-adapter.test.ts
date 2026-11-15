// Review P1: deletion against the production worker storage adapter (a host may refuse compare-and-swap although the
// adapter defines it), and an indexed run whose payload and index entry land around a deletion before its writer crashes.
import { describe, expect, it } from "vitest";
import { AgentStore, ConversationDeletionUnsupportedError, K, MemoryKv, RUN_TOMBSTONE, convSummary, runRegistryKey } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { createWorkerPlatform } from "../src/platform/worker";

type Cap = (cap: string, op: string, args: Record<string, unknown>) => Promise<unknown>;

/** The worker platform's store over a fake host `storage.kv`; `cas` answers its compareExchange op. */
function workerStore(cas: (args: Record<string, unknown>, data: Map<string, unknown>) => unknown) {
  const data = new Map<string, unknown>();
  const cap: Cap = async (name, op, args) => {
    if (name !== "storage.kv") throw Object.assign(new Error(`no ${name}`), { code: "capability_not_declared" });
    const key = String(args.key);
    if (op === "get") return data.has(key) ? { value: structuredClone(data.get(key)) } : {};
    if (op === "set") { data.set(key, structuredClone(args.value)); return { ok: true }; }
    if (op === "delete") { data.delete(key); return { ok: true }; }
    if (op === "compareExchange") return cas(args, data);
    throw Object.assign(new Error(`storage.kv has no operation \`${op}\``), { code: "invalid_input" });
  };
  const platform = createWorkerPlatform({ cap, context: {} } as unknown as Parameters<typeof createWorkerPlatform>[0]);
  return { data, kv: platform.store };
}

/** The host's real refusal of an operation it does not have (`unknown_op` in mini-caps: `invalid_input`). */
const noCasOp = () => { throw Object.assign(new Error("storage.kv has no operation `compareExchange`"), { code: "invalid_input" }); };

const conv = (id: string, runs: string[] = []): Conversation =>
  ({ id, title: `Chat ${id}`, items: runs.map((runId) => ({ kind: "run", runId })), history: [], createdAt: 1, updatedAt: 1 }) as unknown as Conversation;
const run = (id: string, conversationId: string): Run => ({ id, conversationId, startedAt: 1, steps: [] }) as unknown as Run;
const snapshot = (data: Map<string, unknown>) => JSON.stringify([...data.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

describe("deletion through the worker adapter on a host that refuses compare-and-swap (review P1)", () => {
  for (const [name, cas] of [
    ["has no compareExchange operation", noCasOp],
    ["answers compareExchange without a swap result", () => ({})],
  ] as const) {
    it(`fails closed with nothing written when the host ${name}`, async () => {
      const { data, kv } = workerStore(cas);
      const s = new AgentStore(kv);
      if (name === "has no compareExchange operation") {
        await s.saveConversation(conv("a1", ["r_a1"]));
        // Run saves still work there (plain writes; no fence can exist on a host where deletion is refused).
        await s.saveRun(run("r_a1", "a1"));
      } else {
        // A swap that answers without a result is never taken for a write that landed (saves refuse it: their outcome is
        // unknown), so the chat is stored as an older version would have stored it.
        await kv.set(K.conv("a1"), conv("a1", ["r_a1"]));
        await kv.set(K.convIndex, [convSummary(conv("a1", ["r_a1"]))]);
        await kv.set(K.run("r_a1"), run("r_a1", "a1"));
      }
      expect((await s.getRun("r_a1"))?.id).toBe("r_a1");
      const before = snapshot(data);
      await expect(s.deleteConversation("a1")).rejects.toBeInstanceOf(ConversationDeletionUnsupportedError);
      // No tombstone, catalog digest, manifest, deletion entry or fence: the probe ran before any deletion state.
      expect(snapshot(data)).toBe(before);
      expect((await s.getConversation("a1"))?.id).toBe("a1");
      expect((await s.listConversations()).map((c) => c.id)).toEqual(["a1"]);
    });
  }

  it("deletes through the adapter when the host's compare-and-swap answers", async () => {
    const { data, kv } = workerStore((args, d) => {
      const key = String(args.key);
      const exp = args.expected as { present: boolean; value?: unknown };
      const rep = args.replacement as { present: boolean; value?: unknown };
      const same = d.has(key) ? exp.present && JSON.stringify(d.get(key)) === JSON.stringify(exp.value) : !exp.present;
      if (!same) return { swapped: false };
      if (rep.present) d.set(key, structuredClone(rep.value)); else d.delete(key);
      return { swapped: true };
    });
    const s = new AgentStore(kv);
    await s.saveConversation(conv("b1", ["r_b1"]));
    await s.saveRun(run("r_b1", "b1"));
    await s.deleteConversation("b1");
    expect(JSON.stringify(data.get(K.run("r_b1")))).toBe(JSON.stringify(RUN_TOMBSTONE));
    expect(await s.deletionState("b1")).toBe("done");
    expect(await s.listRuns()).toEqual([]);
  });
});

class GateKv extends MemoryKv {
  holdCas: ((key: string) => Promise<void> | undefined) | undefined;
  failGet: ((key: string) => boolean) | undefined;
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.failGet?.(key)) throw new Error("writer crashed");
    return super.get<T>(key);
  }
  override async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    await this.holdCas?.(key);
    return super.compareExchange(key, expected, replacement);
  }
}

describe("an indexed run whose payload and index entry land around a deletion, then its writer crashes (review P1)", () => {
  it("is in the deletion's manifest from its registration, fenced, and its late index entry is cleared again", async () => {
    const kv = new GateKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    let open!: () => void;
    let reached!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    const arrived = new Promise<void>((r) => (reached = r));
    let held = false;
    // Hold the writer's first index write (after its payload landed) while the whole deletion runs.
    kv.holdCas = (key) => (key === K.runIndex && !held ? ((held = true), reached(), opened) : undefined);
    const writing = new AgentStore(kv).saveRun(run("t1", "c1"));
    await arrived;
    expect(await kv.get(runRegistryKey("c1"))).toEqual(["t1"]);
    expect((await kv.get<Run>(K.run("t1")))?.id).toBe("t1");
    await new AgentStore(kv).deleteConversation("c1");
    expect(JSON.stringify(kv.data.get(K.run("t1")))).toBe(JSON.stringify(RUN_TOMBSTONE));
    // The writer's index entry lands after the deletion, then it crashes before its post-check read.
    kv.failGet = (key) => key === K.run("t1");
    open();
    await expect(writing).rejects.toThrow("writer crashed");
    expect((await kv.get<{ id: string }[]>(K.runIndex))?.map((x) => x.id)).toEqual(["t1"]);
    kv.failGet = undefined;
    const after = new AgentStore(kv);
    expect(await after.getRun("t1")).toBeUndefined();
    // Run consumers must not expose the late summary before chat-list repair runs.
    expect(await after.listRuns()).toEqual([]);
    // The next chat list read takes the deleted chat again (its run index entry names it), entry and all.
    expect((await after.listConversations()).map((c) => c.id)).toEqual([]);
    expect(await after.listRuns()).toEqual([]);
    expect(JSON.stringify(kv.data.get(K.run("t1")))).toBe(JSON.stringify(RUN_TOMBSTONE));
    expect(await after.deletionState("c1")).toBe("done");
  });
});
