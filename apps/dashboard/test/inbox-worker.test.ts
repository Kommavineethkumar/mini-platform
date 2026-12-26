import { expect, it } from "vitest";
import worker from "../src/worker";
import { INBOX_PREFIX } from "../src/core/inbox";

it("keeps concurrent worker submissions in separate keys", async () => {
  const data = new Map<string, unknown>();
  const ctx = { cap: async (_cap: string, op: string, args: any) => {
    if (op !== "set") throw Error("unexpected operation");
    await Promise.resolve(); data.set(args.key, args.value);
  }, log: () => {} } as never;
  await Promise.all([
    worker["dashboard.widget.add.v1"]({ title: "One", action: "a.b.v1", template: "metric" }, ctx),
    worker["dashboard.widget.add.v1"]({ title: "Two", action: "a.b.v1", template: "metric" }, ctx),
  ]);
  expect([...data.keys()].every(k => k.startsWith(INBOX_PREFIX))).toBe(true);
  expect(data.size).toBe(2);
});

it("takes tiles back through the same queue, by the ids adding answered", async () => {
  const data = new Map<string, unknown>();
  const ctx = { cap: async (_cap: string, _op: string, args: { key: string; value: unknown }) => { data.set(args.key, args.value); }, log: () => {} } as unknown as Parameters<(typeof worker)["dashboard.tile.remove.v1"]>[1];
  const added = await worker["dashboard.tile.add.v1"]({ kind: "widget", app: "dev.mini.notes", widget: "todos" }, ctx);
  await expect(worker["dashboard.tile.remove.v1"]({ ids: [added.id ?? ""] }, ctx)).resolves.toMatchObject({ queued: true });
  expect([...data.values()].at(-1)).toMatchObject({ untile: [added.id] });
  await expect(worker["dashboard.tile.remove.v1"]({ ids: ["w_mine"] }, ctx)).rejects.toThrow("ids");
});
