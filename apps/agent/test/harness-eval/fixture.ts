import { expect } from "vitest";
import { runTurn } from "../../src/core/loop";
import { createGoal } from "../../src/core/goal";
import { AgentStore } from "../../src/core/store";
import type { AgentPlatform, Conversation, Goal, PlanArtifact, RunOptions } from "../../src/core/types";
import { type FakePlatform, opts } from "../fake";

export type Result = Awaited<ReturnType<typeof runTurn>>;
export class Evaluation {
  modelCalls = 0;
  toolCalls = 0;
  stopReasons: string[] = [];
  private modelErrors: unknown[] = [];
  private watched = new WeakSet<FakePlatform>();
  watch(p: FakePlatform) {
    if (this.watched.has(p)) return;
    this.watched.add(p);
    const complete: AgentPlatform["complete"] = p.complete.bind(p);
    const self = this;
    p.complete = async function* (req, signal?: AbortSignal) {
      self.modelCalls++;
      try {
        for await (const chunk of complete(req, signal)) {
          if (chunk.type === "tool_use") self.toolCalls++;
          yield chunk;
        }
      } catch (error) {
        // The production loop turns model exceptions into stopped runs. A failed
        // assertion in a scripted model must still fail the evaluation.
        self.modelErrors.push(error);
        throw error;
      }
    };
  }
  record(result: Result) {
    this.stopReasons.push(result.run.reason ?? result.run.status);
    if (this.modelErrors.length) throw this.modelErrors[0];
    return result;
  }
  async run(p: FakePlatform, options: Partial<RunOptions> = {}, conversationId?: string) {
    this.watch(p);
    return this.record(await runTurn(p, { text: "Perform the task", conversationId, options: opts(options) }));
  }
}
export interface Scenario { name: string; run: (e: Evaluation) => Promise<void> }
export const goal = (overrides: Partial<Goal> = {}): Goal => {
  const made = createGoal({ objective: "Verify the release", now: 1, newId: () => "goal" });
  if ("error" in made) throw new Error(made.error);
  return { ...made.goal, successCriteria: [{ id: "check", text: "Release tests pass", met: false }], ...overrides };
};
export const plan = (count = 2): PlanArtifact => ({ id: "plan", title: "Release", summary: "Verify release", status: "approved", createdAt: 1,
  steps: Array.from({ length: count }, (_, i) => ({ id: `step-${i}`, text: `Verify component ${i}`, status: "pending" })) });
export async function seed(p: FakePlatform, extra: Partial<Conversation> = {}) {
  const chat: Conversation = { id: "eval", title: "Eval", createdAt: 1, updatedAt: 1, items: [], history: [], ...extra };
  await new AgentStore(p.store).saveConversation(chat);
  return chat;
}
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
export function toolResult(req: import("../../src/core/types").CompleteRequest, id: string) {
  const result = [...req.messages].reverse().flatMap(m => typeof m.content === "string" ? [] : m.content)
    .find(b => b.type === "tool_result" && b.toolUseId === id);
  expect(result, `missing result for ${id}`).toBeDefined();
  return result;
}
