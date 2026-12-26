/**
 * One agent alone against helpers that work at once, on the same work through the real loop: how long it takes, what it
 * costs and how much is left in the chat. The clock is simulated and the models are scripts, so these compare ways of
 * working; they are not a bill, and they say nothing of how well a real model splits a job (docs/design/agent-helpers.md).
 */
import { vi } from "vitest";
import { runTurn } from "../../src/core/loop";
import { usageCost } from "../../src/core/pricing";
import type { CompleteRequest, ModelChunk, ModelInfo } from "../../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "../fake";
import { costOf } from "./cost-model";

/** What the clock assumes: the wait for a first word, the writing after it, and one tool call. */
export const PACE = { firstWordMs: 2_000, tokensPerSecond: 60, toolMs: 400 };
const CHAT = "claude-opus-5-6";
/** Priced by core/pricing.ts, the table the agent itself uses. */
const MODELS: ModelInfo[] = [CHAT, "claude-sonnet-5-6"].map((id) => ({ id, provider: "anthropic", providerKind: "anthropic", contextWindow: 200_000 }));

export type Way = "alone, one thing at a time" | "alone, several reads at once" | "helpers at once";
export const WAYS: readonly Way[] = ["alone, one thing at a time", "alone, several reads at once", "helpers at once"];
export interface Job { name: string; what: string; parts: number; /** Pages read one after the other in each part. */ reads: number; writes?: boolean }
export const JOBS: readonly Job[] = [
  { name: "Two quick look-ups", what: "2 parts, 1 page each", parts: 2, reads: 1 },
  { name: "Two short parts", what: "2 parts, 3 pages each", parts: 2, reads: 3 },
  { name: "Four areas to look through", what: "4 parts, 6 pages each", parts: 4, reads: 6 },
  { name: "Three separate changes", what: "3 parts, each reads 4 files, changes 1 and checks it", parts: 3, reads: 4, writes: true },
];

const page = (part: number, n: number) => Array.from({ length: 90 }, (_, i) => `Line ${i + 1} of page ${n} in part ${part}: the harbour ledger for week ${part * 50 + n * 7 + i} was checked twice.`).join("\n");
const REPORT = "I looked at every page of this part. The ledger was checked twice each week, the figures agree with the harbour's own, and week 12 has a note in the margin about a late ship. The page to read first is page 2. Nothing is missing. ".repeat(3);
const outTokens = (chunks: ModelChunk[]) => Math.ceil(chunks.reduce((n, c) => n + (c.type === "text" ? String(c.text).length : c.type === "tool_use" ? JSON.stringify(c).length : 0), 0) / 3.5);

export interface Measured { way: Way; seconds: number; usd: number; calls: number; /** Tokens the last request of the chat itself carried. */ inChat: number; atOnce: number }

export async function measure(job: Job, way: Way): Promise<Measured> {
  const realWait = globalThis.setTimeout;
  vi.useFakeTimers();
  try {
    /** Models and tools the clock is waiting for, and the helpers at work. */
    let waits = 0;
    const working = new Set<string>();
    const sleep = async (ms: number) => {
      waits++;
      await new Promise<void>((r) => setTimeout(r, ms));
      waits--;
    };
    const files = new Map<string, string>();
    const p = Object.assign(new FakePlatform({
      actions: [action("editor.read.v1", "none", "editor"), action("editor.write.v1", "local", "editor"), action("files.list.v1", "none", "files"), action("notes.list.v1", "none", "notes")],
      invoke: async (a, input) => {
        await sleep(PACE.toolMs);
        const { path, content } = input as { path: string; content?: string };
        if (a === "editor.write.v1") files.set(path, content ?? "");
        const [, part, n] = /part-(\d+)\/page-(\d+)/.exec(path) ?? [];
        return { status: "ok", output: { path, content: files.get(path) ?? page(Number(part), Number(n)) } };
      },
    }), { listModels: async () => MODELS });
    /** The calls one part needs, in their order: each comes from what the one before said. */
    const steps = (part: number): [string, unknown][] => [
      ...Array.from({ length: job.reads }, (_, n): [string, unknown] => ["editor__read__v1", { path: `part-${part}/page-${n}.md` }]),
      ...(job.writes ? [["editor__write__v1", { path: `part-${part}/page-0.md`, content: `${page(part, 0)}\nChecked.` }], ["editor__read__v1", { path: `part-${part}/page-0.md` }]] as [string, unknown][] : []),
    ];
    const parts = Array.from({ length: job.parts }, (_, i) => i);
    const turns = new Map<string, number>(), last = new Set<string>();
    const say = (req: CompleteRequest): ModelChunk[] => {
      const key = /Look after part (\d+)/.exec(JSON.stringify(req.messages[0].content))?.[1] ?? "chat";
      const n = turns.get(key) ?? 0;
      turns.set(key, n + 1);
      const use = (calls: [string, unknown][]) => [...calls.map(([name, input], i) => tool(`${key}-${n}-${i}`, name, input)), done("tool_use")];
      if (key !== "chat") {
        const next = steps(Number(key))[n];
        if (next) working.add(key); else last.add(key);
        return next ? use([next]) : [text(REPORT), done()];
      }
      if (way === "helpers at once") {
        if (n === 0) return use([["delegate_parallel", { tasks: parts.map((i) => ({ id: `p${i}`, task: `Look after part ${i}. ${job.writes ? "Read its pages, add a line that says Checked to page 0, and read it back." : "Read its pages in order and say what matters in them."} Name the page to read first.`, ...(job.writes ? {} : { role: "explore" }) })) }]]);
      } else {
        const all = parts.map(steps);
        const now = way === "alone, one thing at a time" ? [all.flat()[n]].filter(Boolean) : all.flatMap((s) => (s[n] ? [s[n]] : []));
        if (now.length) return use(now);
      }
      return [text(`Here is what I found. ${REPORT}`), done()];
    };
    const times: { sent: number; first: number }[] = [];
    const spent: { model: string; out: number }[] = [];
    let now = 0, atOnce = 0;
    p.complete = async function* (req: CompleteRequest) {
      const chunks = say(req), out = outTokens(chunks), sent = Date.now();
      this.requests.push(JSON.parse(JSON.stringify(req)));
      times.push({ sent, first: sent + PACE.firstWordMs });
      spent.push({ model: req.model ?? CHAT, out });
      atOnce = Math.max(atOnce, ++now);
      await sleep(PACE.firstWordMs + (out / PACE.tokensPerSecond) * 1000);
      now--;
      const key = /Look after part (\d+)/.exec(JSON.stringify(req.messages[0].content))?.[1];
      if (key && last.has(key)) working.delete(key);
      yield* chunks;
    };
    const from = Date.now();
    let ended = 0;
    const running = runTurn(p, { text: "Go through the harbour papers and tell me what matters", options: opts({ maxSteps: 60, contextWindow: 200_000, provider: "anthropic", model: CHAT, easySteps: {} }) }).then((r) => { ended = Date.now(); return r; });
    running.catch(() => undefined);
    while (!ended && Date.now() - from < 3_600_000) {
      // What does not wait on the clock (diffs, hashes) ends before it moves, or a busy computer would count as time.
      for (let i = 0; i < 200 && !ended && waits < Math.max(1, working.size); i++) {
        await new Promise<void>((r) => { realWait(r, 1); });
        await vi.advanceTimersByTimeAsync(0);
      }
      await vi.advanceTimersByTimeAsync(100);
    }
    const r = await running;
    if (r.run.status !== "done") throw new Error(`${job.name}, ${way}: ${r.run.error ?? r.run.reason}`);
    if (job.writes && files.size !== job.parts) throw new Error(`${job.name}, ${way}: ${files.size} files changed`);
    let usd = 0;
    for (const { id } of MODELS) {
      // Anthropic keeps a cache for each model.
      const mine = spent.flatMap((s, i) => (s.model === id ? [i] : []));
      const c = costOf(mine.map((i) => p.requests[i]), mine.map((i) => times[i]));
      usd += usageCost(id, { inputTokens: c.read + c.written + c.fresh, cachedInputTokens: c.read, cacheWriteInputTokens: c.written, outputTokens: mine.reduce((n, i) => n + spent[i].out, 0) }).usd;
    }
    return { way, seconds: Math.round((ended - from) / 1000), usd, calls: p.requests.length, inChat: costOf(p.requests.slice(-1)).sent, atOnce };
  } finally {
    vi.useRealTimers();
  }
}

export function render(rows: { job: Job; ways: Measured[] }[]): string {
  return ["| Job | Way | Time | Cost | Model calls | Tokens in the chat at the end |", "| --- | --- | ---: | ---: | ---: | ---: |",
    ...rows.flatMap(({ job, ways }) => ways.map((w, i) => `| ${i ? "" : `**${job.name}** (${job.what})`} | ${w.way} | ${w.seconds} s | $${w.usd.toFixed(3)} | ${w.calls} | ${w.inChat.toLocaleString("en-US")} |`))].join("\n");
}
