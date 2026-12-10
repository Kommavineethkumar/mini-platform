// The real host reports a key that was never written as `value: null` and only swaps
// "nothing stored" against `{ present: false }`. A first Focus block has to start there.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";

/** The storage.kv arguments this fake reads; each op uses a subset. */
interface KvArgs {
  key: string;
  value?: unknown;
  prefix?: string;
  keys?: string[];
  expected?: { present: boolean; value?: unknown };
  replacement?: { value: unknown };
}

function hostLike() {
  const store = new Map<string, unknown>();
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const ctx: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    invoke: async () => { throw new Error("unexpected"); },
    async cap<T>(cap: string, op: string, raw?: unknown): Promise<T> {
      const args = (raw ?? {}) as KvArgs;
      const reply = (v: unknown) => v as T;
      if (cap !== "storage.kv") return reply({});
      if (op === "get" || op === "getGuarded") return reply({ value: store.has(args.key) ? store.get(args.key) : null });
      if (op === "set" || op === "setGuarded") { store.set(args.key, args.value); return reply({ ok: true }); }
      if (op === "compareExchange") {
        const stored = store.has(args.key);
        const matches = args.expected?.present ? stored && same(store.get(args.key), args.expected.value) : !stored;
        if (matches) store.set(args.key, args.replacement?.value);
        return reply({ swapped: matches });
      }
      if (op === "list" || op === "listGuarded") return reply({ keys: [...store.keys()].filter(k => k.startsWith(args.prefix ?? "")).sort() });
      if (op === "getMany") return reply({ values: Object.fromEntries((args.keys ?? []).map(k => [k, store.get(k) ?? null])) });
      if (op === "getPrefix") return reply({ entries: Object.fromEntries([...store].filter(([k]) => k.startsWith(args.prefix ?? ""))) });
      return reply({});
    },
  };
  return Object.assign(ctx, { store });
}

it("starts the first block on a profile that has never stored a session", async () => {
  const c = hostLike();
  expect(await worker["focus.session.status.v1"]({}, c)).toMatchObject({ status: "idle" });
  expect(await worker["focus.session.start.v1"]({ minutes: 15, title: "First" }, c)).toMatchObject({ session: { status: "active", durationMin: 15 } });
  await expect(worker["focus.session.start.v1"]({ minutes: 15 }, c)).rejects.toMatchObject({ code: "conflict" });
});
