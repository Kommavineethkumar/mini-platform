// The answers keep to the schemas in manifest.json, which other apps, Mini's agent and Builder read (developer/app-actions/files.md).
import { answerProblems } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

it("answers what the manifest says", async () => {
  const { ctx } = fakeCtx({ "todo.md": "# Today\n- milk", "rows.csv": "a,b\n1,2" });
  const ask = async (id: keyof typeof worker, input: unknown = {}): Promise<any> => {
    const answer = await (worker[id] as (i: unknown, c: typeof ctx) => Promise<unknown>)(input, ctx);
    expect(answerProblems(manifest.actions.find((a) => a.id === id)!.output, answer), id).toEqual([]);
    return answer;
  };
  expect((await ask("files.list.v1")).entries.map((e: { name: string }) => e.name)).toContain("todo.md");
  expect((await ask("files.read.v1", { path: "todo.md" })).preview.content).toContain("milk");
  expect((await ask("files.read.v1", { path: "rows.csv" })).preview.rows).toEqual([["a", "b"], ["1", "2"]]);
  expect((await ask("files.search.v1", { query: "milk" })).results).toHaveLength(1);
  expect((await ask("files.write.v1", { path: "todo.md", content: "# Today" })).checkpointId).toBeTruthy();
  const { checkpoints } = await ask("files.checkpoint.list.v1", { path: "todo.md" });
  const { review } = await worker["files.checkpoint.diff.v1"]({ id: checkpoints[0].id }, ctx);
  await ask("files.checkpoint.restore.v1", { id: checkpoints[0].id, review });
  await ask("files.checkpoint.create.v1", { path: "todo.md", label: "Mine" });
  await ask("files.create.v1", { path: "new.md", content: "Hello" });
  await ask("files.folder.create.v1", { path: "work" });
  await ask("files.move.v1", { path: "new.md", to: "work" });
  await ask("files.rename.v1", { path: "work/new.md", name: "old.md" });
  await ask("files.copy.v1", { path: "work/old.md" });
  const { item } = await ask("files.trash.v1", { path: "work/old.md" });
  await ask("files.trash.list.v1");
  expect(await ask("files.trash.restore.v1", { id: item.id })).toMatchObject({ keptBoth: false });
});
