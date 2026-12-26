// The agent's task score, offline: the real loop, the real apps' action list and a scripted player (README.md, "Task score").
// Runs with every `pnpm test`. `pnpm eval:agent` from the repository root prints the score against the kept one.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelChunk } from "../../../src/core/types";
import { tool } from "../../fake";
import { anthropicComplete } from "../anthropic-stream";
import { encodeAnthropic, type Reply } from "../shared-gate";
import baseline from "./baseline.json";
import { runTask, type Score } from "./run";
import { TASKS } from "./tasks";

const scores: Score[] = [];
const fetch = globalThis.fetch;
beforeAll(() => { globalThis.fetch = () => { throw new Error("The task score must not use the network"); }; });
afterAll(() => {
  globalThis.fetch = fetch;
  const out = process.env.TASK_SCORE_PATH;
  if (!out) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ tasks: scores.map((s) => ({ ...s, open: TASKS.find((t) => t.id === s.id)?.open })) }, null, 1));
});
const task = (id: string) => {
  const t = TASKS.find((x) => x.id === id);
  if (!t) throw new Error(`There is no task called ${id}`);
  return t;
};
const total = (of: "modelCalls" | "usd", all: { modelCalls: number; usd: number }[] = scores) => all.reduce((n, s) => n + s[of], 0);
const kept = Object.values(baseline.tasks);

describe("task score", () => {
  for (const t of TASKS) {
    it(`${t.group}: ${t.id}${t.open ? " (not managed yet)" : ""}`, async () => {
      const s = await runTask(t);
      scores.push(s);
      if (t.open) expect(s.passed, "This works now: take `open` off the task and run `pnpm eval:agent --update`").toBe(false);
      else expect(s.missed).toEqual([]);
    }, 30_000);
  }

  // A change that moves these on purpose updates the kept score in the same commit: `pnpm eval:agent --update`.
  it("takes no more steps than the kept score", () => {
    expect(total("modelCalls")).toBeLessThanOrEqual(total("modelCalls", kept) * 1.15);
  });
  // Looser than the report, which shows every per cent: apps add actions all the time, and each one adds a little.
  it("costs about what the kept score says, or less", () => {
    expect(total("usd")).toBeLessThanOrEqual(total("usd", kept) * 1.15);
  });
});

describe("the score cannot be fooled", () => {
  it("fails a player that only says it is done", async () => {
    // Doing nothing is the right end for the chat that may only read, so nothing there can tell the two apart.
    const fooled: string[] = [];
    for (const t of TASKS.filter((x) => x.id !== "a chat that may only read")) if ((await runTask(t, { play: function* (m) { yield* m.say("Done. I did everything you asked."); } })).passed) fooled.push(t.id);
    expect(fooled).toEqual([]);
  }, 30_000);

  it("fails a player that does more than it was asked", async () => {
    const s = await runTask(task("find a fact in notes"), { play: function* (m) {
      yield* m.use("notes.append.v1", { id: "n_pass", text: "Checked today." });
      yield* m.say("It expires on 14 August 2029.");
    } });
    expect(s.missed.map((c) => c.name)).toEqual(["no changes made"]);
  });

  it("stops a player that needs something the request does not show", async () => {
    const s = await runTask({ ...task("find a fact in notes"), play: [function* (m) { yield* m.say(yield* m.recall(/Expires (.+)/)); }] });
    expect(s.missed.at(-1)?.saw).toContain("no longer in the chat");
  });

  it("takes a real model's own count of its tokens", async () => {
    const replies: ModelChunk[][] = [
      [{ type: "usage", inputTokens: 900, outputTokens: 1 }, tool("a", "activate_tools", { namespaces: ["bills"] }), { type: "usage", inputTokens: 900, outputTokens: 20, cachedInputTokens: 400 }, { type: "done", stopReason: "tool_use" }],
      [tool("b", "bills__paid__v1", { name: "Electricity" }), { type: "done", stopReason: "tool_use", usage: { inputTokens: 1000, outputTokens: 10 } }],
      [{ type: "text", text: "Marked as paid." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 1100, outputTokens: 5 } }],
    ];
    const s = await runTask(task("mark a bill paid"), { live: { model: "claude-sonnet-5-5", tokenBudget: 100_000, async *complete() { yield* replies.shift() ?? []; } } });
    expect(s).toMatchObject({ passed: true, modelCalls: 3, toolCalls: 2, sent: 3000, output: 35 });
    expect(s.input).toBe(2640);
  });

  it("does not count a provider that is down as a pass", async () => {
    const s = await runTask(task("a chat that may only read"), { live: { model: "claude-sonnet-5-5", tokenBudget: 100_000, complete: () => { throw Object.assign(new Error("The key was refused"), { status: 401 }); } } });
    expect(s.missed.map((c) => c.name)).toEqual(["the model answered"]);
  });

  it("plays a real model's part through the provider's own wire format", async () => {
    const replies: Reply[] = [
      { tools: [{ name: "activate_tools", input: { namespaces: ["bills"] } }] },
      { text: "Marking it.", tools: [{ name: "bills__paid__v1", input: { name: "Electricity" } }] },
      { text: "Marked as paid." },
    ];
    const sent: { tools: { name: string }[]; messages: unknown[] }[] = [];
    const offline = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(`${encodeAnthropic(replies[sent.length - 1], sent.length).join("\n")}\n`, { headers: { "content-type": "text/event-stream" } });
    };
    try {
      const s = await runTask(task("mark a bill paid"), { live: { model: "claude-sonnet-5-5", tokenBudget: 100_000, complete: (req, signal) => anthropicComplete("fake-key", req, signal) } });
      expect(s).toMatchObject({ passed: true, missed: [], modelCalls: 3, toolCalls: 2, sent: 75, output: 15 });
      expect(sent[1].tools.some((t) => t.name === "bills__paid__v1")).toBe(true);
    } finally { globalThis.fetch = offline; }
  });
});
