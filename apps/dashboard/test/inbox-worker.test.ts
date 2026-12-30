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

it("refuses a size there is not, as a change of size does, in place of answering that it is on its way", async () => {
  const data = new Map<string, unknown>();
  const ctx = { cap: async (_cap: string, _op: string, args: { key: string; value: unknown }) => { data.set(args.key, args.value); }, log: () => {} } as never;
  const widget = { title: "One", action: "a.b.v1", template: "metric" }, tile = { kind: "widget" as const, app: "dev.mini.notes", widget: "todos" };
  const refused = { code: "invalid_input", message: '"size" is s, m, l or xl.' };
  await expect(worker["dashboard.widget.add.v1"]({ ...widget, size: "large" }, ctx)).rejects.toMatchObject(refused);
  await expect(worker["dashboard.tile.add.v1"]({ ...tile, size: "large" }, ctx)).rejects.toMatchObject(refused);
  expect([...data.keys()].filter((k) => k.startsWith(INBOX_PREFIX))).toEqual([]);
  // Left out, empty or null, the Dashboard picks one.
  for (const size of [undefined, null, "", "l"]) {
    await expect(worker["dashboard.widget.add.v1"]({ ...widget, size: size as never }, ctx)).resolves.toMatchObject({ queued: true });
    await expect(worker["dashboard.tile.add.v1"]({ ...tile, size: size as never }, ctx)).resolves.toMatchObject({ queued: true });
  }
});
