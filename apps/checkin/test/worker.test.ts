import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import manifest from "../manifest.json";
function context() {
  const store = new Map<string, unknown>();
  const calls: unknown[] = [];
  const ctx: WorkerCtx = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    async cap(_cap, op, args: any) { if (op === "get") return { value: store.get(args.key) } as any; if (op === "set") { store.set(args.key, args.value); return {} as any; } throw Error(op); },
    async invoke(action, input) { calls.push({ action, input }); return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Finished", column: "Done", columnId: "done" }] } as any; },
  };
  return { ctx, store, calls };
}
describe("worker actions", () => {
  it("implements the declared actions", () => expect(Object.keys(worker).sort()).toEqual(manifest.actions.map(a => a.id).sort()));
  it("drafts from the current user's board", async () => { const { ctx, calls } = context(); expect(await worker["checkin.draft.v1"]({}, ctx)).toMatchObject({ done: "- Finished", suggestedHealth: "on_track" }); expect(calls).toEqual([{ action: "teamboard.tasks.list.v1", input: { assignee: "me" } }]); });
  it("posts locally and exposes the latest update in the widget", async () => { const { ctx } = context(); await worker["checkin.post.v1"]({ done: "Shipped", health: "on_track" }, ctx); const widget = await worker["checkin.widget.latest.v1"]({}, ctx); expect(widget).toMatchObject({ kind: "list", items: [{ title: "You", subtitle: "On track" }] }); });
});
