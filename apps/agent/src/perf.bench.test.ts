import { describe, expect, it } from "vitest";
import { diffLines } from "./core/diff";
import { SseParser } from "./core/stream";
import { AgentStore } from "./core/store";
import type { Conversation, KvStore, Run } from "./core/types";
import { splitBlocks } from "./ui/markdown";

function makeStreamingMarkdown(): string {
  const sections: string[] = [];
  for (let i = 0; i < 40; i++) {
    sections.push(
      `## Section ${i}: Architecture Overview\n\n` +
      `Here is a detailed explanation with **bold text**, _italic emphasis_, \`inline_code_${i}\`, and a [reference link](https://example.com/doc/${i}).\n\n` +
      `- First bullet item for section ${i} with \`snippet_${i}\`\n` +
      `- Second bullet item explaining the streaming pipeline\n` +
      `- Third bullet item with ~~deprecated~~ and updated details\n\n` +
      "```ts\n" +
      `export function step_${i}(input: string): number {\n` +
      `  const parts = input.split(",");\n` +
      `  return parts.length + ${i};\n` +
      `}\n` +
      "```\n\n",
    );
  }
  return sections.join("");
}

function makeInstrumentedKv() {
  const map = new Map<string, string>();
  const stats = { gets: 0, getMany: 0, sets: 0, cas: 0, casMany: 0, bytesSent: 0, bytesRead: 0 };
  const kv: KvStore = {
    async get<T>(key: string): Promise<T | undefined> {
      stats.gets++;
      const raw = map.get(key);
      if (raw === undefined) return undefined;
      stats.bytesRead += raw.length;
      return JSON.parse(raw) as T;
    },
    async getMany(keys: readonly string[]): Promise<unknown[]> {
      stats.getMany++;
      return keys.map((k) => {
        const raw = map.get(k);
        if (raw === undefined) return undefined;
        stats.bytesRead += raw.length;
        return JSON.parse(raw);
      });
    },
    async set(key: string, value: unknown): Promise<void> {
      stats.sets++;
      const raw = JSON.stringify(value);
      stats.bytesSent += raw.length;
      map.set(key, raw);
    },
    async delete(key: string): Promise<void> {
      map.delete(key);
    },
    async compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
      stats.cas++;
      const expRaw = expected === undefined ? undefined : JSON.stringify(expected);
      const repRaw = replacement === undefined ? undefined : JSON.stringify(replacement);
      stats.bytesSent += (expRaw?.length ?? 0) + (repRaw?.length ?? 0);
      const curRaw = map.get(key);
      if (curRaw !== expRaw) return false;
      if (repRaw === undefined) map.delete(key);
      else map.set(key, repRaw);
      return true;
    },
    async compareExchangeMany(ops: { key: string; expected: unknown; value: unknown }[]): Promise<boolean> {
      stats.casMany++;
      for (const op of ops) {
        const expRaw = op.expected === undefined ? undefined : JSON.stringify(op.expected);
        const curRaw = map.get(op.key);
        stats.bytesSent += (expRaw?.length ?? 0) + (op.value === undefined ? 0 : JSON.stringify(op.value).length);
        if (curRaw !== expRaw) return false;
      }
      for (const op of ops) {
        if (op.value === undefined) map.delete(op.key);
        else map.set(op.key, JSON.stringify(op.value));
      }
      return true;
    },
  };
  return { kv, stats, resetStats: () => { stats.gets = stats.getMany = stats.sets = stats.cas = stats.casMany = stats.bytesSent = stats.bytesRead = 0; } };
}

describe("agent perf baseline", () => {
  it("benchmarks splitBlocks streaming 25KB markdown in 250 chunks", () => {
    const full = makeStreamingMarkdown();
    const chunks = 250;
    const step = Math.ceil(full.length / chunks);
    const t0 = performance.now();
    let totalBlocks = 0;
    for (let pos = step; pos <= full.length; pos += step) {
      totalBlocks += splitBlocks(full.slice(0, pos)).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "agent.markdown_splitBlocks_stream",
      chars: full.length,
      frames: chunks,
      totalMs: +elapsedMs.toFixed(2),
      msPerFrame: +(elapsedMs / chunks).toFixed(3),
      totalBlocks,
    }));
  });

  it("benchmarks diffLines on 800-line file with 200 edits", () => {
    const a = Array.from({ length: 800 }, (_, i) => `const value_${i} = computeSomething(${i}, "payload_${i}");`);
    const b = a.slice();
    for (let i = 50; i < 650; i += 3) {
      b[i] = `const value_${i} = computeOptimized(${i}, "updated_${i}");`;
    }
    const runs = 15;
    const t0 = performance.now();
    let opCount = 0;
    for (let r = 0; r < runs; r++) opCount += diffLines(a, b).length;
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "agent.diffLines_800x200",
      runs,
      totalMs: +elapsedMs.toFixed(2),
      msPerDiff: +(elapsedMs / runs).toFixed(3),
      opCount,
    }));
  });

  it("benchmarks SseParser on 3000-event SSE burst", () => {
    const burst = Array.from({ length: 3000 }, (_, i) => `data: {"type":"text","text":"chunk_${i} "}\n\n`).join("");
    const runs = 10;
    const t0 = performance.now();
    let parsed = 0;
    for (let r = 0; r < runs; r++) {
      const p = new SseParser();
      parsed += p.push(burst).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "agent.sse_parser_3000",
      runs,
      totalMs: +elapsedMs.toFixed(2),
      msPerBurst: +(elapsedMs / runs).toFixed(3),
      parsed,
    }));
  });

  it("benchmarks AgentStore saveConversation, saveRun, and listRuns KV round-trips & wire bytes", async () => {
    const { kv, stats, resetStats } = makeInstrumentedKv();
    const store = new AgentStore(kv);

    // Seed 60 runs across 60 conversations
    const now = 1_700_000_000_000;
    for (let i = 0; i < 60; i++) {
      const r: Run = {
        id: `run_${i}`,
        conversationId: `conv_${i}`,
        title: `Run ${i}`,
        prompt: `Prompt ${i}`,
        status: "done",
        startedAt: now + i * 1000,
        mode: "ask",
        research: false,
        maxSteps: 10,
        steps: [],
        segments: [],
        tokens: { inputTokens: 100, outputTokens: 50 },
        grantsUsed: [],
        sources: [],
        origin: "ui",
      };
      await store.saveRun(r);
    }

    // Benchmark listRuns (currently N+1 sequential isDeleted calls!)
    resetStats();
    const tList0 = performance.now();
    const runs = await store.listRuns();
    const listMs = performance.now() - tList0;
    console.log(JSON.stringify({
      bench: "agent.store_listRuns_60",
      count: runs.length,
      totalMs: +listMs.toFixed(2),
      kvGets: stats.gets,
      kvGetMany: stats.getMany,
      totalOps: stats.gets + stats.getMany,
    }));
    expect(runs.length).toBe(60);
    expect(stats.gets + stats.getMany).toBeLessThanOrEqual(2);

    // Benchmark saveConversation on a 200KB conversation (5 turns)
    const bigHistory = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? "user" as const : "assistant" as const,
      content: [{ type: "text" as const, text: `Turn ${i}: ${"x".repeat(4500)}` }],
    }));
    const conv: Conversation = {
      id: "conv_big",
      title: "Large engineering session",
      createdAt: now,
      updatedAt: now,
      items: [{ kind: "user", id: "u1", text: "Help optimize Mini", at: now }],
      history: bigHistory,
    };
    await store.saveConversation(conv);

    resetStats();
    const tSave0 = performance.now();
    for (let turn = 0; turn < 5; turn++) {
      await store.saveConversation({ ...conv, updatedAt: now + turn * 1000 });
    }
    const saveMs = performance.now() - tSave0;
    const saveOps = stats.gets + stats.getMany + stats.sets + stats.cas + stats.casMany;
    console.log(JSON.stringify({
      bench: "agent.store_saveConversation_200kb_x5",
      turns: 5,
      totalMs: +saveMs.toFixed(2),
      kvGets: stats.gets,
      kvCas: stats.cas,
      kvCasMany: stats.casMany,
      totalOps: saveOps,
      kbSent: +(stats.bytesSent / 1024).toFixed(1),
      kbRead: +(stats.bytesRead / 1024).toFixed(1),
    }));
    expect(saveOps).toBeLessThanOrEqual(10);

    // Benchmark saveRun 2-RPC fast path (20 step updates -> 40 KV ops: 20 getMany + 20 compareExchangeMany)
    const liveRun: Run = {
      id: "run_live_bench",
      conversationId: "conv_big",
      title: "Live Bench Run",
      prompt: "Run benchmark",
      status: "running",
      startedAt: now,
      mode: "full",
      research: false,
      maxSteps: 20,
      steps: [],
      segments: [],
      tokens: { inputTokens: 1000, outputTokens: 200 },
      grantsUsed: [],
      sources: [],
      origin: "ui",
    };
    await store.saveRun(liveRun);
    resetStats();
    const tRun0 = performance.now();
    for (let step = 0; step < 20; step++) {
      await store.saveRun({ ...liveRun, tokens: { inputTokens: 1000 + step * 50, outputTokens: 200 + step * 20 } });
    }
    const runMs = performance.now() - tRun0;
    const runOps = stats.gets + stats.getMany + stats.sets + stats.cas + stats.casMany;
    console.log(JSON.stringify({
      bench: "agent.store_saveRun_2rpc_x20",
      saves: 20,
      totalMs: +runMs.toFixed(2),
      msPerSave: +(runMs / 20).toFixed(3),
      kvGetMany: stats.getMany,
      kvCasMany: stats.casMany,
      totalOps: runOps,
    }));
    expect(runOps).toBe(40);

    // Benchmark casConversation 2-RPC fast path (10 updates -> 20 KV ops)
    resetStats();
    const tCas0 = performance.now();
    for (let i = 0; i < 10; i++) {
      const ok = await store.modifyConversation("conv_big", (c) => { c.updatedAt = now + 10_000 + i; });
      expect(ok?.updatedAt).toBe(now + 10_000 + i);
    }
    const casMs = performance.now() - tCas0;
    const casOps = stats.gets + stats.getMany + stats.sets + stats.cas + stats.casMany;
    console.log(JSON.stringify({
      bench: "agent.store_casConversation_2rpc_x10",
      updates: 10,
      totalMs: +casMs.toFixed(2),
      msPerCas: +(casMs / 10).toFixed(3),
      kvGetMany: stats.getMany,
      kvCasMany: stats.casMany,
      totalOps: casOps,
    }));
    expect(casOps).toBe(20);
  });

  it("benchmarks estimateTokens WeakMap cache on 40-tool, 80-message session", async () => {
    const { estimateTokens } = await import("./core/compact");
    const tools = Array.from({ length: 40 }, (_, i) => ({
      name: `tool_action_${i}`,
      description: `Performs specialized platform action #${i} with structured input validation`,
      inputSchema: { type: "object", properties: { target: { type: "string" }, count: { type: "number" }, flags: { type: "array", items: { type: "string" } } } },
    }));
    const messages = Array.from({ length: 80 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: i % 2 === 0
        ? [{ type: "text" as const, text: `User turn ${i}: ${"detail ".repeat(40)}` }]
        : [{ type: "tool_use" as const, id: `tu_${i}`, name: `tool_action_${i % 40}`, input: { target: `/path/to/file_${i}.ts`, count: i, flags: ["a", "b", "c"] } }],
    }));
    const runs = 100;
    const t0 = performance.now();
    let total = 0;
    for (let r = 0; r < runs; r++) total += estimateTokens(messages, "System prompt".repeat(20), tools);
    const ms = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "agent.compact_estimateTokens_cached",
      runs,
      totalMs: +ms.toFixed(2),
      usPerCall: +((ms * 1000) / runs).toFixed(2),
      tokens: total / runs,
    }));
    expect(total).toBeGreaterThan(0);
  });
});
