import { expect, it } from "vitest";
import worker from "../src/worker";
import { INBOX_PREFIX } from "../src/core/inbox";

it("keeps concurrent worker submissions in separate keys", async () => {
  const data = new Map<string, unknown>();
  const ctx = { cap: async (_cap: string, op: string, args: any) => {
    if (op !== "set") throw Error("unexpected operation");
    await Promise.resolve(); data.set(args.key, args.value);
  }, log: () => {} } as any;
  await Promise.all([
    worker["dashboard.widget.add.v1"]({ title: "One", action: "a.b.v1", template: "metric" }, ctx),
    worker["dashboard.widget.add.v1"]({ title: "Two", action: "a.b.v1", template: "metric" }, ctx),
  ]);
  expect([...data.keys()].every(k => k.startsWith(INBOX_PREFIX))).toBe(true);
  expect(data.size).toBe(2);
});
