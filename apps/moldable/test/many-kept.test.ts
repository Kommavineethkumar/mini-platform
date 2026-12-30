// A notebook or a list of views larger than one read of the storage brings.
import { describe, expect, it } from "vitest";
import type { Tool } from "../src/core/session";
import { kvOver } from "../src/store";
import { listTools } from "../src/tools";

const tool = (id: string, title: string, source: string): Tool => ({ id, title, source, enabled: true });

describe("more views than one read brings", () => {
  it("are all there", async () => {
    const kv = new Map(Array.from({ length: 2300 }, (_, i) => [`tool:t${String(i).padStart(4, "0")}`, tool(`t${i}`, `T${i}`, "x")] as const));
    // As the host has it: 500 when not told how many, 2,000 at most.
    const store = kvOver((async (_c: string, op: string, a: { prefix: string; key: string; limit?: number }) => {
      const keys = [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")).sort();
      if (op === "getPrefix") return { entries: keys.slice(0, Math.min(a.limit ?? 500, 2000)).map((key) => ({ key, value: kv.get(key as `tool:t${string}`) })) };
      if (op === "list") return { keys };
      return { value: kv.get(a.key as `tool:t${string}`) ?? null };
    }) as never);
    expect(await listTools(store)).toHaveLength(2300);
  });
});
