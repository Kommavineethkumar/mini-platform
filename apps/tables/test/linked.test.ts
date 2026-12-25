// What the team's tables are called, for links from other apps (developer/linked-items.md): from this device's copy of their list.
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { FILE_PREFIX, pathKey } from "../src/keep";
import worker from "../src/worker";

const HERE = { account: "acc", org: "org", workspace: "acc/ws" }, PERSON = { kind: "app", appId: "dev.mini.platform" } as const;
const at = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "acc/ws" })}/tables`;
const table = (name: string, when = 1) => ({ value: { name, columns: [{ id: "c0", name: "Salary" }], by: { id: "asha", name: "Asha" }, at: when, rows: 3 }, seq: 1, by: "asha", at: when });
const kv = () => ({
  [`${at}/meta`]: { v: 1 }, [`${at}/e/t:lunch`]: table("Lunch"), [`${at}/e/t:trip`]: table("Trip costs", 2), [`${at}/e/t:gone`]: { ...table("Lunch gone"), tomb: true }, [`${at}/e/t:odd1`]: { ...table("Lunch odd"), value: { name: "Lunch odd" } },
  [FILE_PREFIX + pathKey("money/lunch.csv")]: { path: "money/lunch.csv", at: 5 },
});
const asked = (stored: Record<string, unknown> = kv()) => {
  const h = createTestHost({ manifest, kv: stored, context: HERE as WorkerCtx["context"] });
  return { h, ask: (input: object, more: object = {}) => h.run(worker, "tables.linked.items.v1", input, { actor: PERSON, ...more } as never) };
};
const LUNCH = { key: "lunch", title: "Lunch", kind: "Table", detail: "Shared with your team" };

it("names a team's table by its key or by words, never a column, a removed one or a file of the person's own", async () => {
  const { ask } = asked();
  expect(manifest.provides).toEqual([{ id: "linked.items", version: "1.0.0" }]);
  expect(await ask({ keys: ["lunch", "gone", "odd1", "mine:lunch", "t:lunch", "nope"] })).toEqual({ items: [LUNCH] });
  expect(await ask({ query: "lunch" })).toEqual({ items: [LUNCH] });
  expect(await ask({ query: "salary" })).toEqual({ items: [] });
});
it("names it nowhere but in its own place, and not once access was taken away", async () => {
  const { ask } = asked();
  for (const context of [{ ...HERE, workspace: "acc/other" }, { ...HERE, project: "p1" }, { workspace: "acc/ws" }]) expect(await ask({ keys: ["lunch"] }, { context })).toEqual({ items: [] });
  expect(await asked({ ...kv(), [`${at}/access-removed`]: true }).ask({ keys: ["lunch"] })).toEqual({ items: [] });
});
it("tells an assistant of none, and refuses another app", async () => {
  const { h, ask } = asked();
  for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "external", agentId: "a", name: "x" } }, { actor: { kind: "user" }, task: "r" }]) expect(await ask({ query: "lunch" }, who)).toEqual({ items: [] });
  expect(h.calls).toEqual([]);
  await expect(ask({ query: "lunch" }, { actor: { kind: "app", appId: "dev.acme.spy" } })).rejects.toMatchObject({ code: "forbidden" });
});
