// The answers keep to the schemas in manifest.json, which other apps, Mini's agent and Builder read (developer/app-actions/recipes.md).
import { answerProblems } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

it("answers what the manifest says", async () => {
  const { ctx } = fakeCtx({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }) } as Parameters<typeof fakeCtx>[0]);
  const ask = async <T>(id: keyof typeof worker, input: unknown = {}): Promise<T> => {
    const answer = await (worker[id] as (i: unknown, c: typeof ctx) => Promise<T>)(input, ctx);
    expect(answerProblems(manifest.actions.find((a) => a.id === id)?.output, answer), id).toEqual([]);
    return answer;
  };
  expect((await ask<{ recipes: unknown[] }>("recipes.list.v1")).recipes.length).toBeGreaterThan(3);
  const ran = await ask<{ steps: unknown[] }>("recipes.run.v1", { id: "daily-standup", inputs: { day: "today", focus: "ship" } });
  expect(ran).toMatchObject({ status: "ok", recipeId: "daily-standup" });
  expect(ran.steps[0]).toHaveProperty("output");
  const handed = await ask("recipes.run.v1", { id: "explain-terminal-error", inputs: { text: "exit 1", error: "exit 1", output: "exit 1" } });
  expect(handed).toMatchObject({ status: "handoff", handoff: { app: "dev.mini.agent" } });
});
