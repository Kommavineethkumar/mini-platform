// The answers keep to the schemas in manifest.json, which other apps, Mini's agent and Builder read (developer/app-actions/teamboard.md).
import { answerProblems } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakePortal } from "./fake-portal";

it("answers what the manifest says", async () => {
  const ctx = fakePortal().ctxFor();
  const ask = async <T>(id: keyof typeof worker, input: unknown = {}): Promise<T> => {
    const answer = await (worker[id] as (i: unknown, c: typeof ctx) => Promise<T>)(input, ctx);
    expect(answerProblems(manifest.actions.find((a) => a.id === id)?.output, answer), id).toEqual([]);
    return answer;
  };
  const { task } = await ask<{ task: { id: string } }>("teamboard.task.create.v1", { title: "Call the plumber", due: "2026-12-28", labels: ["home"] });
  expect(task).toMatchObject({ title: "Call the plumber", due: "2026-12-28", assignee: null });
  await ask("teamboard.task.create.v1", { title: "Book a table", notes: "For six", assignee: "me" });
  await ask("teamboard.task.update.v1", { id: task.id, column: "Done", notes: "She comes at ten" });
  expect((await ask<{ comment: { body: string } }>("teamboard.task.comment.v1", { id: task.id, body: "Done" })).comment.body).toBe("Done");
  expect((await ask<{ tasks: unknown[] }>("teamboard.tasks.list.v1")).tasks).toHaveLength(2);
  await ask("teamboard.task.get.v1", { id: task.id });
});
