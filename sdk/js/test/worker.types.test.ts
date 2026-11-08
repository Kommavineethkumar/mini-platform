// `ctx.invoke` resolves to the action's output, not to an `InvokeResponse` (CONTRACT § 6; docs/PUNCHLIST.md PL-43).
// The assertions are type-level (checked by `pnpm typecheck`); the run-time half uses a fake ctx like the host's runtime.
import { describe, expect, expectTypeOf, it } from "vitest";
import { defineWorker, type WorkerCtx } from "../src/worker";

describe("WorkerCtx.invoke", () => {
  it("is typed as the output, with a type argument for the caller", async () => {
    expectTypeOf<WorkerCtx["invoke"]>().returns.toEqualTypeOf<Promise<unknown>>();
    const ctx = { invoke: async () => ({ id: "n_1" }) } as unknown as WorkerCtx;
    const out = await ctx.invoke<{ id: string }>("notes.create.v1", { text: "x" });
    expectTypeOf(out).toEqualTypeOf<{ id: string }>();
    expect(out.id).toBe("n_1");
  });

  it("defineWorker still checks the action table", async () => {
    const w = defineWorker<{ "a.v1": { input: { n: number }; output: { twice: number } } }>({
      "a.v1": async (input, ctx) => {
        const r = await ctx.invoke<{ ok: boolean }>("b.v1", input);
        return { twice: r.ok ? input.n * 2 : 0 };
      },
    });
    const ctx = { invoke: async () => ({ ok: true }) } as unknown as WorkerCtx;
    expect(await w["a.v1"]({ n: 2 }, ctx)).toEqual({ twice: 4 });
  });
});
