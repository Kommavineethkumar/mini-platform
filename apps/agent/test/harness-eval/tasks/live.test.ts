// The same tasks with a real model in the player's place. This costs money, so it is off unless every switch of the live
// harness eval is set (README.md, "Live evals"): HARNESS_EVAL_LIVE=1, HARNESS_EVAL_BACKEND, HARNESS_EVAL_BUDGET_TOKENS and
// the backend's own sign-in. A model on an Ollama host costs nothing and needs its address (HARNESS_EVAL_OLLAMA_URL). Start it with `pnpm eval:agent --live`, which says what it will spend first.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { anthropicComplete } from "../anthropic-stream";
import { codexComplete, codexOnPath } from "../codex-model";
import { ollamaBackend } from "../ollama-model";
import type { HarnessTarget } from "../host-backend";
import { jobFiles, type Job } from "./jobs";
import { runTask, type LiveModel, type Score } from "./run";
import { TASKS } from "./tasks";

const backend = process.env.HARNESS_EVAL_BACKEND;
const budget = Number(process.env.HARNESS_EVAL_BUDGET_TOKENS);
const apiKey = process.env.ANTHROPIC_API_KEY ?? "";
const ollamaUrl = process.env.HARNESS_EVAL_OLLAMA_URL ?? "";
/** Ollama drops the start of a prompt longer than this without a word, so Mini is told the same size. */
const ollamaWindow = Number(process.env.HARNESS_EVAL_WINDOW) || 65_536;
const approved = process.env.HARNESS_EVAL_LIVE === "1" && Number.isInteger(budget) && budget > 0
  && ((backend === "anthropic" && !!apiKey) || (backend === "codex" && codexOnPath()) || (backend === "ollama" && !!ollamaUrl));
/** One run of a real model says little: it does not do the same thing twice. */
const repeat = Math.max(1, Math.min(10, Math.floor(Number(process.env.HARNESS_EVAL_REPEAT ?? 1)) || 1));
const only = process.env.HARNESS_EVAL_ONLY?.split(",").map((x) => x.trim()).filter(Boolean);
/** HARNESS_EVAL_HALF: work on the agent with the "tuning" half, then check it once on the "held" one. By the id, so a new task moves no other. */
const half = process.env.HARNESS_EVAL_HALF;
const halfOf = (id: string) => (createHash("sha1").update(id).digest()[0] % 2 ? "held" : "tuning");
const groupOf = (t: (typeof TASKS)[number] | Job) => ("group" in t ? t.group : "Across apps");
const tasks = [...TASKS, ...(await jobFiles()).flatMap((f) => f.jobs)].filter((t) => t.live && (!half || halfOf(t.id) === half) && (!only || only.some((o) => t.id.includes(o) || groupOf(t) === o)));

const model = backend === "ollama" ? process.env.HARNESS_EVAL_MODEL || "muse-glimmer-1.5:latest" : backend === "codex" ? process.env.HARNESS_EVAL_CODEX_MODEL || "gpt-6-astra" : process.env.HARNESS_EVAL_MODEL || "claude-sonnet-5-5";
const ollama = ollamaBackend(ollamaUrl, { temperature: 0, contextWindow: ollamaWindow });
const complete: LiveModel["complete"] = backend === "ollama" ? (req, signal) => ollama.complete({ key: `ollama/${model}`, provider: "ollama", kind: "ollama", model } as HarnessTarget, req, signal) : backend === "codex" ? (req, signal) => codexComplete(req, signal) : (req, signal) => anthropicComplete(apiKey, req, signal);

const scores: Score[] = [];
const skipped: string[] = [];
let spent = 0;
// After every task, so a run that is stopped keeps what it has.
const keep = () => {
  const out = process.env.TASK_SCORE_PATH;
  if (!approved || !out) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ live: { backend, model, budget, spent, repeat, skipped }, tasks: scores }, null, 1));
};
afterEach(keep);
afterAll(keep);

describe.skipIf(!approved)("task score with a real model", () => {
  for (const t of tasks) for (let n = 1; n <= repeat; n++) {
    it(`${t.id}${repeat > 1 ? ` (${n} of ${repeat})` : ""}`, async (ctx) => {
      if (spent >= budget) { skipped.push(t.id); ctx.skip(); }
      const s = await runTask(t, { live: { model, complete, tokenBudget: Math.min(backend === "ollama" ? 600_000 : 200_000, budget - spent), ...(backend === "ollama" ? { contextWindow: ollamaWindow } : {}) } });
      scores.push(s);
      spent += s.sent + s.output;
      expect(s.missed).toEqual([]);
    }, 900_000);
  }
});
