// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore, K } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { splitBlocks } from "../src/ui/markdown";

const controllers: Controller[] = [];
afterEach(() => {
  controllers.splice(0).forEach((c) => c.dispose());
});

function makeMarkdownReply(chatIdx: number, turnIdx: number): string {
  return [
    `### Analysis ${chatIdx}.${turnIdx}`,
    "",
    `Here is a summary of **component ${turnIdx}** in chat \`${chatIdx}\` with _metrics_ and [docs](https://example.com/${chatIdx}/${turnIdx}).`,
    "",
    `- Step 1: Verify \`cache_${chatIdx}_${turnIdx}\` hit rate`,
    `- Step 2: Check rendering frame time under 1ms`,
    "",
    "```ts",
    `export const metric_${chatIdx}_${turnIdx} = (n: number) => n * 2;`,
    "```",
  ].join("\n");
}

function makeHarness(chatCount: number, turnsPerChat: number) {
  const data = new Map<string, unknown>();
  const stats = { kvGets: 0, kvSets: 0, stateNotifications: 0 };
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const mini = {
    context: { workspace: "ws-bench" },
    settings: { runHealth: false },
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: {
      get: async (k: string) => { stats.kvGets++; return data.get(k); },
      set: async (k: string, v: unknown) => { stats.kvSets++; data.set(k, structuredClone(v)); },
      delete: async (k: string) => { data.delete(k); },
    },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value));
        else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "skills") return { skills: [] };
      return { actions: [] };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };

  const convIds: string[] = [];
  const markdownReplies: string[] = [];
  const store = new AgentStore({
    get: async <T>(k: string) => data.get(k) as T | undefined,
    set: async (k: string, v: unknown) => { data.set(k, structuredClone(v)); },
    delete: async (k: string) => { data.delete(k); },
  });

  return {
    mini,
    stats,
    convIds,
    markdownReplies,
    async seed() {
      for (let c = 0; c < chatCount; c++) {
        const convId = `conv_${c}`;
        convIds.push(convId);
        const items: Conversation["items"] = [];
        for (let t = 0; t < turnsPerChat; t++) {
          const runId = `run_${c}_${t}`;
          const reply = makeMarkdownReply(c, t);
          markdownReplies.push(reply);
          items.push({ id: `u_${c}_${t}`, kind: "user", text: `Question ${t} in chat ${c}`, at: 1000 + t * 2 });
          items.push({ id: `r_${c}_${t}`, kind: "run", runId, at: 1000 + t * 2 + 1 });
          const run: Run = {
            id: runId,
            conversationId: convId,
            prompt: `Question ${t} in chat ${c}`,
            status: "done",
            startedAt: 1000 + t * 2 + 1,
            finishedAt: 1000 + t * 2 + 2,
            model: "fake",
            provider: "test",
            steps: [{ id: `s_${c}_${t}`, kind: "text", text: reply, at: 1000 + t * 2 + 1 }],
            finalText: reply,
          } as unknown as Run;
          await store.saveRun(run);
        }
        const conv: Conversation = {
          id: convId,
          title: `Chat ${c}`,
          createdAt: 1000,
          updatedAt: 2000 + c,
          items,
        } as unknown as Conversation;
        await store.saveConversation(conv);
      }
      // Pre-seed index key so listConversations returns all chats cleanly
      void K;
    },
  };
}

describe("Agent chat switch Wave 4 baseline", () => {
  it("benchmarks 40 switches across 5 populated chats (15 runs each) + markdown re-splitting", async () => {
    const h = makeHarness(5, 15);
    await h.seed();
    const init = {
      settings: {},
      token: "fake",
      hostUrl: "http://invalid",
      app: { id: "dev.mini.agent", version: "1" },
      view: { id: "main", instance: "i", slot: "pane" },
      context: { workspace: "ws-bench" },
      theme: "light",
    } as never;

    const c = new Controller(h.mini as never, init);
    controllers.push(c);
    await c.load();

    // Warm each chat once, then measure 40 switches across the 5 chats (hot repeat switching!)
    for (const id of h.convIds) {
      await c.open(id);
    }

    h.stats.kvGets = 0;
    h.stats.kvSets = 0;
    let stateChanges = 0;
    const unsub = c.subscribe(() => { stateChanges++; });

    const t0 = performance.now();
    for (let i = 0; i < 40; i++) {
      const id = h.convIds[i % h.convIds.length];
      const ok = await c.open(id);
      expect(ok).toBe(true);
    }
    const switchMs = performance.now() - t0;
    unsub();

    // Also measure markdown splitBlocks across 40 switches of 15 replies (600 message renders)
    const tMd = performance.now();
    let blocksTotal = 0;
    for (let i = 0; i < 40; i++) {
      const start = (i % 5) * 15;
      for (let j = 0; j < 15; j++) {
        blocksTotal += splitBlocks(h.markdownReplies[start + j]).length;
      }
    }
    const mdMs = performance.now() - tMd;

    console.log(JSON.stringify({
      bench: "wave4.agent_chat_switch_40x",
      switches: 40,
      kvGets: h.stats.kvGets,
      stateChanges,
      switchTotalMs: +switchMs.toFixed(2),
      switchMsPerChat: +(switchMs / 40).toFixed(3),
      markdownSplitMs: +mdMs.toFixed(2),
      blocksTotal,
    }));
    // Permanent Wave 4 regression guards (baseline was 880 kvGets and 160 stateChanges):
    expect(h.stats.kvGets).toBeLessThanOrEqual(10);
    expect(stateChanges).toBeLessThanOrEqual(50);
    // Markdown splitBlocks LRU must return identical cached array reference on repeat switches:
    expect(splitBlocks(h.markdownReplies[0])).toBe(splitBlocks(h.markdownReplies[0]));
    expect(blocksTotal).toBeGreaterThan(0);
  });
});
