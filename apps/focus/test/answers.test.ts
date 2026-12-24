// The answers keep to the schemas in manifest.json, which other apps, Mini's agent and Builder read (developer/app-actions/focus.md).
import { answerProblems, createTestHost } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

it("answers what the manifest says", async () => {
  const host = createTestHost({ manifest, caps: { notify: () => ({}), schedule: () => ({}), "shell.sidebar": () => ({}) } });
  const ask = async (id: string, input: unknown = {}) => {
    const answer = await host.run<Record<string, unknown>>(worker, id, input);
    expect(answerProblems(manifest.actions.find((a) => a.id === id)?.output, answer), id).toEqual([]);
    return answer;
  };
  expect(await ask("focus.session.status.v1")).toMatchObject({ status: "idle", remainingSeconds: 0 });
  await ask("focus.session.start.v1", { title: "Letter", minutes: 25, linkedTaskId: "t_1" });
  await ask("focus.session.rename.v1", { title: "Reply to Ana" });
  await ask("focus.session.pause.v1");
  expect(await ask("focus.session.status.v1")).toMatchObject({ status: "paused" });
  await ask("focus.session.resume.v1");
  await ask("focus.session.extend.v1");
  const cancelled = await ask("focus.session.cancel.v1") as { undo: { input: unknown } };
  await ask("focus.session.restore.v1", cancelled.undo.input);
  await ask("focus.session.complete.v1");
  expect(await ask("focus.session.status.v1")).toMatchObject({ status: "idle", todayCount: 1, session: { status: "completed" } });
  expect((await ask("focus.presets.list.v1") as { presets: unknown[] }).presets.length).toBeGreaterThan(0);
});
