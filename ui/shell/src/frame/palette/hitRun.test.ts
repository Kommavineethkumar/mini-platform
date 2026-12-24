// @vitest-environment happy-dom
// What was done to a found thing from the launcher stays there to be taken back, by the way back the verb came with.
import { afterEach, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";

const calls: InvokeRequest[] = [];
let answer: (r: InvokeRequest) => unknown = () => ({ status: "ok", output: {} });
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, invoke: async (r: InvokeRequest) => { calls.push(r); return answer(r); }, usageRecord: async () => ({}) } };
});
import { launcherChanges } from "../../state/launcherUndo";
import { toasts } from "../../state/store";
import { fileVerbs } from "./fileActions";
import { runHit } from "./hitRun";

const files = (id: string, title: string) => ({ id, title, appId: "dev.mini.files", appName: "Files", sideEffect: "local", handler: "worker", input: { type: "object" } }) as unknown as ActionInfo;
const ACTIONS = [files("files.trash.v1", "Move to Trash"), files("files.trash.restore.v1", "Put back"), files("files.rename.v1", "Rename")];
const hit = { kind: "file", id: "file:plans/venue.md", appId: "dev.mini.files", title: "venue.md", ref: "plans/venue.md" } as unknown as CrossHit;
const trash = () => {
  const does = fileVerbs("plans/venue.md", { has: () => true, installed: () => true } as never).find((v) => v.id === "trash")?.does;
  if (does?.do !== "run") throw new Error("no Trash");
  return does;
};
afterEach(() => { calls.length = 0; launcherChanges.value = []; toasts.value = []; });

it("a file moved to Trash can be put back after its notice has gone", async () => {
  answer = (r) => ({ status: "ok", output: r.action === "files.trash.v1" ? { item: { id: "t1" } } : {} });
  await runHit(hit, trash(), ACTIONS, true);
  toasts.value = [];
  expect(launcherChanges.value.map((c) => c.line)).toEqual(["Moved “venue.md” to Trash"]);
  await launcherChanges.value[0]?.back?.();
  expect(calls.map((c) => [c.action, c.input])).toEqual([["files.trash.v1", { path: "plans/venue.md" }], ["files.trash.restore.v1", { id: "t1" }]]);
  expect(toasts.value.map((t) => t.text)).toEqual(["Put “venue.md” back."]);
  expect(launcherChanges.value).toEqual([]);
});

it("says why when it changed since, and keeps the way back", async () => {
  answer = (r) => (r.action === "files.trash.v1" ? { status: "ok", output: { item: { id: "t1" } } } : { status: "denied", error: { code: "conflict", message: "There is another venue.md now." } });
  await runHit(hit, trash(), ACTIONS, true);
  toasts.value = [];
  await launcherChanges.value[0]?.back?.();
  expect(toasts.value.map((t) => t.text)).toEqual(["There is another venue.md now."]);
  expect(launcherChanges.value).toHaveLength(1);
});
