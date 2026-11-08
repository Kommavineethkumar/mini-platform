// Headless actions: run in the host (QuickJS), so the agent, the CLI and your own UI all call the same code.
// Only `ctx.cap(...)` reaches the outside world, and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "__NS__.greet.v1": { input: { name: string }; output: { message: string; count: number } };
__SURFACE_TYPES__};

export default defineWorker<Actions>({
  async "__NS__.greet.v1"(input, ctx) {
    const name = String(input?.name ?? "").trim();
    if (!name) throw new Error('"name" is required');
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "count" });
    const count = (cur?.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "count", value: count });
    ctx.log("greeted", name);
    return { message: `Hello, ${name}!`, count };
  },
__SURFACE_ACTIONS__});
