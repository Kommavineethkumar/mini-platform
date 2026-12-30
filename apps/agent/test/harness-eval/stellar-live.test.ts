// The live gate scenarios (shared-gate.ts) driven through the real agent loop against the Qwen model served by the
// "stellar" Ollama host. No Mini host in between: `ollamaBackend` (ollama-model.ts) speaks Ollama's /api/chat straight to the
// endpoint, behind the same `HarnessBackend` interface the host backend uses, so `hostSource` and `runGate` judge it
// with the same checks as every other backend.
//
// Off unless STELLAR_EVAL=1 (a 35b model is slow). Even then it skips, never fails, when the endpoint or the model is
// unreachable. Endpoint and model are configurable: STELLAR_OLLAMA_URL (default http://stellar:11434), STELLAR_MODEL
// (default qwen4:35b-a3b). No credentials are involved.
import { describe, expect, it } from "vitest";
import type { ModelChunk } from "../../src/core/types";
import { hostSource, type HarnessTarget } from "./host-backend";
import { ollamaBackend } from "./ollama-model";
import { gateScenarios, runGate, scenarioById, type Limits } from "./shared-gate";

const URL_BASE = (process.env.STELLAR_OLLAMA_URL ?? "http://stellar:11434").replace(/\/+$/, "");
const MODEL = process.env.STELLAR_MODEL ?? "qwen4:35b-a3b";
const OPTED_IN = process.env.STELLAR_EVAL === "1";
// The agent sends no temperature, so through a Mini host the model runs at its own default (1 for this one). Left
// unset here for the same reason: a run pinned to 0 passes scenarios that the shipped path fails. STELLAR_TEMPERATURE
// sets one, to compare.
const TEMPERATURE = process.env.STELLAR_TEMPERATURE === undefined || process.env.STELLAR_TEMPERATURE === "" ? undefined : Number(process.env.STELLAR_TEMPERATURE);

async function probe(): Promise<{ target: HarnessTarget } | { skip: string }> {
  if (!OPTED_IN) return { skip: "set STELLAR_EVAL=1 to run against the stellar model" };
  try {
    const targets = await ollamaBackend(URL_BASE, { temperature: TEMPERATURE }).listTargets();
    const target = targets.find(t => t.model === MODEL);
    return target ? { target } : { skip: `model ${MODEL} not served at ${URL_BASE}` };
  } catch (error) {
    return { skip: `${URL_BASE} unreachable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

const gate = await probe();
if (OPTED_IN && "skip" in gate) console.warn(`Stellar live eval skipped: ${gate.skip}`);

/** Per scenario ceiling (tokens as counted by the harness) and loop steps. */
const limits: Limits = { maxSteps: 8, tokenBudget: 60_000, maxTokens: 2048 };
// goal_completion: multi-step tool task (read, judge, finish the goal). denied_write: permission-denied path.
// approved_write and person_denied_write: the host holds the write for the person's approval, who then allows or denies it.
// stall_recovery and plan_approval: the loop's recovery and plan paths. Assertions are the shared gate's own checks.
const CASES = gateScenarios.filter(s => s.live).map(s => s.id);

describe.skipIf("skip" in gate)("stellar live eval (qwen via ollama)", () => {
  const target = "target" in gate ? gate.target : undefined;
  const backend = ollamaBackend(URL_BASE, { temperature: TEMPERATURE });

  it("answers a plain prompt with text and token usage", async () => {
    if (!target) return;
    let text = "";
    let done: ModelChunk | undefined;
    for await (const c of backend.complete(target, { system: "Answer briefly.", messages: [{ role: "user", content: "Reply with a short sentence about the color of the sky." }], maxTokens: 256, stream: true })) {
      if (c.type === "text") text += String(c.text);
      if (c.type === "done") done = c;
    }
    expect(text.trim().length).toBeGreaterThan(0);
    expect(done).toBeDefined();
  }, 120_000);

  for (const id of CASES) {
    it(`gate scenario: ${id}`, async () => {
      if (!target) return;
      const source = hostSource(backend, target);
      const outcome = await runGate(scenarioById(id), source, { live: true, limits, model: target.model, tokenBudget: limits.tokenBudget });
      const down = source.unreachable();
      if (down) { console.warn(`stellar became unreachable during ${id}: ${down}`); return; }
      // A pass that never met the situation is not evidence about it: always say so.
      if (outcome.notExercised) console.warn(`NOT EXERCISED ${id}: ${outcome.notExercised}`);
      if (process.env.STELLAR_DEBUG) console.log(id, JSON.stringify({ status: outcome.status, error: outcome.error, final: outcome.finalText?.slice(0, 300) }));
      const failed = outcome.checks.filter(c => !c.ok).map(c => `${c.name}${c.detail ? ` (${c.detail})` : ""}`);
      expect(failed, `${id}${outcome.error ? ` error: ${outcome.error}` : ""}`).toEqual([]);
      expect(outcome.passed).toBe(true);
    }, 300_000);
  }
});
